import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {copyFile,cp,mkdir,mkdtemp,readFile,readdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {assets} from "./public-config.mjs";

const temp=await mkdtemp(join(tmpdir(),"nubbies-stage-"));
const stage=join(temp,"pages-src","stage-public.mjs");
const output=join(temp,"out");
const input=join(temp,"config.json");
const rpc="https://api.mainnet-beta.solana.com/";
const collection="1".repeat(31)+"2";
const dummy={
  test:false,rpc,gateway:"https://gateway.iqlabs.dev",collection,
  iceServers:[{urls:"stun:stun.l.google.com:19302"}],
  cartridges:Object.fromEntries(["marioland","pacman","deluxe"].map(id=>[id,{
    filename:id+(id==="deluxe"?".gbc":".gb"),
    signature:"1".repeat(63)+"2",sha256:"a".repeat(64),compression:"gzip",size:65536,
  }])),
};
async function build(config,destination=output,artworkDirectory){
  await writeFile(input,JSON.stringify(config));
  return execFileSync(process.execPath,[stage,input,destination,...(artworkDirectory?[artworkDirectory]:[])],{stdio:"pipe"});
}
try{
  await mkdir(dirname(stage));
  await Promise.all([
    copyFile(new URL("./stage-public.mjs",import.meta.url),stage),
    copyFile(new URL("./public-config.mjs",import.meta.url),join(dirname(stage),"public-config.mjs")),
    cp(new URL("../pages-preview/",import.meta.url),join(temp,"pages-preview"),{recursive:true}),
  ]);
  // The public checkout omits these runtime files and images. This test
  // checks packaging and configuration with inert files, without booting ROMs.
  const fixtureAssets=[
    "assets/portal-badge.webp","assets/favicon.webp","assets/iq_logo.svg","assets/dmg-face.webp","assets/skybg.webp",
    "binjgb.js","binjgb.wasm","chain-sdk.js","gb_core-CDWzQp4a.js","gb_core_bg-C_KBr6uC.wasm","link-worker-CsCon2PA.js",
    "brotli/brotli_wasm.js","brotli/brotli_wasm_bg.wasm",
  ];
  for(const name of fixtureAssets)await writeFile(join(temp,"pages-preview",name),"staging fixture");
  await assert.rejects(build({...dummy,test:true}),/Set test to false/);
  for(const url of ["http://127.0.0.1:49553/","https://[::1]/","https://127.0.0.1/","https://arcade.local./"]){
    await assert.rejects(build({...dummy,rpc:url}),/public https/);
  }
  await assert.rejects(build({...dummy,rpc:"https://rpc.example.com/?api-key=secret"}),/without credentials/);
  await assert.rejects(build({...dummy,gatewayFallbacks:["http://127.0.0.1:3000/"]}),/public https/);
  await assert.rejects(build({...dummy,collection:"REPLACE_WITH_VERIFIED_NUBBIES_COLLECTION"}),/verified Nubbies collection/);
  await assert.rejects(build({...dummy,cartridges:{}}),/approved inscription/);
  await assert.rejects(build({...dummy,iceServers:[{urls:"turn:relay.example.com",credential:"secret"}]}),/Private relay credentials/);
  await assert.rejects(build({...dummy,access:"invalid"}),/access to open or holders/);
  const publicOpen=join(temp,"open");
  await build({...dummy,access:"open",collection:undefined,gatewayFallbacks:["https://gateway.solanainternet.com"]},publicOpen);
  const openConfig=JSON.parse(await readFile(join(publicOpen,"config.json"),"utf8"));
  assert.equal(openConfig.access,"open");
  assert.deepEqual(openConfig.gatewayFallbacks,["https://gateway.solanainternet.com/"]);
  assert.equal(Object.hasOwn(openConfig,"collection"),false);
  await build(dummy);
  await assert.rejects(build(dummy),/EEXIST/);
  const config=JSON.parse(await readFile(join(output,"config.json"),"utf8"));
  assert.equal(config.wsEndpoint,"wss://api.mainnet-beta.solana.com/");
  const index=await readFile(join(output,"index.html"),"utf8");
  assert.match(index,/connect-src 'self' https: wss:;/);
  assert.match(index,/id="solana-rpc"/);
  assert.doesNotMatch(index,/127\.0\.0\.1|local Solana test network|-cart-title\.png|marioland-title\.png/);
  const files=await readdir(output,{recursive:true});
  assert(!files.some(name=>/(?:\.gbc?$|title\.png$|wallet|rehearse|brotli)/i.test(name)));
  for(const required of ["NOTICE.md","connection-settings.js","multiplayer-mode.js","cartridge.js","protocol.js","replies.js","iqpages.json"])assert(files.includes(required));
  const stagedChain=await readFile(join(output,"chain.js"),"utf8");
  assert.doesNotMatch(stagedChain,/maxSupportedTransactionVersion\s*:\s*0\b/);
  assert.match(stagedChain,/maxSupportedTransactionVersion\s*:\s*1\b/);
  const mixed=structuredClone(dummy);
  mixed.cartridges.deluxe.compression="brotli";
  const compressed=join(temp,"compressed");
  await build(mixed,compressed);
  assert((await readdir(compressed,{recursive:true})).includes("brotli/brotli_wasm_bg.wasm"));
  const artwork=join(temp,"artwork");
  const artOutput=join(temp,"with-artwork");
  await mkdir(artwork);
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAKAAAACQAQAAAACnzl0tAAAAGklEQVR4nO3BAQ0AAADCoPdPbQ43oAAAgFcDC9AAAZhwEvoAAAAASUVORK5CYII=","base64");
  const images=Object.values(assets).map(({image})=>image+".png");
  await assert.rejects(build(dummy,artOutput,artwork),/ENOENT/);
  await writeFile(join(artwork,images[0]),"not a PNG");
  await assert.rejects(build(dummy,artOutput,artwork),/Expected a 160 × 144 PNG/);
  for(const file of images)await writeFile(join(artwork,file),png);
  await build(dummy,artOutput,artwork);
  const illustrated=await readFile(join(artOutput,"index.html"),"utf8");
  assert.doesNotMatch(illustrated,/file-cart-label/);
  for(const file of images){
    assert(illustrated.includes('src="assets/'+file+'"'));
    assert.deepEqual(await readFile(join(artOutput,"assets",file)),png);
  }
  console.log("PASS: public staging rejects local settings and preserves existing directories. Its file list contains only release dependencies.");
}finally{
  await rm(temp,{recursive:true,force:true});
}
