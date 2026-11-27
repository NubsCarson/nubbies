import fs from'node:fs/promises';import{constants}from'node:fs';import path from'node:path';import{createHash,randomUUID}from'node:crypto';
const hash=b=>createHash('sha256').update(b).digest('hex'),safe=file=>typeof file==='string'&&/^(base|traits)\/[A-Za-z0-9_./-]+\.png$/.test(file)&&file.split('/').every(s=>s&&!s.startsWith('.'));

// Recover only sources selected by the installed compiler. No URL fetches or
// code evaluation: the host supplies its already network-bound artifact reader.
export async function createModularSourceCache({root,sourceIndex,media,readArtifact,decodeSignature}){
  if(typeof readArtifact!=='function'||typeof decodeSignature!=='function')throw Error('Verified artifact reader and signature decoder are required');
  await fs.mkdir(root,{recursive:true});if((await fs.lstat(root)).isSymbolicLink())throw Error('Cache root cannot be a symlink');const realRoot=await fs.realpath(root),pending=new Map();let reads=0;
  async function destination(file){if(!safe(file))throw Error('Unsafe modular cache path');const parts=file.split('/');let dir=realRoot;for(const segment of parts.slice(0,-1)){dir=path.join(dir,segment);try{await fs.mkdir(dir);}catch(e){if(e.code!=='EEXIST')throw e;}const stat=await fs.lstat(dir);if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('Cache parent cannot be a symlink');if(await fs.realpath(dir)!==dir)throw Error('Cache escaped its root');}return path.join(dir,parts.at(-1));}
  async function cached(file,expected){let handle;try{handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW);const stat=await handle.stat();if(!stat.isFile()||stat.size!==expected.bytes||stat.size>20_000_000)throw Error('Cached modular source changed');const b=await handle.readFile();if(hash(b)!==expected.sha256)throw Error('Cached modular source changed');return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}finally{await handle?.close();}}
  async function ensureSource(file,expected){
    const pin=sourceIndex[file],ref=media[file];if(!pin||pin.sha256!==expected.sha256||pin.bytes!==expected.bytes||!ref||ref.sha256!==pin.sha256||ref.mime!=='image/png'||typeof ref.signature!=='string'||!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(ref.signature)||decodeSignature(ref.signature).length!==64)throw Error('Permanent modular source pin is missing or changed');
    if(pending.has(file))return pending.get(file);
    // Register the promise before any disk I/O so a second caller cannot
    // mistake an in-progress write for changed source bytes.
    const work=(async()=>{
      const target=await destination(file);if(await cached(target,pin))return;
      reads++;const raw=Buffer.from(await readArtifact(ref.signature));
      if(raw.length>28_000_000)throw Error('Permanent image envelope exceeds its budget');
      let value;try{value=JSON.parse(raw.toString('utf8'));}catch{throw Error('Invalid permanent image envelope');}
      if(!value||typeof value!=='object'||Array.isArray(value)||value.kind!=='image'||typeof value.body!=='string')throw Error('Invalid permanent image envelope');
      const m=/^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value.body);
      if(!m||m[1].length%4)throw Error('Permanent image MIME or encoding changed');
      const b=Buffer.from(m[1],'base64');
      if(!b.length||b.length!==pin.bytes||b.length>20_000_000||b.toString('base64')!==m[1]||hash(b)!==pin.sha256)throw Error('Permanent modular source bytes changed');
      // Publish a complete file atomically, without replacing a winner from
      // another process or overwriting a changed cache entry.
      const temporary=path.join(path.dirname(target),'.'+path.basename(target)+'.part-'+randomUUID());
      try{await fs.writeFile(temporary,b,{flag:'wx',mode:0o600});try{await fs.link(temporary,target);}catch(e){if(e.code!=='EEXIST')throw e;}await cached(target,pin);}
      finally{await fs.rm(temporary,{force:true});}
    })();
    pending.set(file,work);try{await work;}finally{pending.delete(file);}
  }
  return{ensureSource,stats:()=>({artifactReads:reads,inFlight:pending.size}),stop:async()=>{await Promise.allSettled([...pending.values()]);}};
}
