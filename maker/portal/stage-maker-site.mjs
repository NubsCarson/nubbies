import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {gunzipSync,gzipSync} from "node:zlib";
import {mkdir,readFile,rm,writeFile} from "node:fs/promises";
import {dirname,join,resolve} from "node:path";

const [reviewedRoot,arcadeAssets,outputArg,...extra]=process.argv.slice(2);
if(!reviewedRoot||!arcadeAssets||!outputArg||extra.length){
  throw Error("Usage: node portal/stage-maker-site.mjs <reviewed-maker-only> <arcade-assets-dir> <new-stage>");
}
const approved=resolve(reviewedRoot);
const output=resolve(outputArg);
const source=import.meta.dirname;
const initialFiles=["index.html","iqpages.json","art-source.json","assets/nubbies-banner.webp","maker.bundle.gz"];
const mounts=[
  ['<header id="portal-header" data-home="./index.html" aria-label="Site navigation"></header>','assets/portal-header.js'],
  ['<footer id="portal-footer" aria-label="Site footer"></footer>','assets/portal-footer.js'],
];
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
function replaceOnce(source,fragment,value){
  assert(source.includes(fragment),"Missing reviewed markup: "+fragment);
  return source.replace(fragment,value);
}
const markup=index=>mounts[index][0]+'<script src="'+mounts[index][1]+'"></script>';
function makerBundle(input,fitModules,bootstrapSource,makerSource){
  const raw=gunzipSync(input);
  const payloadStart=4+raw.readUInt32BE(0);
  const manifest=JSON.parse(raw.subarray(4,payloadStart));
  let next=0, removed=0;
  const pieces=[];
  const updated=manifest.filter(([file])=>file!=="sounds.js").map(([file,offset,length])=>{
    let bytes=raw.subarray(payloadStart+offset,payloadStart+offset+length);
    if(file==="maker.js"){
      const code=bytes.toString("utf8");
      const legacy=code.indexOf("\nlet donationFeedbackTimer;");
      assert(legacy!==-1&&code.slice(legacy).includes("document.getElementById('donation-address')"));
      const start="shuffle.onclick";
      const end="let keepAddress";
      const policy="const handDevices";
      const next=makerSource.slice(makerSource.indexOf(policy),makerSource.indexOf(end));
      assert(code.includes(start)&&code.includes(end)&&next.startsWith(policy));
      bytes=Buffer.from(code.slice(0,code.indexOf(start))+next+code.slice(code.indexOf(end),legacy)+"\n");
      removed++;
    }
    if(file==="bootstrap.js"){
      const code=replaceOnce(bytes.toString("utf8"),
        " const geometry=await import(assetURL('waist-geometry.js'));",
        " const geometry=await import(assetURL('waist-geometry.js'));\n const {crewCap,fitHeadwearLayers}=await import(assetURL('headwear-fit.js'));\n const {sleeveProfile,fitClothingLayers,cleanTemplateEdge}=await import(assetURL('clothing-fit.js'));\n const {fitProstheticLayer,maskSocketOverlap}=await import(assetURL('prosthetic-fit.js'));");
      const maskLine="  masks.forEach((l,index)=>cut(selected.get(l.asset.occlusion.targetGroup),parts[index],'destination-in'));";
      const fitStart="  const sleeve=sleeveProfile(model,choices,rows);";
      const fitEnd=maskLine;
      const sourceFit=bootstrapSource.slice(bootstrapSource.indexOf(fitStart),bootstrapSource.indexOf(fitEnd));
      assert(sourceFit.startsWith(fitStart)&&sourceFit.includes("fitClothingLayers(selected,"));
      const fitBody=code.slice(0,code.indexOf("  const relevant=rows.filter"))+sourceFit+code.slice(code.indexOf(fitEnd));
      const fitted=replaceOnce(fitBody,maskLine,maskLine+"\n  fitHeadwearLayers(selected,choices);");
      const start=" window.readLocalEdition=async number=>{";
      const sourceStart=" function fittedEyeLayer(";
      const end="  if(eye){";
      assert(fitted.includes(start)&&fitted.includes(end)&&bootstrapSource.includes(sourceStart)&&bootstrapSource.includes(end));
      bytes=Buffer.from(fitted.slice(0,fitted.indexOf(start))+
        bootstrapSource.slice(bootstrapSource.indexOf(sourceStart),bootstrapSource.indexOf(end))+
        fitted.slice(fitted.indexOf(end)));
    }
    pieces.push(bytes);
    const row=[file,next,bytes.length];
    next+=bytes.length;
    return row;
  });
  assert.equal(removed,1);
  for(const [file,bytes] of fitModules){
    updated.push([file,next,bytes.length]);
    pieces.push(bytes);
    next+=bytes.length;
  }
  const header=Buffer.alloc(4),encoded=Buffer.from(JSON.stringify(updated));
  header.writeUInt32BE(encoded.length);
  return gzipSync(Buffer.concat([header,encoded,...pieces]),{level:9});
}
const approvedIndex=JSON.parse(await readFile(join(approved,"iq-pages/.iqgit/index.json"),"utf8"));
assert.deepEqual([...approvedIndex].sort(),[...initialFiles].sort());
const {sha256}=JSON.parse(await readFile(join(approved,"evidence/registered-bundle-pins.json"),"utf8"));
const inputs=new Map();
for(const file of initialFiles){
  const bytes=await readFile(join(approved,"iq-pages",file));
  assert.equal(hash(bytes),sha256[file],file+" differs from the reviewed input");
  inputs.set(file,bytes);
}
const sourceHome=await readFile(join(source,"home.html"),"utf8");
const headerScript='<script src="assets/portal-header.js"></script>';
const footerScript='<script src="assets/portal-footer.js"></script>';
const helper='<script>const basePath=location.pathname;if(/^\\/site\\/[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(basePath)){const base=document.createElement("base");base.href=basePath+"/";document.head.append(base)}const q=new URLSearchParams(location.search);if(q.has("edition")||q.has("recipe"))location.replace("maker.html"+location.search+location.hash);</script>';
const home=replaceOnce(sourceHome,'<head>','<head>\n'+helper)
 .replace('href="index.html" data-sound-route','href="maker.html" data-sound-route')
 .replace('<header id="portal-header" aria-label="Site navigation"></header>',mounts[0][0])
 .replace(/\n\s*<a class="launch" href="arcade\/index.html"[^>]*>[\s\S]*?<\/a>/,'');
