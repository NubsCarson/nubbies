import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdtemp,writeFile,readFile,access,rm,mkdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {plan,renderCollection} from './render-collection.mjs';
const sharp=createRequire(import.meta.url)('sharp');
const privateCatalog=new URL('../collection-separated-v2.json',import.meta.url);
const privateManifest=new URL('../exports/separated-proof-v2/preview-manifest.json',import.meta.url);
function config(){return {name:'Test',description:'Synthetic pipeline fixture',seed:'review-v1',count:2,canvas:{width:4,height:5},groups:[
  {name:'Background',role:'background',assets:[{id:'red',label:'Red',file:'red.png',weight:1},{id:'blue',label:'Blue',file:'blue.png',weight:1}]},
  {name:'Pose bundle',role:'character',assets:[{id:'pose',label:'Fixed coherent hand/prop pose',file:'pose.png',weight:1}]},
]};}
test('seeded recipes are reproducible and unique without mutating config',()=>{
  const c=config(),before=JSON.stringify(c);assert.deepEqual(plan(c),plan(c));assert.equal(new Set(plan(c).map(r=>r.dna)).size,2);assert.equal(JSON.stringify(c),before);
});
test('compatibility rejects impossible combinations and excess supply',()=>{
  const c=config();c.groups[1].assets[0].requires={Background:['red']};c.count=1;assert.equal(plan(c)[0].chosen.Background.id,'red');c.count=2;assert.throws(()=>plan(c),/only 1/);
});
test('invalid references, duplicate assets and out-of-range canvas fail before render',()=>{
  const c=config();c.groups[1].assets[0].excludes={Background:['missing']};assert.throws(()=>plan(c),/compatibility/);
  const d=config();d.groups[1].assets[0].id='red';assert.throws(()=>plan(d),/duplicate asset/);
  const e=config();e.canvas.width=10000;assert.throws(()=>plan(e),/canvas/);
  const f=config();f.outputFormat='jpeg';assert.throws(()=>plan(f),/Output format/);
});
test('real alpha composition exports matching metadata, dimensions, hashes and refuses overwrite',async(t)=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'nubbies-pipeline-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  for(const [name,color] of [['red','#cc2222'],['blue','#2222cc']])await sharp({create:{width:4,height:5,channels:4,background:color}}).png().toFile(path.join(dir,name+'.png'));
  await sharp({create:{width:2,height:2,channels:4,background:'#eeeeee'}}).extend({top:1,bottom:2,left:1,right:1,background:{r:0,g:0,b:0,alpha:0}}).png().toFile(path.join(dir,'pose.png'));
  for(const format of ['webp','png']) {
    const c=config();if(format==='png')c.outputFormat='png';
    const out=path.join(dir,format),m=await renderCollection(c,dir,out);assert.equal(m.items.length,2);assert.notEqual(m.items[0].sha256,m.items[1].sha256);
    for(const item of m.items){const d=JSON.parse(await readFile(path.join(out,item.metadata),'utf8'));assert.equal(d.image,item.image);assert.equal(d.properties.files[0].type,'image/'+format);assert.equal(d.attributes.length,2);const meta=await sharp(path.join(out,item.image)).metadata();assert.equal(meta.format,format);assert.equal(meta.width,4);assert.equal(meta.height,5);}
    await assert.rejects(renderCollection(c,dir,out),/already exists/);
  }
});
test('missing production layers cannot leave a fake export directory',async(t)=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'nubbies-missing-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const out=path.join(dir,'out');await assert.rejects(renderCollection(config(),dir,out),/ENOENT/);await assert.rejects(access(out),/ENOENT/);
});
test('an overlay cannot precede the character or hide it with an opaque sheet',async(t)=>{
  const c=config();const overlay={name:'Accessory',role:'overlay',assets:[{id:'opaque',label:'Opaque sheet',file:'opaque.png',weight:1}]};
  c.groups.splice(1,0,overlay);assert.throws(()=>plan(c),/background first/);
  c.groups=[c.groups[0],c.groups[2],overlay];
  const dir=await mkdtemp(path.join(os.tmpdir(),'nubbies-overlay-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  for(const name of ['red','blue','opaque'])await sharp({create:{width:4,height:5,channels:4,background:'#2222cc'}}).png().toFile(path.join(dir,name+'.png'));
  await sharp({create:{width:2,height:2,channels:4,background:'#eeeeee'}}).extend({top:1,bottom:2,left:1,right:1,background:{r:0,g:0,b:0,alpha:0}}).png().toFile(path.join(dir,'pose.png'));
  await assert.rejects(renderCollection(c,dir,path.join(dir,'out')),/real transparency/);
  await assert.rejects(access(path.join(dir,'out')),/ENOENT/);
});
test('registered garment underlays preserve foreground contacts and export complete chosen traits',async(t)=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'nubbies-registration-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const c=config();c.count=1;c.groups[0].assets=c.groups[0].assets.slice(0,1);
  await sharp({create:{width:4,height:5,channels:4,background:'#cc2222'}}).png().toFile(path.join(dir,'red.png'));
  for(const [name,color] of [['pose','#eeeeee'],['shirt','#22cc22']])await sharp({create:{width:2,height:2,channels:4,background:color}}).extend({top:1,bottom:2,left:1,right:1,background:{r:0,g:0,b:0,alpha:0}}).png().toFile(path.join(dir,name+'.png'));
  c.groups.splice(1,0,{name:'Clothing',role:'underlay',assets:[{id:'shirt',label:'Aligned shirt',file:'shirt.png',weight:1,registration:{source:{left:1,top:1,width:2,height:2},target:{left:0,top:3,width:4,height:2}}}]});
  c.groups[2].assets[0].requires={Clothing:['shirt']};
  const out=path.join(dir,'out');await renderCollection(c,dir,out);
  const data=JSON.parse(await readFile(path.join(out,'1.json'),'utf8'));assert.equal(data.attributes.find(a=>a.trait_type==='Clothing').value,'Aligned shirt');
  const {data:pixels,info}=await sharp(path.join(out,'1.webp')).raw().toBuffer({resolveWithObject:true});
  const pixel=(x,y)=>[...pixels.subarray((y*info.width+x)*info.channels,(y*info.width+x)*info.channels+3)];
  const contact=pixel(1,1),garment=pixel(1,4);assert.ok(contact.every(c=>c>150));assert.ok(garment[1]>garment[0]+40&&garment[1]>garment[2]+40);
  c.groups[1].assets[0].registration.target.left=3;
  await assert.rejects(renderCollection(c,dir,path.join(dir,'invalid')),/registration/);
  await assert.rejects(access(path.join(dir,'invalid')),/ENOENT/);
});

test('strap layers cannot silently attach to a newly added mug body',
  {skip: !existsSync(privateCatalog) && 'Requires the original collection catalog'}, async()=>{
  const c=JSON.parse(await readFile(privateCatalog,'utf8'));
  const bodies=c.groups.find(g=>g.name==='Body/pose');
  bodies.assets.push({id:'mug-foreground',label:'Mug pose fixture',file:'not-rendered.png',weight:1});
  for(const recipe of plan(c))assert.equal(recipe.chosen['Body/pose'].id,'founder-strap-foreground');
  bodies.assets=bodies.assets.filter(a=>a.id==='mug-foreground');
  for(const group of c.groups)for(const asset of group.assets)if(asset.requires?.['Body/pose'])delete asset.requires['Body/pose'];
  const clothes=c.groups.find(g=>g.name==='Clothing');
  for(const asset of clothes.assets)asset.excludes={'Body/pose':['mug-foreground']};
  c.count=1;assert.throws(()=>plan(c),/found only 0 compatible/);
});


function quotaConfig(){
  const c=config();c.count=4;c.seed='exact-counts-v1';
  c.groups[0].assets.forEach(a=>{a.count=2;delete a.weight;});
  c.groups[1].assets=[{id:'strap',label:'Strap',file:'strap.png',count:2,requires:{Background:['red']}},{id:'mug',label:'Mug',file:'mug.png',count:2,excludes:{Background:['red']}}];
  c.groups.push({name:'Badge',role:'overlay',assets:[{id:'star',label:'Star',file:'star.png',count:2},{id:'moon',label:'Moon',file:'moon.png',count:2},{id:'unused',label:'Unused',file:'unused.png',count:0}]});
  return c;
}
test('explicit quotas return deterministic unique compatible recipes with exact totals',()=>{
  const c=quotaConfig(),before=JSON.stringify(c),rows=plan(c);
  assert.deepEqual(rows,plan(c));assert.equal(JSON.stringify(c),before);assert.equal(new Set(rows.map(r=>r.dna)).size,4);
  for(const group of c.groups)for(const asset of group.assets)assert.equal(rows.filter(r=>r.chosen[group.name].id===asset.id).length,asset.count);
  for(const row of rows)if(row.chosen['Pose bundle'].id==='strap')assert.equal(row.chosen.Background.id,'red');
});
test('partial, invalid, ambiguous or mismatched quotas fail rather than falling back to weights',()=>{
  const partial=quotaConfig();delete partial.groups[0].assets[0].count;assert.throws(()=>plan(partial),/count on every asset/);
  const negative=quotaConfig();negative.groups[0].assets[0].count=-1;assert.throws(()=>plan(negative),/nonnegative integer/);
  const fractional=quotaConfig();fractional.groups[0].assets[0].count=1.5;assert.throws(()=>plan(fractional),/nonnegative integer/);
  const mismatch=quotaConfig();mismatch.groups[0].assets[0].count=1;assert.throws(()=>plan(mismatch),/sum to collection count/);
  const labels=quotaConfig();labels.groups[0].assets[1].label=labels.groups[0].assets[0].label;assert.throws(()=>plan(labels),/distinct labels/);
});
test('exact quotas reject provably excessive unique capacity and report bounded constraint failure honestly',()=>{
  const capacity=quotaConfig();capacity.groups[0].assets[0].count=5;capacity.groups[0].assets[1].count=0;capacity.count=5;
  capacity.groups[1].assets[0].count=4;capacity.groups[1].assets[1].count=1;
  capacity.groups[2].assets[0].count=3;capacity.groups[2].assets[1].count=2;
  assert.throws(()=>plan(capacity),/only 4 combinations/);
  const marginal=quotaConfig();marginal.groups.pop();marginal.groups[0].assets[0].count=3;marginal.groups[0].assets[1].count=1;
  assert.throws(()=>plan(marginal),/exceeds its unique combination capacity/);
  const constrained=quotaConfig();constrained.groups[1].assets.forEach(a=>a.requires={Background:['red']});
  assert.throws(()=>plan(constrained),/bounded search budget; feasibility is unproven/);
});
test('a 6900-item dry plan preserves exact rare counts without pretending artwork exists',()=>{
  const asset=(id,count)=>({id,label:id,file:id+'.png',count});
  const c={seed:'6900-draft-quotas',count:6900,canvas:{width:4,height:5},groups:[
    {name:'Background',role:'background',assets:Array.from({length:100},(_,i)=>asset('bg'+i,69))},
    {name:'Body',role:'character',assets:[asset('rare3',3),asset('rare10',10),asset('rare50',50),asset('common',6837)]},
    {name:'Badge',role:'overlay',assets:Array.from({length:100},(_,i)=>asset('badge'+i,69))}
  ]};
  const rows=plan(c);assert.equal(rows.length,6900);assert.equal(new Set(rows.map(r=>r.dna)).size,6900);
  assert.deepEqual(rows.map(r=>r.dna),plan(c).map(r=>r.dna));
  for(const group of c.groups)for(const a of group.assets)assert.equal(rows.filter(r=>r.chosen[group.name].id===a.id).length,a.count);
});
test('existing weighted catalog recipes remain identical to their saved manifest',
  {skip: (!existsSync(privateCatalog)||!existsSync(privateManifest)) && 'Requires the original catalog and saved manifest'}, async()=>{
  const c=JSON.parse(await readFile(privateCatalog,'utf8'));
  const m=JSON.parse(await readFile(privateManifest,'utf8'));
  assert.deepEqual(plan(c).map(r=>r.dna),m.items.map(i=>i.dna));
});
test('exact-count render reports actual metadata counts and fails before export if required art is missing',async(t)=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'nubbies-exact-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const c=config();c.groups[0].assets.forEach(a=>a.count=1);c.groups[1].assets[0].count=2;
  c.groups[1].assets.push({id:'unused-art',label:'Unused art',file:'not-created.png',count:0});
  for(const [name,color] of [['red','#cc2222'],['blue','#2222cc']])await sharp({create:{width:4,height:5,channels:4,background:color}}).png().toFile(path.join(dir,name+'.png'));
  await sharp({create:{width:2,height:2,channels:4,background:'#eeeeee'}}).extend({top:1,bottom:2,left:1,right:1,background:{r:0,g:0,b:0,alpha:0}}).png().toFile(path.join(dir,'pose.png'));
  const out=path.join(dir,'out'),m=await renderCollection(c,dir,out);
  assert.deepEqual(m.actualTraitCounts,{'Background: Red':1,'Pose bundle: Fixed coherent hand/prop pose':2,'Background: Blue':1});
  assert.match(m.rarityNote,/Explicit per-asset counts were certified/);assert.equal(m.sourceHashes['unused-art'],undefined);
  c.groups[1].assets[0].file='missing.png';await assert.rejects(renderCollection(c,dir,path.join(dir,'missing')),/ENOENT/);await assert.rejects(access(path.join(dir,'missing')),/ENOENT/);
});


