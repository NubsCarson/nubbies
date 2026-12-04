import {copyFile,mkdir,readFile,rm,writeFile} from "node:fs/promises";
import {dirname,resolve} from "node:path";
import {assets,publicConfig} from "./public-config.mjs";

const requiredFiles=[
  "NOTICE.md","LICENSE","LICENSE.cartouche","LICENSE.gbstudio","THIRD_PARTY_NOTICES.cartouche.txt",
  "assets/interface-audio.js","assets/interface-audio.css","assets/portal-theme.css","assets/portal-footer.js","assets/portal-footer.css","assets/portal-header.js","assets/portal-header.css","assets/portal-badge.webp","assets/favicon.webp","assets/iq_logo.svg","assets/dmg-face.webp","assets/skybg.webp","assets/style.css",
  "poiqemon/chain-save.js","poiqemon/library.js","binjgb.js","binjgb.wasm","cartridge.js","chain-sdk.js","chain.js","connection-settings.js","controls.js","gateway.js","gb_core-CDWzQp4a.js",
  "gb_core_bg-C_KBr6uC.wasm","iqpages.json","link-worker-CsCon2PA.js","match-audio.js",
  "match.css","match.js","multiplayer-mode.js","protocol.js","replies.js","poiqemon/app.js","poiqemon/cart.js",
  "poiqemon/local.css","poiqemon/player.js",
];
const [inputPath,outputPath,artworkDirectory,...extra]=process.argv.slice(2);
if(!inputPath||!outputPath||extra.length)throw Error("Usage: node stage-public.mjs <public-config.json> <new-output-directory> [cartridge-art-directory]");
const config=publicConfig(JSON.parse(await readFile(inputPath,"utf8")));
const preview=new URL("../pages-preview/",import.meta.url);
const html=await readFile(new URL("index.html",preview),"utf8");
const cartridgeArt=new Map();
function assertCartridgePng(bytes,file){
  if(bytes.length<33||!bytes.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex"))||
     bytes.toString("ascii",12,16)!=="IHDR"||bytes.readUInt32BE(16)!==160||bytes.readUInt32BE(20)!==144){
    throw Error("Expected a 160 × 144 PNG for "+file+".");
  }
}
if(artworkDirectory){
  for(const {image} of Object.values(assets)){
    const file=image+".png";
    const bytes=await readFile(resolve(artworkDirectory,file));
    assertCartridgePng(bytes,file);
    cartridgeArt.set("assets/"+file,bytes);
  }
  for(const [id,entry] of Object.entries(config.cartridges)){
    if(Object.hasOwn(assets,id))continue;
    const stem=entry.image??id;
    const file=stem+".png";
    try{
      const bytes=await readFile(resolve(artworkDirectory,file));
      assertCartridgePng(bytes,file);
      cartridgeArt.set("assets/"+file,bytes);
      entry.image=stem;
    }catch(error){
      if(error?.code==="ENOENT"){
        delete entry.image;
      }else{
        throw error;
      }
    }
  }
}else{
  for(const [id,entry] of Object.entries(config.cartridges)){
    if(!Object.hasOwn(assets,id))delete entry.image;
  }
}
let replacements=0;
const index=html.replace(/connect-src [^;]+;/, "connect-src 'self' https: wss:;")
  .replace(/<img src="assets\/(marioland-title|pacman-cart-title|deluxe-cart-title)\.png"[^>]*>/g,(markup,image)=>{
    replacements++;
    if(cartridgeArt.has("assets/"+image+".png"))return markup;
    const {title}=Object.values(assets).find(asset=>asset.image===image);
    return '<span class="cart-label-title file-cart-label">'+title+'</span>';
  })
  .replace("The local preview writes encrypted invites and connection details to a local Solana test network and reads them back when players connect.","The arcade writes encrypted invites and connection details to Solana and reads them back when players connect.");
if(replacements!==3||index===html||index.includes("127.0.0.1")||index.includes("local Solana test network")){
  throw Error("The cartridge tray or public CSP template changed. Review the release template.");
}
const files=requiredFiles.slice();
if(Object.values(config.cartridges).some(entry=>entry.compression==="brotli")){
  files.push("brotli/LICENSE","brotli/brotli_wasm.js","brotli/brotli_wasm_bg.wasm");
}

const output=resolve(outputPath);
await mkdir(output);
try {
  for(const file of files){
    const path=resolve(output,file);
    await mkdir(dirname(path),{recursive:true});
    await copyFile(new URL(file,preview),path);
  }
  for(const [file,bytes] of cartridgeArt)await writeFile(resolve(output,file),bytes);
  await writeFile(resolve(output,"index.html"),index);
  await writeFile(resolve(output,"config.json"),JSON.stringify(config,null,2)+"\n");
}catch(error){
  await rm(output,{recursive:true,force:true});
  throw error;
}
console.log("Staged "+(files.length+cartridgeArt.size+2)+" static files at "+output);
