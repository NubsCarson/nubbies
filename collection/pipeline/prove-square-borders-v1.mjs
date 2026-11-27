// Bounded diagnostic over existing exports, and packaging of two authored images.
import {readFile,writeFile,mkdir,access} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const sharp=createRequire(import.meta.url)('sharp');
const root=fileURLToPath(new URL('../',import.meta.url));
const read=async p=>JSON.parse(await readFile(path.join(root,p),'utf8'));
const hash=b=>createHash('sha256').update(b).digest('hex');
const out=path.join(root,'exports/square-border-diagnostic-v1');
for(const dir of [out,...['q','remilio'].map(x=>path.join(root,'exports/authored-'+x+'-special-v1'))]){
 try{await access(dir);throw Error('Refusing existing output: '+dir);}catch(e){if(e.code!=='ENOENT')throw e;}
}
const rest=await read('exports/rest-families-fit-v3/preview-manifest.json');
const sources=[{id:'founder-typing',file:'exports/typing-hair-fit-v2/10.webp'}];
const selected=new Set();
for(const item of rest.items){const dna=JSON.parse(item.dna),id=dna.find(x=>x.startsWith('rest-'));if(dna.includes('typing-mint-bob')&&!selected.has(id)){selected.add(id);sources.push({id,file:'exports/rest-families-fit-v3/'+item.image});}}
const catalog=await read('assets/borders-square-v1/CATALOG.json');
const borderAssets=[{id:'none',file:null},...catalog.styles.map(x=>({id:x.id,file:'assets/borders-square-v1/'+x.png}))];
await mkdir(out,{recursive:true});
const evidence=[];
for(const [row,source] of sources.entries()){
 const original=await readFile(path.join(root,source.file));
 for(const [column,border] of borderAssets.entries()){
  const layer=border.file?await readFile(path.join(root,border.file)):null;
  const bytes=await (layer?sharp(original).composite([{input:layer}]):sharp(original)).png().toBuffer();
  const file=`${String(row+1).padStart(2,'0')}-${border.id}.png`;
  await writeFile(path.join(out,file),bytes,{flag:'wx'});
  evidence.push({row,column,source:source.id,sourceFile:source.file,sourceSha256:hash(original),border:border.id,borderSha256:layer?hash(layer):null,file,sha256:hash(bytes)});
 }
}
for(let page=0;page<2;page++){
 const pageItems=evidence.filter(i=>i.row>=page*7&&i.row<(page+1)*7),layers=[];
 for(const item of pageItems){
  const thumb=await sharp(path.join(out,item.file)).resize(160,160).png().toBuffer();
  const label=Buffer.from(`<svg width="160" height="30"><rect width="160" height="30" fill="white"/><text x="2" y="11" font-size="9">${item.source.replace('rest-','')}</text><text x="2" y="24" font-size="9">${item.border}</text></svg>`);
  const top=(item.row-page*7)*190;
  layers.push({input:thumb,left:item.column*160,top},{input:label,left:item.column*160,top:top+160});
 }
 await sharp({create:{width:1120,height:1330,channels:4,background:'white'}}).composite(layers).png().toFile(path.join(out,`contact-page${page+1}.png`));
}
await writeFile(path.join(out,'diagnostic-manifest.json'),JSON.stringify({state:'DIAGNOSTIC ONLY; direct overlays, no source alteration or acceptance',canvas:{width:512,height:512},subjects:14,variants:7,count:evidence.length,protectedInterior:[10,10,492,492],items:evidence},null,2)+'\n',{flag:'wx'});
for(const id of ['q','remilio']){
 const source='assets/specials-flat-v1-raw/'+id+'-special.png';
 const original=await readFile(path.join(root,source)),info=await sharp(original).metadata();
 if(info.width!==info.height)throw Error('Authored special must be square; refuse crop or stretch.');
 const bytes=await sharp(original).resize(512,512).webp({quality:85}).toBuffer();
 const dir=path.join(root,'exports/authored-'+id+'-special-v1');await mkdir(dir);
 const attributes=[{trait_type:'Special',value:id==='q'?'Authored Q portrait':'Authored Remilio portrait'},{trait_type:'Hand / limb',value:'Founder nubs — personal reference'},{trait_type:'Pose',value:'Typing'},{trait_type:'Prop',value:'Keyboard and monitor'},{trait_type:'Hair',value:id==='q'?'Black twin ponytails':'Lavender bob'},{trait_type:'Clothing',value:id==='q'?'Purple pixel-star hoodie':'Blue gingham sailor blouse'},{trait_type:'Headwear',value:'None'},{trait_type:'Border',value:'No decorative border'}];
 if(id==='q')attributes.push({trait_type:'Accessory',value:'Blue-purple headphones and pixel charms'});
 const meta={name:'Nubbies authored '+id+' special',description:'Single authored local portrait. Features are baked into this image; no portable accessory or wardrobe layer claim. Art and collection approval pending.',image:'1.webp',attributes,properties:{files:[{uri:'1.webp',type:'image/webp'}],category:'image'}};
 await writeFile(path.join(dir,'1.webp'),bytes,{flag:'wx'});
 await writeFile(path.join(dir,'1.json'),JSON.stringify(meta,null,2)+'\n',{flag:'wx'});
 await writeFile(path.join(dir,'preview-manifest.json'),JSON.stringify({state:'Local single authored special; no mint/upload; art approval pending',canvas:{width:512,height:512},sourceHashes:{[id+'-authored-portrait']:hash(original)},sourceFile:source,resize:'Uniform square downsample; no crop or stretch',items:[{image:'1.webp',metadata:'1.json',dna:JSON.stringify([id+'-authored-single']),sha256:hash(bytes),bytes:bytes.length}]},null,2)+'\n',{flag:'wx'});
}
console.log(JSON.stringify({diagnosticCount:evidence.length,specials:2,out}));