test('optional overlays render real artwork or None with accurate metadata in weighted and exact modes',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'nubbies-optional-overlay-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  await sharp({create:{width:4,height:5,channels:4,background:'#cc2222'}}).png().toFile(path.join(dir,'red.png'));
  await sharp({create:{width:2,height:2,channels:4,background:'#eeeeee'}}).extend({top:1,bottom:2,left:1,right:1,background:{r:0,g:0,b:0,alpha:0}}).png().toFile(path.join(dir,'pose.png'));
  await sharp({create:{width:2,height:1,channels:4,background:'#2222cc'}}).extend({top:0,bottom:4,left:1,right:1,background:{r:0,g:0,b:0,alpha:0}}).png().toFile(path.join(dir,'hat.png'));
  const baseline=config();baseline.count=1;baseline.groups[0].assets=baseline.groups[0].assets.slice(0,1);
  const withoutOverlay=await renderCollection(baseline,dir,path.join(dir,'baseline'));
  for(const mode of ['weighted','exact']){
    const c=config();c.groups[0].assets=c.groups[0].assets.slice(0,1);
    c.groups.push({name:'Headwear',role:'overlay',assets:[{id:'none',label:'None',file:null,weight:1},{id:'hat',label:'Blue hat',file:'hat.png',weight:1}]});
    if(mode==='exact')for(const group of c.groups)for(const asset of group.assets){asset.count=group.name==='Headwear'?1:2;delete asset.weight;}
    const out=path.join(dir,mode),m=await renderCollection(c,dir,out);
    assert.equal(m.items.length,2);assert.equal(new Set(m.items.map(i=>i.sha256)).size,2);
    assert.equal(m.actualTraitCounts['Headwear: None'],1);assert.equal(m.actualTraitCounts['Headwear: Blue hat'],1);
    assert.equal(Object.hasOwn(m.sourceHashes,'none'),false);assert.equal(typeof m.sourceHashes.hat,'string');
    const values=[];for(const item of m.items){const meta=JSON.parse(await readFile(path.join(out,item.metadata)));const value=meta.attributes.find(a=>a.trait_type==='Headwear').value;values.push(value);if(value==='None')assert.equal(item.sha256,withoutOverlay.items[0].sha256);assert.equal(meta.image,item.image);assert.equal(meta.properties.files[0].uri,item.image);}
    assert.deepEqual(values.sort(),['Blue hat','None']);
  }
});
test('None requires an explicit null file in an optional layer and may occur only once per group',()=>{
  for(const index of [0,1]){const c=config();c.groups[index].assets[0].file=null;assert.throws(()=>plan(c),/Only overlay or underlay assets/);}
  const underlay=config();underlay.groups.splice(1,0,{name:'Clothing',role:'underlay',assets:[{id:'empty-shirt',label:'None',file:null,weight:1}]});assert.equal(plan(underlay).length,2);
  const absent=config();delete absent.groups[1].assets[0].file;assert.throws(()=>plan(absent),/Invalid or duplicate asset/);
  const blank=config();blank.groups[1].assets[0].file=' ';assert.throws(()=>plan(blank),/Invalid or duplicate asset/);
  const duplicate=config();duplicate.groups.push({name:'Headwear',role:'overlay',assets:[{id:'none-a',label:'None A',file:null,weight:1},{id:'none-b',label:'None B',file:null,weight:1}]});assert.throws(()=>plan(duplicate),/at most one None asset/);
});

