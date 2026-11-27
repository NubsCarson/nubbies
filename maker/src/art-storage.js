const transactionId = /^[A-Za-z0-9_-]{43}$/;
const digest = /^[a-f0-9]{64}$/;
const fullCache = new Map();

async function matches(buffer, expected) {
 const hash=await crypto.subtle.digest('SHA-256',buffer);
 const hex=Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
 return hex===expected;
}
async function readBytes(response,expectedSize){
 const reader=response.body?.getReader();
 if(!reader)throw Error('Gateway returned no art data.');
 const bytes=new Uint8Array(expectedSize);
 let offset=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   if(offset+value.byteLength>expectedSize)throw Error('Gateway returned too much art data.');
   bytes.set(value,offset);
   offset+=value.byteLength;
  }
  if(offset!==expectedSize)throw Error('Gateway returned incomplete art data.');
  return bytes.buffer;
 }finally{
  await reader.cancel().catch(()=>{});
  reader.releaseLock();
 }
}
function pick(buffer,slice) {
 return slice ? buffer.slice(slice.start,slice.start+slice.length) : buffer;
}
function trustedGateway(address){
 const gateway=new URL(address);
 const loopback=(hostname)=>hostname==='127.0.0.1'||hostname==='localhost';
 if(gateway.protocol!=='https:'&&!(gateway.protocol==='http:'&&loopback(gateway.hostname)&&loopback(location.hostname))){
  throw Error('Arweave gateway must use HTTPS.');
 }
 return gateway;
}
function fetchArt(endpoint,signal,headers){
 const timeout=AbortSignal.timeout(15000);
 return fetch(endpoint,{signal:signal?AbortSignal.any([signal,timeout]):timeout,headers});
}
export async function readArweave(spec,name,slice,signal){
 const file=spec.art?.[name];
 if(!file||!transactionId.test(file.id??''))throw Error('Arweave art is awaiting publication.');
 if(!Number.isSafeInteger(file.bytes)||file.bytes<1||!digest.test(file.sha256))throw Error('Invalid art manifest.');
 if(slice&&(!Number.isSafeInteger(slice.start)||!Number.isSafeInteger(slice.length)||
   slice.start<0||slice.length<1||slice.start+slice.length>file.bytes||!digest.test(slice.sha256))){
  throw Error('Invalid art slice.');
 }
 signal?.throwIfAborted();
 const cacheKey=file.id+':'+file.bytes+':'+file.sha256;
 if(fullCache.has(cacheKey)){
  const full=fullCache.get(cacheKey);fullCache.delete(cacheKey);fullCache.set(cacheKey,full);
  const result=pick(full,slice);
  if(slice&&!(await matches(result,slice.sha256)))throw Error('Art slice failed verification.');
  return result;
 }
 let previous;
 for(const address of spec.gateways??[]){
  try{
   const endpoint=new URL(file.id,trustedGateway(address));
   const headers=slice?{Range:'bytes='+slice.start+'-'+(slice.start+slice.length-1)}:undefined;
   // A gateway may reject the Range header. Retry once as a full-pack read.
   let response;
   try{response=await fetchArt(endpoint,signal,headers);}catch(error){
    signal?.throwIfAborted();
    if(!slice)throw error;
    response=await fetchArt(endpoint,signal);
   }
   if(slice&&[400,405,416,501].includes(response.status)){
    await response.body?.cancel();
    response=await fetchArt(endpoint,signal);
   }
   if(response.status!==200&&!(slice&&response.status===206)){
    await response.body?.cancel();
    throw Error('Gateway returned '+response.status+'.');
   }
   const bytes=await readBytes(response,response.status===206?slice.length:file.bytes);
   signal?.throwIfAborted();
   if(response.status===206){
    const expected='bytes '+slice.start+'-'+(slice.start+slice.length-1)+'/'+file.bytes;
    const received=response.headers.get('content-range');
    if((received&&received!==expected)||!(await matches(bytes,slice.sha256))){
     throw Error('Art range failed verification.');
    }
    return bytes;
   }
   if(!(await matches(bytes,file.sha256)))throw Error('Art pack failed verification.');
   const result=pick(bytes,slice);
   if(slice&&!(await matches(result,slice.sha256)))throw Error('Art slice failed verification.');
   if(fullCache.size>=6)fullCache.delete(fullCache.keys().next().value);
   fullCache.set(cacheKey,bytes);
   return result;
  }catch(error){signal?.throwIfAborted();previous=error;}
 }
 throw Error('Could not verify '+name+' from Arweave. '+(previous?.message??'Gateway unavailable.'));
}
