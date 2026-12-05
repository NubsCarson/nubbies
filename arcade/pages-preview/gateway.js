let endpoints=[];
export {endpoints as gatewayEndpoints};

export function gatewayUrl(value){
  const url=URL.canParse(value)?new URL(value):null;
  if(!url||url.protocol!=="https:"||url.username||url.password||url.search||url.hash){
    throw Error("Use an HTTPS IQ gateway URL without credentials or query text.");
  }
  return url.href.replace(/\/+$/,"");
}

export function configureGateways(urls){
  endpoints=urls;
}

export async function notifyTableRow(table,txSignature){
  await Promise.allSettled(endpoints.map(async endpoint=>{
    const response=await fetch(`${endpoint}/table/${table}/notify`,{
      method:"POST",
      headers:{"content-type":"application/json"},
      body:JSON.stringify({txSignature}),
      signal:AbortSignal.timeout(2500),
    });
    await response.body?.cancel();
  }));
}

export async function readFromGateway(path,select,signal){
  for(const endpoint of endpoints){
    if(signal?.aborted)return null;
    try {
      const timeout=AbortSignal.timeout(2500);
      const response=await fetch(endpoint+path,{signal:signal?AbortSignal.any([signal,timeout]):timeout});
      if(!response.ok)continue;
      const value=await select(await response.json());
      if(value!==null&&value!==undefined)return value;
    }catch{
      // A failed gateway should not keep a player from reaching the chain.
    }
  }
  return null;
}

export async function readBinaryFromGateway(path,select,signal,maxBytes=262144){
  for(const endpoint of endpoints){
    if(signal?.aborted)return null;
    try {
      const timeout=AbortSignal.timeout(4000);
      const response=await fetch(endpoint+path,{signal:signal?AbortSignal.any([signal,timeout]):timeout});
      if(!response.ok)continue;
      const contentLength=Number(response.headers.get("content-length")||0);
      if(Number.isFinite(contentLength)&&contentLength>maxBytes){
        await response.body?.cancel();
        continue;
      }
      let bytes;
      if(response.body&&typeof response.body.getReader==="function"){
        const reader=response.body.getReader();
        const chunks=[];
        let total=0;
        let overflow=false;
        try{
          for(;;){
            const {done,value}=await reader.read();
            if(done)break;
            total+=value.byteLength;
            if(total>maxBytes){
              overflow=true;
              await reader.cancel().catch(()=>{});
              break;
            }
            chunks.push(value);
          }
        }finally{
          reader.releaseLock();
        }
        if(overflow)continue;
        bytes=new Uint8Array(total);
        let offset=0;
        for(const chunk of chunks){
          bytes.set(chunk,offset);
          offset+=chunk.byteLength;
        }
      }else{
        bytes=new Uint8Array(await response.arrayBuffer());
        if(bytes.byteLength>maxBytes)continue;
      }
      const value=await select(bytes,response.headers.get("content-type")||"");
      if(value!==null&&value!==undefined)return value;
    }catch{
      // Try next gateway endpoint cleanly.
    }
  }
  return null;
}
