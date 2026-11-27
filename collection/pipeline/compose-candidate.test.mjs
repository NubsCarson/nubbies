import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {compileRecipe,auditRecipeSources,renderRecipe} from './compose-candidate.mjs';
import {selectRecipe} from './resolve-recipe.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
// These tests assert the reviewed v6-v8 lineage and its retired trait IDs.
// Keep that history bound to its immutable model, rather than the later mutable
// root catalog. The expanded current catalog is checked by verify:current-art.
const modelBytes=await fs.readFile(path.join(root,'exports/nubbies-modular-kit-v8/model.json')),model=JSON.parse(modelBytes);
const sharp=createRequire(import.meta.url)('sharp');
const headRepairs=JSON.parse(await fs.readFile(path.join(root,'proposals/fit-delivery-v3/GARMENT-HEAD-MATTE-AUDIT.json'))).rows.filter(a=>a.proposedSibling);
const originalGarment=file=>headRepairs.find(a=>a.proposedSibling===file)?.file??file;
const headRepairFiles=new Set(headRepairs.map(a=>a.proposedSibling));
// Owner-feedback cleanup is accepted as a separate, hash-pinned source delta.
// Keep the historical head-matte and denim allowances unchanged.
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
assert.equal(sha256(modelBytes),'a97a36662f61af0f2770cde9c091831549a6a052af2d9e37724c03977c96e876','Historical v8 model changed');
const exactV7ModelBytes=await fs.readFile(path.join(root,'exports/nubbies-modular-kit-v7/model.json'));
assert.equal(sha256(exactV7ModelBytes),'8d8352f20b2ee47a725617abe89268505b303719f14508e4319f5e78ed024bb4','Historical v7 model changed');
const exactV7Model=JSON.parse(exactV7ModelBytes);
// V6 garment-only repairs retain the effective v5 body/foreground bindings.
// Pin the independently reviewed packet, then permit only its exact source delta.
const longPacketBytes=await fs.readFile(path.join(root,'proposals/eliza-and-wrist-v1/fit/FIT-PACKET.ready-v3.json'));
assert.equal(sha256(longPacketBytes),'a91a85474b0ec9dd9f86c49848bf83ad68b164cf7dc4d18b64ba906b729b5a21');
const longPacket=JSON.parse(longPacketBytes),v5Manifest=JSON.parse(await fs.readFile(path.join(root,'exports/nubbies-modular-kit-v5/manifest.json')));
const v7Bytes=await fs.readFile(path.join(root,'proposals/fit-review-v7/ADOPTION-PLAN.json'));
assert.equal(sha256(v7Bytes),'39d53164e1b61d1cc75c1e480e3e5d7324321c1f0957ae90a7fc0b0e57ee72ad');
const v7=JSON.parse(v7Bytes),v6Model=JSON.parse(await fs.readFile(path.join(root,'exports/nubbies-modular-kit-v6/model.json'))),v6Manifest=JSON.parse(await fs.readFile(path.join(root,'exports/nubbies-modular-kit-v6/manifest.json')));
const v8Bytes=await fs.readFile(path.join(root,'proposals/expansion-v8/ADOPTION-PLAN.json'));
assert.equal(sha256(v8Bytes),'b0a3779120f5d7a4db8f9209ec525f7fcef4702fe1f3780f4e07b37a930ad876');
const v8=JSON.parse(v8Bytes);
const v7Before=file=>v7.fits.find(a=>a.value.file===file)?.before.file??v7.assets.find(a=>a.value.file===file)?.before.file??file;
const longBefore=file=>longPacket.fitReplacements.find(a=>a.value.file===file)?.effectiveBefore?.file??longPacket.fitReplacements.find(a=>a.value.file===file)?.before?.file;
const priorGarment=file=>{const before=v7Before(file);return originalGarment(longBefore(before)??before);};
const longMaskCache=new Map();
async function acceptedLongMask(file,character){
  const fit=longPacket.fitReplacements.find(a=>a.value.file===file&&a.character===character);if(!fit)return null;
  const before=fit.effectiveBefore??fit.before;
  assert.equal(fit.value.body,before.body);assert.equal(fit.value.foreground,before.foreground);
  assert.deepEqual({...model.rig.clothingArmFits[character][fit.id],file:v7Before(model.rig.clothingArmFits[character][fit.id].file)},fit.value,'Current fit must retain the accepted v6 binding through the pinned v7 garment-only lineage');
  for(const source of[fit.value.body,fit.value.foreground]){const pin=Object.values(v5Manifest.sources).find(a=>a.source===source)?.sourceSha256;assert.ok(pin,'Canonical source must be registered in v5');assert.equal(sha256(await fs.readFile(path.join(root,source))),pin,'Canonical body/foreground bytes must remain exact');}
  if(longMaskCache.has(file))return longMaskCache.get(file);
  const oldBytes=await fs.readFile(path.join(root,before.file)),newBytes=await fs.readFile(path.join(root,file));
  const oldPin=Object.values(v5Manifest.sources).find(a=>a.source===before.file)?.sourceSha256;
  assert.ok(oldPin,'Previous garment must be present in the immutable v5 manifest');assert.equal(sha256(oldBytes),oldPin);
  assert.equal(sha256(newBytes),longPacket.filePins[file].sha256??longPacket.filePins[file]);
  const old=await sharp(oldBytes).ensureAlpha().raw().toBuffer(),current=await sharp(newBytes).ensureAlpha().raw().toBuffer(),mask=new Uint8Array(1254*1254);let count=0;
  for(let p=0;p<mask.length;p++)if(old.subarray(p*4,p*4+4).some((v,k)=>v!==current[p*4+k])){mask[p]=1;count++;}
  assert.ok(count>0,'Accepted cuff/fabric repair must change actual garment pixels');longMaskCache.set(file,mask);return mask;
}
const cleanupBytes=await fs.readFile(path.join(root,'proposals/owner-feedback-v2/ROOT-CLEANUP.json'));
const cleanupAcceptance=JSON.parse(await fs.readFile(path.join(root,'proposals/owner-feedback-v2/ROOT-CLOTHING-ACCEPTED.json')));
assert.equal(sha256(cleanupBytes),cleanupAcceptance.pins.find(p=>p.file==='proposals/owner-feedback-v2/ROOT-CLEANUP.json').sha256,'Cleanup lineage must match the technically accepted snapshot');
const acceptedCleanups=JSON.parse(cleanupBytes).fixes;
const inheritedHeadRepair=file=>headRepairFiles.has(file)||headRepairFiles.has(longBefore(file))||acceptedCleanups.some(f=>f.newFile===file&&headRepairFiles.has(f.oldFile));
const jerseyMaskCache=new Map();
async function acceptedJerseyMask(file){
  const fix=acceptedCleanups.find(f=>f.id==='solana-jersey'&&f.newFile===file);if(!fix)return null;
  if(jerseyMaskCache.has(file))return jerseyMaskCache.get(file);
  const oldBytes=await fs.readFile(path.join(root,fix.oldFile)),newBytes=await fs.readFile(path.join(root,fix.newFile));
  assert.equal(sha256(oldBytes),fix.oldSha256);assert.equal(sha256(newBytes),fix.newSha256);
  const before=await sharp(oldBytes).ensureAlpha().raw().toBuffer(),after=await sharp(newBytes).ensureAlpha().raw().toBuffer(),mask=new Uint8Array(1254*1254);let changed=0;
  for(let p=0;p<mask.length;p++){const i=p*4;if(!before.subarray(i,i+4).some((v,k)=>v!==after[i+k]))continue;
    const x=p%1254,y=Math.floor(p/1254),outline=x>=400&&x<900&&y>=575&&y<840&&before[i+3]>16&&before[i]>before[i+1]+18&&before[i+1]>before[i+2]+8,pants=x>=418&&x<902&&y>=1008&&y<1102;
    assert.ok(outline||pants,'Accepted jersey cleanup escaped its source-only outline/pants bounds at '+x+','+y);
    assert.equal(after[i+3],0,'Accepted jersey cleanup only removes stale source pixels');
    assert.ok(before[i+3]>0);mask[p]=1;changed++;
  }
  assert.equal(changed,fix.changedGarmentPixels);assert.ok(changed>0);jerseyMaskCache.set(file,mask);return mask;
}


