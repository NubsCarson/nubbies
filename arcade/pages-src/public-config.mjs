import {isIP} from "node:net";
import {cartridgeKeyPattern} from "../pages-preview/protocol.js";

export const assets={
  marioland:{image:"marioland-title",title:"Super Mario Land",extension:".gb"},
  pacman:{image:"pacman-cart-title",title:"Pac-Man",extension:".gb"},
  deluxe:{image:"deluxe-cart-title",title:"Mario Deluxe",extension:".gbc"},
};
export {cartridgeKeyPattern};
const reservedCartridgeIds=new Set(["marioland-rev1","pokemon-red","lsdj","personal"]);
const imageNamePattern=/^[a-z0-9][a-z0-9_-]{0,63}$/i;
const maxCartridgeBytes=8*1024*1024;
const alphabet="123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function publicUrl(value,protocol){
  const url=new URL(value);
  const host=url.hostname.replace(/^\[|\]$/g,"").toLowerCase().replace(/\.$/,"");
  if(url.protocol!==protocol||url.username||url.password||url.search||url.hash||
     isIP(host)||!host.includes(".")||/\.(localhost|local|invalid|test|example)$/.test(host)){
    throw Error("Use a public "+protocol+" endpoint without credentials, query text, or a fragment.");
  }
  return url;
}

function isBase58Bytes(value,length){
  if(typeof value!=="string"||value.length<length||value.length>length*2)return false;
  let number=0n;
  for(const character of value){
    const digit=alphabet.indexOf(character);
    if(digit===-1)return false;
    number=number*58n+BigInt(digit);
  }
  const zeroes=value.match(/^1*/)[0].length;
  return zeroes+(number===0n?0:Math.ceil(number.toString(16).length/2))===length;
}

function optionalImageFields(id,entry){
  let imageSignature;
  if(entry.imageSignature!==undefined){
    if(!isBase58Bytes(entry.imageSignature,64)){
      throw Error("Set a valid imageSignature for "+id+".");
    }
    imageSignature=entry.imageSignature;
  }
  let imageSha256;
  if(entry.imageSha256!==undefined){
    if(imageSignature===undefined){
      throw Error("Set imageSignature alongside imageSha256 for "+id+".");
    }
    if(typeof entry.imageSha256!=="string"||!/^[a-f\d]{64}$/.test(entry.imageSha256)){
      throw Error("Set a valid imageSha256 for "+id+".");
    }
    imageSha256=entry.imageSha256;
  }
  return {imageSignature,imageSha256};
}

