import {Connection,PublicKey,iq,normalizeSignatureBytes,readSignalFilename} from "./chain-sdk.js";
import {notifyTableRow,readBinaryFromGateway,readFromGateway} from "./gateway.js";
import {configureNetwork} from "./connection-settings.js";
import {MAX_CARTRIDGE_IMAGE_BYTES,decodeCartridge,decodeCartridgeImage,decodeCartridgeImagePayload,fetchJsonWithRetry} from "./cartridge.js";
import {coreProgramId,isValidSignalMessage,replyRoot,replyTable,signaturePattern} from "./protocol.js";
import {discoverReply} from "./replies.js";

export const config=await fetchJsonWithRetry(()=>fetch(new URL("./config.json",import.meta.url),{cache:"no-cache"}));
const rpcUrl=new URL(config.rpc);
const local=rpcUrl.hostname==="127.0.0.1"&&location.hostname==="127.0.0.1";
if(!local&&(rpcUrl.protocol!=="https:"||new URL(config.gateway).protocol!=="https:")) {
  throw Error("The arcade requires secure Solana and IQ endpoints.");
}
const mainnetGenesis="5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
function createReadConnection(rpc){
  return new Connection(rpc,{
    commitment:"confirmed",
    fetch(input,options){
      const deadline=AbortSignal.timeout(12000);
      return fetch(input,{...options,signal:options?.signal?AbortSignal.any([options.signal,deadline]):deadline});
    },
  });
}
const defaultReads=createReadConnection(config.rpc);
let connection, readConnection;
configureNetwork(config,{
  applyRpc(rpc){
    connection=new Connection(rpc,{commitment:"confirmed",wsEndpoint:rpc===config.rpc?config.wsEndpoint:undefined});
    readConnection=rpc===config.rpc?defaultReads:createReadConnection(rpc);
    iq.setRpcUrl(rpc);
  },
  async checkRpc(rpc){
    const [actual,expected]=await Promise.all([
      createReadConnection(rpc).getGenesisHash(),
      local?defaultReads.getGenesisHash():mainnetGenesis,
    ]).catch(()=>{
      throw Error("Couldn’t reach that RPC from this browser. Check the URL and browser access.");
    });
    if(actual!==expected)throw Error("That RPC is on a different Solana network.");
  },
});
const nftProgram=new PublicKey(coreProgramId);
const encoder=new TextEncoder();
const decoder=new TextDecoder();

async function readInscription(signature) {
  if(!signaturePattern.test(signature))throw Error("Invalid inscription signature.");
  const {data}=await iq.reader.readCodeIn(signature,local?"heavy":undefined);
  if(typeof data!=="string")throw Error("The inscription is empty.");
  return data;
}

export async function readCartridge(id) {
  const entry=config.cartridges[id];
  if(!entry||!signaturePattern.test(entry.signature)||!Number.isSafeInteger(entry.size)||entry.size<1||entry.size>8*1024*1024) {
    throw Error("No valid cartridge inscription configured.");
  }
  const cached=await readFromGateway("/data/"+entry.signature,record=>decodeCartridge(entry,record?.data));
  return new File([cached??await decodeCartridge(entry,await readInscription(entry.signature))],entry.filename);
}

const cartridgeImageCache=new Map();
const cartridgeImageInFlight=new Map();

export async function readCartridgeImage(id,signal) {
  const entry=config.cartridges?.[id];
  if(!entry||typeof entry.imageSignature!=="string"||!signaturePattern.test(entry.imageSignature)) {
    return null;
  }
  const cacheKey=id+":"+entry.imageSignature+":"+(entry.imageSha256||"");
  if(cartridgeImageCache.has(cacheKey))return cartridgeImageCache.get(cacheKey);
  if(cartridgeImageInFlight.has(cacheKey))return cartridgeImageInFlight.get(cacheKey);
  const promise=(async()=>{
    const sig=entry.imageSignature;
    const expectedSha=entry.imageSha256;
    const fromImg=await readBinaryFromGateway(
      "/img/"+sig,
      bytes=>decodeCartridgeImage(bytes,expectedSha),
      signal,
      MAX_CARTRIDGE_IMAGE_BYTES,
    );
    if(fromImg){
      cartridgeImageCache.set(cacheKey,fromImg);
      return fromImg;
    }
    const fromData=await readFromGateway(
      "/data/"+sig,
      record=>decodeCartridgeImagePayload(record?.data,expectedSha),
      signal,
    );
    if(fromData){
      cartridgeImageCache.set(cacheKey,fromData);
      return fromData;
    }
    try{
      const raw=await readInscription(sig);
      const decoded=await decodeCartridgeImagePayload(raw,expectedSha);
      cartridgeImageCache.set(cacheKey,decoded);
      return decoded;
    }catch{
      return null;
    }
  })().finally(()=>{
    if(cartridgeImageInFlight.get(cacheKey)===promise)cartridgeImageInFlight.delete(cacheKey);
  });
  cartridgeImageInFlight.set(cacheKey,promise);
  return promise;
}

