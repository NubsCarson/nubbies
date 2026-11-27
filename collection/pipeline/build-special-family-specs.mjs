// Build the six baked-pose families for the LOCAL 6,900-item draft.
// Artwork remains unchanged; scenes are uniformly inset before borders are added.
import {readFile,writeFile,mkdir,access} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {renderCollection} from './render-collection.mjs';
const sharp=createRequire(import.meta.url)('sharp');
const root=fileURLToPath(new URL('../',import.meta.url));
const expanded=JSON.parse(await readFile(path.join(root,'collection-expanded-style-v1.json'),'utf8'));
const poses=JSON.parse(await readFile(path.join(root,'pose-expansion-v1-catalog.json'),'utf8')).poses;
const borderCatalog=JSON.parse(await readFile(path.join(root,'assets/borders-v1/CATALOG.json'),'utf8'));
const backgrounds=expanded.groups.find(g=>g.name==='Background').assets;
if(backgrounds.length!==12||borderCatalog.styles.length!==6)throw Error('Expected 12 reviewed backgrounds and six original border styles.');
for(const style of borderCatalog.styles){
  const {data,info}=await sharp(path.join(root,'assets/borders-v1/'+style.id+'.png')).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  if(info.width!==400||info.height!==500)throw Error('Unexpected border canvas.');
  for(let y=10;y<490;y++)for(let x=8;x<392;x++)if(data[(y*info.width+x)*4+3]!==0)throw Error('Border entered protected artwork inset.');
}
const requested=['headphones-small-thumb','crossed-arms-transverse','retro-gamer-six-digits','camping-enlarged-index'];
const families=requested.map(id=>{
  const pose=poses.find(p=>p.id===id);if(!pose)throw Error('Missing reviewed pose '+id);
  return {id,count:75,label:pose.name,file:'assets/pose-expansion-v2-clean/'+id+'.png',attributes:{
    Pose:pose.name,'Hand / limb':pose.visibleFeature,Hair:pose.hair,Clothing:pose.outfit,
    Theme:id==='camping-enlarged-index'?'Fishing / camping':id==='retro-gamer-six-digits'?'Retro gaming':'Classic',
    Expression:id==='retro-gamer-six-digits'||id==='crossed-arms-transverse'?'Deadpan':'Quiet smile',
    'Eye color':'Blue-black',Headwear:id==='headphones-small-thumb'?'Orange headphones':id==='camping-enlarged-index'?'Olive bucket hat':'None',
    'Hair clip':'None',...(id==='retro-gamer-six-digits'?{Prop:'Handheld game console'}:{})
  }};
});
families.push(
  {id:'q-reference',count:50,label:'Q-inspired headphones',file:'assets/personal-looks-v1-clean/q-reference.png',attributes:{Pose:'Headphones','Hand / limb':'Small thumb, stylized',Hair:'Deep green twin tails',Clothing:'Dark green hoodie',Theme:'Q-inspired',Expression:'Quiet smile','Eye color':'Dark green',Headwear:'Green striped cap and headphones','Hair clip':'None'}},
  {id:'remilio-reference',count:50,label:'RemilioNubilio-inspired window rest',file:'assets/personal-looks-v1-clean/remilio-reference.png',attributes:{Pose:'Window rest','Hand / limb':'Short rounded nubs, stylized',Hair:'Dusty blue-gray bob',Clothing:'Powder-blue striped sweater',Theme:'RemilioNubilio-inspired',Expression:'Wavy mouth','Eye color':'Burgundy',Headwear:'None','Hair clip':'None'}}
);
const summaryFile=path.join(root,'exports/draft6900-special-build-v1.json');
const plannedPaths=[summaryFile,...families.flatMap(f=>[
  path.join(root,'collection-draft6900-special-'+f.id+'-scenes.json'),
  path.join(root,'collection-draft6900-special-'+f.id+'.json'),
  path.join(root,'exports/draft6900-special-scenes-v1',f.id),
  path.join(root,'exports/draft6900-special-source-v1',f.id),
  path.join(root,'exports/draft6900-families',f.id)
])];
for(const file of plannedPaths){try{await access(file);}catch(e){if(e.code==='ENOENT')continue;throw e;}throw Error('Output already exists; preserve it and use a new version: '+file);}
const writeJson=async(file,value)=>writeFile(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const description='LOCAL DRAFT ONLY. Original character pose, hands and outfit remain one coherent baked bundle. Full artwork is uniformly scaled into a protected inset; only original decorative borders vary outside it. Not minted, published, medically validated, rights-cleared or production-approved.';
const report={state:'Local draft family build; not a published collection',canvas:{width:400,height:500},protectedInset:{left:8,top:10,width:384,height:480},expectedSupply:400,borderOrder:['No decorative border',...borderCatalog.styles.map(s=>s.label)],families:[],failures:[]};
const globalHashes=new Set();
for(const family of families){
  try{
    const attributes=Object.entries(family.attributes).map(([trait_type,value])=>({trait_type,value}));
    const sceneSpec={name:'Nubbies '+family.label+' scene sources',description,seed:'draft6900-special-scenes-'+family.id+'-v1',count:12,canvas:report.canvas,groups:[
      {name:'Background',role:'background',assets:backgrounds.map(bg=>({id:family.id+'-scene-'+bg.id,label:bg.label,file:bg.file,count:1}))},
      {name:'Pose',role:'character',assets:[{id:family.id+'-body',label:family.attributes.Pose,file:family.file,count:12,fixedAttributes:attributes.filter(a=>a.trait_type!=='Pose')}]}
    ]};
    await writeJson(path.join(root,'collection-draft6900-special-'+family.id+'-scenes.json'),sceneSpec);
    const sceneDirectory=path.join(root,'exports/draft6900-special-scenes-v1',family.id);
    const sceneManifest=await renderCollection(sceneSpec,root,sceneDirectory);
    const sourceDirectory=path.join(root,'exports/draft6900-special-source-v1',family.id);await mkdir(sourceDirectory,{recursive:true});
    const artAssets=[];
    // Use the original background ordering, not the shuffled scene-output order.
    for(const [index,bg]of backgrounds.entries()){
      const item=sceneManifest.items.find(i=>JSON.parse(i.dna)[0]===family.id+'-scene-'+bg.id);
      if(!item)throw Error('Missing scene '+bg.id);
      const metadata=JSON.parse(await readFile(path.join(sceneDirectory,item.metadata),'utf8'));
      const file='exports/draft6900-special-source-v1/'+family.id+'/'+bg.id+'.png';
      await sharp(path.join(sceneDirectory,item.image)).resize(384,480,{fit:'fill'}).ensureAlpha().extend({top:10,bottom:10,left:8,right:8,background:{r:0,g:0,b:0,alpha:0}}).png().toFile(path.join(root,file));
      const {data,info}=await sharp(path.join(root,file)).ensureAlpha().raw().toBuffer({resolveWithObject:true});
      for(let y=0;y<info.height;y++)for(let x=0;x<info.width;x++)if((x<8||x>=392||y<10||y>=490)&&data[(y*info.width+x)*4+3]!==0)throw Error('Scene entered protected frame margin.');
      artAssets.push({id:family.id+'-inset-'+bg.id,label:bg.label,file,count:family.count===75?(index<3?7:6):(index<2?5:4),fixedAttributes:metadata.attributes.filter(a=>a.trait_type!=='Background'&&!/^Art\s*status$/i.test(a.trait_type))});
    }
    const borderAssets=[{id:family.id+'-no-border',label:'No decorative border',file:null},...borderCatalog.styles.map(s=>({id:family.id+'-border-'+s.id,label:s.label,file:'assets/borders-v1/'+s.id+'.png'}))].map((a,index)=>({...a,count:family.count===75?(index<5?11:10):(index===0?8:7)}));
    const finalSpec={name:'Nubbies '+family.label+' local draft',description,seed:'draft6900-special-'+family.id+'-v1',count:family.count,canvas:report.canvas,groups:[
      {name:'Paper',role:'background',assets:[{id:family.id+'-paper',label:'Cream mat',file:'assets/borders-v1/paper.png',count:family.count}]},
      {name:'Background',role:'character',assets:artAssets},
      {name:'Border',role:'overlay',assets:borderAssets}
    ]};
    await writeJson(path.join(root,'collection-draft6900-special-'+family.id+'.json'),finalSpec);
    const directory=path.join(root,'exports/draft6900-families',family.id),manifest=await renderCollection(finalSpec,root,directory);
    if(manifest.items.length!==family.count)throw Error('Family supply mismatch.');
    for(const item of manifest.items){
      const digest=createHash('sha256').update(await readFile(path.join(directory,item.image))).digest('hex');
      if(digest!==item.sha256)throw Error('Output hash mismatch.');
      if(globalHashes.has(digest))throw Error('Duplicate special-family artwork.');globalHashes.add(digest);
      const metadata=JSON.parse(await readFile(path.join(directory,item.metadata),'utf8'));
      if(metadata.image!==item.image||metadata.properties.files[0].uri!==item.image)throw Error('Output metadata mismatch.');
      const names=metadata.attributes.map(a=>a.trait_type);if(new Set(names).size!==names.length||names.filter(n=>n==='Background').length!==1||names.some(n=>/^Art\s*status$/i.test(n)))throw Error('Noncanonical or duplicated attributes.');
    }
    report.families.push({id:family.id,count:family.count,directory:path.relative(root,directory),sceneCount:12,sourceHashes:manifest.sourceHashes,actualTraitCounts:manifest.actualTraitCounts,uniqueImageHashes:manifest.items.length});
    console.log(family.id+': '+manifest.items.length+' verified local draft image/JSON pairs');
  }catch(error){report.failures.push({id:family.id,error:error.message});console.error(family.id+': '+error.message);}
}
report.total=report.families.reduce((n,f)=>n+f.count,0);report.uniqueImageHashes=globalHashes.size;report.status=report.failures.length?'incomplete; no quotas relaxed':'passed';
await mkdir(path.dirname(summaryFile),{recursive:true});await writeJson(summaryFile,report);
if(report.failures.length||report.total!==400||globalHashes.size!==400)throw Error('Special family build incomplete; inspect '+summaryFile);
console.log('400 unique local special-family pairs ready for assembler; no mint or publication.');
