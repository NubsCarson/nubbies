import {config,connectPlayer,randomSecret,readCartridge,readCartridgeImage,readSignal,writeSignal,announceAnswer,findAnswer} from "./chain.js";
import {openMultiplayerMode} from "./multiplayer-mode.js";
import {openMatchAudio} from "./match-audio.js";
import {bindArcadeControls} from "./controls.js";
import {defaultLinkGames,isConfiguredLinkGame} from "./protocol.js";
import {formatCartridgeTitle,parseGbHeader} from "./cartridge.js";
import {MAX_CHANNEL_MESSAGE_CHARS,createMatchSramController,hasMeaningfulSram} from "./sram-store.js";
import {getDefaultWalletRegistry,renderWalletIconElement} from "./wallet-picker.js";

window.readArcadeCart=readCartridge;
window.readArcadeImage=readCartridgeImage;
window.arcadeConfig=config;
window.renderConfiguredCarts?.(config);
window.dispatchEvent(new CustomEvent("arcadeconfig",{detail:config}));
const byId=(id)=>document.getElementById(id);
const dialog=byId("link-dialog");
const holderManual=byId("holder-manual");
const holderAsset=byId("holder-asset");
const soloButton=byId("play-solo");
const matchGuide=byId("match-guide");
const sramNote=byId("link-sram-note");
const linkTip=byId("link-tip");
const walletNameEl=byId("link-wallet-name");
const switchWalletBtn=byId("switch-wallet");
const walletPickerEl=byId("wallet-picker");
const walletListEl=byId("wallet-list");
const walletRegistry=getDefaultWalletRegistry();
let selectedWalletId=null;
let walletPickerOpen=false;
let walletBusy=false;
const autoLinkGames=new Set([...defaultLinkGames,"tetris-dx"]);
const matchGuides={
  "mortal-kombat":"Press Start on both title screens. If the title returns after linking, press Start again. Follow the prompts to choose fighters.",
  "tetris-dx":"Choose VS, set your levels, then press Start on both screens.",
  "perfect-dark":"Choose a language, then scroll to Multiplayer. The first player to press Start chooses the game and map.",
  "pokemon-silver-kr":"Save inside the game to keep your progress, including completed trades."
};
function resetHolderManual(){
  if(holderManual){
    holderManual.hidden=true;
    holderManual.open=false;
  }
  if(holderAsset)holderAsset.value="";
}
resetHolderManual();
if(config.access==="holders"){
  const accessNote=document.querySelector(".cart-access-note");
  if(accessNote)accessNote.hidden=false;
  for(const link of document.querySelectorAll(".cart[data-link-game]")){
    const badge=link.querySelector(".cart-id");
    if(badge&&!badge.classList.contains("solo-and-link")){
      badge.textContent="2P · HOLDERS";
      const label=link.getAttribute("aria-label")||"";
      if(label&&!label.includes("Nubbies holders")){
        link.setAttribute("aria-label",label+", Nubbies holders");
      }
    }
  }
}
const output=byId("link-status");
const hash=new URLSearchParams(location.hash.slice(1));
const defaultTitles={pacman:"Pac-Man",deluxe:"Super Mario Bros. Deluxe"};
function gameTitle(id){
  if(Object.hasOwn(defaultTitles,id))return defaultTitles[id];
  return formatCartridgeTitle(id,config.cartridges?.[id]);
}
function updateLinkNotes(id,hasBatterySram){
  const isCustomLink=Boolean(id)&&!defaultLinkGames.includes(id);
  const showSram=Boolean(isCustomLink&&hasBatterySram);
  if(sramNote){
    sramNote.textContent=showSram
      ?"Your browser battery save loads automatically and saves back when the match ends. Use Save Center in solo mode to back up or restore your save on Solana."
      :"";
    sramNote.hidden=!showSram;
  }
  if(linkTip){
    linkTip.textContent=isCustomLink?"Confirm link menus one player at a time.":"";
    linkTip.hidden=!isCustomLink;
  }
}
let game;
let peer;
let data;
let worker;
let role;
let timer;
let audio;
let attempt;
let remoteVideo;
let matchSram;
let workerPaused=false;
let pendingSramExport=null;
let hostFlushInFlight=null;
let guestFlushWaiter=null;
let leavingMatch=false;
const volumeDial=byId("volume-dial");
volumeDial.addEventListener("arcadevolume",({detail})=>{
  if(remoteVideo) remoteVideo.volume=detail;
});
const viewA = () => document.querySelector("#lcd");

