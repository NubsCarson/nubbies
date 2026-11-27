import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {stageBoundPages} from "./bind-arweave-receipts.mjs";

const hash=value=>createHash("sha256").update(value).digest("hex");
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),"nubbies-bind-check-"));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const pages=join(root,"iq-pages");
 await mkdir(join(pages,".iqgit"),{recursive:true});
 await mkdir(join(root,"evidence"));
 const image=Buffer.from("small image fixture");
 const id=createHash("sha256").update(root).digest("base64url");
 const files={
  "index.html":"<!doctype html><title>Maker fixture</title>",
  "art-source.json":JSON.stringify({gateways:["https://fixture.example/raw/"],art:{
   "fixture.webp":{id:"~".repeat(43),bytes:image.length,sha256:hash(image),contentType:"image/webp"}
  }})
 };
 await Promise.all(Object.entries(files).map(([name,data])=>writeFile(join(pages,name),data)));
 await writeFile(join(pages,".iqgit/index.json"),JSON.stringify(Object.keys(files)));
 await writeFile(join(root,"STAGING.json"),JSON.stringify({mode:"maker-only",scope:"maker",files:2}));
 await writeFile(join(root,"evidence/registered-bundle-pins.json"),
  JSON.stringify({sha256:Object.fromEntries(Object.entries(files).map(([name,data])=>[name,hash(data)]))}));
 return {root,pages,out:join(root,"bound"),image,id,receipts:{"fixture.webp":{id,sha256:hash(image)}}};
}

test("requires the exact receipt and rechecks bytes before publishing",async t=>{
 const f=await fixture(t);
 const requests=t.mock.method(globalThis,"fetch",async url=>{
  assert.equal(new URL(url).pathname,"/raw/"+f.id);
  return new Response(f.image,{headers:{"Content-Length":String(f.image.length)}});
 });
 await assert.rejects(stageBoundPages({},f.out,f.root),/one upload receipt per art file/);
 assert.equal(requests.mock.callCount(),0);
 const result=await stageBoundPages(f.receipts,f.out,f.root);
 assert.equal(result.verifiedArt,1);
 const manifest=JSON.parse(await readFile(join(f.out,"art-source.json"),"utf8"));
 assert.equal(manifest.art["fixture.webp"].id,f.id);
 assert.equal(JSON.parse(await readFile(join(f.pages,"art-source.json"),"utf8")).art["fixture.webp"].id,"~".repeat(43));
 await assert.rejects(stageBoundPages(f.receipts,f.out,f.root),{code:"EEXIST"});
});

test("rejects edits while gateway verification is in progress",async t=>{
 const f=await fixture(t);
 t.mock.method(globalThis,"fetch",async()=>{
  await writeFile(join(f.pages,"index.html"),"unreviewed change");
  return new Response(f.image,{headers:{"Content-Length":String(f.image.length)}});
 });
 await assert.rejects(stageBoundPages(f.receipts,f.out,f.root),/Pages file differs from the rehearsed bundle/);
});

test("rejects an arcade cost fixture",async t=>{
 const f=await fixture(t);
 await writeFile(join(f.root,"STAGING.json"),JSON.stringify({mode:"local-cost-fixture",scope:"maker",files:2}));
 await assert.rejects(stageBoundPages(f.receipts,f.out,f.root),/reviewed maker-only/);
});
