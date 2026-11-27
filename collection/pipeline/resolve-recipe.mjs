// Shared by the local PNG renderer and the browser preview. No random fallbacks.
export function resolveRecipe(model, recipe = {}) {
  const defaults = {Background:'cozy',Character:'short-upper-arms',Bottoms:'charcoal',Clothing:'plain',Hair:'no-hair',Headwear:'bare',Accessory:'no-accessory',Bag:'no-bag',Drink:'no-drink',BackEquipment:'no-back-equipment',Expression:'closed-smile',Border:'none',Prosthetic:'none'};
  if(model.library.groups.HairClip)defaults.HairClip='no-clip';
  if(model.library.groups.TextOverlay)defaults.TextOverlay='no-text';
  const selected={}, choices={...defaults,...recipe};
  if (model.library.groups.TextOverlay && choices.Border === 'propaganda-caption') {
    choices.Border = 'none';
    if (!Object.hasOwn(recipe, 'TextOverlay')) choices.TextOverlay = 'propaganda-caption';
  }
  for(const key of Object.keys(recipe))if(!Object.hasOwn(defaults,key))throw Error('Unknown recipe group: '+key);
  for(const [group,id] of Object.entries(choices)){
    const asset=(group==='Prosthetic'?model.prosthetics:model.library.groups[group]).find(a=>a.id===id);
    if(!asset||asset.enabled===false)throw Error('Unavailable '+group+': '+id);
    selected[group]=asset;
  }
  const {Character:character,Clothing:clothing,Hair:hair,Headwear:hat,Bag:bag,Accessory:accessory,Drink:drink}=selected;
  const prosthetic=selected.Prosthetic.file;
  if(selected.HairClip?.file&&(!hair.file||hat.file))throw Error('Hair clips need visible hair and Headwear: None.');
  if(character.allowedClothing&&!character.allowedClothing.includes(clothing.id))throw Error('This arm pair needs a matching sleeve fit for '+clothing.label+'. Choose another outfit.');
  const prostheticJacket=prosthetic&&clothing.id==='tailored-track-jacket'?model.rig.prostheticJacket:null;
  if(selected.Expression.visibleHeadPairs&&!selected.Expression.visibleHeadPairs.includes(choices.Hair+'|'+choices.Headwear))throw Error('These brows are concealed by the selected hair/headwear pair.');
  if(clothing.requiredBottoms&&choices.Bottoms!==clothing.requiredBottoms)throw Error(clothing.label+' requires its matching shorts.');
  if(selected.Bottoms.allowedClothing&&!selected.Bottoms.allowedClothing.includes(clothing.id))throw Error(selected.Bottoms.label+' belongs to its matching outfit.');
  if(prosthetic&&(character.id!=='transverse-deficiency'||!['plain','vest','solana-jersey',...(prostheticJacket?['tailored-track-jacket']:[])].includes(clothing.id)))throw Error('Prosthetic study requires its transverse upper-arm rig and tank/Aero vest/jersey or the proven prosthetic jacket fit.');
  if(clothing.id==='teal-track-jacket')throw Error('Legacy jacket fit is superseded; choose the fitted track jacket.');
  if(hat.id==='oot-cap-hair'&&hair.file)throw Error('Ocarina cap already includes blond hair; choose Hair: None.');
  if(hair.file&&hat.file&&hat.id!=='oot-cap-hair'&&!hat.testedHair?.includes(hair.id))throw Error('Hair/headwear pair needs visual proof: '+hair.label+' / '+hat.label);
  if(drink.file&&!bag.file)throw Error('Mango can requires a field bag with its bottle pocket.');
  if(accessory.file&&bag.file&&!accessory.bagFile)throw Error('Waist charm and bag need separate attachment positions.');
  if(bag.file&&!(bag.allowedClothing??['plain','solana-jersey']).includes(clothing.id))throw Error('Bag/outfit combination needs strap and pocket fit review.');
  if(accessory.file&&!bag.file&&!(accessory.allowedClothing??['plain','solana-jersey']).includes(clothing.id))throw Error('Waist charm/outfit attachment needs visual review.');
  let fit=null;
  if(clothing.id==='tailored-track-jacket'){
    fit=model.library.groups.SleeveFit.find(a=>a.requires['Hand / limb'].includes(character.id));
    if(!fit)throw Error('Fitted jacket is unavailable for Founder; its two-sleeve fit remains unfinished.');
  }
  const layers=[],foregroundMasks=[];
  const add=(name,asset,role='overlay',emitTrait=true)=>{
    let occlusion=asset.occlusionByCharacter?.[character.id]??asset.occlusion;
    if(occlusion?.targetGroup==='Hand foreground'){
      foregroundMasks.push({name:name+' fit mask',mask:occlusion});occlusion=null;
    }
    layers.push({name,role,emitTrait,asset:{id:name.toLowerCase().replaceAll(/[^a-z0-9]+/g,'-')+'--'+asset.id,label:asset.label,file:asset.file??null,count:1,...(occlusion?{occlusion}:{})}});
  };
  add('Background',selected.Background,'background');
  const frameBehind=selected.Border.placement==='behind-character';
  if(frameBehind)add('Border',selected.Border,'underlay');
  add('Back equipment',selected.BackEquipment,'underlay');
  if(hat.backFile)add('Headwear back',{id:hat.id,label:'Rear hat brim',file:hat.backFile},'underlay',false);
  const cape=clothing.id==='sailor-cape';
  const split=!cape&&(bag.file||clothing.needsLimbForeground||['vest','oot-tunic','bubblegum-shirt','fishing-vest'].includes(clothing.id)||(model.rig.forceSplitCharacters?.includes(character.id)&&!fit));
  let body=character.file,foreground=null;
  if(split){body=model.rig.splitCharacters[character.id];foreground=model.rig.splitForeground[character.id]??null;}
  if(cape&&character.id!=='short-upper-arms'){
    body=model.rig.coreByCharacter?.[character.id]??(character.id==='founder'?model.rig.founderCore:model.rig.armCore);
    foreground=model.rig.arms[character.id];
  }
  if(clothing.wholeArmForeground){body=model.rig.coreByCharacter?.[character.id]??(character.id==='founder'?model.rig.founderCore:model.rig.armCore);foreground=model.rig.arms[character.id];}
  if(prosthetic){body=model.rig.prostheticCore;foreground=null;}
  if(fit&&model.rig.jacketCharacters?.[character.id]){body=model.rig.jacketCharacters[character.id];foreground=model.rig.jacketForeground[character.id];}
  if(prostheticJacket){body=prostheticJacket.core;foreground=null;}
  const armFit=!prosthetic&&model.rig.clothingArmFits?.[character.id]?.[clothing.id];
  if(armFit){body=armFit.body;foreground=armFit.foreground;}
  if(!body)throw Error('Missing coherent body rig for '+character.id);
  add('Hand / limb',{...character,file:body},'character');
  add('Bottoms',selected.Bottoms);
  if(prostheticJacket)add('Prosthetic study',{...selected.Prosthetic,file:prostheticJacket.devices[selected.Prosthetic.id]});
  add('Clothing',{...clothing,file:armFit?.file??prostheticJacket?.file??fit?.file??(cape?model.rig.capeBack:clothing.file)});
  if(selected.BackEquipment.frontFile)add('Back harness',{id:selected.BackEquipment.id,label:'Backpack shoulder straps',file:selected.BackEquipment.frontFile},'overlay',false);
  if(!prostheticJacket)add('Prosthetic study',selected.Prosthetic);
  add('Harness',{id:'harness',label:'Control harness',file:selected.Prosthetic.id==='body-powered'?(prostheticJacket?.harness??model.rig.harness):null},'overlay',false);
  add('Bag',bag);
  add('Drink',drink);
  add('Pocket foreground',{id:'pocket',label:'Pocket foreground',file:bag.file?model.rig.pocket:null},'overlay',false);
  add('Hand foreground',{id:character.id,label:'Original foreground limbs',file:foreground},'overlay',false);
  for(const {name,mask} of foregroundMasks)layers.push({name,role:'mask',emitTrait:false,asset:{id:name.toLowerCase().replaceAll(/[^a-z0-9]+/g,'-')+'--'+character.id,label:'Fitted foreground overlap',file:null,count:1,occlusion:mask}});
  add('Collar foreground',{id:'collar',label:'Cape collar',file:cape?model.rig.capeCollar:null},'overlay',false);
  if(selected.Expression.beforeHair)add('Expression',selected.Expression);
  add('Hair',hair);
  const occlusion=Object.hasOwn(hat.occlusionByHair??{},hair.id)?hat.occlusionByHair[hair.id]:hat.occlusion;
  add('Headwear',{...hat,occlusion});
  if(selected.HairClip)add('Hair clip',selected.HairClip);
  if(!selected.Expression.beforeHair)add('Expression',selected.Expression);
  add('Accessory',{...accessory,file:bag.file&&accessory.file?accessory.bagFile:accessory.file});
  if(!frameBehind)add('Border',selected.Border);
  if(selected.TextOverlay)add('Text overlay',selected.TextOverlay);
  return {choices,layers,warnings:character.id==='founder'?['Founder likeness remains unapproved.']:[]};
}

