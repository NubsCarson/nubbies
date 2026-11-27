// Local artwork cleanup: alpha only; original RGB, canvas and source files are preserved.
import {createRequire} from 'node:module';
import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
const sharp=createRequire(import.meta.url)('sharp');
const [sourceFolder,outputFolder]=process.argv.slice(2);
if(!sourceFolder||!outputFolder)throw Error('Usage: node pipeline/clean-alpha.mjs SOURCE_FOLDER NEW_OUTPUT_FOLDER');
const sourceRoot=pathToFileURL(path.resolve(sourceFolder)+path.sep),output=pathToFileURL(path.resolve(outputFolder)+path.sep);
const names=(await readdir(sourceRoot)).filter(n=>n.endsWith('.png')).sort();
if(!names.length)throw Error('No PNG layers in source folder.');
let options={};
try{options=JSON.parse(await readFile(new URL('CLEANUP-OPTIONS.json',sourceRoot),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
for(const [file,policy]of Object.entries(options)){
 if(!names.includes(file)||!policy||Array.isArray(policy)||typeof policy!=='object'||Object.entries(policy).some(([key,value])=>!['preserveWhiteEdges','preserveChroma','preserveDetachedComponents'].includes(key)||typeof value!=='boolean'))throw Error('Invalid cleanup preservation policy.');
}
await mkdir(output); // Refuse overwriting an earlier review candidate.
const report={method:'Deterministic alpha-only Sharp cleanup, explicitly approved by user',rules:['Remove near-pure chroma green (R<32,G>235,B<32)','Remove near-white boundary pixels in two passes; interior highlights are untouched','Remove detached alpha components smaller than 48 source pixels'],files:[],limits:['Not a redraw or clinical validation','Border cleanup changes a narrow silhouette edge; inspect composites before adoption']};
for(const name of names){
 const policy=options[name]||{};
 const source=await readFile(new URL(name,sourceRoot));
 const {data,info}=await sharp(source).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 const original=Buffer.from(data),n=info.width*info.height;
 let chroma=0,fringe=0,islands=0;
 if(!policy.preserveChroma)for(let i=0;i<data.length;i+=4)if(data[i+3]&&data[i]<32&&data[i+1]>235&&data[i+2]<32){data[i+3]=0;chroma++;}
 for(let pass=0;pass<2&&!policy.preserveWhiteEdges;pass++){
  const remove=[];
  for(let y=1;y<info.height-1;y++)for(let x=1;x<info.width-1;x++){
   const i=(y*info.width+x)*4,r=data[i],g=data[i+1],b=data[i+2];
   if(data[i+3]&&r>220&&g>220&&b>210&&Math.max(r,g,b)-Math.min(r,g,b)<18&&[-4,4,-info.width*4,info.width*4].some(o=>data[i+o+3]<16))remove.push(i+3);
  }
  for(const i of remove)data[i]=0;fringe+=remove.length;
 }
 const visited=new Uint8Array(n),queue=new Int32Array(n);
 for(let start=0;start<n;start++){
  if(visited[start]||data[start*4+3]<16)continue;
  let size=1,head=0;queue[0]=start;visited[start]=1;
  while(head<size){const at=queue[head++],x=at%info.width;
   for(const next of [x?at-1:-1,x<info.width-1?at+1:-1,at-info.width,at+info.width])if(next>=0&&next<n&&!visited[next]&&data[next*4+3]>=16){visited[next]=1;queue[size++]=next;}
  }
  if(size<48&&!policy.preserveDetachedComponents){islands+=size;for(let i=0;i<size;i++)data[queue[i]*4+3]=0;}
 }
 let changed=0,rgbChanged=0;
 for(let i=0;i<data.length;i+=4){if(data[i+3]!==original[i+3])changed++;if(data[i]!==original[i]||data[i+1]!==original[i+1]||data[i+2]!==original[i+2])rgbChanged++;}
 if(rgbChanged||changed/n>0.015)throw Error('Cleanup exceeded conservative change budget: '+name);
 await sharp(data,{raw:info}).png().toFile(fileURLToPath(new URL(name,output)));
 report.files.push({file:name,preservation:policy,sourceSha256:createHash('sha256').update(source).digest('hex'),width:info.width,height:info.height,chroma,fringe,islands,changedAlphaPixels:changed,canvasChangePercent:changed/n*100,rgbChanged});
}
await writeFile(new URL('QA.json',output),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));