test('uniform full Cartesian exact catalogs remain solvable when swap repair stalls',()=>{
 const c={name:'Dense headwear grid',seed:'headwear-bold-short-v3',count:648,canvas:{width:4,height:5},groups:[]};
 for(const[name,role,n]of [['Background','background',6],['Clothing','underlay',1],['Expression','underlay',3],['Pose','character',1],['Hair','overlay',4],['Headwear','overlay',9]])c.groups.push({name,role,assets:Array.from({length:n},(_,i)=>({id:name+'-'+i,label:name+' '+i,file:'fixture.png',count:648/n}))});
 const a=plan(c),b=plan(c);assert.equal(a.length,648);assert.equal(new Set(a.map(x=>x.dna)).size,648);assert.deepEqual(a.map(x=>x.dna),b.map(x=>x.dna));
 for(const g of c.groups)for(const asset of g.assets)assert.equal(a.filter(x=>x.chosen[g.name].id===asset.id).length,asset.count);
});

test('matched artwork can emit separate Pose and Hand traits without leaking the internal slot',async t=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'nubbies-pose-hand-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const c={name:'Pair proof',description:'Synthetic matched artwork fixture',seed:'pair-v1',count:4,canvas:{width:4,height:5},groups:[{name:'Background',role:'background',assets:[{id:'bg',label:'Plain',file:'bg.png',count:4}]},{name:'Matched artwork',role:'character',emitTrait:false,assets:[]}]};
 await sharp({create:{width:4,height:5,channels:3,background:'#eeeeee'}}).png().toFile(path.join(dir,'bg.png'));
 for(const[pose,hand,color]of [['Rest','Short','#ee2222'],['Rest','Joined','#22ee22'],['Book','Short','#2222ee'],['Book','Joined','#eeee22']]){
  const id=pose+'-'+hand;await sharp({create:{width:2,height:2,channels:4,background:color}}).extend({top:1,bottom:2,left:1,right:1,background:{r:0,g:0,b:0,alpha:0}}).png().toFile(path.join(dir,id+'.png'));
  c.groups[1].assets.push({id,label:id,file:id+'.png',count:1,fixedAttributes:[{trait_type:'Pose',value:pose},{trait_type:'Hand / limb',value:hand}]});
 }
 const out=path.join(dir,'out'),m=await renderCollection(c,dir,out);assert.equal(m.items.length,4);assert.equal(m.actualTraitCounts['Pose: Rest'],2);assert.equal(m.actualTraitCounts['Hand / limb: Short'],2);
 for(const item of m.items){const d=JSON.parse(await readFile(path.join(out,item.metadata)));assert.deepEqual(d.attributes.map(a=>a.trait_type).sort(),['Background','Hand / limb','Pose']);}
 c.groups[1].emitTrait='false';assert.throws(()=>plan(c),/emitTrait/);
});

