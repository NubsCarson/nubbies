import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {loadPngSource,renderCollection} from './render-collection.mjs';
import {resolveRecipe} from './resolve-recipe.mjs';

export async function loadComposer(root){
  const read=async file=>JSON.parse(await fs.readFile(path.join(root,file)));
  const library=await read('CANDIDATE-LIBRARY.json'),split=await read('proposals/oot-equipment-v2/config.json'),arm=await read('proposals/limb-front-order-v3/config.json');
  const files=g=>Object.fromEntries(g.assets.map(a=>[a.id,a.file]));
  const splitForeground=Object.fromEntries(split.groups.find(g=>g.name==='Hand foreground').assets.map(a=>[a.requires['Hand / limb'][0],a.file]));
  const rig={splitCharacters:files(split.groups.find(g=>g.role==='character')),splitForeground,arms:{...files(arm.groups.find(g=>g.name==='Hand / limb')),founder:'proposals/founder-standing-v7/arms.png'},armCore:'proposals/arm-alpha-review-v1/radial-core.png',founderCore:'proposals/arm-alpha-review-v1/founder-core.png',capeBack:'proposals/limb-front-order-v3/layers/cape-back.png',capeCollar:'proposals/limb-front-order-v1/layers/cape-collar.png',pocket:'proposals/mango-prop-v1/layers/bag-front.png'};
  const devices=await read('proposals/prosthetic-layers-v3/config.json');
  rig.prostheticCore=devices.groups.find(g=>g.role==='character').assets[0].file;
  rig.harness=devices.groups.find(g=>g.name==='Harness').assets.find(a=>a.file).file;
  const prosthetics=[{id:'none',label:'None',file:null},...devices.groups.find(g=>g.name==='Prosthetic study').assets.map(({count,...a})=>a)];
  for(const asset of prosthetics)if(library.prostheticStudies?.deviceOverrides?.[asset.id])asset.file=library.prostheticStudies.deviceOverrides[asset.id];
  for(const key of ['splitCharacters','splitForeground','arms','jacketCharacters','jacketForeground','coreByCharacter','clothingArmFits'])Object.assign(rig[key]??={},library.rigOverrides?.[key]??{});
  rig.arms['short-upper-arms']??='proposals/hand-refit-v2/layers/nub.png';
  rig.prostheticJacket=library.prostheticStudies?.jacketFit;
  rig.forceSplitCharacters=library.rigOverrides?.forceSplitCharacters??[];
  for(const key of ['capeBack','capeCollar','pocket'])if(library.rigOverrides?.[key])rig[key]=library.rigOverrides[key];
  const model={library,rig,prosthetics};
  return model;
}

export function compileRecipe(model,recipe){
  const resolved=resolveRecipe(model,recipe);
  const config={name:'Nubbies modular review',description:'Local unapproved artwork candidate. Artistic limb labels are not diagnoses. No allocation, mint or upload.',count:1,seed:'explicit-review-recipe',canvas:{width:1254,height:1254},outputFormat:'png',groups:resolved.layers.map(l=>({name:l.name,role:l.role,emitTrait:l.emitTrait,assets:[l.asset]}))};
  return {...resolved,config};
}

export async function auditRecipeSources(root,compiled,lock){
  const files=new Set(compiled.layers.flatMap(l=>[l.asset.file,l.asset.occlusion?.maskFile]).filter(Boolean)),sources={};
  for(const file of files){
    if(path.isAbsolute(file)||path.relative(root,path.resolve(root,file)).startsWith('..')||/private|credential|wallet|seed/i.test(file))throw Error('Non-art source refused');
    const source=await loadPngSource(file,root,{canvas:{width:1254,height:1254}});
    if(lock&&lock[file]!==source.sha256)throw Error('Source changed or missing from lock: '+file);
    sources[file]=source.sha256;
  }
  return sources;
}

export async function renderRecipe(root,model,recipe,out,lock){
  const compiled=compileRecipe(model,recipe),sources=await auditRecipeSources(root,compiled,lock);
  const manifest=await renderCollection(compiled.config,root,out);
  await fs.writeFile(path.join(out,'resolved-recipe.json'),JSON.stringify({status:'Unapproved local candidate; no edition allocation',choices:compiled.choices,warnings:compiled.warnings,sources,sourceSetSha256:createHash('sha256').update(JSON.stringify(sources)).digest('hex'),config:compiled.config},null,2));
  return {compiled,manifest};
}
