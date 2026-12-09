import {cartridgeKeyPattern} from "./protocol.js";

export const BATTERY_CART_TYPES=new Set([0x03,0x06,0x09,0x0D,0x0F,0x10,0x13,0x1B,0x1E,0xFF]);
const RAM_SIZE_BYTES=Object.freeze({0x00:0,0x01:2048,0x02:8192,0x03:32768,0x04:131072,0x05:65536});

export const LEGACY_SAVE_SLOTS=Object.freeze({
  "marioland-rev1":Object.freeze({
    path:"binjgb-v1/49fbd2f61f953d5ef28cab73e357e524c3009ad19fcf30f6a9ee0ae273be41dc.delta-state.gz",
    kind:"delta",
    legacyGbSaves:false,
  }),
  "pokemon-red":Object.freeze({
    path:"pokemon-red.sav.gz",
    kind:"sram",
    legacyGbSaves:true,
  }),
  lsdj:Object.freeze({
    path:"lsdj-v940.sav.gz",
    kind:"sram",
    legacyGbSaves:true,
  }),
});

export function parseGbHeader(input){
  const bytes=input instanceof Uint8Array?input:new Uint8Array(input);
  if(bytes.byteLength<0x0150)throw Error("Cartridge image is too small for a Game Boy header.");
  let checksum=0;
  for(let i=0x0134;i<=0x014c;i++)checksum=(checksum-bytes[i]-1)&0xff;
  const checksumValid=checksum===bytes[0x014d];
  const cgbFlag=bytes[0x0143];
  const isCgb=cgbFlag===0x80||cgbFlag===0xc0;
  const titleEnd=isCgb?0x0143:0x0144;
  let rawTitle="";
  for(let i=0x0134;i<titleEnd;i++){
    const ch=bytes[i];
    if(ch===0x00)break;
    if(ch>=0x20&&ch<=0x7e)rawTitle+=String.fromCharCode(ch);
  }
  const title=rawTitle.trim();
  const cartType=bytes[0x0147];
  const ramSizeCode=bytes[0x0149];
  const hasBattery=BATTERY_CART_TYPES.has(cartType);
  const ramBytes=cartType===0x05||cartType===0x06?512:(RAM_SIZE_BYTES[ramSizeCode]??0);
  const hasBatterySram=hasBattery&&ramBytes>0;
  return {title,cartType,ramSizeCode,ramBytes,hasBattery,hasBatterySram,isCgb,checksum,checksumValid};
}

export function resolveSaveSlot(cartId,options={}){
  if(typeof cartId==="string"&&Object.hasOwn(LEGACY_SAVE_SLOTS,cartId)){
    return {...LEGACY_SAVE_SLOTS[cartId]};
  }
  if(typeof cartId!=="string"||!cartridgeKeyPattern.test(cartId)){
    throw Error("On-chain saves are not available for this cartridge.");
  }
  const {sha256,saveMode="auto",hasBattery=false,sramBytes=0}=options;
  if(typeof sha256!=="string"||!/^[a-f\d]{64}$/.test(sha256)){
    throw Error("Cartridge hash is missing for on-chain saves.");
  }
  if(saveMode!=="auto"&&saveMode!=="sram"&&saveMode!=="delta"){
    throw Error("Unsupported save mode.");
  }
  const useSram=saveMode==="sram"||(saveMode==="auto"&&Boolean(hasBattery)&&Number(sramBytes)>0);
  const sha12=sha256.slice(0,12);
  if(useSram){
    return {
      path:"sram-v1/"+cartId+"-"+sha12+".sav.gz",
      kind:"sram",
      legacyGbSaves:false,
    };
  }
  return {
    path:"binjgb-v1/"+cartId+"-"+sha12+".delta-state.gz",
    kind:"delta",
    legacyGbSaves:false,
  };
}

export function formatCartridgeTitle(id,entry,headerTitle){
  if(typeof entry?.title==="string"&&entry.title.trim())return entry.title.trim();
  if(typeof headerTitle==="string"&&headerTitle.trim())return headerTitle.trim();
  if(typeof id==="string"&&id.trim()){
    return id.split("-").filter(Boolean).map(word=>word[0].toUpperCase()+word.slice(1)).join(" ");
  }
  return "Cartridge";
}