assert(!home.includes("arcade/index.html"));
const maker=replaceOnce(inputs.get("index.html").toString("utf8"),"<body>",'<body data-ui="maker">'+markup(0))
 .replace('</head>', '<link rel="stylesheet" href="assets/maker-home.css"><link rel="stylesheet" href="assets/portal-theme.css"><link rel="stylesheet" href="assets/interface-audio.css"><link rel="stylesheet" href="assets/portal-footer.css"><link rel="stylesheet" href="assets/portal-header.css"><script src="assets/interface-audio.js" defer></script></head>')
 .replace(/<button[^>]+id="sound-toggle"[^>]*>[\s\S]*?<\/button>/,'')
 .replace('id="lock-limbs" checked', 'id="lock-limbs"')
 .replace(/<footer class="donation-footer">[\s\S]*?<\/footer>/,markup(1))
 .replace(/<nav class="collection-links"[^>]*>[\s\S]*?<\/nav>/,'');
assert(maker.includes(headerScript)&&maker.includes(footerScript)&&!maker.includes("donation-footer"));
inputs.set("index.html",Buffer.from(home));
inputs.set("maker.html",Buffer.from(replaceOnce(maker,"for(const file of ['sounds.js','bootstrap.js'])","for(const file of ['bootstrap.js'])")));
const fitModules=await Promise.all(["headwear-fit.js","clothing-fit.js","prosthetic-fit.js","blue-cable-room-clean.webp","crew-cap-registered.webp","hood-hem.webp"].map(async file=>[
  file,await readFile(new URL("../src/"+file,import.meta.url)),
]));
const bootstrapSource=await readFile(new URL("../src/bootstrap.js",import.meta.url),"utf8");
const makerSource=await readFile(new URL("../src/maker.js",import.meta.url),"utf8");
inputs.set("maker.bundle.gz",makerBundle(inputs.get("maker.bundle.gz"),fitModules,bootstrapSource,makerSource));
for(const file of ["home-motion.js","home-wordmark.js","assets/home-portrait.webp","assets/home-terminal.ttf",
  "assets/portal-loop.mp4","assets/portal-poster.webp","assets/maker-home.css"]){
  inputs.set(file,await readFile(join(source,file)));
}
for(const file of ["interface-audio.js","interface-audio.css","portal-theme.css","portal-footer.js","portal-footer.css",
  "portal-header.js","portal-header.css","portal-badge.webp"]){
  inputs.set("assets/"+file,await readFile(join(arcadeAssets,file)));
}
const files=[...inputs.keys()].sort();
const pins=Object.fromEntries(files.map(file=>[file,hash(inputs.get(file))]));
await mkdir(output);
try{
 for(const [name,bytes] of inputs){
  const dest=join(output,"iq-pages",name);
  await mkdir(dirname(dest),{recursive:true});
  await writeFile(dest,bytes);
 }
 await mkdir(join(output,"iq-pages/.iqgit"));
 await writeFile(join(output,"iq-pages/.iqgit/index.json"),JSON.stringify(files)+"\n");
 const pagesBytes=[...inputs.values()].reduce((n,bytes)=>n+bytes.length,0);
 await mkdir(join(output,"evidence"));
 await writeFile(join(output,"evidence/registered-bundle-pins.json"),JSON.stringify({pagesBytes,sha256:pins},null,2)+"\n");
 await writeFile(join(output,"STAGING.json"),JSON.stringify({mode:"maker-only",scope:"maker",homepageIncluded:true,
  pagesBytes,files:files.length,arweaveReceiptsBound:false,uploadReady:false,mainnetWrites:0},null,2)+"\n");
 console.log(JSON.stringify({state:"STAGED",files:files.length,pagesBytes,output}));
}catch(error){
 await rm(output,{recursive:true,force:true});
 throw error;
}
