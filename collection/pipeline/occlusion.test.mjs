import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm,access,symlink} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {createHash} from 'node:crypto';import {createRequire} from 'node:module';
import {plan,renderCollection,loadPngSource} from './render-collection.mjs';
import {assembleCollection} from './assemble-collection.mjs';
const sharp=createRequire(import.meta.url)('sharp');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function fixture(t){
 const root=await mkdtemp(path.join(os.tmpdir(),'nubbies-occlusion-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const png=async(name,pixels)=>sharp(Buffer.from(pixels),{raw:{width:4,height:5,channels:4}}).png().toFile(path.join(root,name));
 const image=(color,points)=>Array.from({length:20},(_,i)=>points.includes(i)?color:[0,0,0,0]).flat();
 await png('bg.png',Array(20).fill([255,0,0,255]).flat());
 await png('body.png',image([255,255,255,255],[17]));
 await png('hair.png',image([0,255,0,255],[4,5,6,7,8,9,10,11]));
 await png('hat.png',image([0,0,255,255],[1]));await png('pin.png',image([255,255,0,255],[2]));
 await png('mask-a.png',Array.from({length:20},(_,i)=>[255,255,255,i===4?0:255]).flat());
 await png('mask-b.png',Array.from({length:20},(_,i)=>[255,255,255,i===7?0:255]).flat());
 const a=(id,file,count=4)=>({id,label:id,file,count});
 const config={name:'Conditional cap fixture',description:'Synthetic pixel proof',seed:'conditional-cap-v1',count:4,canvas:{width:4,height:5},outputFormat:'png',groups:[
  {name:'Background',role:'background',assets:[a('bg','bg.png')]},
  {name:'Body',role:'character',assets:[a('body','body.png')]},
  {name:'Hair',role:'overlay',assets:[a('hair','hair.png')]},
  {name:'Headwear',role:'overlay',assets:[a('no-hat',null,2),{...a('hat','hat.png',2),occlusion:{targetGroup:'Hair',maskFile:'mask-a.png'}}]},
  {name:'Pin',role:'overlay',assets:[a('no-pin',null,2),{...a('pin','pin.png',2),occlusion:{targetGroup:'Hair',maskFile:'mask-b.png'}}]}
 ]};return{root,config};
}
test('selected masks cut only registered Hair cumulatively, preserve originals/DNA/metadata and propagate source hashes',async t=>{
 const{root,config}=await fixture(t),original=await readFile(path.join(root,'hair.png')),snapshot=JSON.stringify(config);
 const unmasked=structuredClone(config);for(const g of unmasked.groups)for(const a of g.assets)delete a.occlusion;
 const base=await renderCollection(unmasked,root,path.join(root,'base'));
 const actual=await renderCollection(config,root,path.join(root,'masked'));
 assert.equal(JSON.stringify(config),snapshot);assert.deepEqual(await readFile(path.join(root,'hair.png')),original);
 assert.deepEqual(actual.items.map(i=>i.dna),base.items.map(i=>i.dna));assert.deepEqual(actual.actualTraitCounts,base.actualTraitCounts);
 assert.equal(Object.hasOwn(base,'maskSourceHashes'),false);
 assert.deepEqual(actual.maskSourceHashes,{'mask-a.png':sha(await readFile(path.join(root,'mask-a.png'))),'mask-b.png':sha(await readFile(path.join(root,'mask-b.png')))});
 for(const item of actual.items){
  const dna=JSON.parse(item.dna),{data,info}=await sharp(path.join(root,'masked',item.image)).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const pixel=i=>[...data.subarray(i*info.channels,i*info.channels+4)];
  assert.deepEqual(pixel(4),dna.includes('hat')?[255,0,0,255]:[0,255,0,255]);
  assert.deepEqual(pixel(7),dna.includes('pin')?[255,0,0,255]:[0,255,0,255]);
  assert.deepEqual(pixel(17),[255,255,255,255]);
  assert.deepEqual(JSON.parse(await readFile(path.join(root,'masked',item.metadata))),JSON.parse(await readFile(path.join(root,'base',item.metadata))));
  if(dna.includes('no-hat')&&dna.includes('no-pin'))assert.equal(item.sha256,base.items.find(x=>x.dna===item.dna).sha256);
 }
 const assembled=await assembleCollection({name:'Mask provenance',supply:4,families:[{id:'masked',directory:'masked'}]},root,path.join(root,'assembled'));
 assert.deepEqual(assembled.families[0].maskSourceHashes,actual.maskSourceHashes);
 const file=path.join(root,'masked/preview-manifest.json');await writeFile(file,JSON.stringify({...actual,maskSourceHashes:{'mask-a.png':'invalid'}}));
 await assert.rejects(assembleCollection({name:'Invalid provenance',supply:4,families:[{id:'masked',directory:'masked'}]},root,path.join(root,'invalid-assembly')),/mask source hashes/);
});
test('occlusion cannot target a body/background/underlay/self/later group or belong to None',async t=>{
 const{config}=await fixture(t);
 for(const targetGroup of ['Body','Background','Headwear','Pin','Missing']){
  const c=structuredClone(config);c.groups[3].assets[1].occlusion.targetGroup=targetGroup;assert.throws(()=>plan(c),/earlier overlay target/);
 }
 const underlay=structuredClone(config);underlay.groups.splice(1,0,{name:'Clothing',role:'underlay',assets:[{id:'shirt',label:'shirt',file:'body.png',count:4}]});underlay.groups[4].assets[1].occlusion.targetGroup='Clothing';assert.throws(()=>plan(underlay),/earlier overlay target/);
 const none=structuredClone(config);none.groups[3].assets[0].occlusion={targetGroup:'Hair',maskFile:'mask-a.png'};assert.throws(()=>plan(none),/visible overlay/);
 const body=structuredClone(config);body.groups[1].assets[0].occlusion={targetGroup:'Hair',maskFile:'mask-a.png'};assert.throws(()=>plan(body),/visible overlay/);
 const blank=structuredClone(config);blank.groups[3].assets[1].occlusion.maskFile='';assert.throws(()=>plan(blank),/visible overlay/);
});
test('mask loading rejects outside-root paths/symlinks, non-PNG, wrong canvas and unusable alpha before export',async t=>{
 const{root,config}=await fixture(t);let n=0;
 const reject=async(file,pattern)=>{const c=structuredClone(config);c.groups[3].assets[1].occlusion.maskFile=file;const out=path.join(root,'invalid-'+n++);await assert.rejects(renderCollection(c,root,out),pattern);await assert.rejects(access(out),/ENOENT/);};
 await sharp({create:{width:4,height:5,channels:3,background:'#ffffff'}}).png().toFile(path.join(root,'opaque.png'));
 await sharp({create:{width:4,height:5,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).png().toFile(path.join(root,'empty.png'));
 await sharp({create:{width:2,height:2,channels:4,background:'#ffffff'}}).png().toFile(path.join(root,'small.png'));
 await sharp({create:{width:4,height:5,channels:3,background:'#ffffff'}}).jpeg().toFile(path.join(root,'fake.png'));
 await reject('opaque.png',/alpha channel/);
 await reject('small.png',/canvas dimensions/);await reject('fake.png',/static PNG/);
 await reject('../outside.png',/outside configured root/);
 const outside=await mkdtemp(path.join(os.tmpdir(),'nubbies-outside-mask-'));t.after(()=>rm(outside,{recursive:true,force:true}));
 await writeFile(path.join(outside,'mask.png'),await readFile(path.join(root,'mask-a.png')));await symlink(path.join(outside,'mask.png'),path.join(root,'escape.png'));
 await reject('escape.png',/outside configured root/);
});

test('soft, identity and zero RGBA masks are valid while empty and opaque visible layers remain rejected',async t=>{
 const {root,config}=await fixture(t);
 for(const alpha of [0,25,255]){
  const name='constant-'+alpha+'.png';await sharp({create:{width:4,height:5,channels:4,background:{r:255,g:255,b:255,alpha:alpha/255}}}).png().toFile(path.join(root,name));
  await loadPngSource(name,root,{mask:true,canvas:config.canvas});
  if(alpha===0||alpha===255)await assert.rejects(loadPngSource(name,root,{transparent:true}),/real transparency/);
  const c=structuredClone(config);c.count=1;for(const g of c.groups)for(const a of g.assets)a.count=['bg','body','hair','hat','no-pin'].includes(a.id)?1:0;c.groups[3].assets[1].occlusion.maskFile=name;
  const out=path.join(root,'constant-out-'+alpha);await renderCollection(c,root,out);const raw=await sharp(path.join(out,'1.png')).raw().toBuffer();assert.ok(Math.abs(raw[4*4+1]-alpha)<=1,'actual rendered hair alpha must follow the mask');
 }
});