async function sha256Hex(buffer){
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",buffer));
  return Array.from(digest,byte=>byte.toString(16).padStart(2,"0")).join("");
}
function sendToPeer(payload){
  if(data?.readyState!=="open")return false;
  try{
    data.send(payload);
    return true;
  }catch{
    return false;
  }
}
async function waitChannelDrain(channel,maxWaitMs){
  if(!channel||channel.readyState!=="open"||maxWaitMs<=0)return;
  const deadline=Date.now()+maxWaitMs;
  while(channel.readyState==="open"&&channel.bufferedAmount>0&&Date.now()<deadline){
    await new Promise(resolve=>setTimeout(resolve,15));
  }
  const remaining=deadline-Date.now();
  if(channel.readyState==="open"&&remaining>0){
    await new Promise(resolve=>setTimeout(resolve,remaining));
  }
}
function requestWorkerSram(targetWorker,timeoutMs=500){
  if(!targetWorker)return Promise.resolve(null);
  return new Promise(resolve=>{
    let settled=false;
    const done=(value)=>{
      if(settled)return;
      settled=true;
      clearTimeout(timeoutId);
      if(pendingSramExport?.resolve===done)pendingSramExport=null;
      resolve(value);
    };
    const timeoutId=setTimeout(()=>done(null),timeoutMs);
    pendingSramExport={worker:targetWorker,resolve:done};
    try{
      targetWorker.postMessage({type:"exportSram"});
    }catch{
      done(null);
    }
  });
}
async function flushHostSram({sendToPeer:deliverToPeer=true,flushWaitMs=0,freezeWorker=false}={}){
  if(role!=="host"||!matchSram)return {p1Saved:false,p2Sent:false};
  if(freezeWorker)workerPaused=true;
  const activeWorker=worker;
  const activeSram=matchSram;
  const activeChannel=data;
  const previous=hostFlushInFlight;
  const run=(async()=>{
    if(previous)await previous.catch(()=>{});
    if(matchSram!==activeSram)return {p1Saved:false,p2Sent:false};
    const exported=activeWorker&&worker===activeWorker?await requestWorkerSram(activeWorker,500):null;
    if(matchSram!==activeSram)return {p1Saved:false,p2Sent:false};
    const result=exported
      ?await activeSram.handleWorkerSram(exported,{force:true,sendToPeer:deliverToPeer})
      :await activeSram.flushCached({force:true,sendToPeer:deliverToPeer});
    if(deliverToPeer&&flushWaitMs>0&&activeChannel&&data===activeChannel&&activeChannel.readyState==="open"){
      await waitChannelDrain(activeChannel,flushWaitMs);
    }
    return result;
  })();
  hostFlushInFlight=run.finally(()=>{
    if(hostFlushInFlight===run)hostFlushInFlight=null;
  });
  return run;
}
function requestHostSramFlush(timeoutMs=600){
  if(role!=="guest"||!matchSram||data?.readyState!=="open")return Promise.resolve(false);
  return new Promise(resolve=>{
    let settled=false;
    const done=(ok)=>{
      if(settled)return;
      settled=true;
      clearTimeout(timeoutId);
      if(guestFlushWaiter?.resolve===done)guestFlushWaiter=null;
      resolve(ok);
    };
    const timeoutId=setTimeout(()=>done(false),timeoutMs);
    guestFlushWaiter={resolve:done};
    if(!sendToPeer(JSON.stringify({type:"flushSram"}))){
      done(false);
    }
  });
}
function handlePeerDrop(targetChannel,targetPeer,message){
  if(role==="host"&&matchSram&&worker){
    void flushHostSram({sendToPeer:false,flushWaitMs:0,freezeWorker:true})
      .catch(()=>{})
      .finally(()=>{
        const sameChannel=!targetChannel||data===targetChannel;
        const samePeer=!targetPeer||peer===targetPeer;
        if(sameChannel&&samePeer)failLink(message);
      });
  }else{
    failLink(message);
  }
}

