import {createHash} from "node:crypto";
import {copyFile,mkdir,readFile,rm,writeFile} from "node:fs/promises";
import {dirname,posix,resolve} from "node:path";
import {assets,publicConfig} from "./public-config.mjs";

const requiredFiles=[
  "NOTICE.md","LICENSE","LICENSE.cartouche","LICENSE.gbstudio","THIRD_PARTY_NOTICES.cartouche.txt",
  "assets/interface-audio.js","assets/interface-audio.css","assets/portal-theme.css","assets/portal-footer.js","assets/portal-footer.css","assets/portal-header.js","assets/portal-header.css","assets/portal-badge.webp","assets/favicon.webp","assets/iq_logo.svg","assets/dmg-face.webp","assets/skybg.webp","assets/style.css",
  "poiqemon/chain-save.js","poiqemon/library.js","binjgb.js","binjgb.wasm","cartridge.js","chain-sdk.js","chain.js","connection-settings.js","controls.js","gateway.js","gb_core-CDWzQp4a.js",
  "gb_core_bg-C_KBr6uC.wasm","iqpages.json","link-worker-CsCon2PA.js","match-audio.js",
  "match.css","match.js","multiplayer-mode.js","protocol.js","replies.js","sram-store.js","wallet-picker.js","poiqemon/app.js","poiqemon/cart.js",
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

const prebuiltLeafScripts=new Set([
  "binjgb.js",
  "chain-sdk.js",
  "gb_core-CDWzQp4a.js",
  "link-worker-CsCon2PA.js",
  "brotli/brotli_wasm.js",
]);
const alreadyHashedTargets=new Set([
  "gb_core-CDWzQp4a.js",
  "link-worker-CsCon2PA.js",
]);
const topologicalRewriteOrder=[
  // Tier 2: depends only on leaves
  "cartridge.js",
  "connection-settings.js",
  "replies.js",
  "multiplayer-mode.js",
  "sram-store.js",
  // Tier 3: depends on leaves and Tier 2
  "chain.js",
  // Tier 4: depends on leaves, Tier 2, and Tier 3
  "poiqemon/chain-save.js",
  "poiqemon/player.js",
  "poiqemon/cart.js",
  "match.js",
  // Tier 5: depends on Tier 4 (poiqemon/chain-save.js)
  "poiqemon/app.js",
  // Root HTML entry
  "index.html",
];
const localModuleSpec=String.raw`\.\.?\/(?:[^"'?#]+\/)?(?:[^"'?#]+\.(?:js|css)|config\.json)`;
const localFetchSpec=String.raw`(?:\.\.?\/(?:[^"'?#]+\/)?(?:[^"'?#]+\.(?:js|css)|config\.json)|config\.json)`;
const jsReferencePatterns=[
  new RegExp(String.raw`\b(from\s*|import\s+)(["'])(`+localModuleSpec+String.raw`)(?:\?[^"'#]*)?\2()`,"g"),
  new RegExp(String.raw`\b(import\s*\(\s*)(["'])(`+localModuleSpec+String.raw`)(?:\?[^"'#]*)?\2()`,"g"),
  new RegExp(String.raw`\b(new\s+URL\s*\(\s*)(["'])(`+localFetchSpec+String.raw`)(?:\?[^"'#]*)?\2(\s*,\s*import\.meta\.url\b)`,"g"),
  new RegExp(String.raw`\b(fetch\s*\(\s*)(["'])(`+localFetchSpec+String.raw`)(?:\?[^"'#]*)?\2()`,"g"),
];
const jsVerifyPatterns=[
  new RegExp(String.raw`\b(?:from\s*|import\s+)(["'])(`+localModuleSpec+String.raw`)(\?[^"'#]*)?\1`,"g"),
  new RegExp(String.raw`\bimport\s*\(\s*(["'])(`+localModuleSpec+String.raw`)(\?[^"'#]*)?\1`,"g"),
  new RegExp(String.raw`\bnew\s+URL\s*\(\s*(["'])(`+localFetchSpec+String.raw`)(\?[^"'#]*)?\1\s*,\s*import\.meta\.url\b`,"g"),
  new RegExp(String.raw`\bfetch\s*\(\s*(["'])(`+localFetchSpec+String.raw`)(\?[^"'#]*)?\1`,"g"),
];
const htmlAssetTagPattern=/<(link|script)\b[^>]*>/gi;
const htmlAttrPattern=/\b(href|src)=(["'])([^"']+)\2/gi;
const localHtmlAssetPattern=/^(?!(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#|\?))([^?#]+?(?:\.(?:js|css)|(?:^|\/)config\.json))(\?[^#]*)?(#.*)?$/i;
const versionQueryPattern=/^\?v=[a-f0-9]{12}$/;

function sha12(bytes){
  return createHash("sha256").update(bytes).digest("hex").slice(0,12);
}

function resolveAssetTarget(fromFile,cleanPath){
  const baseDir=posix.dirname(fromFile);
  const target=posix.normalize(baseDir==="."?cleanPath:posix.join(baseDir,cleanPath));
  if(target.startsWith("../")||target===".."||target.startsWith("/")){
    throw Error("Asset reference escapes staged output: "+cleanPath+" in "+fromFile);
  }
  return target;
}

function versionSpecifier(fromFile,cleanPath,hashes,stagedSet){
  const target=resolveAssetTarget(fromFile,cleanPath);
  if(alreadyHashedTargets.has(target))return cleanPath;
  if(target==="brotli/brotli_wasm.js"&&!stagedSet.has(target))return cleanPath;
  const hash=hashes.get(target);
  if(!hash){
    throw Error("Asset dependency not finalized before "+fromFile+": "+cleanPath+" -> "+target);
  }
  return cleanPath+"?v="+hash;
}

function rewriteJsReferences(fromFile,source,hashes,stagedSet){
  let rewritten=source;
  for(const pattern of jsReferencePatterns){
    rewritten=rewritten.replace(pattern,(_,prefix,quote,cleanPath,suffix)=>{
      const versioned=versionSpecifier(fromFile,cleanPath,hashes,stagedSet);
      return prefix+quote+versioned+quote+suffix;
    });
  }
  return rewritten;
}

function rewriteHtmlReferences(fromFile,source,hashes,stagedSet){
  return source.replace(htmlAssetTagPattern,(tag,tagName)=>{
    const wantedAttr=tagName.toLowerCase()==="link"?"href":"src";
    return tag.replace(htmlAttrPattern,(attrMatch,attrName,quote,rawValue)=>{
      if(attrName.toLowerCase()!==wantedAttr)return attrMatch;
      const parts=localHtmlAssetPattern.exec(rawValue);
      if(!parts)return attrMatch;
      const [,cleanPath,,fragment=""]=parts;
      const versioned=versionSpecifier(fromFile,cleanPath,hashes,stagedSet);
      return attrName+"="+quote+versioned+fragment+quote;
    });
  });
}

async function versionStagedAssets(outputDir,stagedFiles){
  const stagedSet=new Set([...stagedFiles,"config.json","index.html"]);
  const rewriteSet=new Set(topologicalRewriteOrder);
  const hashes=new Map();

  // Hash all leaf assets (config.json, stylesheets, and leaf scripts) first.
  for(const file of stagedSet){
    if(rewriteSet.has(file)||alreadyHashedTargets.has(file))continue;
    if(file==="config.json"||file.endsWith(".css")||file.endsWith(".js")){
      hashes.set(file,sha12(await readFile(resolve(outputDir,file))));
    }
  }

  // Rewrite and hash dependent modules in strict topological order up to index.html.
  for(const file of topologicalRewriteOrder){
    if(!stagedSet.has(file))throw Error("Missing staged file in topological order: "+file);
    const fullPath=resolve(outputDir,file);
    const source=await readFile(fullPath,"utf8");
    const rewritten=file.endsWith(".html")
      ? rewriteHtmlReferences(file,source,hashes,stagedSet)
      : rewriteJsReferences(file,source,hashes,stagedSet);
    await writeFile(fullPath,rewritten,"utf8");
    hashes.set(file,sha12(Buffer.from(rewritten,"utf8")));
  }

  // Verify every on-disk hash and ensure zero stale or unversioned local references remain.
  for(const [file,expectedHash] of hashes){
    const actualHash=sha12(await readFile(resolve(outputDir,file)));
    if(actualHash!==expectedHash){
      throw Error("Staged asset hash mismatch for "+file+": expected "+expectedHash+", got "+actualHash);
    }
  }

  const checkFiles=[...stagedFiles.filter(file=>file.endsWith(".js")&&!prebuiltLeafScripts.has(file)),"index.html"];
  for(const file of checkFiles){
    const text=await readFile(resolve(outputDir,file),"utf8");
    if(text.includes("?v=holders-1")){
      throw Error("Stale ?v=holders-1 query found in staged "+file);
    }
    if(file.endsWith(".html")){
      for(const tagMatch of text.matchAll(htmlAssetTagPattern)){
        const tag=tagMatch[0];
        const wantedAttr=tagMatch[1].toLowerCase()==="link"?"href":"src";
        for(const attrMatch of tag.matchAll(htmlAttrPattern)){
          if(attrMatch[1].toLowerCase()!==wantedAttr)continue;
          const parts=localHtmlAssetPattern.exec(attrMatch[3]);
          if(!parts)continue;
          const [,cleanPath,query=""]=parts;
          const target=resolveAssetTarget(file,cleanPath);
          if(alreadyHashedTargets.has(target))continue;
          const expectedHash=hashes.get(target);
          if(!expectedHash||!versionQueryPattern.test(query)||query!=="?v="+expectedHash){
            throw Error("Unversioned or mismatched asset reference in "+file+": "+attrMatch[3]);
          }
        }
      }
    }else{
      for(const pattern of jsVerifyPatterns){
        for(const match of text.matchAll(pattern)){
          const cleanPath=match[2];
          const query=match[3]??"";
          const target=resolveAssetTarget(file,cleanPath);
          if(alreadyHashedTargets.has(target))continue;
          if(target==="brotli/brotli_wasm.js"&&!stagedSet.has(target))continue;
          const expectedHash=hashes.get(target);
          if(!expectedHash||!versionQueryPattern.test(query)||query!=="?v="+expectedHash){
            throw Error("Unversioned or mismatched asset reference in "+file+": "+cleanPath+query);
          }
        }
      }
    }
  }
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
  await versionStagedAssets(output,files);
}catch(error){
  await rm(output,{recursive:true,force:true});
  throw error;
}
console.log("Staged "+(files.length+cartridgeArt.size+2)+" static files at "+output);
