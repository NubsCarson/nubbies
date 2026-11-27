// Prepare provisional pose-family allocations for a full local review draft.
import{readFile,writeFile}from'node:fs/promises';
const root=new URL('../',import.meta.url);
function balance(group,total){const each=Math.floor(total/group.assets.length),extra=total%group.assets.length;group.assets.forEach((a,i)=>a.count=each+Number(i<extra));}
function normalizeMain(config){
 const aliases={'Hand shape':'Hand / limb','Hand feature':'Hand / limb','Hand / limb feature':'Hand / limb','Outfit':'Clothing'};
 const independentClip=config.groups.some(g=>g.name==='Hair clip');
 for(const group of config.groups)for(const asset of group.assets){
  asset.fixedAttributes=(asset.fixedAttributes||[]).filter(a=>a.trait_type!=='Art status').map(a=>({...a,trait_type:aliases[a.trait_type]||a.trait_type}));
  if(group.name==='Hair'){
   const baked=asset.fixedAttributes.find(a=>a.trait_type==='Head accessory')?.value;
   asset.fixedAttributes=asset.fixedAttributes.filter(a=>!['Head accessory','Hair detail'].includes(a.trait_type));
   asset.fixedAttributes.push({trait_type:'Hair detail',value:baked&&baked!=='Cream star clip'?baked:'None'});
   if(!independentClip)asset.fixedAttributes.push({trait_type:'Hair clip',value:baked==='Cream star clip'?'Cream star clip':'None'});
  }
 }
 const otherFields=new Set(config.groups.flatMap(g=>[g.name,...(g.role==='character'?[]:g.assets.flatMap(a=>(a.fixedAttributes||[]).map(x=>x.trait_type)))]));
 for(const group of config.groups.filter(g=>g.role==='character'))for(const asset of group.assets){
  for(const[field,value]of Object.entries({'Eye color':'Blue','Headwear':'None','Hair clip':'None','Border':'No decorative border'}))if(!otherFields.has(field)&&!asset.fixedAttributes.some(a=>a.trait_type===field))asset.fixedAttributes.push({trait_type:field,value});
 }
 config.description='Unpublished Nubbies local draft. Pose-family artwork and compatibility rules are retained. Draft rarity allocations and rights/art review are pending; no mint or upload.';
 return config;
}
const expanded=JSON.parse(await readFile(new URL('collection-expanded-style-v1.json',root)));
const window=structuredClone(expanded);window.name='Nubbies window draft';window.count=3200;window.seed='nubbies-6900-window-v1';for(const g of window.groups)balance(g,3200);
const pocket=JSON.parse(await readFile(new URL('collection-pocket-expanded-v2.json',root)));pocket.name='Nubbies pocket draft';pocket.count=2300;pocket.seed='nubbies-6900-pocket-v1';for(const g of pocket.groups)balance(g,2300);
const hats=JSON.parse(await readFile(new URL('collection-headwear-fit-v3.json',root)));hats.name='Nubbies headwear draft';hats.count=800;hats.seed='nubbies-6900-headwear-v1';
const clothing=structuredClone(expanded.groups[1]);for(const a of clothing.assets)a.registration={source:{left:0,top:0,width:1122,height:1402},target:{left:15,top:37,width:370,height:463}};hats.groups[1]=clothing;hats.groups[0]=structuredClone(expanded.groups[0]);hats.groups.at(-1).assets=hats.groups.at(-1).assets.filter(a=>a.file!==null);for(const g of hats.groups)balance(g,800);
const clips=structuredClone(expanded);clips.name='Nubbies Y2K clip draft';clips.count=200;clips.seed='nubbies-6900-clips-v1';clips.groups[2].assets=clips.groups[2].assets.slice(0,4);clips.groups[4].assets=clips.groups[4].assets.filter(a=>['window-hair-black-high-twintails','window-hair-chestnut-side-braid','window-hair-silver-short-pixie'].includes(a.id));
const clipProof=JSON.parse(await readFile(new URL('collection-clip-fit-v1.json',root)));clips.groups.push(structuredClone(clipProof.groups[5]),structuredClone(clipProof.groups[6]));clips.groups.at(-1).assets=clips.groups.at(-1).assets.filter(a=>a.file!==null);for(const g of clips.groups)balance(g,200);
const rareClipCounts={'hair-clip-pink-butterfly':50,'hair-clip-chrome-barrettes':10,'hair-clip-pastel-star-pair':3,'hair-clip-sillynubcat-face':137};for(const a of clips.groups.at(-1).assets)a.count=rareClipCounts[a.id];
for(const[id,config]of [['window',window],['pocket',pocket],['headwear',hats],['clips',clips]])await writeFile(new URL('collection-draft6900-'+id+'.json',root),JSON.stringify(normalizeMain(config),null,2)+'\n');
await writeFile(new URL('DRAFT-6900-ALLOCATION.json',root),JSON.stringify({state:'Provisional LOCAL review allocation, not final rarity or a mint authorization',supply:6900,families:{window:3200,pocket:2300,headwear:800,clips:200,otherPoseFamilies:300,referenceLooks:100},clipCounts:rareClipCounts,remainingSpecialFamilies:'Four other natural poses ×75 plusQ/Remilio ×50',medicalPolicy:'Counts follow illustration/pose choices, not medical prevalence or severity',noMainnet:true,noPublication:true},null,2)+'\n');
console.log('Four main family specs saved:6500 drafts;400 special-family drafts prepared separately.');