test('new jacket designs consume their per-arm garment file and preserve the proven body and foreground',async t=>{
  const local=structuredClone(model),id='review-jacket-variant',template=local.library.groups.Clothing.find(a=>a.id==='tailored-track-jacket');
  local.library.groups.Clothing.push({...template,id,label:'Review jacket variant',needsLimbForeground:true});
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nubbies-jacket-variant-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  for(const Character of['both-full-arms','right-short-left-full','radial-deficiency','founder']){
    const baseline=compileRecipe(model,{Character,Clothing:'tailored-track-jacket'}),body=baseline.layers.find(l=>l.name==='Hand / limb').asset.file,foreground=baseline.layers.find(l=>l.name==='Hand foreground').asset.file,file=baseline.layers.find(l=>l.name==='Clothing').asset.file;
    local.library.groups.Character.find(a=>a.id===Character).allowedClothing=[...(local.library.groups.Character.find(a=>a.id===Character).allowedClothing??local.library.groups.Clothing.map(a=>a.id)),id];
    local.rig.clothingArmFits[Character]??={};local.rig.clothingArmFits[Character][id]={body,foreground,file};
    const actual=compileRecipe(local,{Character,Clothing:id});assert.equal(actual.layers.find(l=>l.name==='Clothing').asset.file,file);assert.equal(actual.layers.find(l=>l.name==='Hand / limb').asset.file,body);assert.equal(actual.layers.find(l=>l.name==='Hand foreground').asset.file,foreground);
    const old=await renderRecipe(root,model,{Character,Clothing:'tailored-track-jacket'},path.join(dir,Character+'-original')),variant=await renderRecipe(root,local,{Character,Clothing:id},path.join(dir,Character+'-variant'));assert.equal(variant.manifest.items[0].sha256,old.manifest.items[0].sha256,'Garment-file override must reproduce the proven sleeve fit exactly');
  }
});

test('hair clips are explicit traits and require visible uncovered hair',()=>{
  for(const HairClip of['pink-butterfly','chrome-stars','pastel-stars','blue-cat-clip']){assert.throws(()=>compileRecipe(model,{HairClip}),/visible hair/);assert.throws(()=>compileRecipe(model,{HairClip,Hair:'short-black-crop',Headwear:'cream-beret'}),/Headwear: None/);const c=compileRecipe(model,{HairClip,Hair:'short-black-crop'});assert.equal(c.choices.HairClip,HairClip);assert.ok(c.layers.find(l=>l.name==='Hair clip').asset.file);assert.ok(c.layers.findIndex(l=>l.name==='Hair clip')>c.layers.findIndex(l=>l.name==='Hair'));}
});

test('actual source-mark tees and caps retain the recorded source assets',async()=>{
  const proof=JSON.parse(await fs.readFile(path.join(root,'proposals/full-expansion-v1/SOURCE-PRINTS.json')));for(const id of['nubcat','iq','eliza','solana'])for(const suffix of['source-tee','source-trucker']){const file='proposals/full-expansion-v1/layers/'+id+'-'+suffix+'.png',p=proof.proof.find(p=>p.output===file);assert.ok(p&&p.painted>100);const asset=model.library.groups[suffix==='source-tee'?'Clothing':'Headwear'].find(a=>a.id===id+'-'+suffix);const cleanup=suffix==='source-tee'?acceptedCleanups.find(f=>f.id===id+'-'+suffix&&f.oldFile===file&&f.newFile===asset.file):null;
    assert.ok(asset.file===file||asset.supersedes===file||cleanup,'Original source print must retain direct, crown-repair or accepted garment-cleanup lineage');
    if(cleanup){const oldBytes=await fs.readFile(path.join(root,file)),newBytes=await fs.readFile(path.join(root,asset.file));assert.equal(sha256(oldBytes),cleanup.oldSha256);assert.equal(sha256(newBytes),cleanup.newSha256);const before=await sharp(oldBytes).ensureAlpha().raw().toBuffer(),after=await sharp(newBytes).ensureAlpha().raw().toBuffer(),r=p.printArea;
      for(let y=r.y;y<r.y+r.height;y++)for(let x=r.x;x<r.x+r.width;x++){const i=(y*1254+x)*4;assert.deepEqual(after.subarray(i,i+3),before.subarray(i,i+3),'Recorded printed RGB must remain exact');assert.equal(Boolean(after[i+3]),Boolean(before[i+3]),'Recorded print silhouette must remain occupied');assert.ok(Math.abs(after[i+3]-before[i+3])<=2,'Only the accepted at-most2/255 fitted matte normalization may affect printed alpha');}
    }assert.equal(p.sourceSha256,(await import('node:crypto')).createHash('sha256').update(await fs.readFile(path.join(root,p.source))).digest('hex'));}
});