function syncWalletUI({resetPicker=false}={}) {
  if(!walletNameEl||!walletPickerEl||!walletListEl||!switchWalletBtn)return [];
  const wallets=walletRegistry.listWallets();
  if(!selectedWalletId||!wallets.some(w=>w.id===selectedWalletId)) {
    const remembered=walletRegistry.getRememberedId();
    if(remembered&&wallets.some(w=>w.id===remembered)) {
      selectedWalletId=remembered;
    } else if(wallets.length===1) {
      selectedWalletId=wallets[0].id;
    } else {
      selectedWalletId=null;
    }
  }
  const active=wallets.find(w=>w.id===selectedWalletId)??null;
  if(wallets.length===0) {
    walletPickerOpen=true;
  } else if(wallets.length>1&&!active) {
    walletPickerOpen=true;
  } else if(resetPicker) {
    walletPickerOpen=false;
  }
  if(active) {
    const label=document.createElement("span");
    label.className="wallet-selected-label";
    label.textContent=active.name;
    walletNameEl.replaceChildren(renderWalletIconElement(document,active),label);
  } else if(wallets.length>1) {
    walletNameEl.textContent="Choose a wallet";
  } else {
    walletNameEl.textContent="No Solana wallet found";
  }
  if(wallets.length===0) {
    switchWalletBtn.hidden=false;
    switchWalletBtn.textContent="Refresh";
    switchWalletBtn.disabled=walletBusy;
  } else if(wallets.length>1&&!active) {
    switchWalletBtn.hidden=true;
  } else {
    switchWalletBtn.hidden=false;
    switchWalletBtn.textContent=walletPickerOpen
      ?"Hide wallets"
      :(wallets.length>1?"Switch wallet":"Choose wallet");
    switchWalletBtn.disabled=walletBusy;
  }
  walletPickerEl.hidden=!walletPickerOpen;
  walletListEl.replaceChildren();
  if(wallets.length===0) {
    const empty=document.createElement("p");
    empty.className="wallet-empty";
    empty.textContent="Install Solflare, Phantom, MetaMask, or Backpack, then tap Refresh.";
    walletListEl.append(empty);
  } else {
    for(const wallet of wallets) {
      const btn=document.createElement("button");
      btn.type="button";
      btn.className="wallet-option";
      btn.dataset.walletId=wallet.id;
      btn.setAttribute("aria-pressed",String(wallet.id===selectedWalletId));
      btn.disabled=walletBusy;
      const lead=document.createElement("span");
      lead.className="wallet-option-lead";
      lead.append(renderWalletIconElement(document,wallet));
      const name=document.createElement("span");
      name.className="wallet-option-name";
      name.textContent=wallet.name;
      lead.append(name);
      const meta=document.createElement("span");
      meta.className="wallet-meta";
      meta.textContent=wallet.id===selectedWalletId
        ?"Selected"
        :(wallet.transport==="standard"?"Wallet Standard":"Browser wallet");
      btn.append(lead,meta);
      btn.addEventListener("click",()=>{
        if(walletBusy)return;
        selectedWalletId=wallet.id;
        walletRegistry.setRememberedId(wallet.id);
        walletPickerOpen=false;
        syncWalletUI();
        const isJoin=!byId("join-link").hidden;
        output.textContent=wallet.name+(isJoin?" selected. Click Connect wallet & join.":" selected. Click Connect wallet & create invite.");
        (isJoin?byId("join-link"):byId("create-link"))?.focus();
      });
      walletListEl.append(btn);
    }
  }
  return wallets;
}

function resolvePickedWalletId() {
  const wallets=walletRegistry.discover();
  syncWalletUI();
  if(wallets.length===0)return null;
  if(selectedWalletId&&wallets.some(w=>w.id===selectedWalletId))return selectedWalletId;
  if(wallets.length===1) {
    selectedWalletId=wallets[0].id;
    syncWalletUI();
    return selectedWalletId;
  }
  walletPickerOpen=true;
  syncWalletUI();
  output.textContent="Choose a Solana wallet above to continue.";
  walletListEl?.querySelector(".wallet-option")?.focus();
  return undefined;
}

switchWalletBtn?.addEventListener("click",()=>{
  if(walletBusy)return;
  const wallets=walletRegistry.discover();
  if(wallets.length===0) {
    walletPickerOpen=true;
    syncWalletUI();
    return;
  }
  walletPickerOpen=!walletPickerOpen;
  syncWalletUI();
  if(walletPickerOpen) {
    walletListEl?.querySelector(".wallet-option")?.focus();
  }
});

walletRegistry.subscribe(()=>{
  if(dialog.open)syncWalletUI();
});

