// Authorized local review draft only. Uses existing renderer and assembler.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {renderCollection,plan,loadPngSource} from './render-collection.mjs';
import {assembleCollection} from './assemble-collection.mjs';
const sharp=createRequire(import.meta.url)('sharp');
const root=fileURLToPath(new URL('../',import.meta.url));
const read=async f=>JSON.parse(await readFile(path.join(root,f),'utf8'));
const hash=b=>createHash('sha256').update(b).digest('hex');
const [configDirectoryArg,version,...extra]=process.argv.slice(2);
if(!configDirectoryArg||!/^v[1-9]\d*$/.test(version||'')||extra.length)throw Error('Usage: node pipeline/finish-local-draft.mjs CONFIG_DIRECTORY VERSION (for example v2)');
const configDirectory=path.resolve(root,configDirectoryArg);
if(path.relative(root,configDirectory).startsWith('..'))throw Error('Config directory must be inside project root.');
let reuseFamilies={};
try{reuseFamilies=JSON.parse(await readFile(path.join(configDirectory,'reuse-families.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
const sources=[];
for(const [part,expected]of [['other',6798],['restricted',100]]){
 const configFile=path.relative(root,path.join(configDirectory,`normal-config-${part}.json`));
 const config=await read(configFile),reused=Boolean(reuseFamilies[part]);
 const directory=reused?reuseFamilies[part].directory:`exports/draft6900-modular-${part==='other'?'broad':'restricted'}-${version}`;
 if(typeof directory!=='string'||path.relative(root,path.resolve(root,directory)).startsWith('..'))throw Error('Unsafe family directory');
 console.log(new Date().toISOString(),reused?'reuse verification start':'render start',part,expected);
 const manifest=reused?await read(directory+'/preview-manifest.json'):await renderCollection(config,root,path.join(root,directory));
 if(reused){const recipes=plan(config);if(manifest.canvas.width!==config.canvas.width||manifest.canvas.height!==config.canvas.height||manifest.seed!==config.seed||recipes.length!==manifest.items.length||recipes.some((r,i)=>r.dna!==manifest.items[i].dna))throw Error('Reused family does not match current configured recipes');}
 if(manifest.items.length!==expected)throw Error('Wrong family count.');
 for(const g of config.groups)for(const a of g.assets)if(a.file!==null&&a.count>0){
  const actual=hash(await readFile(path.join(root,a.file)));if(manifest.sourceHashes[a.id]!==actual)throw Error('Source changed: '+a.id);
 }
 const activeMasks={};
 for(const g of config.groups)for(const a of g.assets)if(a.file!==null&&a.count>0&&a.occlusion){
  const file=a.occlusion.maskFile;if(!Object.hasOwn(activeMasks,file))activeMasks[file]=(await loadPngSource(file,root,{transparent:true,canvas:config.canvas})).sha256;
 }
 if(JSON.stringify(Object.entries(activeMasks).sort())!==JSON.stringify(Object.entries(manifest.maskSourceHashes||{}).sort()))throw Error('Active mask source hashes do not match current configuration.');
 sources.push({id:part==='other'?'modular-broad':'modular-restricted',directory,config:configFile,count:expected,configSha256:hash(await readFile(path.join(root,configFile))),reused});
 console.log(new Date().toISOString(),reused?'reuse verified':'render complete',part,manifest.items.length);
}
const directory=`exports/draft6900-modular-assembled-${version}`;
const spec={name:'Nubbies LOCAL DRAFT6900',supply:6900,editionSeed:'nubbies-local-draft6900-review-v1',families:[...sources.map(({id,directory})=>({id,directory})),...['q','remilio'].map(id=>({id:'authored-'+id,directory:`exports/authored-${id}-special-v1`}))]};
console.log(new Date().toISOString(),'assembly start');
const m=await assembleCollection(spec,root,path.join(root,directory));
console.log(new Date().toISOString(),'assembly complete',m.supply);
const counts={},items=[],labels=new Set(),sample=[],covered=new Set();
const priorDirectory='exports/draft6900-modular-assembled-v1';
const prior=version==='v1'?null:await read(priorDirectory+'/collection-manifest.json');
let stableIdsAndTraits=0,changedArtwork=0,unchangedArtwork=0;
let opaque=0;
for(const [index,item]of m.items.entries()){
 const meta=await read(directory+'/'+item.metadata),attrs=Object.fromEntries(meta.attributes.map(a=>[a.trait_type,a.value]));
 if(prior){const old=prior.items[index];if(!old||old.image!==item.image||old.metadata!==item.metadata||old.family!==item.family||old.sourceDna!==item.sourceDna||old.sourceImage!==item.sourceImage)throw Error('Edition identity changed at '+item.image);const oldMeta=await read(priorDirectory+'/'+old.metadata);if(JSON.stringify(oldMeta.attributes)!==JSON.stringify(meta.attributes))throw Error('Edition traits changed at '+item.image);stableIdsAndTraits++;if(old.sha256===item.sha256)unchangedArtwork++;else changedArtwork++;}
 for(const a of meta.attributes){const k=a.trait_type+': '+a.value;counts[k]=(counts[k]||0)+1;}
 if(attrs.Headwear&&attrs.Headwear!=='None'){
  if(!['Black crop','Brown tousled crop','Navy side part'].includes(attrs.Hair)||attrs['Hair clip']!=='None')throw Error('Headwear rule violated.');
 }
 if(['Transverse limb deficiency-inspired','Radial longitudinal deficiency-inspired'].includes(attrs['Hand / limb'])&&attrs.Clothing!=='Blue gingham')throw Error('Restricted wardrobe rule violated.');
 const file=path.join(root,directory,item.image),info=await sharp(file).metadata();
 if(info.width!==512||info.height!==512||info.format!=='webp')throw Error('Invalid final dimensions/format.');
 if(info.hasAlpha){const stats=await sharp(file).stats();if(stats.channels.at(-1).min!==255)throw Error('Nonopaque final image.');}
 opaque++;
 const keys=['Hand / limb','Clothing','Hair','Hair clip','Headwear','Border','Background','Special'].filter(k=>attrs[k]!==undefined).map(k=>k+': '+attrs[k]);
 for(const k of keys)labels.add(k);
 items.push({...item,attributes:attrs,coverage:keys});
}
const expectedHands={'Founder nubs — personal reference':540,'Transverse limb deficiency-inspired':50,'Radial longitudinal deficiency-inspired':50};
for(const [key,n]of Object.entries(counts))if(key.startsWith('Hand / limb: ')){
 const hand=key.slice('Hand / limb: '.length);if(n!==(expectedHands[hand]??626))throw Error('Wrong hand total: '+key);
}
for(const [label,n]of [['Pastel star pair',3],['Chrome star barrettes',10],['Pink butterfly',50]])if(counts['Hair clip: '+label]!==n)throw Error('Rare cosmetic total mismatch.');
if(new Set(m.items.map(i=>i.sha256)).size!==6900)throw Error('Final duplicate artwork.');
// Greedy representative contact covers all actual displayed categorical values.
for(const special of ['authored-q','authored-remilio']){const i=items.find(x=>x.family===special);sample.push(i);i.coverage.forEach(k=>covered.add(k));}
for(const body of ['founder-typing','rest-founder']){const i=items.find(x=>x.sourceDna&&JSON.parse(x.sourceDna).includes(body));sample.push(i);i.coverage.forEach(k=>covered.add(k));}
while(covered.size<labels.size){let best=null,score=0;for(const i of items){const n=i.coverage.filter(k=>!covered.has(k)).length;if(n>score){score=n;best=i;}}if(!best)throw Error('Coverage selection failed.');sample.push(best);best.coverage.forEach(k=>covered.add(k));}
const cell=160,labelHeight=44,columns=8,layers=[];
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
for(const [index,item]of sample.entries()){
 const left=index%columns*cell,top=Math.floor(index/columns)*(cell+labelHeight);
 layers.push({input:await sharp(path.join(root,directory,item.image)).resize(cell,cell).png().toBuffer(),left,top});
 const hand=item.attributes['Hand / limb'].replace(' — personal reference','').replace('-inspired','').replace(' longitudinal deficiency',' deficiency');
 const svg=Buffer.from(`<svg width="160" height="44"><rect width="160" height="44" fill="white"/><text x="2" y="11" font-size="9">#${item.image.split('.')[0]} ${escape(hand)}</text><text x="2" y="25" font-size="9">${escape(item.attributes.Clothing||'Authored portrait')}</text><text x="2" y="38" font-size="9">${escape(item.attributes.Hair||'Authored hair')}</text></svg>`);
 layers.push({input:svg,left,top:top+cell});
}
await sharp({create:{width:columns*cell,height:Math.ceil(sample.length/columns)*(cell+labelHeight),channels:4,background:'white'}}).composite(layers).png().toFile(path.join(root,directory,'representatives-contact.png'));
await writeFile(path.join(root,directory,'representatives-index.json'),JSON.stringify({state:'Representative contact, not visual inspection of every6900item',count:sample.length,coveredCategoricalValues:[...covered],items:sample.map(({image,metadata,family,attributes})=>({image,metadata,family,attributes}))},null,2)+'\n',{flag:'wx'});
const revisionComparison=prior?{baseline:priorDirectory,stableIdsAndTraits,changedArtwork,unchangedArtwork,editionSeed:spec.editionSeed}:null;
if(prior&&stableIdsAndTraits!==6900)throw Error('Incomplete edition identity comparison');
if(revisionComparison)await writeFile(path.join(root,directory,'REVISION-COMPARISON.json'),JSON.stringify(revisionComparison,null,2)+'\n',{flag:'wx'});
const review={revision:version,fitDirectory:reuseFamilies.fitDirectory||(version==='v2'?'exports/rest-wardrobe-touchup-v1':'exports/rest-wardrobe-fit-v2'),resourceCounts:{reusedNormalImages:sources.filter(s=>s.reused).reduce((n,s)=>n+s.count,0),renderedNormalImages:sources.filter(s=>!s.reused).reduce((n,s)=>n+s.count,0)},revisionComparison,state:'Completed LOCAL DRAFT for user review; not published, minted or final approved',completedAt:new Date().toISOString(),supply:6900,normal:6898,authoredSpecials:2,directory,assemblySpec:spec,normalSources:sources,verification:{assembler:'All6900source image hashes/sizes, metadata pointers, dimensions, staticWebP format, completepixeldecode and uniqueartwork checked by existing assembler.',sourcePathHashes:'Both normal configs and every active layer source hash matched.',actualFinalMetadata:6900,actualFinalOpaqueImages:opaque,uniqueArtwork:6900,handCounts:Object.fromEntries(Object.entries(counts).filter(([k])=>k.startsWith('Hand / limb: '))),rareCosmeticCounts:{pastelStarPair:3,chromeStarBarrettes:10,pinkButterfly:50},hatRules:'All7hats restricted to3short hairs with no hair clip; all actual outputs checked.',wardrobeRules:'Transverse/radial each50 restricted to Blue gingham; all actual outputs checked.'},actualTraitCounts:counts,visualScope:{fullCollectionVisuallyInspected:false,priorArtGate:'Parent authorized garment touchups;167same-recipe wardrobe composites reviewed across13body pages; v5body alpha-only and garment edge preservation evidence retained.',contact:'representatives-contact.png',contactCount:sample.length,coverage:'All actual categorical values across13hand families,15modularshirts plus2authoredshirts,4modularhairs plus2authoredhairs,12backgrounds,clip/hat/border states andbothspecials.'},limitations:['Draft cosmetic allocations remain changeable and unapproved for publication.','Medical-inspired illustration counts are not prevalence or severity.','Representative contact does not prove every image aesthetically accepted.'],noRemote:true};
await writeFile(path.join(root,directory,'FINAL-LOCAL-DRAFT-REVIEW.json'),JSON.stringify(review,null,2)+'\n',{flag:'wx'});
console.log(new Date().toISOString(),'verification complete',JSON.stringify({supply:6900,opaque,contactCount:sample.length,directory}));