test('restored expression overlays cannot import the generated extra heads or body',async()=>{
  for(const a of model.library.groups.Expression.filter(a=>a.id.startsWith('expr-'))){const data=await sharp(path.join(root,a.file)).ensureAlpha().raw().toBuffer();let painted=0;for(let p=0;p<1254*1254;p++)if(data[p*4+3]){painted++;const x=p%1254,y=Math.floor(p/1254);assert.ok(x>=465&&x<665&&y>=245&&y<480||x>=750&&x<885&&y>=240&&y<460||x>=650&&x<775&&y>=480&&y<545);}assert.ok(painted>10000);}
});

test('restored OG knits have fitted arm layers for every character and keep gear choices explicit',()=>{
  for(const Clothing of['nubcat-knit','banana-knit','classic-stripe-knit','terminal-knit'])for(const a of model.library.groups.Character){const c=compileRecipe(model,{Character:a.id,Clothing,Bottoms:'cargo',Bag:'field-bag',Drink:'mango-loco',Accessory:'nub-plush'}),fit=model.rig.clothingArmFits[a.id][Clothing];assert.equal(c.layers.find(l=>l.name==='Hand / limb').asset.file,fit.body);assert.equal(c.layers.find(l=>l.name==='Hand foreground').asset.file,fit.foreground);assert.equal(c.choices.Clothing,Clothing);assert.equal(c.choices.Bag,'field-bag');}
});

test('restored knit overlays retain cream shoulder fabric and exclude the old rounded arm ends',async()=>{
  for(const id of['nubcat-knit','banana-knit','classic-stripe-knit','terminal-knit']){const a=model.library.groups.Clothing.find(a=>a.id===id),data=await sharp(path.join(root,a.file)).ensureAlpha().raw().toBuffer();for(const[x,y]of[[490,660],[812,690]])assert.ok(data[(y*1254+x)*4+3]>235,'Sleeve fabric must remain intact across light stripes');for(let y=795;y<835;y++)for(const[lo,hi]of[[390,500],[825,900]])for(let x=lo;x<hi;x++)assert.equal(data[(y*1254+x)*4+3],0,'Short-arm tips belong to the selected arm trait, not the garment');}
});

test('restored cat beanie and Seoul cap cover the upper scalp without importing a face',async()=>{
  const base=await sharp(path.join(root,'proposals/neutral-tank-master-v4/master.png')).ensureAlpha().raw().toBuffer();
  for(const id of['blue-nubcat-beanie','seoul-cap']){const a=model.library.groups.Headwear.find(a=>a.id===id),data=await sharp(path.join(root,a.file)).ensureAlpha().raw().toBuffer();for(let y=40;y<200;y++)for(let x=340;x<910;x++){const i=(y*1254+x)*4;if(base[i+3]>245)assert.ok(data[i+3]>=235,'Hat crown must enclose the original scalp');}for(const r of[{x:525,y:369,w:84,h:80},{x:793,y:348,w:52,h:83},{x:652,y:490,w:90,h:36}])for(let y=r.y;y<r.y+r.h;y++)for(let x=r.x;x<r.x+r.w;x++)assert.equal(data[(y*1254+x)*4+3],0,'Hat overlay must not carry generated eyes/mouth');}
});

test('complete straw rear brim sits behind the head and its front stays over hair',()=>{
  const c=compileRecipe(model,{Headwear:'straw-hat',Hair:'short-black-crop'}),back=c.layers.findIndex(l=>l.name==='Headwear back'),body=c.layers.findIndex(l=>l.role==='character'),hair=c.layers.findIndex(l=>l.name==='Hair'),front=c.layers.findIndex(l=>l.name==='Headwear');
  assert.ok(back>0&&back<body&&hair<front);assert.equal(c.layers[back].emitTrait,false);assert.equal(c.layers[back].asset.file,'proposals/owner-fit-repair-v1/layers/straw-back.png');
});

test('fitted beret covers the original upper scalp and contains no generated body',async()=>{
  const file=model.library.groups.Headwear.find(a=>a.id==='cream-beret').file,hat=await sharp(path.join(root,file)).ensureAlpha().raw().toBuffer(),base=await sharp(path.join(root,'proposals/neutral-tank-master-v4/master.png')).ensureAlpha().raw().toBuffer();let samples=0;
  for(let y=40;y<220;y++)for(let x=340;x<910;x++){const i=(y*1254+x)*4;if(base[i+3]>245){samples++;assert.ok(hat[i+3]>=235,'Upper scalp must lie under the felt crown');}}
  assert.ok(samples>10000);for(let y=430;y<1254;y++)for(let x=0;x<1254;x++)assert.equal(hat[(y*1254+x)*4+3],0,'Hat overlay cannot include a replacement face/body');
});

test('historical cape print sources remain intact after the regenerated replacements',async()=>{
  const folder=path.join(root,'proposals/owner-fit-repair-v1'),proof=JSON.parse(await fs.readFile(path.join(folder,'FABRIC-PRINT-PROOF.json'))),base=await sharp(path.join(folder,'layers/field-plain.png')).ensureAlpha().raw().toBuffer();
  for(const print of proof.prints){const out=await sharp(path.join(folder,'layers',print.id+'-cape.png')).ensureAlpha().raw().toBuffer(),ink=await sharp(path.join(folder,'layers',print.id+'-print.png')).ensureAlpha().raw().toBuffer(),r=print.bounds;let changed=0,partlyAbsorbed=0;
    for(let p=0;p<1254*1254;p++){const x=p%1254,y=Math.floor(p/1254),i=p*4;if(x<r.x||x>=r.x+r.width||y<r.y||y>=r.y+r.height){for(let k=0;k<4;k++)assert.equal(out[i+k],base[i+k]);}else{if(out[i]!==base[i]||out[i+1]!==base[i+1]||out[i+2]!==base[i+2])changed++;if(ink[i+3]>30&&ink[i+3]<240)partlyAbsorbed++;}assert.equal(out[i+3],base[i+3]);}
    assert.ok(changed>100&&partlyAbsorbed>100);assert.ok(print.shadeRange[1]>print.shadeRange[0]);
    const current=model.library.groups.Clothing.find(a=>a.id===print.id+'-field-cape');assert.equal(originalGarment(current.supersedes),'proposals/owner-fit-repair-v1/layers/'+print.id+'-cape.png');assert.notEqual(current.file,current.supersedes);assert.equal(current.nativePrintProof,undefined);
  }
});