test('optional back equipment renders behind the character or is absent with exact metadata',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'nubbies-optional-underlay-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  await sharp({create:{width:4,height:5,channels:4,background:'#cc2222'}}).png().toFile(path.join(dir,'red.png'));
  await sharp({create:{width:2,height:2,channels:4,background:'#eeeeee'}}).extend({top:1,bottom:2,left:1,right:1,background:'#00000000'}).png().toFile(path.join(dir,'pose.png'));
  await sharp({create:{width:3,height:2,channels:4,background:'#2222cc'}}).extend({top:1,bottom:2,left:0,right:1,background:'#00000000'}).png().toFile(path.join(dir,'shield.png'));
  const c={...config(),count:2,outputFormat:'png'};c.groups[0].assets=[{id:'red',label:'Red',file:'red.png',count:2}];c.groups[1].assets=[{id:'pose',label:'Pose',file:'pose.png',count:2}];
  c.groups.splice(1,0,{name:'Back equipment',role:'underlay',assets:[{id:'none',label:'None',file:null,count:1},{id:'shield',label:'Shield',file:'shield.png',count:1}]});
  const output=path.join(dir,'output'),manifest=await renderCollection(c,dir,output);assert.equal(manifest.actualTraitCounts['Back equipment: None'],1);assert.equal(manifest.actualTraitCounts['Back equipment: Shield'],1);
  for(const item of manifest.items){const{data,info}=await sharp(path.join(output,item.image)).ensureAlpha().raw().toBuffer({resolveWithObject:true});const pixel=(x,y)=>[...data.subarray((y*info.width+x)*4,(y*info.width+x)*4+3)];const shield=JSON.parse(item.dna).includes('shield');assert.deepEqual(pixel(0,1),shield?[34,34,204]:[204,34,34]);assert.deepEqual(pixel(1,1),[238,238,238]);const metadata=JSON.parse(await readFile(path.join(output,item.metadata)));assert.equal(metadata.attributes.find(a=>a.trait_type==='Back equipment').value,shield?'Shield':'None');}
});