function opened(title) {
  closeTray();
  resetHolderManual();
  walletRegistry.discover();
  syncWalletUI({resetPicker:true});
  byId("link-title").textContent=title;
  if(!dialog.open) dialog.showModal();
}
function share(value) {
  byId("link-value").value=value;
  byId("link-share").hidden=false;
}
function action(id,handler) {
  const button=byId(id);
  button.addEventListener("click",async()=>{
    button.disabled=true;
    const previous=attempt;
    const pending=handler();
    const started=attempt!==previous?attempt:null;
    try{await pending;}
    catch(error){
      if(started?.signal.aborted)return;
      if(error?.code==="HOLDER_LOOKUP_UNAVAILABLE"){
        if(holderManual){
          holderManual.hidden=false;
          holderManual.open=true;
        }
      }else if(holderManual){
        holderManual.hidden=true;
        holderManual.open=false;
      }
      if(started&&started===attempt)failLink(error.message);
      else output.textContent=error.message;
    }
    finally{button.disabled=false;}
  });
}
function selectGame(id) {
  if(!isConfiguredLinkGame(id,config.cartridges))return;
  game=id;
  const canPlaySolo=config.cartridges?.[id]?.mode==="solo-and-link";
  if(soloButton){
    if(canPlaySolo){
      soloButton.hidden=false;
      soloButton.dataset.cartId=id;
      soloButton.dataset.configCart=id;
      soloButton.setAttribute("aria-label",gameTitle(id)+", free solo play");
    }else{
      soloButton.hidden=true;
      delete soloButton.dataset.cartId;
      delete soloButton.dataset.configCart;
      soloButton.removeAttribute("aria-label");
    }
  }
  byId("create-link").hidden=false;
  byId("join-link").hidden=true;
  opened(gameTitle(id));
  updateLinkNotes(id,config.cartridges?.[id]?.saveMode==="sram");
  if(canPlaySolo){
    output.textContent=config.access==="holders"
      ?"Solo is free with no wallet needed. For two-player, both wallets need a Nubbies NFT."
      :"Play solo now, or connect your wallet to create a two-player invite.";
  }else{
    output.textContent=config.access==="holders"
      ?"Both players need a Nubbies NFT. Connect the wallet that owns yours."
      :"Connect your wallet to create an invite.";
  }
}
byId("cart-tray").addEventListener("click",event=>{
  const link=event.target.closest("[data-link-game]");
  if(!link)return;
  if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  selectGame(link.dataset.linkGame);
});
const selectedGame=new URLSearchParams(location.search).get("game");
if(!hash.has("offer")&&isConfiguredLinkGame(selectedGame,config.cartridges))selectGame(selectedGame);
if(hash.has("offer")){
  if(soloButton){
    soloButton.hidden=true;
    delete soloButton.dataset.cartId;
    delete soloButton.dataset.configCart;
    soloButton.removeAttribute("aria-label");
  }
  opened("Join multiplayer");
  updateLinkNotes(null,false);
  byId("create-link").hidden=true;
  byId("join-link").hidden=false;
  output.textContent=config.access==="holders"
    ?"Join with the wallet that owns your Nubbies NFT."
    :"Connect your wallet to open the invite.";
}
window.addEventListener("hashchange",()=>{
  if(!window.arcadeMatch&&new URLSearchParams(location.hash.slice(1)).has("offer"))location.reload();
});

function makePeer() {
  peer?.close();
  const connection=new RTCPeerConnection({iceServers:config.iceServers});
  peer=connection;
  connection.addEventListener("connectionstatechange",()=>{
    if(peer===connection&&connection.connectionState==="failed"){
      handlePeerDrop(null,connection,"Connection timed out. Try a new invite.");
    }
  });
  return connection;
}

async function completeIce(connection,signal) {
  signal.throwIfAborted();
  if(connection.iceGatheringState==="complete")return;
  await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{
      // A slow interface can keep gathering open after another provides an internet candidate.
      const sdp=connection.localDescription?.sdp??"";
      const hasInternetCandidate=/^a=candidate:[^\r\n]* typ (?:srflx|relay)(?: |\r?$)/m.test(sdp);
      finish(hasInternetCandidate?undefined:Error("Could not gather a direct connection."));
    },12000);
    function finish(error) {
      clearTimeout(timeout);
      connection.removeEventListener("icegatheringstatechange",changed);
      signal.removeEventListener("abort",cancelled);
      if(error)reject(error);
      else resolve();
    }
    function changed() {
      if(connection.iceGatheringState==="complete")finish();
    }
    function cancelled() {
      finish(signal.reason);
    }
    signal.addEventListener("abort",cancelled,{once:true});
    connection.addEventListener("icegatheringstatechange",changed);
  });
}