test('side-specific arm pairs retain explicit choices and use their matched jacket sleeves',()=>{
  const pairs=model.library.groups.Character.filter(a=>a.allowedClothing);
  assert.equal(pairs.length,18);
  for(const a of pairs){
    const jacket=compileRecipe(model,{Character:a.id,Clothing:'tailored-track-jacket'});assert.ok(priorGarment(jacket.layers.find(l=>l.name==='Clothing').asset.file).includes('full-expansion-v1/jacket-fits/'));const missing=structuredClone(model);delete missing.rig.clothingArmFits[a.id]['tailored-track-jacket'];missing.library.groups.SleeveFit=missing.library.groups.SleeveFit.filter(f=>!f.requires['Hand / limb'].includes(a.id));assert.throws(()=>compileRecipe(missing,{Character:a.id,Clothing:'tailored-track-jacket'}),/unavailable|fit/i);
    for(const Clothing of a.allowedClothing.filter(id=>id!=='tailored-track-jacket')){const c=compileRecipe(model,{Character:a.id,Clothing,Bottoms:Clothing==='valley-bib'?'farmer-shorts':'cargo',Bag:'field-bag',Drink:'mango-loco'}),fit=model.rig.clothingArmFits[a.id][Clothing];assert.equal(c.choices.Character,a.id);assert.equal(c.layers.find(l=>l.name==='Hand / limb').asset.file,fit.body);assert.equal(c.layers.find(l=>l.name==='Hand foreground').asset.file,fit.foreground);}
  }
});

test('a full left forearm stays continuously in front of the drink pocket across y850',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nubbies-full-arm-pocket-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const recipe={Character:'both-full-arms',Clothing:'fishing-vest',Bag:'field-bag',Drink:'mango-loco'},c=compileRecipe(model,recipe),fore=await sharp(path.join(root,c.layers.find(l=>l.name==='Hand foreground').asset.file)).ensureAlpha().raw().toBuffer();
  const index=c.layers.findIndex(l=>l.name==='Hand foreground'),before=await sharp({create:{width:1254,height:1254,channels:4,background:'#0000'}}).composite(c.layers.slice(0,index).filter(l=>l.asset.file).map(l=>({input:path.join(root,l.asset.file)}))).ensureAlpha().raw().toBuffer();
  await renderRecipe(root,model,recipe,path.join(dir,'render'));const rendered=await sharp(path.join(dir,'render','1.png')).ensureAlpha().raw().toBuffer();let above=0,below=0;
  for(let y=830;y<880;y++)for(let x=800;x<910;x++){const i=(y*1254+x)*4;if(fore[i+3]<250)continue;y<850?above++:below++;const alpha=fore[i+3]/255;for(let k=0;k<3;k++)assert.ok(Math.abs(rendered[i+k]-Math.round(fore[i+k]*alpha+before[i+k]*(1-alpha)))<=1,'The drink must remain beneath the arm at its native alpha');}
  assert.ok(above>100&&below>100,'Sample real visible skin on both sides of the old cutoff');
});

test('known incompatible recipes fail explicitly without replacing requested choices',()=>{
  const cases=[
    [{Drink:'mango-loco'},/requires a field bag/],
    [{Hair:'short-black-crop',Headwear:'oot-cap-hair'},/includes blond hair/],
    [{Clothing:'teal-track-jacket'},/superseded/],
    [{Hair:'brown-tousled-crop'},/Unavailable Hair/],
    [{Prosthetic:'body-powered'},/upper-arm rig/],
    [{Character:'founder',Prosthetic:'myoelectric'},/upper-arm rig/],
    [{SomethingElse:'none'},/Unknown recipe group/]
  ];
  for(const [recipe,pattern] of cases){const snapshot=JSON.stringify(recipe);assert.throws(()=>compileRecipe(model,recipe),pattern);assert.equal(JSON.stringify(recipe),snapshot);}
});

test('resolver selects the required fitted sleeve and hair mask',()=>{
  const resolved=compileRecipe(model,{Character:'radial-deficiency',Clothing:'tailored-track-jacket',Hair:'short-black-crop',Headwear:'bucket'});
  assert.equal(priorGarment(resolved.layers.find(l=>l.name==='Clothing').asset.file),'proposals/track-cuff-v2/layers/radial-repair-jacket.png');
  assert.equal(resolved.layers.find(l=>l.name==='Headwear').asset.occlusion.maskFile,'proposals/black-crop-v3/layers/hair-under-bucket-mask.png');
  assert.ok(resolved.layers.find(l=>l.name==='Hand foreground').asset.file);
});

test('newly proven hair/headwear pairs keep the crown mask and still reject unproven data',()=>{
  for(const[Hair,Headwear]of[['twin-braids','bucket'],['twin-braids','straw-hat'],['twin-braids','cream-beret'],['mint-bob','bucket'],['mint-bob','straw-hat'],['copper-crop','bucket'],['copper-crop','straw-hat'],['copper-crop','navy-beanie']]){
    const c=compileRecipe(model,{Hair,Headwear});assert.equal(c.layers.find(l=>l.name==='Headwear').asset.occlusion.targetGroup,'Hair');
  }
  const missing=structuredClone(model);missing.library.groups.Headwear.find(a=>a.id==='bucket').testedHair=[];
  assert.throws(()=>compileRecipe(missing,{Hair:'mint-bob',Headwear:'bucket'}),/visual proof/);
});

test('Founder uses two long sleeves and still fails explicitly if that fit is absent',()=>{
  const recipe={Character:'founder',Clothing:'tailored-track-jacket'},resolved=compileRecipe(model,recipe);
  assert.equal(priorGarment(resolved.layers.find(l=>l.name==='Clothing').asset.file),'proposals/founder-jacket-v4/layers/founder-jacket.png');
  assert.ok(resolved.warnings.some(w=>w.includes('unapproved')));
  const missing=structuredClone(model);delete missing.rig.clothingArmFits.founder['tailored-track-jacket'];missing.library.groups.SleeveFit=missing.library.groups.SleeveFit.filter(a=>a.id!=='fit-founder');
  assert.throws(()=>compileRecipe(missing,recipe),/Founder/);
});

test('a changed selected source is rejected by the source lock',async()=>{
  const compiled=compileRecipe(model,{}),lock=await auditRecipeSources(root,compiled);lock[compiled.layers[0].asset.file]='wrong';
  await assert.rejects(auditRecipeSources(root,compiled,lock),/Source changed/);
});

