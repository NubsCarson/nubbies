import {config,connectPlayer,randomSecret,readCartridge,readSignal,writeSignal,announceAnswer,findAnswer} from "./chain.js?v=holders-1";
import {openMultiplayerMode} from "./multiplayer-mode.js";
import {openMatchAudio} from "./match-audio.js";
import {bindArcadeControls} from "./controls.js";
import {defaultLinkGames,isConfiguredLinkGame} from "./protocol.js";
import {formatCartridgeTitle} from "./cartridge.js";

window.readArcadeCart=readCartridge;
window.arcadeConfig=config;
window.renderConfiguredCarts?.(config);
window.dispatchEvent(new CustomEvent("arcadeconfig",{detail:config}));
const byId=(id)=>document.getElementById(id);
const dialog=byId("link-dialog");
const holderAsset=byId("holder-asset");
holderAsset.parentElement.hidden=config.access!=="holders";
if(config.access==="holders"){
  document.querySelector(".cart-access-note").hidden=false;
  for(const link of document.querySelectorAll(".cart[data-link-game]")){
    link.querySelector(".cart-id").textContent="2P · HOLDERS";
    link.setAttribute("aria-label",link.getAttribute("aria-label")+", Nubbies holders");
  }
}
const output=byId("link-status");
const hash=new URLSearchParams(location.hash.slice(1));
const defaultTitles={pacman:"Pac-Man",deluxe:"Super Mario Bros. Deluxe"};
function gameTitle(id){
  if(Object.hasOwn(defaultTitles,id))return defaultTitles[id];
  return formatCartridgeTitle(id,config.cartridges?.[id]);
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
const volumeDial=byId("volume-dial");
volumeDial.addEventListener("arcadevolume",({detail})=>{
  if(remoteVideo) remoteVideo.volume=detail;
});
const viewA = () => document.querySelector("#lcd");

function opened(title) {
  closeTray();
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
      if(started&&started===attempt)failLink(error.message);
      else output.textContent=error.message;
    }
    finally{button.disabled=false;}
  });
}
function selectGame(id) {
  if(!isConfiguredLinkGame(id,config.cartridges))return;
  game=id;
  opened(gameTitle(id));
  output.textContent=config.access==="open"
    ?"Connect your wallet to create an invite."
    :"Both players need a Nubbie. Connect the wallet that owns yours.";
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
  opened("Join multiplayer");
  byId("create-link").hidden=true;
  byId("join-link").hidden=false;
  output.textContent=config.access==="holders"?"Join with the wallet that owns your Nubbie.":"Connect your wallet to open the invite.";
}