function logicalParityConfig(){return{seed:'three-way-logical-quota-proof',count:4,canvas:{width:1254,height:1254},groups:['A','B','C'].map((name,i)=>({name,role:i===0?'background':i===1?'character':'overlay',assets:[0,1].map(bit=>({id:name+bit,label:name+' '+bit,bit,count:2}))}))};}
test('art-free exact planning honors a three-way relation and every marginal deterministically',()=>{
  const c=logicalParityConfig(),before=JSON.stringify(c),options={logicalChoicesOnly:true,acceptRecipe:chosen=>(chosen.A.bit+chosen.B.bit+chosen.C.bit)%2===0},rows=plan(c,options);
  assert.equal(rows.length,4);assert.equal(new Set(rows.map(r=>r.dna)).size,4);assert.ok(rows.every(r=>options.acceptRecipe(r.chosen)));
  for(const g of c.groups)for(const a of g.assets)assert.equal(rows.filter(r=>r.chosen[g.name].id===a.id).length,a.count);
  assert.deepEqual(rows,plan(c,options));assert.equal(JSON.stringify(c),before);
});
test('an art-free logical plan cannot be rendered without real source validation',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'nubbies-logical-only-'));t.after(()=>rm(dir,{recursive:true,force:true}));const c=logicalParityConfig();
  assert.throws(()=>plan(c),/Invalid or duplicate asset/);
  await assert.rejects(renderCollection(c,dir,path.join(dir,'render')),/Invalid or duplicate asset/);
  await assert.rejects(access(path.join(dir,'render')));
});
test('planning predicates require boolean decisions and impossible search does not claim infeasibility',()=>{
  const c=logicalParityConfig();assert.throws(()=>plan(c,{logicalChoicesOnly:'yes'}),/Invalid planning options/);
  assert.throws(()=>plan(c,{logicalChoicesOnly:true,acceptRecipe:()=>Promise.resolve(true)}),/must return a boolean/);
  const impossible=structuredClone(c);impossible.count=1;for(const g of impossible.groups)g.assets=[{...g.assets[0],count:1}];
  assert.throws(()=>plan(impossible,{logicalChoicesOnly:true,acceptRecipe:()=>false}),/feasibility is unproven/);
});