const goldens=[
  {name:'repaired hair with beanie and fishing vest',out:'black-crop-v3',ids:['short-upper-arms','fishing-vest','short-black-crop','navy-beanie'],recipe:{Clothing:'fishing-vest',Hair:'short-black-crop',Headwear:'navy-beanie'}},
  {name:'myoelectric rig with jersey and braids',allowedCorrection:{x:450,y:1030,w:60,h:175},out:'prosthetic-layer-proof-v3',ids:['aero','denim','jersey','myoelectric','braids'],recipe:{Background:'aero',Bottoms:'denim',Character:'transverse-deficiency',Clothing:'solana-jersey',Hair:'twin-braids',Prosthetic:'myoelectric'}},
  {name:'radial jacket sleeve and braids',out:'track-cuff-fit-v2',ids:['cozy','radial-deficiency','tailored-track-jacket','braids'],recipe:{Character:'radial-deficiency',Bottoms:'denim',Clothing:'tailored-track-jacket',Hair:'twin-braids'}},
  {name:'clinodactyly-inspired hand in front of cargo trousers',out:'cargo-hand-order-proof-v1/look-7',ids:['hand-limb--clinodactyly'],recipe:{Character:'clinodactyly',Bottoms:'cargo'}},
  {name:'macrodactyly-inspired jacket hand in front of cargo trousers',out:'jacket-visible-arms-proof-v1/macro',ids:['hand-limb--macrodactyly'],recipe:{Character:'macrodactyly',Bottoms:'cargo',Clothing:'tailored-track-jacket'}},
  {name:'Founder jacket and two-layer camping pack',out:'jacket-visible-arms-proof-v1/founder-pack',ids:['hand-limb--founder','back-equipment--camping-pack'],recipe:{Character:'founder',Bottoms:'denim',Clothing:'tailored-track-jacket',BackEquipment:'camping-pack'}}
];
for(const golden of goldens)test('shared compositor reproduces checked pixels: '+golden.name,async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nubbies-composer-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const proof=path.join(root,'exports',golden.out),old=JSON.parse(await fs.readFile(path.join(proof,'preview-manifest.json'))),item=old.items.find(i=>golden.ids.every(id=>JSON.parse(i.dna).includes(id)));
  assert.ok(item,'Existing proof recipe must be present');
  const historicalModel=structuredClone(v6Model);if(golden.recipe.Background==='aero')historicalModel.library.groups.Background.find(a=>a.id==='aero').enabled=true;const {manifest}=await renderRecipe(root,historicalModel,golden.recipe,path.join(dir,'render'));
  const c=compileRecipe(historicalModel,golden.recipe),headCorrected=c.layers.some(l=>inheritedHeadRepair(l.asset.file)),jerseyCleanup=await acceptedJerseyMask(c.layers.find(l=>l.name==='Clothing').asset.file),longCleanup=await acceptedLongMask(c.layers.find(l=>l.name==='Clothing').asset.file,c.choices.Character);
  if(golden.allowedCorrection||headCorrected||jerseyCleanup||longCleanup){
    const before=await sharp(path.join(proof,item.image)).ensureAlpha().raw().toBuffer(),after=await sharp(path.join(dir,'render',manifest.items[0].image)).ensureAlpha().raw().toBuffer(),canonical=await sharp(path.join(root,'proposals/neutral-tank-master-v4/master.png')).ensureAlpha().raw().toBuffer(),r=golden.allowedCorrection;let denimChanges=0,cleanupChanges=0;
    if(longCleanup){const sourceBefore=structuredClone(historicalModel),fit=longPacket.fitReplacements.find(a=>a.character===c.choices.Character&&a.id===c.choices.Clothing),prior=fit.effectiveBefore??fit.before;sourceBefore.rig.clothingArmFits[c.choices.Character][c.choices.Clothing]={...fit.value,file:prior.file};assert.deepEqual(compileRecipe(sourceBefore,golden.recipe).layers.filter(l=>l.name!=='Clothing'),c.layers.filter(l=>l.name!=='Clothing'),'Accepted cuff/fabric repair must preserve all other layer bindings');}
    if(jerseyCleanup){const sourceBefore=structuredClone(historicalModel),fix=acceptedCleanups.find(f=>f.newFile===c.layers.find(l=>l.name==='Clothing').asset.file);sourceBefore.library.groups.Clothing.find(a=>a.id==='solana-jersey').file=fix.oldFile;assert.deepEqual(compileRecipe(sourceBefore,golden.recipe).layers.filter(l=>l.name!=='Clothing'),c.layers.filter(l=>l.name!=='Clothing'),'Garment cleanup must preserve every canonical body/head/foreground source binding');}
    for(let p=0;p<1254*1254;p++)if(before.subarray(p*4,p*4+4).some((v,k)=>v!==after[p*4+k])){const x=p%1254,y=Math.floor(p/1254),denim=r&&x>=r.x&&x<r.x+r.w&&y>=r.y&&y<r.y+r.h,head=headCorrected&&y<575&&canonical[p*4+3]>16;assert.ok(denim||head||jerseyCleanup?.[p]||longCleanup?.[p],'Correction escaped verified denim/head-matte/exact accepted garment delta at '+x+','+y);if(denim)denimChanges++;if(jerseyCleanup?.[p])cleanupChanges++;}
    if(r)assert.ok(denimChanges>0,'Known denim contamination must be removed');
    if(jerseyCleanup)assert.ok(cleanupChanges>0,'Accepted stale garment outlines/pants must change actual golden output pixels');
  }else assert.equal(manifest.items[0].sha256,item.sha256);
  const metadata=JSON.parse(await fs.readFile(path.join(dir,'render',manifest.items[0].metadata)));
  assert.equal(metadata.attributes.find(a=>a.trait_type==='Hair').value,historicalModel.library.groups.Hair.find(a=>a.id===(golden.recipe.Hair??'no-hair')).label);
  assert.ok(!metadata.attributes.some(a=>['Hand foreground','Harness','Collar foreground','Pocket foreground'].includes(a.trait_type)));
});

test('straw hat does not tint either eye on the brachydactyly rig',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nubbies-straw-face-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const recipe={Character:'brachydactyly',Hair:'short-black-crop'};
  await renderRecipe(root,model,recipe,path.join(dir,'before'));
  await renderRecipe(root,model,{...recipe,Headwear:'straw-hat'},path.join(dir,'after'));
  const before=await sharp(path.join(dir,'before','1.png')).ensureAlpha().raw().toBuffer(),after=await sharp(path.join(dir,'after','1.png')).ensureAlpha().raw().toBuffer();
  for(const r of [{x:525,y:369,w:84,h:80},{x:793,y:348,w:52,h:83}])for(let y=r.y;y<r.y+r.h;y++){
    const start=(y*1254+r.x)*4;assert.deepEqual(after.subarray(start,start+r.w*4),before.subarray(start,start+r.w*4));
  }
});