function makePeer() {
  peer?.close();
  const connection=new RTCPeerConnection({iceServers:config.iceServers});
  peer=connection;
  connection.addEventListener("connectionstatechange",()=>{
    if(peer===connection&&connection.connectionState==="failed"){
      failLink("Connection timed out. Try a new invite.");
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
  channel.addEventListener("open",()=>{
    if(data!==channel)return;
    clearTimeout(timer);
    output.textContent="Both players connected.";
    boot?.();
  });
  channel.addEventListener("close",()=>{
    if(data!==channel)return;
    failLink(window.arcadeMatch
      ?"The other player disconnected. Leave the match to make a new invite."
      :"The connection closed before the game started. Open a new invite to retry.");
  });
  channel.addEventListener("message",({data:message})=>{
    if(data!==channel||typeof message!=="string"||message.length>200)return;
    let event;
    try{event=JSON.parse(message);}catch{return;}
    if(!event||typeof event!=="object")return;
    if(role==="host"&&window.arcadeMatch&&event.type==="input"&&Number.isInteger(event.buttons)&&event.buttons>=0&&event.buttons<=255){
      worker?.postMessage({type:"setInput",player:2,buttons:event.buttons});
    } else if(role==="guest"&&!window.arcadeMatch&&event.type==="ready"){
      showDisplay();
    } else if(role==="guest"&&event.type==="abort"){
      failLink("Player one’s game could not start. Create a new invite.");
    }
  });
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
}
const resetControls=bindArcadeControls(buttons=>{
  if(role==="host")worker?.postMessage({type:"setInput",player:1,buttons});
  else if(data?.readyState==="open")data.send(JSON.stringify({type:"input",buttons}));
});

const guestScreen=document.createElement("canvas");
guestScreen.width=160;
guestScreen.height=144;
let captureTrack;
function bootHost(rom) {
  window.GB.ejectCart();
  viewA().replaceWith(viewA().cloneNode());
  const local=viewA().getContext("2d");
  const remote=guestScreen.getContext("2d");
  const linkedWorker=new Worker(new URL("./link-worker-CsCon2PA.js",import.meta.url),{type:"module"});
  worker=linkedWorker;
  const frames=[null,null];
  const {signal}=attempt;
  let loaded=0;
  let busy=false;
  linkedWorker.onmessage=({data:message})=>{
    if(worker!==linkedWorker)return;
    if(message.type==="ready"){
      for(const player of [1,2])linkedWorker.postMessage({type:"loadRom",player,data:rom});
    } else if(message.type==="romLoaded"){
      if(++loaded!==2)return;
      if(defaultLinkGames.includes(game)){
        output.textContent="Opening the two-player mode…";
        void Promise.all([1,2].map(player=>openMultiplayerMode({
          game,player,signal,
          frame:()=>frames[player-1],
          press:(button,pressed)=>{
            if(worker===linkedWorker)linkedWorker.postMessage({type:"setInput",player,buttons:pressed?1<<button:0});
          }
        }))).then(()=>{
          if(signal.aborted||worker!==linkedWorker||data?.readyState!=="open")return;
          showDisplay();
          data.send(JSON.stringify({type:"ready"}));
        }).catch(error=>{
          if(signal.aborted||worker!==linkedWorker)return;
          if(data?.readyState==="open")data.send(JSON.stringify({type:"abort"}));
          failLink(error.message);
        });
      }else if(!signal.aborted&&worker===linkedWorker&&data?.readyState==="open"){
        showDisplay();
        data.send(JSON.stringify({type:"ready"}));
      }
      let last=0;
      const tick=(now)=>{
        if(worker!==linkedWorker)return;
        requestAnimationFrame(tick);
        if(busy||now-last<16)return;
        last=now;
        busy=true;
        linkedWorker.postMessage({type:"runFrame",count:1});
      };
      requestAnimationFrame(tick);
    } else if(message.type==="frame"){
      busy=false;
      const [first,second]=message.framebuffers;
      frames[0]=new Uint8ClampedArray(first);
      frames[1]=new Uint8ClampedArray(second);
      local.putImageData(new ImageData(frames[0],160,144),0,0);
      remote.putImageData(new ImageData(frames[1],160,144),0,0);
      captureTrack.requestFrame?.();
      message.audio?.forEach((buffer,player)=>audio.samples(player,buffer));
    } else if(message.type==="error"){
      if(data?.readyState==="open")data.send(JSON.stringify({type:"abort"}));
      failLink("The linked game could not start.");
    }
  };
}

action("create-link",async()=>{
  if(!game)throw Error("Pick a multiplayer cartridge.");
  attempt=new AbortController();
  const {signal}=attempt;
  const sessionAudio=await openMatchAudio();
  if(signal.aborted){sessionAudio.close();return;}
  audio=sessionAudio;
  const signer=await connectPlayer(holderAsset.value.trim());
  if(signal.aborted)return;
  output.textContent="Reading the cartridge inscription…";
  const rom=await (await readCartridge(game)).arrayBuffer();
  if(signal.aborted)return;
  role="host";
  const secret=randomSecret();
  const connection=makePeer();
  attachChannel(connection.createDataChannel("arcade-controls",{ordered:true}),()=>bootHost(rom));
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
});
action("join-link",async()=>{
  attempt=new AbortController();
  const {signal}=attempt;
  const signer=await connectPlayer(holderAsset.value.trim());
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
  if(signal.aborted)return;
  role="guest";
  const connection=makePeer();
  connection.ondatachannel=({channel})=>{
    if(!signal.aborted&&!data&&channel.label==="arcade-controls")attachChannel(channel);
    else channel.close();
  };
  connection.ontrack=({track,streams})=>{
    if(signal.aborted||track.kind!=="video")return;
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
}

dialog.addEventListener("close",()=>{
  if(!window.arcadeMatch)stopLink();
});

byId("leave-match").addEventListener("click",()=>{
  delete window.arcadeMatch;
  stopLink();
  history.replaceState(null,"",location.pathname);
  location.reload();
});
