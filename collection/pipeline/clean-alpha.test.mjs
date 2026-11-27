import{test}from'node:test';import assert from'node:assert/strict';import{mkdtemp,mkdir,writeFile,readFile,rm}from'node:fs/promises';import{execFile}from'node:child_process';import{promisify}from'node:util';import{createRequire}from'node:module';import path from'node:path';import os from'node:os';import{fileURLToPath}from'node:url';
const sharp=createRequire(import.meta.url)('sharp');const run=promisify(execFile);
test('asset preservation policy keeps intentional white beads, green paint and detached details',async t=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'nubbies-matte-policy-'));t.after(()=>rm(root,{recursive:true,force:true}));const source=path.join(root,'source');await mkdir(source);
 const pixels=Buffer.alloc(100*100*4);
 for(let y=30;y<80;y++)for(let x=30;x<80;x++)pixels.set([30,30,30,255],(y*100+x)*4);
 for(const[x,color]of [[5,[255,255,255,255]],[10,[0,255,0,255]],[15,[255,0,0,255]]])for(let y=5;y<7;y++)for(let dx=0;dx<2;dx++)pixels.set(color,(y*100+x+dx)*4);
 await sharp(pixels,{raw:{width:100,height:100,channels:4}}).png().toFile(path.join(source,'beads.png'));const original=await readFile(path.join(source,'beads.png'));
 const script=fileURLToPath(new URL('./clean-alpha.mjs',import.meta.url));await run(process.execPath,[script,source,path.join(root,'default')]);
 await writeFile(path.join(source,'CLEANUP-OPTIONS.json'),JSON.stringify({'beads.png':{preserveWhiteEdges:true,preserveChroma:true,preserveDetachedComponents:true}}));await run(process.execPath,[script,source,path.join(root,'preserved')]);
 const a=await sharp(path.join(root,'default','beads.png')).raw().toBuffer(),b=await sharp(path.join(root,'preserved','beads.png')).raw().toBuffer();
 for(const x of [5,10,15]){assert.equal(a[(5*100+x)*4+3],0);assert.equal(b[(5*100+x)*4+3],255);}
 assert.deepEqual(await readFile(path.join(source,'beads.png')),original);
});
