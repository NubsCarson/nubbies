import {resolveRecipe} from './resolve-recipe.mjs';

const safeFile=file=>typeof file==='string'&&file.length<241&&!file.startsWith('/')&&!file.includes('\\')&&!/[\x00-\x1f]/.test(file)&&file.split('/').every(p=>p&&!p.startsWith('.')&&!['__proto__','prototype','constructor'].includes(p))&&file.endsWith('.png');

// Trusted installed compiler; kit data never supplies executable JavaScript.
export function compileKitData(model,manifest,choices){
  if(manifest.schema!=='nubbies-modular-kit/1'||manifest.canvas?.width!==1254||manifest.canvas?.height!==1254||!safeFile(manifest.base?.file))throw Error('Unsupported modular kit');
  const r=resolveRecipe(model,choices),groups=[],pending=[];
  const mapped=file=>{const target=manifest.layerMap[file]??manifest.bodyMap[file];if(!safeFile(target)||!Object.hasOwn(manifest.sources,target))throw Error('Unexported or unsafe layer '+file);return target;};
  for(const l of r.layers){const a=l.asset,asset={id:a.id,label:a.label,file:a.file?mapped(a.file):null,count:1};
    if(a.occlusion)asset.occlusion={targetGroup:a.occlusion.targetGroup,maskFile:mapped(a.occlusion.maskFile)};
    if(l.role==='underlay'&&!a.file){pending.push({name:l.name,role:'overlay',emitTrait:l.emitTrait,assets:[asset]});continue;}
    if(l.role==='character')groups.push({name:'Base',role:'character',emitTrait:false,assets:[{id:'shared-base',label:'Shared base',file:manifest.base.file,count:1}]},{name:l.name,role:'overlay',emitTrait:l.emitTrait,assets:[asset]});
    else groups.push({name:l.name,role:l.role,emitTrait:l.emitTrait,assets:[asset]});
  }
  groups.push(...pending);
  return{choices:r.choices,warnings:r.warnings,config:{name:'Nubbies local kit proof',description:'Unapproved modular artwork',seed:'explicit-kit-proof',count:1,canvas:{width:1254,height:1254},outputFormat:'png',groups}};
}
