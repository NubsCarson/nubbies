import {createHash} from 'node:crypto';
import {mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readArweave} from '../src/art-storage.js';

const indexName='.iqgit/index.json';
const manifestName='art-source.json';
const idPattern=/^[A-Za-z0-9_-]{43}$/;

async function readReviewedPages(pages,pinsFile){
  const {sha256:pins}=JSON.parse(await readFile(pinsFile,'utf8'));
  const index=await readFile(new URL(indexName,pages));
  const files=JSON.parse(index);
  if(!Array.isArray(files)||files.length!==Object.keys(pins).length||
     new Set(files).size!==files.length||!files.includes(manifestName)||
     !files.every(file=>typeof file==='string'&&Object.hasOwn(pins,file)&&
       file.split('/').every(part=>part!=='.'&&part!=='..'&&/^[A-Za-z0-9._-]+$/.test(part)))){
    throw Error('The Pages index differs from the rehearsed bundle.');
  }
  const checked=new Map([[indexName,index]]);
  for(const file of files){
    const bytes=await readFile(new URL(file,pages));
    if(createHash('sha256').update(bytes).digest('hex')!==pins[file]){
      throw Error('Pages file differs from the rehearsed bundle: '+file);
    }
    checked.set(file,bytes);
  }
  return checked;
}

export async function readReviewedMakerStage(reviewedRoot){
  const staging=JSON.parse(await readFile(join(reviewedRoot,'STAGING.json'),'utf8'));
  if(staging.mode!=='maker-only'||staging.scope!=='maker'||!Number.isSafeInteger(staging.files))
    throw Error('Pass a reviewed maker-only stage.');
  const pages=pathToFileURL(join(reviewedRoot,'iq-pages')+'/');
  const pinsFile=join(reviewedRoot,'evidence','registered-bundle-pins.json');
  const reviewed=await readReviewedPages(pages,pinsFile);
  if(reviewed.size!==staging.files+1||[...reviewed.keys()].some(file=>file.startsWith('arcade/')))
    throw Error('The maker-only stage contains unexpected files.');
  return {reviewed,pages,pinsFile,staging};
}

export async function stageBoundPages(receipts,output,reviewedRoot){
  const {reviewed,pages,pinsFile}=await readReviewedMakerStage(reviewedRoot);
  const manifest=JSON.parse(reviewed.get(manifestName));
  const names=Object.keys(manifest.art);
  if(!receipts||Object.keys(receipts).length!==names.length)throw Error('Pass one upload receipt per art file.');

  const ids=new Set();
  for(const name of names){
    const receipt=receipts[name];
    const pin=manifest.art[name];
    if(!receipt||typeof receipt.id!=='string'||!idPattern.test(receipt.id)||
       Buffer.from(receipt.id,'base64url').toString('base64url')!==receipt.id||receipt.sha256!==pin.sha256){
      throw Error('Receipt does not match the approved pin for '+name+'.');
    }
    if(ids.has(receipt.id))throw Error('Duplicate Arweave data ID for '+name+'.');
    ids.add(receipt.id);
    pin.id=receipt.id;
  }

  for(let start=0;start<names.length;start+=4){
    const reads=await Promise.allSettled(names.slice(start,start+4).map(name=>readArweave(manifest,name)));
    const failure=reads.find(result=>result.status==='rejected');
    if(failure)throw failure.reason;
  }

  // Take the final snapshot after gateway reads. Stage these exact bytes even
  // if the working directory is edited while the output is being written.
  const files=await readReviewedPages(pages,pinsFile);
  for(const [name,bytes] of files){
    if(!bytes.equals(reviewed.get(name)))throw Error('Pages file changed during receipt verification: '+name);
  }
  files.set(manifestName,Buffer.from(JSON.stringify(manifest)));
  const directory=resolve(output);
  await mkdir(directory);
  try{
    for(const [file,bytes] of files){
      const target=resolve(directory,file);
      await mkdir(dirname(target),{recursive:true});
      await writeFile(target,bytes);
    }
  }catch(error){
    await rm(directory,{recursive:true,force:true});
    throw error;
  }
  return {directory,verifiedArt:names.length,staticFiles:files.size-1};
}

if(import.meta.main){
  const [receipt,output,reviewedRoot,...extra]=process.argv.slice(2);
  if(!receipt||!output||!reviewedRoot||extra.length)throw Error('Usage: node bind-arweave-receipts.mjs <receipts.json> <new-pages-directory> <reviewed-stage>');
  const result=await stageBoundPages(JSON.parse(await readFile(receipt,'utf8')),output,reviewedRoot);
  console.log(JSON.stringify(result,null,2));
}
