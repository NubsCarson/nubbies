import fs from'node:fs/promises';
import path from'node:path';
import{createHash}from'node:crypto';
import{tmpdir}from'node:os';

const sha=b=>createHash('sha256').update(b).digest('hex');
export const MODULAR_PACK_LIMITS=Object.freeze({indexFiles:4096,indexBytes:512_000_000,metadataBytes:8_000_000,renderFiles:32,renderPixels:64_000_000,renderBytes:64_000_000,imageBytes:20_000_000,concurrentRenders:2,queuedRenders:16});
export function headwearClass(model,choices){
  const clip=model.library.groups.HairClip?.find(a=>a.id===choices.HairClip)?.file;
  const brows=model.library.groups.Expression.find(a=>a.id===choices.Expression)?.visibleHeadPairs;
  return(clip?1:0)+(brows?2:0);
}
export function resolveModularLoadout(compiler,base,catalog,definitionIds){
  if(!Array.isArray(definitionIds)||definitionIds.length!==6)throw Error('Incomplete on-chain loadout');
  const choices={...base.choices};
  for(const[slot,id]of definitionIds.entries()){
    if(id===255)continue;
    const d=catalog.definitions[id],group=catalog.slotGroups[slot],choice=catalog.choiceIds[id];
    if(!Number.isInteger(id)||!d||d.id!==id||d.slot!==slot||!group||typeof choice!=='string'||!(d.bodyMask&(1<<base.bodyClass)))throw Error('Trait does not fit this item or slot');
    if((d.requiredSlot??255)!==255&&definitionIds[d.requiredSlot]!==d.requiredDefinition)throw Error('Missing equipment prerequisite');
    choices[group]=choice;
  }
  const result=compiler.compile(choices);
  if(result.choices.Character!==base.choices.Character)throw Error('Equipment cannot replace base arm identity');
  return result;
}