function matchesHolder(account,wallet) {
  if(!account?.owner.equals(nftProgram)||account.data.length<66)return false;
  const bytes=account.data;
  return bytes[0]===1&&bytes[33]===2&&new PublicKey(bytes.subarray(1,33)).equals(wallet)&&
    new PublicKey(bytes.subarray(34,66)).toBase58()===config.collection;
}

function holderCacheKey(wallet) {
  return `nubbies.holder-asset:${config.collection}:${wallet.toBase58()}`;
}
function readCachedHolder(wallet) {
  try {
    const value=localStorage.getItem(holderCacheKey(wallet));
    return value&&value.trim()?value.trim():null;
  } catch {
    return null;
  }
}
function writeCachedHolder(wallet,assetKey) {
  try { localStorage.setItem(holderCacheKey(wallet),assetKey); } catch {}
}
function clearCachedHolder(wallet) {
  try { localStorage.removeItem(holderCacheKey(wallet)); } catch {}
}

async function checkAccess(wallet,asset) {
  if(config.access==="open")return;
  if(asset) {
    let key;
    try { key=new PublicKey(asset); }
    catch { throw Error("Enter the NFT asset address from the item in your wallet."); }
    const account=await readConnection.getAccountInfo(key,{commitment:"confirmed",dataSlice:{offset:0,length:66}});
    if(!matchesHolder(account,wallet))throw Error("This wallet does not own that Nubbie.");
    return key.toBase58();
  }
  const cached=readCachedHolder(wallet);
  if(cached) {
    let cachedKey=null;
    try { cachedKey=new PublicKey(cached); }
    catch { clearCachedHolder(wallet); }
    if(cachedKey) {
      try {
        const account=await readConnection.getAccountInfo(cachedKey,{commitment:"confirmed",dataSlice:{offset:0,length:66}});
        if(matchesHolder(account,wallet))return cachedKey.toBase58();
        clearCachedHolder(wallet);
      } catch {}
    }
  }
  let entries=null;
  try {
    entries=await readConnection.getProgramAccounts(nftProgram,{
      commitment:"confirmed",dataSlice:{offset:0,length:66},
      filters:[{memcmp:{offset:1,bytes:wallet.toBase58()}},{memcmp:{offset:34,bytes:config.collection}}]
    });
  } catch {}
  if(entries) {
    const owned=entries.find(entry=>matchesHolder(entry.account,wallet));
    if(!owned)throw Error("No Nubbies NFT found in this wallet.");
    const verified=owned.pubkey.toBase58();
    writeCachedHolder(wallet,verified);
    return verified;
  }
  if(!local) {
    const endpoints=[...new Set([config.holderLookup,"https://nft.iqlabs.dev"]
      .filter(url=>typeof url==="string"&&url.trim())
      .map(url=>url.trim().replace(/\/+$/,"")))];
    for(const base of endpoints) {
      let candidateKeys;
      try {
        const response=await fetch(`${base}/owner/${wallet.toBase58()}`,{
          headers:{Accept:"application/json"},
          signal:AbortSignal.timeout(7000),
        });
        if(!response.ok)continue;
        const json=await response.json();
        const raw=Array.isArray(json?.assets)
          ?json.assets
          :Array.isArray(json?.items)
            ?json.items.filter(item=>item&&(!item.slug||item.slug==="nubbies")&&typeof item.asset==="string").map(item=>item.asset)
            :null;
        if(!raw)continue;
        const seen=new Set();
        candidateKeys=[];
        for(const value of raw) {
          if(typeof value!=="string")continue;
          try {
            const key=new PublicKey(value);
            const b58=key.toBase58();
            if(!seen.has(b58)) {
              seen.add(b58);
              candidateKeys.push(key);
            }
          } catch {}
        }
      } catch {
        continue;
      }
      if(!candidateKeys.length)throw Error("No Nubbies NFT found in this wallet.");
      let accounts;
      try {
        accounts=await readConnection.getMultipleAccountsInfo(candidateKeys.slice(0,100),{
          commitment:"confirmed",dataSlice:{offset:0,length:66}
        });
      } catch {
        continue;
      }
      for(let i=0;i<accounts.length;i++) {
        if(matchesHolder(accounts[i],wallet)) {
          const verified=candidateKeys[i].toBase58();
          writeCachedHolder(wallet,verified);
          return verified;
        }
      }
      throw Error("No Nubbies NFT found in this wallet.");
    }
  }
  const err=Error("Could not auto-detect your Nubbies NFT right now. Try again or enter your asset address manually.");
  err.code="HOLDER_LOOKUP_UNAVAILABLE";
  throw err;
}

export {connection};

export async function connectWallet() {
  const wallet=window.phantom?.solana??window.solflare??window.solana;
  if(!wallet?.connect||!wallet.signTransaction||!wallet.signAllTransactions)throw Error("Open the arcade in a browser with a Solana wallet.");
  const connected=await wallet.connect();
  const key=connected?.publicKey??wallet.publicKey;
  if(!key)throw Error("Select an account in your Solana wallet.");
  const signer={
    publicKey:new PublicKey(key.toString()),
    signTransaction:wallet.signTransaction.bind(wallet),
    signAllTransactions:wallet.signAllTransactions.bind(wallet),
    signMessage:typeof wallet.signMessage==="function"?async message=>normalizeSignatureBytes(await wallet.signMessage(message,"utf8")):undefined,
  };
  return signer;
}