function attachChannel(channel,boot) {
  data=channel;
  let openHandled=false;
  const onOpen=()=>{
    if(data!==channel||openHandled)return;
    openHandled=true;
    clearTimeout(timer);
    output.textContent="Both players connected.";
    boot?.();
  };
  channel.addEventListener("open",onOpen);
  channel.addEventListener("close",()=>{
    if(data!==channel)return;
    handlePeerDrop(
      channel,
      null,
      window.arcadeMatch
        ?"The other player disconnected. Leave the match to make a new invite."
        :"The connection closed before the game started. Open a new invite to retry."
    );
  });
  channel.addEventListener("message",({data:message})=>{
    const maxChars=matchSram?MAX_CHANNEL_MESSAGE_CHARS:200;
    if(data!==channel||typeof message!=="string"||message.length>maxChars)return;
    let event;
    try{event=JSON.parse(message);}catch{return;}
    if(!event||typeof event!=="object")return;
    if(matchSram&&matchSram.handlePeerEvent(event).handled){
      return;
    }
    if(message.length>200)return;
    if(role==="host"&&window.arcadeMatch&&event.type==="input"&&Number.isInteger(event.buttons)&&event.buttons>=0&&event.buttons<=255){
      if(!workerPaused)worker?.postMessage({type:"setInput",player:2,buttons:event.buttons});
    } else if(role==="host"&&window.arcadeMatch&&matchSram&&event.type==="flushSram"){
      void flushHostSram({sendToPeer:true,flushWaitMs:0,freezeWorker:false})
        .catch(()=>{})
        .finally(()=>{
          if(data===channel&&channel.readyState==="open"){
            sendToPeer(JSON.stringify({type:"sramFlushed"}));
          }
        });
    } else if(role==="guest"&&!window.arcadeMatch&&event.type==="ready"){
      showDisplay();
    } else if(role==="guest"&&event.type==="abort"){
      failLink("Player one’s game could not start. Create a new invite.");
    } else if(role==="guest"&&matchSram&&event.type==="sramFlushed"){
      guestFlushWaiter?.resolve(true);
    }
  });
  if(channel.readyState==="open")onOpen();
}
function waiting(message){
  if(data?.readyState==="open")return;
  output.textContent=message;
  clearTimeout(timer);
  timer=setTimeout(()=>{
    if(data?.readyState!=="open")failLink("The other player has not connected. Check that both players opened the same invite, or create a new match.");
  },45000);
}
function showDisplay() {
  resetControls();
  byId("lcd-overlay").hidden=true;
  window.arcadeMatch={role,game,channel:data,audioLevel:audio?.audioLevel};
  dialog.close();
  document.body.classList.add("pages-match-active");
  byId("open-cart-tray").hidden=true;
  byId("open-save-center").hidden=true;
  byId("reset").hidden=true;
  byId("leave-match").hidden=false;
  if(matchGuide){
    matchGuide.textContent=Object.hasOwn(matchGuides,game)?matchGuides[game]:"";
    matchGuide.hidden=!matchGuide.textContent;
  }
}
const resetControls=bindArcadeControls(buttons=>{
  if(role==="host"){
    if(!workerPaused)worker?.postMessage({type:"setInput",player:1,buttons});
  } else if(data?.readyState==="open")sendToPeer(JSON.stringify({type:"input",buttons}));
});