// Candidate host adapter. engine is the existing IQ renderer/validator module,
// supplied by trusted host code. Published metadata never supplies JS to run.
export async function createModularPackRenderer({assetRoot,compiler,edition,catalog,sourceIndex,engine,encodeLossless,ensureSource,readBaseImage}){
  catalog=structuredClone(catalog);edition=structuredClone(edition);sourceIndex=structuredClone(sourceIndex);const limits=MODULAR_PACK_LIMITS;
  if(catalog.schema!=='iq-modular-kit/1'||catalog.compiler!=='nubbies-modular-1'||!edition.items?.length||edition.items.length>10000||typeof encodeLossless!=='function')throw Error('Unsupported modular pack descriptor');
  engine.validateTraitRules(catalog.definitions);
  if(Buffer.byteLength(JSON.stringify({model:compiler.model,manifest:compiler.manifest,edition,catalog,sourceIndex}))>limits.metadataBytes)throw Error('Modular pack metadata exceeds its budget');
  const entries=Object.entries(sourceIndex);let indexBytes=0;
  if(entries.length>limits.indexFiles)throw Error('Modular source index exceeds its file budget');
  for(const[file,a]of entries){if(!/^(base|traits)\/[A-Za-z0-9_./-]+\.png$/.test(file)||file.split('/').some(s=>!s||s.startsWith('.'))||!/^[a-f0-9]{64}$/.test(a.sha256)||!Number.isSafeInteger(a.bytes)||a.bytes<1||a.bytes>limits.imageBytes||a.width!==1254||a.height!==1254)throw Error('Invalid modular source descriptor');indexBytes+=a.bytes;}
  if(indexBytes>limits.indexBytes)throw Error('Modular source index exceeds its byte budget');
  for(const[i,item]of edition.items.entries())if(item.id!==i+1||typeof item.name!=='string'||!item.choices||headwearClass(compiler.model,item.choices)!==item.bodyClass||!Number.isInteger(item.bodyClass)||item.bodyClass<0||item.bodyClass>7||!/^[a-f0-9]{64}$/.test(item.sha256)||!new RegExp('^base/'+(i+1)+'\\.(png|webp)$').test(item.file))throw Error('Item identity, recipe or fit class mismatch');
  const workRoot=await fs.mkdtemp(path.join(tmpdir(),'nubbies-modular-pack-')),cache=new Map(),active=new Set();let serial=0,stopped=false,running=0;const queue=[];async function acquire(){if(running<limits.concurrentRenders){running++;return;}if(queue.length>=limits.queuedRenders)throw Error('Modular render queue is full');await new Promise(resolve=>queue.push(resolve));}function release(){const next=queue.shift();if(next)next();else running--;}
  async function original(item){let bytes;try{bytes=await fs.readFile(await engine.resolveAssetPath(item.file,assetRoot));}catch(e){if(e.code!=='ENOENT'||typeof readBaseImage!=='function')throw e;bytes=Buffer.from(await readBaseImage(item));}if(bytes.length>limits.imageBytes||sha(bytes)!==item.sha256)throw Error('Original base image changed');return bytes;}
  async function image(avatar){
    if(stopped)throw Error('Modular renderer stopped');
    const item=edition.items[avatar.sourceEditionId-1];
    if(!avatar.originalBasePreserved||!item||item.id!==avatar.sourceEditionId||avatar.name!==item.name||avatar.bodyClass!==item.bodyClass)throw Error('Base NFT identity changed');
    const c=resolveModularLoadout(compiler,item,catalog,avatar.definitions),key=sha(JSON.stringify([item.id,avatar.definitions]));
    if(avatar.definitions.every(v=>v===255)){return{image:await original(item)};}
    if(cache.has(key))return cache.get(key);
    const task=(async()=>{
      await acquire();try{const required=new Map();
      for(const g of c.config.groups)for(const a of g.assets){if(a.file)required.set(a.file,{transparent:g.role!=='background'});if(a.occlusion)required.set(a.occlusion.maskFile,{mask:true});}
      if(required.size>limits.renderFiles)throw Error('Outfit source count exceeds its budget');
      let bytes=0,pixels=0;const pins={};
      for(const[file,opts]of required){const expected=sourceIndex[file];if(!expected)throw Error('Unregistered modular source');if(ensureSource)await ensureSource(file,expected);const loaded=await engine.loadPngSource(file,assetRoot,{...opts,canvas:c.config.canvas});if(loaded.sha256!==expected.sha256||loaded.bytes.length!==expected.bytes||loaded.metadata.width!==expected.width||loaded.metadata.height!==expected.height)throw Error('Modular source changed: '+file);bytes+=loaded.bytes.length;pixels+=loaded.metadata.width*loaded.metadata.height;if(bytes>limits.renderBytes||pixels>limits.renderPixels)throw Error('Outfit decode budget exceeded');pins[file]=loaded.sha256;}
      const target=path.join(workRoot,String(serial++));
      try{const rendered=await engine.renderCollection(c.config,assetRoot,target);for(const g of c.config.groups)for(const a of g.assets)if(a.file&&rendered.sourceHashes[a.id]!==pins[a.file])throw Error('Source changed while rendering');for(const[file,hash]of Object.entries(rendered.maskSourceHashes??{}))if(pins[file]!==hash)throw Error('Mask changed while rendering');const png=await fs.readFile(path.join(target,'1.png')),image=await encodeLossless(png);return{image,sourceFiles:required.size,decodedPixels:pixels,encodedSourceBytes:bytes,choices:c.choices};}finally{await fs.rm(target,{recursive:true,force:true});}}finally{release();}
    })();active.add(task);cache.set(key,task);if(cache.size>16)cache.delete(cache.keys().next().value);
    try{return await task;}catch(e){cache.delete(key);throw e;}finally{active.delete(task);}
  }
  return{image,base:async(id,extension)=>{if(stopped||!Number.isInteger(id)||id<1)throw Error('Invalid edition item');const item=edition.items[id-1];if(!item||!item.file.endsWith('.'+extension))throw Error('Base format is pinned');return original(item);},stop:async()=>{stopped=true;await Promise.allSettled([...active]);cache.clear();await fs.rm(workRoot,{recursive:true,force:true});}};
}
