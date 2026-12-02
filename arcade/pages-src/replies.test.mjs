import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {discoverReply} from "../pages-preview/replies.js";

const room="test-room";
const answer="7".repeat(87);
const accepted={description:"verified result"};

test("finds a reply past unrelated recent rows and skips history older than the invite",async()=>{
  const newest=Array.from({length:30},(_,i)=>({signature:"recent-"+i,slot:150-i}));
  const valid={signature:"valid",slot:120};
  const stale={signature:"stale",slot:100};
  const pages=[];
  const decoded=[];
  const result=await discoverReply({
    room,signal:AbortSignal.timeout(1000),
    readCached:async()=>null,
    readOfferSlot:async()=>120,
    async readSignatures({before}){
      pages.push(before);
      return before?[valid,stale]:newest;
    },
    async readRows(signatures){
      decoded.push(...signatures);
      return signatures.map(signature=>({
        __txSignature:signature,room:signature===valid.signature?room:"unrelated",answer,
      }));
    },
    async validate(signature){
      assert.equal(signature,answer);
      return accepted;
    },
  });
  assert.deepEqual(pages,[undefined,newest.at(-1).signature]);
  assert.deepEqual(decoded,[...newest.map(row=>row.signature),valid.signature]);
  assert.equal(result,accepted);
});

test("rechecks a listed transaction whose IQ row was not visible yet",async()=>{
  const discovered=[];
  let decoded=0;
  const result=await discoverReply({
    room,signal:AbortSignal.timeout(5000),
    readCached:async()=>null,
    readOfferSlot:async()=>50,
    async readSignatures({until}){
      discovered.push(until);
      return until?[]:[{signature:"confirmed",slot:51}];
    },
    async readRows(signatures){
      assert.deepEqual(signatures,["confirmed"]);
      return ++decoded===1?[{signature:"confirmed",data:null}]:[{__txSignature:"confirmed",room,answer}];
    },
    validate:async()=>accepted,
  });
  assert.equal(result,accepted);
  assert.deepEqual(discovered,[undefined,"confirmed"]);
});

test("gives a healthy gateway another poll before scanning RPC history",async()=>{
  let gatewayReads=0;
  let rpcReads=0;
  const result=await discoverReply({
    room,signal:AbortSignal.timeout(3100),
    readCached:async()=>++gatewayReads===1?[]:[{room,answer}],
    readOfferSlot:async()=>{rpcReads++;return 100;},
    readSignatures:async()=>[],
    readRows:async()=>[],
    validate:async()=>accepted,
  });
  assert.equal(result,accepted);
  assert.equal(gatewayReads,2);
  assert.equal(rpcReads,0);
});

test("cancelled validation does not connect a closed room",async()=>{
  const controller=new AbortController();
  const result=await discoverReply({
    room,signal:controller.signal,
    readCached:async()=>[{room,answer}],
    async validate(){
      controller.abort();
      return accepted;
    },
    async readOfferSlot(){assert.fail("An aborted match read the chain");},
  });
  assert.equal(result,null);
});

test("cancellation returns when a confirmed reply read never completes",async()=>{
  const controller=new AbortController();
  const result=await discoverReply({
    room,signal:controller.signal,
    readCached:async()=>null,
    readOfferSlot:async()=>50,
    readSignatures:async()=>[{signature:"confirmed",slot:51}],
    async readRows(){
      controller.abort();
      return new Promise(()=>{});
    },
    validate(){assert.fail("Cancelled polling validated a reply");},
  });
  assert.equal(result,null);
});

test("uses direct RPC when the optional gateway rejects",async()=>{
  const seen=[];
  const result=await discoverReply({
    room,signal:AbortSignal.timeout(1000),
    readCached:async()=>{throw Error("Gateway returned 503");},
    readOfferSlot:async()=>50,
    readSignatures:async()=>[{signature:"reply-row",slot:51}],
    async readRows(signatures){return signatures.map(signature=>({__txSignature:signature,room,answer}));},
    async validate(signature){seen.push(signature);return accepted;},
  });
  assert.deepEqual(seen,[answer]);
  assert.equal(result,accepted);
});

test("retries the same confirmed answer after more than four temporary failures",async t=>{
  t.mock.timers.enable({apis:["Date","setTimeout"]});
  const controller=new AbortController();
  let attempts=0;
  const promise=discoverReply({
    room,signal:controller.signal,
    readCached:async()=>null,
    readOfferSlot:async()=>50,
    readSignatures:async({until})=>until?[]:[{signature:"reply-row",slot:51}],
    readRows:async()=>[{__txSignature:"reply-row",room,answer}],
    async validate(){
      if(++attempts<6)throw Error("Answer not readable yet");
      return accepted;
    },
  });
  try{
    for(let i=0;i<30&&attempts<6;i++){
      await new Promise(resolve=>setImmediate(resolve));
      t.mock.timers.tick(1800);
    }
    assert.equal(attempts,6);
    assert.equal(await promise,accepted);
  }finally{controller.abort();}
});

test("continues polling after a confirmed-row read stalls", {timeout:17000}, async()=>{
  let reads=0;
  const result=await discoverReply({
    room,signal:AbortSignal.timeout(16000),
    readCached:async()=>null,
    readOfferSlot:async()=>50,
    readSignatures:async({until})=>until?[]:[{signature:"reply-row",slot:51}],
    async readRows(){
      if(++reads===1)return new Promise(()=>{});
      return [{__txSignature:"reply-row",room,answer}];
    },
    validate:async()=>accepted,
  });
  assert.equal(reads,2);
  assert.equal(result,accepted);
});

test("arcade chain signal lookup requests maxSupportedTransactionVersion: 1",async()=>{
  const source=await readFile(new URL("../pages-preview/chain.js",import.meta.url),"utf8");
  assert.doesNotMatch(source,/maxSupportedTransactionVersion\s*:\s*0\b/);
  assert.match(source,/getTransaction\([^)]*maxSupportedTransactionVersion\s*:\s*1\b/);
});
