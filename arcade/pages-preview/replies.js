import {signaturePattern} from "./protocol.js";

const pageSize=30;
const pollInterval=1800;
const readDeadline=12000;

// SDK reads may outlive this match. Drop their result after the deadline so
// a stalled provider cannot prevent subsequent polls from discovering a reply.
async function boundedRead(read,signal){
  signal.throwIfAborted();
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(readDeadline)]);
  let abort;
  const cancelled=new Promise((_,reject)=>{
    abort=()=>reject(deadline.reason);
    deadline.addEventListener("abort",abort,{once:true});
  });
  try{
    return await Promise.race([Promise.resolve().then(read),cancelled]);
  }finally{
    deadline.removeEventListener("abort",abort);
  }
}

export async function discoverReply({room,readCached,readOfferSlot,readSignatures,readRows,validate,signal}){
  if(signal.aborted)return null;
  const candidates=new Map();
  const pendingRows=new Set();
  let lastHead;
  let sweepHead;
  let before;
  let offerSlot;
  let nextCacheRead=0;
  let nextRpcRead;

  function remember(rows){
    for(const row of rows){
      if(row?.room===room&&typeof row.answer==="string"&&signaturePattern.test(row.answer)&&!candidates.has(row.answer)){
        candidates.set(row.answer,{attempts:0,nextCheck:0,rejected:false});
      }
    }
  }

  async function checkCandidates(){
    for(const [signature,candidate] of candidates){
      if(signal.aborted)return null;
      if(candidate.rejected||Date.now()<candidate.nextCheck)continue;
      candidate.attempts++;
      try{
        const answer=await boundedRead(()=>validate(signature),signal);
        if(signal.aborted)return null;
        if(answer)return answer;
        candidate.rejected=true;
      }catch{
        // The row and its answer can become visible at different times.
        candidate.nextCheck=Date.now()+pollInterval*Math.min(2**(candidate.attempts-1),4);
      }
    }
    return null;
  }

  async function poll(){
    while(!signal.aborted){
      if(Date.now()>=nextCacheRead){
        nextCacheRead=Date.now()+pollInterval;
        try{
          const rows=await boundedRead(readCached,signal);
          if(rows===null) nextRpcRead=0;
          else{
            remember(rows);
            nextRpcRead??=Date.now()+2*pollInterval;
          }
        }catch{
          nextRpcRead=0;
        }
      }
      const cached=await checkCandidates();
      if(cached)return cached;
      if(signal.aborted)return null;

      let nextPage=false;
      if(before!==undefined||Date.now()>=(nextRpcRead??0))try{
        // Give a healthy gateway time to index a new reply. Continue checking
        // chain history periodically in case a gateway page stays stale.
        nextRpcRead=Date.now()+3*pollInterval;
        offerSlot??=await boundedRead(readOfferSlot,signal);
        if(offerSlot!==undefined&&!signal.aborted){
          const entries=await boundedRead(()=>readSignatures({limit:pageSize,before,until:lastHead}),signal);
          sweepHead??=entries[0]?.signature;
          for(const entry of entries){
            if(entry.slot>=offerSlot&&!entry.err)pendingRows.add(entry.signature);
          }
          const tail=entries.at(-1);
          if(entries.length<pageSize||tail.slot<offerSlot){
            lastHead=sweepHead??lastHead;
            before=undefined;
            sweepHead=undefined;
          }else{
            before=tail.signature;
            nextPage=true;
          }
        }
      }catch{
        // Keep the current cursor when a page is temporarily unavailable.
      }
      if(signal.aborted)return null;

      if(pendingRows.size){
        const signatures=[...pendingRows].slice(0,pageSize);
        for(const signature of signatures){
          pendingRows.delete(signature);
          pendingRows.add(signature);
        }
        try{
          const rows=await boundedRead(()=>readRows(signatures),signal);
          for(const row of rows){
            const signature=row.__txSignature??(row.data===null?undefined:row.signature);
            if(signature)pendingRows.delete(signature);
          }
          remember(rows);
        }catch{
          // A confirmed row may become readable on a later pass.
        }
        const answer=await checkCandidates();
        if(answer)return answer;
      }
      if(signal.aborted)return null;
      if(nextPage)continue;
      await new Promise(resolve=>{
        const timer=setTimeout(done,pollInterval);
        function done(){
          clearTimeout(timer);
          signal.removeEventListener("abort",done);
          resolve();
        }
        signal.addEventListener("abort",done,{once:true});
      });
    }
    return null;
  }

  let cancel;
  const aborted=new Promise(resolve=>{
    cancel=()=>resolve(null);
    signal.addEventListener("abort",cancel,{once:true});
  });
  try{
    return await Promise.race([poll(),aborted]);
  }finally{
    signal.removeEventListener("abort",cancel);
  }
}