export function publicConfig(input){
  if(input.test!==false)throw Error("Set test to false for public staging.");
  const rpc=publicUrl(input.rpc,"https:");
  const gateway=publicUrl(input.gateway,"https:");
  const fallbacks=input.gatewayFallbacks??[];
  if(!Array.isArray(fallbacks)||fallbacks.length>3)throw Error("Use up to three public IQ gateway fallbacks.");
  const gatewayFallbacks=[...new Set(fallbacks.map(url=>publicUrl(url,"https:").href))].filter(url=>url!==gateway.href);
  const holderLookup=input.holderLookup!==undefined?publicUrl(input.holderLookup,"https:").href.replace(/\/+$/,""):undefined;
  const socket=input.wsEndpoint?publicUrl(input.wsEndpoint,"wss:"):new URL(rpc);
  if(!input.wsEndpoint) {
    socket.protocol="wss:";
    if(rpc.port)socket.port=String(Number(rpc.port)+1);
  }
  const access=input.access??"holders";
  if(access!=="open"&&access!=="holders")throw Error("Set arcade access to open or holders.");
  if(access==="holders"&&(!isBase58Bytes(input.collection,32)||input.collection==="11111111111111111111111111111111")){
    throw Error("Set the verified Nubbies collection address.");
  }
  if(!Array.isArray(input.iceServers)||input.iceServers.some(server=>
    !server||Object.keys(server).some(key=>key!=="urls")||
    typeof server.urls!=="string"||!/^stuns?:[a-z0-9.-]+(?::[0-9]+)?$/i.test(server.urls)
  ))throw Error("List public STUN URLs. Private relay credentials require separate delivery.");
  const inputCartridges=input.cartridges;
  if(!inputCartridges||typeof inputCartridges!=="object"||Array.isArray(inputCartridges)){
    throw Error("Set the approved inscription, SHA-256, encoding, and size for marioland.");
  }
  const cartridges={};
  for(const [id,{extension}] of Object.entries(assets)){
    const entry=inputCartridges[id];
    if(!entry||typeof entry!=="object"||!isBase58Bytes(entry.signature,64)||!/^[a-f\d]{64}$/.test(entry.sha256)||
       !Number.isSafeInteger(entry.size)||entry.size<1||entry.size>maxCartridgeBytes||
       !["gzip","brotli"].includes(entry.compression)||typeof entry.filename!=="string"||
       !/^[a-z0-9][a-z0-9.-]*$/i.test(entry.filename)||entry.filename.includes("..")||!entry.filename.endsWith(extension)){
      throw Error("Set the approved inscription, SHA-256, encoding, and size for "+id+".");
    }
    const {imageSignature,imageSha256}=optionalImageFields(id,entry);
    const {filename,signature,sha256,size,compression}=entry;
    const sanitized={filename,signature,sha256,size,compression};
    if(imageSignature!==undefined)sanitized.imageSignature=imageSignature;
    if(imageSha256!==undefined)sanitized.imageSha256=imageSha256;
    cartridges[id]=sanitized;
  }
  for(const [id,entry] of Object.entries(inputCartridges)){
    if(Object.hasOwn(assets,id))continue;
    if(!cartridgeKeyPattern.test(id)||reservedCartridgeIds.has(id)||id.startsWith("personal-")){
      throw Error("Invalid cartridge key: "+id+".");
    }
    if(!entry||typeof entry!=="object"||Array.isArray(entry)||!isBase58Bytes(entry.signature,64)||!/^[a-f\d]{64}$/.test(entry.sha256)||
       !Number.isSafeInteger(entry.size)||entry.size<1||entry.size>maxCartridgeBytes||
       !["gzip","brotli"].includes(entry.compression)||typeof entry.filename!=="string"||
       !/^[a-z0-9][a-z0-9.-]*$/i.test(entry.filename)||entry.filename.includes("..")||!/\.(?:gb|gbc)$/i.test(entry.filename)){
      throw Error("Set the approved inscription, SHA-256, encoding, and size for "+id+".");
    }
    const mode=entry.mode===undefined?"solo":entry.mode;
    if(mode!=="solo"&&mode!=="link"&&mode!=="solo-and-link"){
      throw Error("Set mode to solo, link, or solo-and-link for "+id+".");
    }
    if(entry.saveMode!==undefined&&!["auto","sram","delta"].includes(entry.saveMode)){
      throw Error("Set saveMode to auto, sram, or delta for "+id+".");
    }
    let title;
    if(entry.title!==undefined){
      if(typeof entry.title!=="string"||/[\x00-\x1f\x7f]/.test(entry.title)){
        throw Error("Set a valid title for "+id+".");
      }
      title=entry.title.trim();
      if(title.length<1||title.length>48){
        throw Error("Set a valid title for "+id+".");
      }
    }
    let image;
    if(entry.image!==undefined){
      if(typeof entry.image!=="string"){
        throw Error("Set a valid image name for "+id+".");
      }
      const stem=entry.image.replace(/\.png$/i,"");
      if(!imageNamePattern.test(stem)){
        throw Error("Set a valid image name for "+id+".");
      }
      image=stem;
    }
    const {imageSignature,imageSha256}=optionalImageFields(id,entry);
    const sanitized={
      filename:entry.filename,
      signature:entry.signature,
      sha256:entry.sha256,
      size:entry.size,
      compression:entry.compression,
      mode,
    };
    if(entry.saveMode!==undefined)sanitized.saveMode=entry.saveMode;
    else if(mode!=="link")sanitized.saveMode="auto";
    if(title!==undefined)sanitized.title=title;
    if(image!==undefined)sanitized.image=image;
    if(imageSignature!==undefined)sanitized.imageSignature=imageSignature;
    if(imageSha256!==undefined)sanitized.imageSha256=imageSha256;
    cartridges[id]=sanitized;
  }
  return {rpc:rpc.href,wsEndpoint:socket.href,gateway:gateway.href,gatewayFallbacks,...(holderLookup!==undefined?{holderLookup}:{}),test:false,access,...(access==="holders"?{collection:input.collection}:{}),cartridges,iceServers:input.iceServers};
}