const guestScreen=document.createElement("canvas");
guestScreen.width=160;
guestScreen.height=144;
let captureTrack;
function bootHost(rom,activeSram) {
  window.GB?.persistActiveSram?.();
  window.GB.ejectCart();
  viewA().replaceWith(viewA().cloneNode());
  const local=viewA().getContext("2d");
  const remote=guestScreen.getContext("2d");
  const linkedWorker=new Worker(new URL("./link-worker-CsCon2PA.js",import.meta.url),{type:"module"});
  worker=linkedWorker;
  workerPaused=false;
  const frames=[null,null];
  const {signal}=attempt;
  let loaded=0;
  let busy=false;
  let frameNumber=0;
  linkedWorker.onmessage=({data:message})=>{
    if(worker!==linkedWorker)return;
    if(message.type==="ready"){
      void (async()=>{
        try{
          if(activeSram){
            const ownSram=activeSram.loadOwnSram();
            const p1Valid=hasMeaningfulSram(ownSram)?ownSram:null;
            await activeSram.seedInitialP1(p1Valid);
            if(signal.aborted||worker!==linkedWorker)return;
            linkedWorker.postMessage(
              p1Valid
                ?{type:"loadRom",player:1,data:rom,sram:p1Valid.slice().buffer}
                :{type:"loadRom",player:1,data:rom}
            );
            output.textContent="Syncing battery saves…";
            const guestSram=await activeSram.waitForGuestSram(5000,signal);
            if(signal.aborted||worker!==linkedWorker)return;
            const p2Valid=hasMeaningfulSram(guestSram)?guestSram:null;
            await activeSram.seedInitialP2(p2Valid);
            if(signal.aborted||worker!==linkedWorker)return;
            linkedWorker.postMessage(
              p2Valid
                ?{type:"loadRom",player:2,data:rom,sram:p2Valid.slice().buffer}
                :{type:"loadRom",player:2,data:rom}
            );
          }else{
            for(const player of [1,2])linkedWorker.postMessage({type:"loadRom",player,data:rom});
          }
        }catch(error){
          if(signal.aborted||worker!==linkedWorker)return;
          sendToPeer(JSON.stringify({type:"abort"}));
          failLink(error?.message||"The linked game could not start.");
        }
      })();
    } else if(message.type==="romLoaded"){
      if(message.success===false){
        sendToPeer(JSON.stringify({type:"abort"}));
        failLink("The linked game could not start.");
        return;
      }
      if(++loaded!==2)return;
      if(autoLinkGames.has(game)){
        output.textContent="Opening the two-player mode…";
        void Promise.all([1,2].map(player=>openMultiplayerMode({
          game,player,signal,
          frame:()=>frames[player-1],
          frameNumber:()=>frameNumber,
          press:(button,pressed)=>{
            if(worker===linkedWorker&&!workerPaused)linkedWorker.postMessage({type:"setInput",player,buttons:pressed?1<<button:0});
          }
        }))).then(()=>{
          if(signal.aborted||worker!==linkedWorker||data?.readyState!=="open")return;
          showDisplay();
          sendToPeer(JSON.stringify({type:"ready"}));
        }).catch(error=>{
          if(signal.aborted||worker!==linkedWorker)return;
          sendToPeer(JSON.stringify({type:"abort"}));
          failLink(error.message);
        });
      }else if(!signal.aborted&&worker===linkedWorker&&data?.readyState==="open"){
        showDisplay();
        sendToPeer(JSON.stringify({type:"ready"}));
      }
      let last=0;
      const tick=(now)=>{
        if(worker!==linkedWorker)return;
        requestAnimationFrame(tick);
        if(busy||workerPaused||now-last<16)return;
        last=now;
        busy=true;
        linkedWorker.postMessage({type:"runFrame",count:1});
      };
      requestAnimationFrame(tick);
    } else if(message.type==="frame"){
      busy=false;
      frameNumber++;
      const [first,second]=message.framebuffers;
      frames[0]=new Uint8ClampedArray(first);
      frames[1]=new Uint8ClampedArray(second);
      local.putImageData(new ImageData(frames[0],160,144),0,0);
      remote.putImageData(new ImageData(frames[1],160,144),0,0);
      captureTrack.requestFrame?.();
      message.audio?.forEach((buffer,player)=>audio.samples(player,buffer));
      if(activeSram&&Array.isArray(message.sram)){
        void activeSram.handleWorkerSram(message.sram);
      }
    } else if(message.type==="sram"){
      if(pendingSramExport?.worker===linkedWorker){
        const resolver=pendingSramExport.resolve;
        pendingSramExport=null;
        resolver(Array.isArray(message.data)?message.data:[null,null]);
      }
    } else if(message.type==="error"){
      sendToPeer(JSON.stringify({type:"abort"}));
      failLink("The linked game could not start.");
    }
  };
}

