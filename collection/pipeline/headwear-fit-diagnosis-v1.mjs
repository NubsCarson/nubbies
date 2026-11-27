// Bounded headwear diagnosis. Existing registrations, no source or edition edits.
import{readFile,writeFile,mkdir}from'node:fs/promises';
import{createRequire}from'node:module';
import{renderCollection}from'./render-collection.mjs';
const sharp=createRequire(import.meta.url)('sharp');
const root=new URL('../',import.meta.url).pathname;
const config=JSON.parse(await readFile(root+'proposals/draft6900-modular-v1/prepared-v6hem/normal-config.json'));
config.count=63;config.seed='headwear-live-v3-diagnosis-v1';config.outputFormat='png';config.name='Current v3 headwear geometry diagnosis';
const keep={Background:['hills'],Clothing:['typing-blue-gingham'],Body:['rest-founder','rest-radial-deficiency','founder-typing'],Hair:['typing-black-crew','typing-brown-tousled','typing-navy-sidepart'],'Hair clip':['no-hair-clip'],Border:['no-square-border']};
for(const g of config.groups){if(keep[g.name])g.assets=g.assets.filter(a=>keep[g.name].includes(a.id));if(g.name==='Headwear')g.assets=g.assets.filter(a=>a.file!==null);for(const a of g.assets)a.count=63/g.assets.length;}
await mkdir(root+'proposals/headwear-fit-v3-review-v1');
await writeFile(root+'proposals/headwear-fit-v3-review-v1/before-config.json',JSON.stringify(config,null,2)+'\n',{flag:'wx'});
const out=root+'exports/headwear-fit-v3-review-v1';const m=await renderCollection(config,root,out);
const hairs=config.groups.find(g=>g.name==='Hair').assets.map(a=>a.id),hats=config.groups.find(g=>g.name==='Headwear').assets.map(a=>a.id),bodies=config.groups.find(g=>g.name==='Body').assets.map(a=>a.id);
for(const body of bodies){const layers=[];for(const item of m.items){const d=JSON.parse(item.dna);if(!d.includes(body))continue;const column=hairs.findIndex(x=>d.includes(x)),row=hats.findIndex(x=>d.includes(x));const input=await sharp(out+'/'+item.image).extract({left:50,top:0,width:380,height:340}).resize(285,255).png().toBuffer();const label=Buffer.from(`<svg width="285" height="30"><rect width="285" height="30" fill="white"/><text x="3" y="12" font-size="10">${hats[row].replace('headwear-','')}</text><text x="3" y="25" font-size="10">${hairs[column].replace('typing-','')} / #${item.image}</text></svg>`);layers.push({input,left:column*285,top:row*285},{input:label,left:column*285,top:row*285+255});}await sharp({create:{width:855,height:1995,channels:4,background:'white'}}).composite(layers).png().toFile(out+'/before-'+body+'.png');}
console.log(JSON.stringify({count:m.items.length,out,bodies,hairs,hats}));