test('rare cap and hair quotas remain coupled after large common decks are repaired',()=>{
  const c={seed:'rare-head-bundle-final-swap',count:1000,canvas:{width:1254,height:1254},groups:[
    {name:'Background',role:'background',assets:Array.from({length:1000},(_,i)=>({id:'bg-'+i,label:'Background '+i,count:1}))},
    {name:'Character',role:'character',assets:[{id:'fixed',label:'Fixed character',count:1000}]},
    {name:'Hair',role:'overlay',assets:[{id:'h-none',label:'Bundled hair',count:10},{id:'h-style',label:'Separate hair',count:990,requires:{Headwear:['hat-bare']}}]},
    {name:'Headwear',role:'overlay',assets:[{id:'hat-cap',label:'Cap with hair',count:10,requires:{Hair:['h-none']}},{id:'hat-bare',label:'Bare',count:990}]}
  ]};
  const rows=plan(c,{logicalChoicesOnly:true,acceptRecipe:r=>r.Headwear.id!=='hat-cap'||r.Hair.id==='h-none'});
  assert.equal(rows.length,1000);assert.equal(new Set(rows.map(r=>r.dna)).size,1000);
  assert.equal(rows.filter(r=>r.chosen.Headwear.id==='hat-cap').length,10);
  assert.equal(rows.filter(r=>r.chosen.Hair.id==='h-none').length,10);
  assert.ok(rows.every(r=>(r.chosen.Hair.id==='h-none')===(r.chosen.Headwear.id==='hat-cap')));
});