export const MAX_CARTRIDGE_IMAGE_BYTES=262144;

export function sniffImageMime(input){
  const b=input instanceof Uint8Array?input:new Uint8Array(input);
  if(b.byteLength<12)return null;
  if(b[0]===0x89&&b[1]===0x50&&b[2]===0x4e&&b[3]===0x47&&b[4]===0x0d&&b[5]===0x0a&&b[6]===0x1a&&b[7]===0x0a){
    return "image/png";
  }
  if(b[0]===0x52&&b[1]===0x49&&b[2]===0x46&&b[3]===0x46&&b[8]===0x57&&b[9]===0x45&&b[10]===0x42&&b[11]===0x50){
    return "image/webp";
  }
  if(b[0]===0xff&&b[1]===0xd8&&b[2]===0xff){
    return "image/jpeg";
  }
  if(b[0]===0x47&&b[1]===0x49&&b[2]===0x46&&b[3]===0x38&&(b[4]===0x37||b[4]===0x39)&&b[5]===0x61){
    return "image/gif";
  }
  return null;
}

function bytesToBase64(bytes){
  let binary="";
  const chunk=0x8000;
  for(let i=0;i<bytes.byteLength;i+=chunk){
    binary+=String.fromCharCode(...bytes.subarray(i,i+chunk));
  }
  return btoa(binary);
}

export async function decodeCartridgeImage(input,expectedSha256){
  const bytes=input instanceof Uint8Array?input:new Uint8Array(input);
  if(bytes.byteLength<12||bytes.byteLength>MAX_CARTRIDGE_IMAGE_BYTES){
    throw Error("Cartridge artwork size is out of bounds.");
  }
  const mime=sniffImageMime(bytes);
  if(!mime){
    throw Error("Unsupported cartridge artwork format.");
  }
  if(expectedSha256!==undefined){
    if(typeof expectedSha256!=="string"||!/^[a-f\d]{64}$/.test(expectedSha256)){
      throw Error("Invalid cartridge artwork hash.");
    }
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
    if(hash!==expectedSha256){
      throw Error("Cartridge artwork hash failed verification.");
    }
  }
  return "data:"+mime+";base64,"+bytesToBase64(bytes);
}

export async function decodeCartridgeImagePayload(payload,expectedSha256){
  if(typeof payload!=="string"||!payload.trim()||payload.length>MAX_CARTRIDGE_IMAGE_BYTES*2){
    throw Error("Invalid cartridge artwork payload.");
  }
  let source=payload.trim();
  if(source.startsWith("{")){
    const parsed=JSON.parse(source);
    if(!parsed||typeof parsed!=="object"||typeof parsed.body!=="string"){
      throw Error("Cartridge artwork feed row has no image body.");
    }
    if(parsed.kind!==undefined&&parsed.kind!=="image"){
      throw Error("Cartridge artwork feed row is not an image.");
    }
    source=parsed.body.trim();
  }
  const dataUrlMatch=source.match(/^data:image\/(?:png|webp|jpeg|gif);base64,([A-Za-z0-9+/=\s]+)$/i);
  const rawBase64=dataUrlMatch?dataUrlMatch[1]:source;
  const cleaned=rawBase64.replace(/\s+/g,"");
  if(!cleaned||cleaned.length>Math.ceil(MAX_CARTRIDGE_IMAGE_BYTES/3)*4){
    throw Error("Invalid cartridge artwork base64 payload.");
  }
  const binary=atob(cleaned);
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return decodeCartridgeImage(bytes,expectedSha256);
}

const TRANSIENT_IMPORT_ERROR=/failed to fetch|dynamically imported module|importing a module script failed|load failed|networkerror|network error/i;
const loadedModules=new Map();
const inFlightModules=new Map();
let importRetrySeq=0;

function isRetryableImportError(error){
  if(!error||error instanceof SyntaxError)return false;
  const message=typeof error==="string"?error:(error.message||"");
  return TRANSIENT_IMPORT_ERROR.test(message);
}

function appendRetryQuery(urlString,retryId){
  try{
    const url=new URL(urlString);
    url.searchParams.set("retry",String(retryId));
    return url.href;
  }catch{
    return urlString+(urlString.includes("?")?"&":"?")+"retry="+retryId;
  }
}