export async function connectPlayer(asset) {
  const signer=await connectWallet();
  signer.nubbie=await checkAccess(signer.publicKey,asset);
  return signer;
}

export function randomSecret(){
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,"0")).join("");
}
function roomKey(secret) {
  if(!/^[a-f\d]{64}$/.test(secret))throw Error("This invite is missing its room key.");
  return crypto.subtle.importKey("raw",Uint8Array.from(secret.match(/../g),n=>parseInt(n,16)),"AES-GCM",false,["encrypt","decrypt"]);
}
const encode=bytes=>btoa(String.fromCharCode(...bytes));
const decode=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0));

async function hashText(text) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(text))),
    byte=>byte.toString(16).padStart(2,"0")).join("");
}

export async function writeSignal(signer,secret,message) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv},await roomKey(secret),encoder.encode(JSON.stringify({...message,nubbie:signer.nubbie}))));
  const payload=JSON.stringify({iv:encode(iv),ciphertext:encode(ciphertext)});
  // The signed Code In instruction commits to the encrypted bytes in its filename.
  const filename="arcade-link-"+await hashText(payload)+".json";
  return iq.writer.codeIn({connection,signer},payload,filename,0,"json",undefined,"medium");
}

export async function readSignal(signature,secret,kind) {
  if(!signaturePattern.test(signature))throw Error("Invalid connection record.");
  const item=await readConnection.getTransaction(signature,{commitment:"confirmed",maxSupportedTransactionVersion:1});
  if(!item?.meta||item.meta.err) throw Error("This connection record is not confirmed yet.");
  const author=item.transaction.message.getAccountKeys().get(0);
  if(!author||!item.transaction.message.isAccountSigner(0))throw Error("The record has no verified wallet signature.");
  const filename=readSignalFilename(item);
  const cached=filename?await readFromGateway("/data/"+signature,async record=>{
    if(record?.signature!==signature||typeof record.data!=="string"||record.data.length>128*1024)return null;
    return filename==="arcade-link-"+await hashText(record.data)+".json"?record.data:null;
  }):null;
  const payload=cached??(await iq.reader.readUserInventoryCodeInFromTx(item,local?"heavy":undefined)).data;
  if(typeof payload!=="string")throw Error("The inscription is empty.");
  const {iv,ciphertext}=JSON.parse(payload);
  const clear=await crypto.subtle.decrypt({name:"AES-GCM",iv:decode(iv)},await roomKey(secret),decode(ciphertext))
    .catch(()=>{throw Error("This connection record belongs to another room.");});
  const message=JSON.parse(decoder.decode(clear));
  if(!isValidSignalMessage(message,kind,config)) throw Error("Invalid or expired connection record.");
  await checkAccess(author,message.nubbie);
  return {author:author.toBase58(),message};
}


const rootSeed=iq.utils.toSeedBytes(replyRoot);
const tableSeed=iq.utils.toSeedBytes(replyTable);
const table=iq.contract.getTablePda(iq.contract.getDbRootPda(rootSeed),tableSeed);
const replyPath="/table/"+table.toBase58();

export async function announceAnswer(signer,secret,offer,signature) {
  const room=await hashText(secret+":"+offer);
  const row=JSON.stringify({id:crypto.randomUUID(),room,answer:signature});
  const replySignature=await iq.writer.writeRow(connection,signer,rootSeed,tableSeed,row);
  void notifyTableRow(table.toBase58(),replySignature);
}

export async function findAnswer(secret,offer,validate,signal){
  const room=await hashText(secret+":"+offer);
  return discoverReply({
    room,validate,signal,
    // Use a head-page limit the hosted notification route refreshes.
    readCached:()=>readFromGateway(replyPath+"/rows?limit=50",record=>
      Array.isArray(record)?record:Array.isArray(record?.rows)?record.rows:null,signal),
    readOfferSlot:async()=>{
      const {value:[status]}=await readConnection.getSignatureStatuses([offer],{searchTransactionHistory:true});
      return status?.slot;
    },
    readSignatures:options=>readConnection.getSignaturesForAddress(table,options,"confirmed"),
    readRows:async signatures=>{
      const wanted=new Set(signatures);
      const cached=new Map();
      await readFromGateway(replyPath+"/slice?sigs="+signatures.join(","),record=>{
        if(!Array.isArray(record?.rows))return null;
        for(const row of record.rows){
          if(wanted.has(row?.__txSignature))cached.set(row.__txSignature,row);
        }
        return cached.size===wanted.size?true:null;
      },signal);
      const missing=signatures.filter(signature=>!cached.has(signature));
      if(!missing.length)return [...cached.values()];
      signal.throwIfAborted();
      const rows=await iq.reader.readTableRows(table,{signatures:missing,speed:local?"heavy":"medium"});
      return [...cached.values(),...rows];
    },
  });
}
