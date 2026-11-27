// Combine reviewed pose-family exports without regenerating their artwork.
import {readFile,writeFile,mkdir,mkdtemp,rename,rm,access} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const sharp=createRequire(import.meta.url)('sharp');
export async function assembleCollection(spec,root,outDir){
  if(typeof spec.name!=='string'||!spec.name.trim()||!Number.isInteger(spec.supply)||spec.supply<1||spec.supply>10000||!Array.isArray(spec.families)||!spec.families.length)throw Error('Name, exact supply and pose-family directories are required.');
  try{await access(outDir);throw Error('Output already exists; use a new versioned folder.');}catch(e){if(e.code!=='ENOENT')throw e;}
  if(Object.hasOwn(spec,'editionSeed')&&(typeof spec.editionSeed!=='string'||!spec.editionSeed.trim()||spec.editionSeed.length>256))throw Error('Edition seed must be a nonempty string up to256 characters.');
  const ids=new Set(),sources=[],items=[],hashes=new Set(),counts={};let canvas,format;
  for(const family of spec.families){
    if(!family.id||ids.has(family.id)||!family.directory)throw Error('Invalid or duplicate pose family.');ids.add(family.id);
    const directory=path.resolve(root,family.directory),manifest=JSON.parse(await readFile(path.join(directory,'preview-manifest.json'),'utf8'));
    if(!Array.isArray(manifest.items)||!manifest.items.length||!manifest.canvas)throw Error('Invalid family manifest.');
    if(!['width','height'].every(k=>Number.isInteger(manifest.canvas[k])&&manifest.canvas[k]>0&&manifest.canvas[k]<=4096))throw Error('Invalid family canvas.');
    if(canvas&&(canvas.width!==manifest.canvas.width||canvas.height!==manifest.canvas.height))throw Error('Pose families must share one canvas size.');canvas=manifest.canvas;
    if(Object.hasOwn(manifest,'maskSourceHashes')&&(!manifest.maskSourceHashes||typeof manifest.maskSourceHashes!=='object'||Array.isArray(manifest.maskSourceHashes)||Object.entries(manifest.maskSourceHashes).some(([file,digest])=>!file.trim()||typeof digest!=='string'||!/^[a-f0-9]{64}$/.test(digest))))throw Error('Invalid family mask source hashes.');
    sources.push({id:family.id,directory:family.directory,count:manifest.items.length,sourceHashes:manifest.sourceHashes,...(manifest.maskSourceHashes?{maskSourceHashes:manifest.maskSourceHashes}:{})});
    for(const source of manifest.items){
      if(!/^\d+\.(webp|png)$/.test(source.image)||!/^\d+\.json$/.test(source.metadata))throw Error('Unsafe family output filename.');
      const bytes=await readFile(path.join(directory,source.image));
      const digest=createHash('sha256').update(bytes).digest('hex');
      if(digest!==source.sha256||bytes.length!==source.bytes)throw Error('Family image hash/size mismatch.');
      if(hashes.has(digest))throw Error('Duplicate artwork across pose families.');hashes.add(digest);
      const imageInfo=await sharp(bytes).metadata();
      const imageFormat=path.extname(source.image).slice(1);
      if(imageInfo.format!==imageFormat||imageInfo.width!==canvas.width||imageInfo.height!==canvas.height||imageInfo.pages>1)throw Error('Family artwork format/dimensions do not match the declared static image canvas.');
      if(format&&format!==imageFormat)throw Error('Collection families must use one image format; keep masters and previews separate.');
      format=imageFormat;
      await sharp(bytes).stats(); // Force pixel decode: a valid header alone is insufficient.
      const metadata=JSON.parse(await readFile(path.join(directory,source.metadata),'utf8'));
      if(metadata.image!==source.image||metadata.properties?.files?.length!==1||metadata.properties.files[0].uri!==source.image||metadata.properties.files[0].type!=='image/'+imageFormat||!Array.isArray(metadata.attributes))throw Error('Family metadata does not match its artwork.');
      const attributes=new Set();
      for(const a of metadata.attributes){if(typeof a.trait_type!=='string'||typeof a.value!=='string'||attributes.has(a.trait_type))throw Error('Invalid or duplicate metadata attribute.');attributes.add(a.trait_type);counts[a.trait_type+': '+a.value]=(counts[a.trait_type+': '+a.value]||0)+1;}
      items.push({family:family.id,sourceImage:source.image,sourceDna:source.dna,sha256:digest,bytes:bytes.length,metadataValue:metadata,directory});
    }
  }
  if(items.length!==spec.supply)throw Error('Expected exact supply '+spec.supply+'; pose families contain '+items.length+'.');
  if(spec.editionSeed)for(let i=items.length-1;i>0;i--){
    const digest=createHash('sha256').update(spec.editionSeed+'|'+i).digest('hex');
    const j=Number(BigInt('0x'+digest)%BigInt(i+1));[items[i],items[j]]=[items[j],items[i]];
  }
  await mkdir(path.dirname(outDir),{recursive:true});const stage=await mkdtemp(path.join(path.dirname(outDir),'.nubbies-assembly-'));
  try{
    const outputs=[];
    for(const [index,item]of items.entries()){
      const image=(index+1)+path.extname(item.sourceImage),metadata=(index+1)+'.json';
      // Read once more before writing so a source mutation cannot corrupt the copy.
      const bytes=await readFile(path.join(item.directory,item.sourceImage));
      if(createHash('sha256').update(bytes).digest('hex')!==item.sha256)throw Error('Family artwork changed during assembly.');
      const data={...item.metadataValue,name:spec.name+' #'+(index+1),image,properties:{...item.metadataValue.properties,files:[{...item.metadataValue.properties.files[0],uri:image}]}};
      await writeFile(path.join(stage,image),bytes);await writeFile(path.join(stage,metadata),JSON.stringify(data,null,2));
      outputs.push({image,metadata,family:item.family,sourceImage:item.sourceImage,sourceDna:item.sourceDna,sha256:item.sha256,bytes:item.bytes});
    }
    const manifest={state:'Local assembled preview only; not minted or uploaded',name:spec.name,supply:spec.supply,...(spec.editionSeed?{editionSeed:spec.editionSeed,shuffleScope:'Deterministic local art order only; not VRF or paid-pack randomness'}:{}),canvas,families:sources,actualTraitCounts:counts,items:outputs};
    await writeFile(path.join(stage,'collection-manifest.json'),JSON.stringify(manifest,null,2));await rename(stage,outDir);return manifest;
  }catch(e){await rm(stage,{recursive:true,force:true});throw e;}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 const [file,out]=process.argv.slice(2);if(!file||!out)throw Error('Usage: node assemble-collection.mjs specification.json NEW_OUTPUT_FOLDER');
 const result=await assembleCollection(JSON.parse(await readFile(file,'utf8')),path.dirname(path.resolve(file)),path.resolve(out));console.log(JSON.stringify({supply:result.supply,families:result.families.map(f=>({id:f.id,count:f.count}))},null,2));
}