test('lossless WebP output preserves the PNG composition exactly and emits the correct MIME and encoding receipt',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'nubbies-lossless-format-'));t.after(()=>rm(dir,{recursive:true,force:true}));const w=16,h=16,bg=Buffer.alloc(w*h*4),pose=Buffer.alloc(w*h*4);
  for(let i=0;i<w*h;i++){bg.set([(i*37)%256,(i*59)%256,(i*83)%256,255],i*4);pose.set([(i*19)%256,(i*113)%256,(i*7)%256,i%5?i%255:0],i*4);}
  await sharp(bg,{raw:{width:w,height:h,channels:4}}).png().toFile(path.join(dir,'bg.png'));await sharp(pose,{raw:{width:w,height:h,channels:4}}).png().toFile(path.join(dir,'pose.png'));
  const c={name:'Lossless proof',seed:'lossless-proof',count:1,canvas:{width:w,height:h},outputFormat:'png',groups:[{name:'Background',role:'background',assets:[{id:'bg',label:'Background',file:'bg.png',count:1}]},{name:'Character',role:'character',assets:[{id:'pose',label:'Character',file:'pose.png',count:1}]}]};
  await renderCollection(c,dir,path.join(dir,'png'));const lossless={...c,outputFormat:'webp',webpLossless:true},manifest=await renderCollection(lossless,dir,path.join(dir,'lossless'));
  assert.deepEqual(await sharp(path.join(dir,'lossless','1.webp')).ensureAlpha().raw().toBuffer(),await sharp(path.join(dir,'png','1.png')).ensureAlpha().raw().toBuffer());
  assert.deepEqual(manifest.encoding,{format:'webp',lossless:true,exact:true,effort:4});const metadata=JSON.parse(await readFile(path.join(dir,'lossless','1.json')));assert.equal(metadata.image,'1.webp');assert.equal(metadata.properties.files[0].type,'image/webp');assert.equal(metadata.properties.files[0].uri,'1.webp');
});
test('lossless encoding requests reject wrong types and non-WebP formats before rendering',()=>{
  for(const c of [{...config(),webpLossless:'true'},{...config(),outputFormat:'png',webpLossless:true}])assert.throws(()=>plan(c),/webpLossless must be boolean/);
});
