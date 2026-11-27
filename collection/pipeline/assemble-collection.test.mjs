import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,access} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';import{createHash}from'node:crypto';import{createRequire}from'node:module';
import {assembleCollection} from './assemble-collection.mjs';
const sharp=createRequire(import.meta.url)('sharp');
async function fixture(t){
 const root=await mkdtemp(path.join(os.tmpdir(),'nubbies-family-'));t.after(()=>rm(root,{recursive:true,force:true}));
 for(const [family,colors]of [['rest',['#ff0000','#00ff00']],['pocket',['#0000ff','#ffff00']]]){
  await mkdir(path.join(root,family));const items=[];
  for(const[index,color]of colors.entries()){
   const image=(index+1)+'.webp',metadata=(index+1)+'.json';const bytes=await sharp({create:{width:4,height:5,channels:3,background:color}}).webp().toBuffer();
   await writeFile(path.join(root,family,image),bytes);await writeFile(path.join(root,family,metadata),JSON.stringify({name:'Old '+image,image,attributes:[{trait_type:'Pose',value:family}],properties:{files:[{uri:image,type:'image/webp'}]}}));
   items.push({image,metadata,dna:JSON.stringify([family,color]),sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length});
  }
  await writeFile(path.join(root,family,'preview-manifest.json'),JSON.stringify({canvas:{width:4,height:5},sourceHashes:{},items}));
 }
 return {root,spec:{name:'Nubbies',supply:4,families:[{id:'rest',directory:'rest'},{id:'pocket',directory:'pocket'}]}};
}
test('pose-family assembly renumbers image and metadata references and preserves sources',async t=>{
 const {root,spec}=await fixture(t),source=await readFile(path.join(root,'pocket','1.json')),out=path.join(root,'assembled');
 const m=await assembleCollection(spec,root,out);assert.equal(m.items.length,4);assert.deepEqual(m.actualTraitCounts,{'Pose: rest':2,'Pose: pocket':2});
 const data=JSON.parse(await readFile(path.join(out,'3.json')));assert.equal(data.name,'Nubbies #3');assert.equal(data.image,'3.webp');assert.equal(data.properties.files[0].uri,'3.webp');assert.deepEqual(await readFile(path.join(root,'pocket','1.json')),source);
 await assert.rejects(assembleCollection(spec,root,out),/already exists/);
});
test('PNG masters assemble with accurate metadata while mixed master/preview formats are rejected',async t=>{
 const {root,spec}=await fixture(t);
 for(const name of ['rest','pocket']) {
  const family=path.join(root,name),file=path.join(family,'preview-manifest.json'),manifest=JSON.parse(await readFile(file));
  for(const item of manifest.items){
   const bytes=await sharp(path.join(family,item.image)).png().toBuffer();item.image=item.image.replace('.webp','.png');item.sha256=createHash('sha256').update(bytes).digest('hex');item.bytes=bytes.length;await writeFile(path.join(family,item.image),bytes);
   const metaFile=path.join(family,item.metadata),meta=JSON.parse(await readFile(metaFile));meta.image=item.image;meta.properties.files=[{uri:item.image,type:'image/png'}];await writeFile(metaFile,JSON.stringify(meta));
  }
  await writeFile(file,JSON.stringify(manifest));
  if(name==='rest')await assert.rejects(assembleCollection(spec,root,path.join(root,'mixed')),/one image format/);
 }
 const out=path.join(root,'png'),result=await assembleCollection(spec,root,out);assert.deepEqual(result.items.map(i=>i.image),['1.png','2.png','3.png','4.png']);
 for(const item of result.items){const meta=JSON.parse(await readFile(path.join(out,item.metadata)));assert.equal((await sharp(path.join(out,item.image)).metadata()).format,'png');assert.equal(meta.properties.files[0].type,'image/png');assert.equal(meta.image,item.image);}
 const metaFile=path.join(root,'rest','1.json'),meta=JSON.parse(await readFile(metaFile));meta.properties.files[0].type='image/webp';await writeFile(metaFile,JSON.stringify(meta));await assert.rejects(assembleCollection(spec,root,path.join(root,'bad-mime')),/metadata/);
});
test('wrong supply and duplicate artwork cannot be padded into a collection',async t=>{
 const {root,spec}=await fixture(t);spec.supply=6900;await assert.rejects(assembleCollection(spec,root,path.join(root,'wrong')),/Expected exact supply/);await assert.rejects(access(path.join(root,'wrong')),/ENOENT/);
 spec.supply=4;spec.families[1].directory='rest';await assert.rejects(assembleCollection(spec,root,path.join(root,'duplicate')),/Duplicate artwork/);await assert.rejects(access(path.join(root,'duplicate')),/ENOENT/);
});
test('tampered artwork, bad metadata and unsafe filenames are rejected before output',async t=>{
 const {root,spec}=await fixture(t),out=path.join(root,'bad');const p=path.join(root,'rest','1.webp'),bytes=await readFile(p);await writeFile(p,Buffer.from('tampered'));await assert.rejects(assembleCollection(spec,root,out),/hash\/size/);await writeFile(p,bytes);
 const meta=path.join(root,'rest','1.json'),saved=await readFile(meta);await writeFile(meta,JSON.stringify({image:'wrong.webp',attributes:[],properties:{files:[]}}));await assert.rejects(assembleCollection(spec,root,out),/metadata/);await writeFile(meta,saved);
 const manifest=path.join(root,'rest','preview-manifest.json'),m=JSON.parse(await readFile(manifest));m.items[0].image='../private.webp';await writeFile(manifest,JSON.stringify(m));await assert.rejects(assembleCollection(spec,root,out),/Unsafe/);await assert.rejects(access(out),/ENOENT/);
});

test('a matching hash cannot disguise PNG bytes or incorrect canvas dimensions',async t=>{
 const {root,spec}=await fixture(t),out=path.join(root,'invalid-image');
 const file=path.join(root,'rest','1.webp'),manifestFile=path.join(root,'rest','preview-manifest.json');
 const manifest=JSON.parse(await readFile(manifestFile));
 for(const format of ['png','webp']){
  const bytes=await sharp({create:{width:2,height:3,channels:3,background:'#ff00ff'}}).toFormat(format).toBuffer();
  await writeFile(file,bytes);manifest.items[0].sha256=createHash('sha256').update(bytes).digest('hex');manifest.items[0].bytes=bytes.length;await writeFile(manifestFile,JSON.stringify(manifest));
  await assert.rejects(assembleCollection(spec,root,out),/format\/dimensions/);await assert.rejects(access(out),/ENOENT/);
 }
});

test('edition ordering can mix pose families reproducibly without changing counts or source files',async t=>{
 const {root,spec}=await fixture(t);spec.editionSeed='nubbies-edition-order-v1';
 const a=await assembleCollection(spec,root,path.join(root,'a')),b=await assembleCollection(spec,root,path.join(root,'b'));
 assert.equal(a.editionSeed,spec.editionSeed);assert.deepEqual(a.items,b.items);assert.deepEqual(a.actualTraitCounts,{'Pose: rest':2,'Pose: pocket':2});assert.equal(new Set(a.items.map(i=>i.sha256)).size,4);
 for(const i of a.items){const meta=JSON.parse(await readFile(path.join(root,'a',i.metadata)));assert.equal(meta.image,i.image);assert.equal(meta.properties.files[0].uri,i.image);}
});