export async function importModuleWithRetry(specifier,options={}){
  const {
    baseUrl=null,
    retries=3,
    baseDelayMs=150,
    importer=url=>import(url),
    sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),
    cache=loadedModules,
  }=options;
  const primaryUrl=baseUrl?new URL(specifier,baseUrl).href:specifier;
  if(cache&&cache.has(primaryUrl))return cache.get(primaryUrl);
  const useInFlight=cache===loadedModules;
  if(useInFlight&&inFlightModules.has(primaryUrl))return inFlightModules.get(primaryUrl);
  const task=(async()=>{
    let lastError;
    for(let attempt=0;attempt<=retries;attempt++){
      let targetUrl=primaryUrl;
      if(attempt>0){
        await sleep(baseDelayMs*(1<<(attempt-1)));
        targetUrl=appendRetryQuery(primaryUrl,++importRetrySeq);
      }
      try{
        const mod=await importer(targetUrl);
        if(cache)cache.set(primaryUrl,mod);
        return mod;
      }catch(error){
        lastError=error;
        if(attempt===retries||!isRetryableImportError(error))throw error;
      }
    }
    throw lastError;
  })();
  if(useInFlight){
    inFlightModules.set(primaryUrl,task);
    task.finally(()=>{
      if(inFlightModules.get(primaryUrl)===task)inFlightModules.delete(primaryUrl);
    }).catch(()=>{});
  }
  return task;
}

export async function fetchJsonWithRetry(loadResponse,options={}){
  const {
    retries=3,
    baseDelayMs=150,
    sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),
  }=options;
  let lastError;
  for(let attempt=0;attempt<=retries;attempt++){
    if(attempt>0)await sleep(baseDelayMs*(1<<(attempt-1)));
    try{
      const response=await loadResponse(attempt);
      if(!response||!response.ok){
        const status=response?.status??0;
        const err=Error("Could not load JSON ("+status+").");
        if(status!==0&&status!==408&&status!==429&&status<500){
          err.nonRetryable=true;
        }
        throw err;
      }
      return await response.json();
    }catch(error){
      lastError=error;
      if(error?.nonRetryable||attempt===retries)throw error;
    }
  }
  throw lastError;
}

export async function decodeCartridge(entry,text,brotliModule) {
  if(typeof text!=="string"||text.length>entry.size*2)throw Error("Invalid cartridge payload.");
  const binary=Uint8Array.from(atob(text),c=>c.charCodeAt(0));
  let bytes;
  if(entry.compression==="brotli"){
    const brotli=await importModuleWithRetry(new URL("./brotli/brotli_wasm.js",import.meta.url).href);
    for(let attempt=0;;attempt++){
      try{
        await brotli.default(brotliModule);
        break;
      }catch(error){
        if(attempt>=3||brotliModule!==undefined||!isRetryableImportError(error))throw error;
        await new Promise(resolve=>setTimeout(resolve,150*(1<<attempt)));
      }
    }
    const stream=new brotli.DecompressStream();
    try{
      const result=stream.decompress(binary,entry.size+1);
      try{
        if(result.code!==brotli.BrotliStreamResultCode.ResultSuccess)throw Error("Invalid compressed cartridge.");
        bytes=result.buf;
      }finally{result.free();}
    }finally{stream.free();}
  }else if(entry.compression==="gzip"){
    const stream=new Blob([binary]).stream().pipeThrough(new DecompressionStream("gzip"));
    const reader=stream.getReader();
    let written=0;
    bytes=new Uint8Array(entry.size);
    try{
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        if(written+value.byteLength>entry.size)throw Error("Cartridge exceeds its pinned size.");
        bytes.set(value,written);
        written+=value.byteLength;
      }
    }finally{
      await reader.cancel().catch(()=>{});
    }
    if(written!==entry.size)throw Error("Cartridge size failed verification.");
  }else{
    throw Error("Unsupported cartridge compression.");
  }
  if(bytes.byteLength!==entry.size)throw Error("Cartridge size failed verification.");
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
  if(hash!==entry.sha256)throw Error("Cartridge hash failed verification.");
  return bytes;
}