action("create-link",async()=>{
  if(!game)throw Error("Pick a multiplayer cartridge.");
  const walletId=resolvePickedWalletId();
  if(walletId===undefined)return;
  walletBusy=true;
  syncWalletUI();
  try{
  window.GB?.persistActiveSram?.();
  attempt=new AbortController();
  const {signal}=attempt;
  const sessionAudio=await openMatchAudio();
  if(signal.aborted){sessionAudio.close();return;}
  audio=sessionAudio;
  output.textContent=config.access==="holders"
    ?"Connecting wallet and verifying your Nubbies NFT..."
    :"Connecting wallet...";
  const signer=await connectPlayer(holderManual&&!holderManual.hidden?holderAsset.value.trim():"",{walletId});
  if(holderManual){
    holderManual.hidden=true;
    holderManual.open=false;
  }
  if(signal.aborted)return;
  output.textContent="Reading the cartridge inscription…";
  const rom=await (await readCartridge(game)).arrayBuffer();
  if(signal.aborted)return;
  const header=parseGbHeader(new Uint8Array(rom));
  const romSha256=await sha256Hex(rom);
  const useBatterySram=!defaultLinkGames.includes(game)&&header.hasBatterySram;
  updateLinkNotes(game,useBatterySram);
  role="host";
  workerPaused=false;
  pendingSramExport=null;
  hostFlushInFlight=null;
  guestFlushWaiter=null;
  matchSram=useBatterySram?createMatchSramController({
    role:"host",
    cartId:game,
    romSha256,
    cartridges:config.cartridges,
    sendMessage:sendToPeer,
  }):null;
  const activeSram=matchSram;
  const secret=randomSecret();
  const connection=makePeer();
  attachChannel(connection.createDataChannel("arcade-controls",{ordered:true}),()=>bootHost(rom,activeSram));
  const stream=guestScreen.captureStream(0);
  captureTrack=stream.getVideoTracks()[0];
  stream.addTrack(audio.track);
  connection.addTrack(captureTrack,stream);
  connection.addTrack(audio.track,stream);
  await connection.setLocalDescription(await connection.createOffer());
  await completeIce(connection,signal);
  if(signal.aborted)return;
  output.textContent="Writing the encrypted invite…";
  const expires=Date.now()+20*60*1000;
  const inviteSignature=await writeSignal(signer,secret,{kind:"offer",game,description:connection.localDescription.toJSON(),expires});
  if(signal.aborted)return;
  share(location.origin+location.pathname+"#offer="+inviteSignature+"&key="+secret);
  output.textContent="Invite ready. Waiting for player two…";
  const response=await findAnswer(secret,inviteSignature,async(signature)=>{
    const {author,message}=await readSignal(signature,secret,"answer");
    return author!==signer.publicKey.toBase58()&&message.game===game&&message.offer===inviteSignature?message:null;
  },AbortSignal.any([signal,AbortSignal.timeout(Math.max(0,expires-Date.now()))]));
  if(!response||signal.aborted) {
    if(!signal.aborted)failLink("This invite expired. Create a new one.");
    return;
  }
  await connection.setRemoteDescription(response.description);
  waiting("Connecting both players…");
  }finally{
    walletBusy=false;
    syncWalletUI();
  }
});
action("join-link",async()=>{
  const walletId=resolvePickedWalletId();
  if(walletId===undefined)return;
  walletBusy=true;
  syncWalletUI();
  try{
  window.GB?.persistActiveSram?.();
  attempt=new AbortController();
  const {signal}=attempt;
  output.textContent=config.access==="holders"
    ?"Connecting wallet and verifying your Nubbies NFT..."
    :"Connecting wallet...";
  const signer=await connectPlayer(holderManual&&!holderManual.hidden?holderAsset.value.trim():"",{walletId});
  if(holderManual){
    holderManual.hidden=true;
    holderManual.open=false;
  }
  if(signal.aborted)return;
  const inviteSignature=hash.get("offer");
  const secret=hash.get("key")??"";
  const {author,message}=await readSignal(inviteSignature,secret,"offer");
  if(signal.aborted)return;
  if(author===signer.publicKey.toBase58())throw Error("Player two needs a different wallet.");
  game=message.game;
  byId("link-title").textContent=gameTitle(game);
  const cartridge=await readCartridge(game);
  if(!cartridge.size)throw Error("Cartridge verification failed.");
  const rom=await cartridge.arrayBuffer();
  if(signal.aborted)return;
  const header=parseGbHeader(new Uint8Array(rom));
  const romSha256=await sha256Hex(rom);
  const useBatterySram=!defaultLinkGames.includes(game)&&header.hasBatterySram;
  updateLinkNotes(game,useBatterySram);
  role="guest";
  workerPaused=false;
  pendingSramExport=null;
  hostFlushInFlight=null;
  guestFlushWaiter=null;
  matchSram=useBatterySram?createMatchSramController({
    role:"guest",
    cartId:game,
    romSha256,
    cartridges:config.cartridges,
    sendMessage:sendToPeer,
  }):null;
  const activeSram=matchSram;
  const connection=makePeer();
  connection.ondatachannel=({channel})=>{
    if(!signal.aborted&&!data&&channel.label==="arcade-controls"){
      attachChannel(channel,()=>{
        if(role==="guest"&&activeSram&&matchSram===activeSram){
          window.GB?.persistActiveSram?.();
          activeSram.sendInitialSram();
        }
      });
    } else channel.close();
  };
  connection.ontrack=({track,streams})=>{
    if(signal.aborted||track.kind!=="video")return;
    window.GB?.persistActiveSram?.();
    window.GB.ejectCart();
    const current=viewA();
    const video=document.createElement("video");
    video.id="lcd";
    video.autoplay=true;
    video.playsInline=true;
    video.srcObject=streams[0];
    current.replaceWith(video);
    remoteVideo=video;
    video.volume=Number(volumeDial.dataset.volume??.5);
    void video.play().catch(()=>{
      if(signal.aborted)return;
      output.textContent="Use the volume dial to start game audio.";
      video.muted=true;
      void video.play().catch(()=>{});
      volumeDial.addEventListener("click",()=>{
        video.muted=false;
        void video.play().catch(()=>{});
      },{once:true,signal});
    });
  };
  // Gather our answer without starting checks against the host while its reply is writing to Solana.
  const hostCandidates=[];
  const sdp=message.description.sdp.split(/(?=^m=)/m).map((section,index)=>
    section.replace(/^a=(candidate:[^\r\n]+|end-of-candidates)(?:\r?\n|$)/gm,(_,attribute)=>{
      if(index>0&&attribute.startsWith("candidate:")){
        hostCandidates.push({candidate:attribute,sdpMLineIndex:index-1});
      }
      return "";
    })
  ).join("");
  await connection.setRemoteDescription({...message.description,sdp});
  await connection.setLocalDescription(await connection.createAnswer());
  await completeIce(connection,signal);
  if(signal.aborted)return;
  output.textContent="Writing your encrypted answer…";
  const signature=await writeSignal(signer,secret,{kind:"answer",game,offer:inviteSignature,description:connection.localDescription.toJSON(),expires:message.expires});
  if(signal.aborted)return;
  await announceAnswer(signer,secret,inviteSignature,signature);
  if(signal.aborted)return;
  for(const candidate of hostCandidates)await connection.addIceCandidate(candidate);
  await connection.addIceCandidate(null);
  waiting("You’ve joined. Waiting for the host to connect…");
  }finally{
    walletBusy=false;
    syncWalletUI();
  }
});
action("copy-link",async()=>{
  await navigator.clipboard.writeText(byId("link-value").value);
  output.textContent="Copied.";
});

