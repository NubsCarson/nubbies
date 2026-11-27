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
