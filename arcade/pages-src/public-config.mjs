import {isIP} from "node:net";

export const assets={
  marioland:{image:"marioland-title",title:"Super Mario Land",extension:".gb"},
  pacman:{image:"pacman-cart-title",title:"Pac-Man",extension:".gb"},
  deluxe:{image:"deluxe-cart-title",title:"Mario Deluxe",extension:".gbc"},
};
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

export function publicConfig(input){
  if(input.test!==false)throw Error("Set test to false for public staging.");
  const rpc=publicUrl(input.rpc,"https:");
  const gateway=publicUrl(input.gateway,"https:");
  const fallbacks=input.gatewayFallbacks??[];
  if(!Array.isArray(fallbacks)||fallbacks.length>3)throw Error("Use up to three public IQ gateway fallbacks.");
  const gatewayFallbacks=[...new Set(fallbacks.map(url=>publicUrl(url,"https:").href))].filter(url=>url!==gateway.href);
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
  const cartridges={};
  for(const [id,{extension}] of Object.entries(assets)){
    const entry=input.cartridges?.[id];
    if(!entry||!isBase58Bytes(entry.signature,64)||!/^[a-f\d]{64}$/.test(entry.sha256)||
       !Number.isSafeInteger(entry.size)||entry.size<1||entry.size>2*1024*1024||
       !["gzip","brotli"].includes(entry.compression)||typeof entry.filename!=="string"||
       !/^[a-z0-9][a-z0-9.-]*$/i.test(entry.filename)||!entry.filename.endsWith(extension)){
      throw Error("Set the approved inscription, SHA-256, encoding, and size for "+id+".");
    }
    const {filename,signature,sha256,size,compression}=entry;
    cartridges[id]={filename,signature,sha256,size,compression};
  }
  return {rpc:rpc.href,wsEndpoint:socket.href,gateway:gateway.href,gatewayFallbacks,test:false,access,...(access==="holders"?{collection:input.collection}:{}),cartridges,iceServers:input.iceServers};
}
