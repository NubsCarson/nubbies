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
