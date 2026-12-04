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

export async function decodeCartridge(entry,text,brotliModule) {
  if(typeof text!=="string"||text.length>entry.size*2)throw Error("Invalid cartridge payload.");
  const binary=Uint8Array.from(atob(text),c=>c.charCodeAt(0));
  let bytes;
  if(entry.compression==="brotli"){
    const brotli=await import("./brotli/brotli_wasm.js");
    await brotli.default(brotliModule);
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