// A paired outfit remains two explicit metadata choices. The UI updates both controls.
export function selectRecipe(model,current,group,id){
  const next={...current,[group]:id},adjustments=[];
  if(group==='Clothing'){
    const top=model.library.groups.Clothing.find(a=>a.id===id);
    if(top?.requiredBottoms&&next.Bottoms!==top.requiredBottoms){next.Bottoms=top.requiredBottoms;adjustments.push('Matched the outfit shorts.');}
    else{const bottom=model.library.groups.Bottoms.find(a=>a.id===next.Bottoms);if(bottom?.allowedClothing&&!bottom.allowedClothing.includes(id)){next.Bottoms='charcoal';adjustments.push('Switched to charcoal shorts.');}}
  }
  if(group==='Bottoms'){
    const bottom=model.library.groups.Bottoms.find(a=>a.id===id),top=model.library.groups.Clothing.find(a=>a.id===next.Clothing);
    if(bottom?.allowedClothing?.length===1&&!bottom.allowedClothing.includes(next.Clothing)){next.Clothing=bottom.allowedClothing[0];adjustments.push('Matched the outfit top.');}
    else if(top?.requiredBottoms&&top.requiredBottoms!==id){next.Clothing='plain';adjustments.push('Switched to the plain tank.');}
  }
  return {choices:resolveRecipe(model,next).choices,adjustments};
}