function failLink(message){
  stopLink();
  output.textContent=message;
  if(!dialog.open)dialog.showModal();
}

function stopLink(){
  resetControls();
  if(role==="host"&&matchSram){
    matchSram.flushCachedSync({sendToPeer:false});
  }
  workerPaused=false;
  if(pendingSramExport){
    const resolver=pendingSramExport.resolve;
    pendingSramExport=null;
    resolver(null);
  }
  if(guestFlushWaiter){
    const resolver=guestFlushWaiter.resolve;
    guestFlushWaiter=null;
    resolver(false);
  }
  hostFlushInFlight=null;
  matchSram=null;
  attempt?.abort();
  attempt=null;
  clearTimeout(timer);
  data=null;
  worker?.terminate();
  worker=null;
  peer?.close();
  peer=null;
  captureTrack?.stop();
  captureTrack=null;
  audio?.close();
  audio=null;
  if(window.arcadeMatch)window.arcadeMatch.audioLevel=undefined;
  if(remoteVideo){
    remoteVideo.pause();
    remoteVideo.srcObject?.getTracks().forEach(track=>track.stop());
    remoteVideo.srcObject=null;
    const canvas=document.createElement("canvas");
    canvas.id="lcd";
    canvas.width=160;
    canvas.height=144;
    remoteVideo.replaceWith(canvas);
    remoteVideo=null;
  }
  byId("link-share").hidden=true;
  byId("link-value").value="";
  if(matchGuide){
    matchGuide.textContent="";
    matchGuide.hidden=true;
  }
}

window.addEventListener("pagehide",()=>{
  if(role==="host"&&matchSram){
    matchSram.flushCachedSync({sendToPeer:true});
  }
});

dialog.addEventListener("close",()=>{
  if(!window.arcadeMatch)stopLink();
});

byId("leave-match").addEventListener("click",async()=>{
  if(leavingMatch)return;
  leavingMatch=true;
  byId("leave-match").disabled=true;
  try{
    if(role==="host"&&matchSram){
      await flushHostSram({sendToPeer:true,flushWaitMs:150,freezeWorker:true});
    }else if(role==="guest"&&matchSram&&data?.readyState==="open"){
      await requestHostSramFlush(600);
    }
  }catch{
    // Best effort: never block leaving a match.
  }finally{
    delete window.arcadeMatch;
    stopLink();
    history.replaceState(null,"",location.pathname);
    location.reload();
  }
});