test('Founder edge repair retains every occupied silhouette pixel and all deep interior RGBA',async()=>{
  const before=await sharp(path.join(root,'proposals/founder-standing-v7/arms.png')).ensureAlpha().raw().toBuffer(),after=await sharp(path.join(root,'proposals/founder-edge-v10/arms.png')).ensureAlpha().raw().toBuffer(),w=1254;
  let changed=0;
  for(let p=0;p<w*w;p++){
    const i=p*4;assert.equal(Boolean(after[i+3]),Boolean(before[i+3]));
    if(!before[i+3])continue;
    const near=[p-1,p+1,p-w,p+w,p-2,p+2,p-2*w,p+2*w,p-w-1,p-w+1,p+w-1,p+w+1].some(q=>!before[q*4+3]);
    if(!near)assert.deepEqual(after.subarray(i,i+4),before.subarray(i,i+4));
    if(after.subarray(i,i+4).some((v,k)=>v!==before[i+k]))changed++;
  }
  assert.ok(changed>0,'A repair must change actual edge pixels');
});

test('Founder thumb stays in front of every bottoms option with tank and jacket',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nubbies-founder-thumb-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const hand=await sharp(path.join(root,model.rig.arms.founder)).ensureAlpha().raw().toBuffer();
  for(const bottom of model.library.groups.Bottoms.filter(a=>!a.allowedClothing))for(const Clothing of ['plain','tailored-track-jacket']){
    const folder=path.join(dir,bottom.id+'-'+Clothing);await renderRecipe(root,model,{Character:'founder',Bottoms:bottom.id,Clothing},folder);
    const pants=await sharp(path.join(root,bottom.file)).ensureAlpha().raw().toBuffer(),out=await sharp(path.join(folder,'1.png')).ensureAlpha().raw().toBuffer();let samples=0;
    for(let y=1045;y<1095;y++)for(let x=830;x<885;x++){
      const i=(y*1254+x)*4;if(hand[i+3]!==255||pants[i+3]<250)continue;samples++;
      for(let k=0;k<3;k++)assert.ok(Math.abs(out[i+k]-hand[i+k])<=1,'Bottoms must not paint over the thumb');
    }
    assert.ok(samples>100,'Use actual overlapping thumb/pants pixels');
  }
});

test('farmer outfit pairing is explicit in recipes and updates both UI selections',()=>{
  const initial=compileRecipe(model,{}).choices,snapshot=JSON.stringify(initial);
  assert.throws(()=>compileRecipe(model,{Clothing:'valley-bib'}),/matching shorts/);
  assert.throws(()=>compileRecipe(model,{Bottoms:'farmer-shorts'}),/matching outfit/);
  const selected=selectRecipe(model,initial,'Clothing','valley-bib');
  assert.equal(selected.choices.Bottoms,'farmer-shorts');assert.equal(selected.choices.Clothing,'valley-bib');assert.ok(selected.adjustments.length);
  assert.equal(JSON.stringify(initial),snapshot);
  const left=selectRecipe(model,selected.choices,'Clothing','plain');assert.equal(left.choices.Bottoms,'charcoal');
  const pants=selectRecipe(model,initial,'Bottoms','farmer-shorts');assert.equal(pants.choices.Clothing,'valley-bib');
  const unpaired=selectRecipe(model,pants.choices,'Bottoms','denim');assert.equal(unpaired.choices.Clothing,'plain');
  const compiled=compileRecipe(model,{Character:'radial-deficiency',Clothing:'valley-bib',Bottoms:'farmer-shorts',Accessory:'watering-can'});
  assert.ok(compiled.layers.find(l=>l.name==='Hand foreground').asset.file);
});

test('field capes preserve native mark pixels and do not change pixels outside the print',async()=>{
  const folder=path.join(root,'proposals/field-poncho-v2'),proof=JSON.parse(await fs.readFile(path.join(folder,'NATIVE-PRINT-PROOF.json'))),base=await sharp(path.join(folder,'layers/plain.png')).ensureAlpha().raw().toBuffer();
  for(const mark of proof.prints){const out=await sharp(path.join(folder,'layers',mark.id+'-poncho.png')).ensureAlpha().raw().toBuffer(),{data:logo,info}=await sharp(path.join(folder,mark.id+'-native-raster.png')).ensureAlpha().raw().toBuffer({resolveWithObject:true}),r=mark.rectangle;let opaqueSamples=0;
    for(let p=0;p<1254*1254;p++){const x=p%1254,y=Math.floor(p/1254),i=p*4;if(x<r.x||x>=r.x+r.width||y<r.y||y>=r.y+r.height){for(let k=0;k<4;k++)assert.equal(out[i+k],base[i+k]);continue;}const q=((y-r.y)*info.width+x-r.x)*4;if(logo[q+3]===255){opaqueSamples++;for(let k=0;k<3;k++)assert.equal(out[i+k],logo[q+k]);}}
    assert.ok(opaqueSamples>50);
  }
});

test('brows stay below hair and concealed combinations are rejected',()=>{
  const c=compileRecipe(model,{Expression:'curious-brows',Hair:'short-black-crop'}),expression=c.layers.findIndex(l=>l.name==='Expression'),hair=c.layers.findIndex(l=>l.name==='Hair'),hat=c.layers.findIndex(l=>l.name==='Headwear');
  assert.ok(expression<hair&&hair<hat);
  assert.throws(()=>compileRecipe(model,{Expression:'curious-brows',Hair:'mint-bob'}),/concealed/);
  assert.doesNotThrow(()=>compileRecipe(model,{Expression:'concerned-brows',Hair:'mint-bob',Headwear:'bucket'}));
});

test('brow overlays cannot paint eyes, mouth, head outline or body',async()=>{
  for(const kind of['curious','concerned']){
    const data=await sharp(path.join(root,'proposals/brow-expressions-v2/layers',kind+'-brows.png')).ensureAlpha().raw().toBuffer();let painted=0;
    for(let p=0;p<1254*1254;p++)if(data[p*4+3]){painted++;const x=p%1254,y=Math.floor(p/1254);assert.ok((x>=475&&x<=650&&y>=225&&y<355)||(x>=765&&x<=875&&y>=225&&y<345));}
    assert.ok(painted>100);
  }
});

