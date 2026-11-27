// Local proposal only: writes configs and certified recipes; never renders images.
import {readFile,writeFile,mkdir,access} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {plan} from './render-collection.mjs';
import {createRequire} from 'node:module';
const sharp=createRequire(import.meta.url)('sharp');
const root=fileURLToPath(new URL('../',import.meta.url));
const out=path.join(root,'proposals/draft6900-modular-v1/prepared-v4');
try {await access(out);throw Error('Proposal already exists; choose a new version.');}catch(e){if(e.code!=='ENOENT')throw e;}
const read=async name=>JSON.parse(await readFile(path.join(root,name),'utf8'));
const typing=await read('collection-typing-modular-v2.json');
const rest=await read('collection-rest-families-fit-v3.json');
const wardrobe=await read('collection-rest-wardrobe-fit-v2.json');
const hats=await read('collection-typing-headwear-fit-v2.json');
const borders=await read('assets/borders-square-v1/CATALOG.json');
const clone=x=>structuredClone(x);
const group=(c,n)=>clone(c.groups.find(g=>g.name===n));
const total=6898;
function balance(g){const n=g.assets.length;g.assets.forEach((a,i)=>a.count=Math.floor(total/n)+Number(i<total%n));return g;}
const background=balance(group(typing,'Background'));
const neck=balance(group(rest,'NeckBase'));
const clothing=balance(group(wardrobe,'Clothing'));
for(const a of clothing.assets){
 delete a.requires;
 a.count=a.id==='typing-blue-gingham'?600:449+Number(clothing.assets.indexOf(a)<13);
 if(a.id!=='typing-blue-gingham')a.excludes={Body:['rest-transverse-deficiency','rest-radial-deficiency']};
}
const body=group(rest,'Pose');body.name='Body';body.emitTrait=false;
for(const a of body.assets){a.count=a.id==='rest-founder'?269:['rest-transverse-deficiency','rest-radial-deficiency'].includes(a.id)?50:626;a.file=wardrobe.groups.find(g=>g.name==='Pose').assets.find(b=>b.id===a.id).file;a.fixedAttributes=a.fixedAttributes.filter(t=>t.trait_type!=='Headwear');}
const founder=group(typing,'Pose').assets[0];founder.count=269;
founder.fixedAttributes=founder.fixedAttributes.filter(t=>t.trait_type!=='Headwear');
founder.fixedAttributes.unshift({trait_type:'Pose',value:'Typing'});body.assets.push(founder);
const hair=balance(group(typing,'Hair'));
const clips=group(typing,'Hair clip');
const clipCounts={'no-hair-clip':6635,'hair-clip-pink-butterfly':50,'hair-clip-chrome-barrettes':10,'hair-clip-pastel-star-pair':3,'hair-clip-sillynubcat-face':200};
for(const a of clips.assets){a.count=clipCounts[a.id];delete a.requires;}
const headwear=group(hats,'Headwear');
for(const a of headwear.assets){a.count=a.file===null?6198:100;if(a.file!==null)a.requires={Hair:['typing-black-crew','typing-brown-tousled','typing-navy-sidepart'],'Hair clip':['no-hair-clip']};}
const border={name:'Border',role:'overlay',assets:[{id:'no-square-border',label:'No decorative border',file:null,count:6298},...borders.styles.map(b=>({id:'square-border-'+b.id,label:b.label,file:'assets/borders-square-v1/'+b.png,count:100}))]};
const config={name:'Nubbies DRAFT6900 normal recipes',description:'Unpublished local proposal. Cosmetic quotas, body illustrations, themed art, headwear style and full combination acceptance remain pending. No mint, upload or distribution authorization.',seed:'draft6900-modular-proposal-v1',count:total,canvas:{width:512,height:512},outputFormat:'webp',assetRoot:path.relative(out,root),renderInvocation:'After review, call renderCollection(config, resolved project root, NEW output directory) through its API. CLI uses the config directory and cannot resolve this proposal asset root.',groups:[background,neck,clothing,body,hair,clips,headwear,border]};
// Retain project-relative artwork paths: renderer containment checks require the
// project root as its explicit assetRoot argument when later rendering this plan.
for(const g of config.groups)for(const a of g.assets)if(a.file!==null){
 await access(path.join(root,a.file));if(g.name==='Border'||g.role==='background')continue;
 if(a.registration){const t=a.registration.target;a.registration.target={left:10+Math.round(t.left*492/512),top:10+Math.round(t.top*492/512),width:Math.round(t.width*492/512),height:Math.round(t.height*492/512)};}
 else{const m=await sharp(path.join(root,a.file)).metadata();let source={left:0,top:0,width:m.width,height:m.height},target={left:10,top:10,width:492,height:492};
  if(g.role==='background'){const size=Math.min(m.width,m.height);source={left:Math.floor((m.width-size)/2),top:Math.floor((m.height-size)/2),width:size,height:size};}
  else{const scale=492/Math.max(m.width,m.height);target.width=Math.round(m.width*scale);target.height=Math.round(m.height*scale);target.left=10+Math.floor((492-target.width)/2);target.top=10+Math.floor((492-target.height)/2);}
  a.registration={source,target};
 }
}
// Planning checks recipes and exact quotas, without loading or rasterizing art.
// Separate a saturated exact cloth/body constraint, rather than asking the
// generic bounded swap heuristic to discover its forced partition.
const restricted=clone(config),other=clone(config);restricted.count=100;other.count=6798;
restricted.seed+='-restricted';other.seed+='-other';
const restrictedIds=['rest-transverse-deficiency','rest-radial-deficiency'];
for(const [i,g]of config.groups.entries())for(const [j,a]of g.assets.entries()){
 let count=0;
 if(g.name==='Body')count=restrictedIds.includes(a.id)?50:0;
 else if(g.name==='Clothing')count=a.id==='typing-blue-gingham'?100:0;
 else if(g.name==='NeckBase')count=100;
 else if(g.name==='Background')count=8+Number(j<4);
 else if(g.name==='Hair')count=25;
 else if(g.name==='Hair clip')count=a.id==='hair-clip-pink-butterfly'?4:a.file===null?96:0;
 else count=a.file===null?100-2*g.assets.filter(x=>x.file!==null).length:2;
 restricted.groups[i].assets[j].count=count;other.groups[i].assets[j].count=a.count-count;
}
const recipes=[...plan(restricted),...plan(other)];
config.renderInvocation='Aggregate quota reference only. Render normal-config-restricted.json and normal-config-other.json via renderCollection(config, resolved project root, NEW output directory), then assemble both outputs plus two authored specials.';
const traitCounts={};
for(const {chosen} of recipes){
 const attrs=config.groups.filter(g=>g.emitTrait!==false).map(g=>({trait_type:g.name,value:chosen[g.name].label}));
 for(const a of Object.values(chosen))attrs.push(...(a.fixedAttributes||[]));
 if(new Set(attrs.map(a=>a.trait_type)).size!==attrs.length)throw Error('Duplicate emitted metadata trait.');
 for(const a of attrs){const key=a.trait_type+': '+a.value;traitCounts[key]=(traitCounts[key]||0)+1;}
}
const allocation={
 state:'Authorized local review draft; cosmetic allocation is changeable and unapproved for publication',
 supply:6900,normal:6898,specials:2,
 handFamilyTotals:{Founder:540,...Object.fromEntries(body.assets.filter(a=>!['rest-founder','founder-typing'].includes(a.id)).map(a=>[a.fixedAttributes.find(t=>t.trait_type==='Hand / limb').value,a.count]))},
 founderSplit:{typing:269,rest:269,authoredSpecials:2},
 sources:['collection-typing-modular-v2.json','collection-rest-families-fit-v3.json','collection-rest-wardrobe-fit-v2.json','collection-typing-headwear-fit-v2.json','assets/borders-square-v1/CATALOG.json'],
 allocationBasis:'Current compatible artwork capacity; not medical prevalence, severity, or approved final rarity. Transverse/radial50each; ten other medical-inspired families626each; Founder540including2specials.',
 clothingCompatibility:{blueGingham:600,otherShirts:'12x450 and2x449',restrictedBodies:restrictedIds,policy:'Restricted100items wear only Blue gingham. Broad6798items include500gingham; no all15shirts/everybody fit claim.'},
 cosmeticCountsApproved:false,cosmeticCountExample:{pinkButterfly:50,chromeBarrettes:10,pastelStarPair:3},
 framing:{background:'Original background covers full512canvas; opacity required by pixel verification.',art:'Every non-background/non-border layer registered into492square at10,10; existing registration targets scaled uniformly with integer rounding.',border:'Native512geometry',none:'Opaque original background fills the outer margin even when decorative border is None.'},
 recipeCertification:{count:recipes.length,unique:new Set(recipes.map(r=>r.dna)).size,exactQuotas:true,compatible:true,pixelsRendered:0},
 reservedSpecials:['q','remilio'].map(id=>({id:'authored-'+id,count:1,directory:'exports/authored-'+id+'-special-v1',rawPortrait:'assets/specials-flat-v1-raw/'+id+'-special.png',handFamily:'Founder',status:'Packaged authored portrait; metadata describes baked visible features'})),
 requiredBeforeFullRender:['Parent final face/Blue gate readback.','Pass opaque framing proof on14samples and verify all12background sources are opaque.'],
 assembly:{tool:'pipeline/assemble-collection.mjs',ready:false,reason:'Normal family renders not generated by this preparation script.',families:[{id:'modular-broad',directory:'exports/draft6900-modular-broad-v1',count:6798},{id:'modular-restricted',directory:'exports/draft6900-modular-restricted-v1',count:100},...['q','remilio'].map(id=>({id:'authored-'+id,directory:'exports/authored-'+id+'-special-v1',count:1}))]},
 noMedicalPrevalenceClaim:true,noRender:true,noRemote:true
};
await mkdir(out,{recursive:true});
await writeFile(path.join(out,'normal-config.json'),JSON.stringify(config,null,2)+'\n',{flag:'wx'});
await writeFile(path.join(out,'normal-config-restricted.json'),JSON.stringify(restricted,null,2)+'\n',{flag:'wx'});
await writeFile(path.join(out,'normal-config-other.json'),JSON.stringify(other,null,2)+'\n',{flag:'wx'});
await writeFile(path.join(out,'allocation-plan.json'),JSON.stringify(allocation,null,2)+'\n',{flag:'wx'});
await writeFile(path.join(out,'recipe-certification.json'),JSON.stringify({state:'Recipe-only verification; no pixel acceptance',count:recipes.length,actualNormalTraitCounts:traitCounts},null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({out,normal:recipes.length,reservedSpecials:2,total:6900,rendered:0}));
