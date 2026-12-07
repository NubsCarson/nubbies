export const coreProgramId="CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
export const replyRoot="nubbies-arcade-pages";
export const replyTable="match-responses";
export const signaturePattern=/^[1-9A-HJ-NP-Za-km-z]{80,90}$/;
export const defaultLinkGames=Object.freeze(["pacman","deluxe"]);
export const cartridgeKeyPattern=/^[a-z0-9][a-z0-9-]{0,31}$/;

export function isConfiguredLinkGame(game,cartridges){
  if(typeof game!=="string"||!cartridgeKeyPattern.test(game))return false;
  if(!cartridges||typeof cartridges!=="object"||!Object.hasOwn(cartridges,game))return false;
  const entry=cartridges[game];
  if(!entry||typeof entry!=="object")return false;
  if(defaultLinkGames.includes(game))return true;
  return entry.mode==="link"||entry.mode==="solo-and-link";
}

export function isValidSignalMessage(message,kind,config,now=Date.now()){
  if(!message||typeof message!=="object")return false;
  if((kind!=="offer"&&kind!=="answer")||message.kind!==kind)return false;
  if(message.description?.type!==kind)return false;
  if(typeof message.description.sdp!=="string"||message.description.sdp.length>65536)return false;
  const cartridges=config&&typeof config==="object"&&config.cartridges&&typeof config.cartridges==="object"&&!config.signature
    ?config.cartridges:config;
  if(!isConfiguredLinkGame(message.game,cartridges))return false;
  if(!Number.isSafeInteger(message.expires)||now>message.expires||message.expires>now+30*60*1000)return false;
  return true;
}