test('crossbody bags accept every current outfit and select fixed bag-mounted charms',()=>{
  for(const top of model.library.groups.Clothing.filter(a=>a.id!=='teal-track-jacket'))for(const Bag of['field-bag','eliza-bag']){
    const c=compileRecipe(model,{Character:'founder',Clothing:top.id,Bottoms:top.requiredBottoms??'denim',Bag,Accessory:'nub-plush',Drink:'mango-loco'});
    assert.equal(c.layers.find(l=>l.name==='Accessory').asset.file,'proposals/bag-charm-mounts-v1/nub-plush.png');
    assert.ok(c.layers.find(l=>l.name==='Hand foreground').asset.file);
  }
  const missing=structuredClone(model);delete missing.library.groups.Accessory.find(a=>a.id==='nub-plush').bagFile;
  assert.throws(()=>compileRecipe(missing,{Bag:'eliza-bag',Accessory:'nub-plush'}),/attachment positions/);
});

test('every current outfit supports all fixed waist charms when no bag is selected',()=>{
  for(const top of model.library.groups.Clothing.filter(a=>a.id!=='teal-track-jacket'))for(const accessory of model.library.groups.Accessory.filter(a=>a.file)){
    const c=compileRecipe(model,{Character:'founder',Clothing:top.id,Bottoms:top.requiredBottoms??'denim',Accessory:accessory.id});
    assert.equal(c.layers.find(l=>l.name==='Accessory').asset.file,accessory.file);
  }
  const missing=structuredClone(model);missing.library.groups.Accessory.find(a=>a.id==='banana-milk').allowedClothing=['plain'];
  assert.throws(()=>compileRecipe(missing,{Clothing:'bubblegum-shirt',Accessory:'banana-milk'}),/attachment/);
});

test('field capes draw the complete original arm in front without a y850 cut',()=>{
  for(const Character of['founder','short-upper-arms','radial-deficiency']){
    const c=compileRecipe(model,{Character,Clothing:'iq-field-cape',Bag:'field-bag'});
    assert.equal(c.layers.find(l=>l.name==='Hand foreground').asset.file,model.rig.arms[Character]);
    assert.equal(c.layers.find(l=>l.name==='Hand / limb').asset.file,Character==='founder'?model.rig.founderCore:model.rig.armCore);
  }
});

test('jacket visible-arm partition only corrects prior cuff/wrist edge pixels',async()=>{
  for(const c of [{old:'exports/cargo-hand-order-proof-v1/look-18/1.png',now:'exports/jacket-visible-arms-proof-v1/macro/1.png',regions:[{x:430,y:1000,w:35,h:30}]},{old:'exports/camping-pack-proof-v1/look-123/1.png',now:'exports/jacket-visible-arms-proof-v1/founder-pack/1.png',regions:[{x:430,y:1015,w:45,h:35},{x:845,y:1020,w:50,h:35}]}]){
    const before=await sharp(path.join(root,c.old)).ensureAlpha().raw().toBuffer(),after=await sharp(path.join(root,c.now)).ensureAlpha().raw().toBuffer();let changed=0;
    for(let p=0;p<1254*1254;p++){const i=p*4,delta=Math.max(...[0,1,2,3].map(k=>Math.abs(before[i+k]-after[i+k])));if(delta>2){changed++;const x=p%1254,y=Math.floor(p/1254);assert.ok(c.regions.some(r=>x>=r.x&&x<r.x+r.w&&y>=r.y&&y<r.y+r.h));}}
    assert.ok(changed>0&&changed<100);
  }
});

test('prosthetic jacket keeps the device beneath its dedicated sleeve and gear above the coat',()=>{
  for(const Prosthetic of ['myoelectric','body-powered']){
    const c=compileRecipe(model,{Character:'transverse-deficiency',Clothing:'tailored-track-jacket',Prosthetic,BackEquipment:'camping-pack',Bag:'field-bag',Drink:'mango-loco'});
    const index=name=>c.layers.findIndex(l=>l.name===name);
    assert.ok(index('Prosthetic study')<index('Clothing'));
    assert.ok(index('Clothing')<index('Back harness'));
    assert.ok(index('Clothing')<index('Bag'));
    assert.equal(c.layers.find(l=>l.name==='Clothing').asset.file,model.rig.prostheticJacket.file);
    assert.equal(c.layers.find(l=>l.name==='Hand foreground').asset.file,null);
    assert.equal(c.layers.find(l=>l.name==='Hand / limb').asset.file,model.rig.prostheticJacket.core);
    assert.equal(c.layers.filter(l=>l.name==='Prosthetic study').length,1);
  }
  const missing=structuredClone(model);delete missing.rig.prostheticJacket;
  assert.throws(()=>compileRecipe(missing,{Character:'transverse-deficiency',Clothing:'tailored-track-jacket',Prosthetic:'myoelectric'}),/proven prosthetic jacket/);
  assert.throws(()=>compileRecipe(model,{Character:'founder',Clothing:'tailored-track-jacket',Prosthetic:'myoelectric'}),/upper-arm rig/);
});

// Historical goldens above remain bound to immutable v6. This separate check
// constrains the adopted v7 output to the exact reviewed source/mask deltas.
const immutableV6Pin=file=>Object.values(v6Manifest.sources).find(a=>a.source===file)?.sourceSha256;
async function reviewedSource(file){
  const bytes=await fs.readFile(path.join(root,file)),pin=v7.filePins[file]??immutableV6Pin(file);
  assert.ok(pin,'Every compared source must have an accepted v7 or immutable v6 pin: '+file);
  assert.equal(sha256(bytes),pin,'Compared source bytes changed: '+file);return bytes;
}
async function exactV7Delta(beforeGraph,afterGraph){
  const pixels=1254*1254,allowed=new Uint8Array(pixels),before=new Map(beforeGraph.layers.map(l=>[l.name,l])),after=new Map(afterGraph.layers.map(l=>[l.name,l]));
  for(const [name,old]of before){const next=after.get(name);assert.ok(next,'An adopted correction cannot remove a prior layer');
    if(old.asset.file===next.asset.file)continue;
    assert.ok(old.asset.file&&next.asset.file,'Accepted source replacement must retain the same layer');
    assert.equal(v7Before(next.asset.file),old.asset.file,'Source replacement must have exact accepted ancestry');
    const a=await sharp(await reviewedSource(old.asset.file)).ensureAlpha().raw().toBuffer(),b=await sharp(await reviewedSource(next.asset.file)).ensureAlpha().raw().toBuffer();
    for(let p=0;p<pixels;p++)if(a.subarray(p*4,p*4+4).some((v,k)=>v!==b[p*4+k]))allowed[p]=1;
  }
  for(const [name,next]of after)if(!before.has(name)){
    assert.equal(next.role,'mask','Only reviewed mask controllers may be added');assert.equal(next.asset.file,null);assert.equal(next.emitTrait,false);assert.equal(next.asset.occlusion.targetGroup,'Hand foreground');
    assert.ok(v7.filePins[next.asset.occlusion.maskFile],'New controller must use a reviewed pinned mask');
  }
  // Derive the exact target RGBA delta, not a mask bounding box. Even an
  // alpha255 keep pixel can incur one RGB unit of Sharp premultiply rounding
  // at a translucent canonical edge; only that computed pixel is authorized.
  const rules=graph=>new Map(graph.layers.filter(l=>l.asset.occlusion).map(l=>[l.name,l.asset.occlusion]));
  const oldRules=rules(beforeGraph),newRules=rules(afterGraph),targets=new Set();
  for(const name of new Set([...oldRules.keys(),...newRules.keys()])){
    const a=oldRules.get(name),b=newRules.get(name);if(JSON.stringify(a)===JSON.stringify(b))continue;
    assert.ok(b,'No accepted correction removes an existing controller');if(a)assert.equal(a.targetGroup,b.targetGroup);
    assert.ok(v7.filePins[b.maskFile],'Changed mask must be accepted, not inferred from the current render');targets.add(b.targetGroup);
  }
  for(const targetName of targets){
    const oldTarget=before.get(targetName)?.asset.file,newTarget=after.get(targetName)?.asset.file;
    if(!oldTarget&&!newTarget)continue;
    assert.ok(oldTarget&&newTarget);assert.ok(oldTarget===newTarget||v7Before(newTarget)===oldTarget,'Target replacement needs exact reviewed ancestry');
    const masked=async(file,ruleMap)=>{
      let image=await reviewedSource(file);
      for(const rule of ruleMap.values())if(rule.targetGroup===targetName)image=await sharp(image).composite([{input:await reviewedSource(rule.maskFile),blend:'dest-in'}]).png().toBuffer();
      return sharp(image).ensureAlpha().raw().toBuffer();
    };
    const a=await masked(oldTarget,oldRules),b=await masked(newTarget,newRules);
    for(let p=0;p<pixels;p++)if(a.subarray(p*4,p*4+4).some((v,k)=>v!==b[p*4+k]))allowed[p]=1;
  }
  for(const name of['Hand / limb','Hand foreground'])assert.equal(after.get(name)?.asset.file,before.get(name)?.asset.file,'Canonical body/hand aliases must remain exact');
  return allowed;
}

test('accepted v7 packets retain all canonical fit bindings and every pinned source',async()=>{
  assert.equal(v7.previousKitLockSha256,sha256(await fs.readFile(path.join(root,'exports/nubbies-modular-kit-v6/kit-lock.json'))));
  assert.equal(v8.previousKitLockSha256,sha256(await fs.readFile(path.join(root,'exports/nubbies-modular-kit-v7/kit-lock.json'))));
  assert.equal(v8.rootVisualReviewReady,true,'Only reviewed v8 descendants may extend accepted v7 choices');
  for(const pin of v8.packetPins)assert.equal(sha256(await fs.readFile(path.join(root,pin.file))),pin.sha256,'Reviewed v8 packet drift');
  for(const pin of v7.packetPins){const bytes=await fs.readFile(path.join(root,pin.file));assert.equal(sha256(bytes),pin.sha256,'Reviewed packet drift');}
  for(const fit of v7.fits){assert.equal(fit.value.body,fit.before.body);assert.equal(fit.value.foreground,fit.before.foreground);assert.deepEqual(model.rig.clothingArmFits[fit.character][fit.id],fit.value);for(const file of[fit.value.body,fit.value.foreground])await reviewedSource(file);}
  for(const op of v7.assets){const descendant=v8.assets.find(a=>a.group===op.group&&a.id===op.id);if(descendant)assert.deepEqual(descendant.before,op.value,'Accepted v8 metadata/mask extension must retain exact v7 ancestry');assert.deepEqual(model.library.groups[op.group].find(a=>a.id===op.id),descendant?.value??op.value,'Current choice must match the exact reviewed asset operation');}
  for(const file of Object.keys(v7.filePins))await reviewedSource(file);
});

const v7GoldenRecipes=[...goldens.map(g=>({name:g.name,recipe:g.recipe})),
  {name:'normal IQ cuff with cargo',recipe:{Character:'both-full-arms',Clothing:'iq-operator-jacket',Bottoms:'cargo'}},
  {name:'Founder hoodie cuff',recipe:{Character:'founder',Clothing:'plain-charcoal-hoodie'}},
  {name:'Valley shoulder and cargo foreground correction',recipe:{Character:'both-full-arms',Clothing:'valley-knit',Bottoms:'cargo'}},
  {name:'Buldak tee armpit correction',recipe:{Character:'founder',Clothing:'buldak-hochi-cream-tee'}},
  {name:'regenerated twin tails with curved beret mask',recipe:{Character:'both-full-arms',Clothing:'plain-cream-tee',Hair:'black-twintails',Headwear:'cream-beret'}}];
for(const sample of v7GoldenRecipes)test('v7 output stays within exact reviewed RGBA/mask delta: '+sample.name,async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nubbies-v7-exact-delta-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const beforeModel=structuredClone(v6Model),afterModel=structuredClone(exactV7Model);if(sample.recipe.Background==='aero'){beforeModel.library.groups.Background.find(a=>a.id==='aero').enabled=true;afterModel.library.groups.Background.find(a=>a.id==='aero').enabled=true;}
  const oldGraph=compileRecipe(beforeModel,sample.recipe),newGraph=compileRecipe(afterModel,sample.recipe),allowed=await exactV7Delta(oldGraph,newGraph);
  await renderRecipe(root,beforeModel,sample.recipe,path.join(dir,'before'));await renderRecipe(root,afterModel,sample.recipe,path.join(dir,'after'));
  const before=await sharp(path.join(dir,'before/1.png')).ensureAlpha().raw().toBuffer(),after=await sharp(path.join(dir,'after/1.png')).ensureAlpha().raw().toBuffer();
  for(let p=0;p<allowed.length;p++)if(before.subarray(p*4,p*4+4).some((v,k)=>v!==after[p*4+k]))assert.ok(allowed[p],'Output correction escaped the exact pinned RGBA/mask delta at '+p%1254+','+Math.floor(p/1254)+' before='+[...before.subarray(p*4,p*4+4)]+' after='+[...after.subarray(p*4,p*4+4)]);
});
