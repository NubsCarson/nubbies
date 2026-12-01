const families={style:['Headwear','Hair','HairClip'],face:['Expression','EyeColor','Accessory'],outfit:['Clothing','Bottoms','Bag','BackEquipment','Drink'],scene:['Background','Border','TextOverlay'],limbs:['Character','Prosthetic']};
const names={Headwear:'Hats & beanies',Hair:'Hairstyles',HairClip:'Hair clips',Expression:'Expressions',EyeColor:'Eye colors',Accessory:'Glasses & accessories',Clothing:'Tops',Bottoms:'Bottoms',Bag:'Bags',BackEquipment:'Back equipment',Drink:'Drinks',Background:'Backgrounds',Border:'Borders',TextOverlay:'Text overlays',Character:'Hands & arms',Prosthetic:'Arm prosthetics'};
let currentGroup='Headwear',traitRecords=[];
const grid=document.getElementById('trait-grid'),search=document.getElementById('trait-search'),position=document.getElementById('trait-position'),keepLimbs=document.getElementById('lock-limbs'),shuffle=document.getElementById('shuffle');
for(const[group,select]of Object.entries(selects)){
 select.parentElement.dataset.group=group;
 const labelText=select.parentElement.firstChild;if(labelText?.nodeType===3)labelText.textContent=names[group]||group;
 select.addEventListener('focus',()=>showGroup(group));select.addEventListener('change',()=>{showGroup(group)});
}
function showFamily(id){for(const b of document.querySelectorAll('[data-family]'))b.setAttribute('aria-pressed',String(b.dataset.family===id));const categoryButtons=families[id].map(group=>{const b=document.createElement('button');b.type='button';b.dataset.group=group;b.textContent=names[group];b.onclick=()=>showGroup(group);return b});document.getElementById('subgroups').replaceChildren(...categoryButtons);document.querySelector('.view-options').hidden=id!=='limbs';document.getElementById('view-help').hidden=id!=='limbs';showGroup(families[id][0]);}
function showGroup(group){if(group!==currentGroup){search.value='';grid.scrollTop=0;showFit('')}currentGroup=group;for(const[g,s]of Object.entries(selects)){s.parentElement.hidden=g!==group;s.parentElement.classList.toggle('active-control',g===group)}for(const b of document.querySelectorAll('#subgroups button'))b.setAttribute('aria-pressed',String(b.dataset.group===group));search.placeholder='Find '+names[group].toLowerCase()+'…';renderTraits();}
const fitNote = document.getElementById('trait-fit');
let fitTarget;
function showFit(text, card) {
 fitTarget = card;
 fitNote.textContent = text;
 if (!card) return;

 const edge = 8;
 const bounds = card.getBoundingClientRect();
 const width = fitNote.offsetWidth;
 const height = fitNote.offsetHeight;
 const left = Math.min(Math.max(edge, bounds.left), document.documentElement.clientWidth - width - edge);
 const above = bounds.top - height - edge;
 const top = above >= edge ? above : Math.min(bounds.bottom + edge, window.innerHeight - height - edge);
 fitNote.style.left = left + 'px';
 fitNote.style.top = Math.max(edge, top) + 'px';
}
document.addEventListener('pointerdown', event => {
 if (fitTarget && !fitTarget.contains(event.target)) showFit('');
});
document.addEventListener('keydown', event => {
 if (event.key === 'Escape' && fitTarget) showFit('');
});
window.addEventListener('scroll', () => { if (fitTarget) showFit(''); }, { capture:true, passive:true });
window.addEventListener('resize', () => { if (fitTarget) showFit(''); });
function renderTraits() {
 if (!traitRecords.length) return;
 if (fitTarget) showFit('');
 const focus = grid.contains(document.activeElement) ? document.activeElement.closest('[data-id]')?.dataset.id : null;
 const scroll = grid.scrollTop;
 const select = selects[currentGroup];
 const options = [...select.options];
 const query = search.value.trim().toLowerCase();
 const shown = options.filter(option => option.text.toLowerCase().includes(query));
 position.textContent = (select.selectedIndex+1)+' / '+options.length;
 grid.replaceChildren(...shown.map(option => {
  const record = traitRecords.find(item => item.group===currentGroup && item.id===option.value);
  const button = document.createElement('button');
  button.type='button';
  button.className='trait-option';
  button.dataset.id=option.value;
  button.setAttribute('aria-label',option.text);
  button.setAttribute('aria-pressed',String(select.value===option.value));
  const reason = option.disabled ? option.title || 'This trait does not fit the current combination.' : '';
  if (reason) {
   button.setAttribute('aria-disabled','true');
   button.setAttribute('aria-description',reason);
   button.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'touch') showFit(reason, button);
   });
   button.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'touch' && fitTarget === button && !button.matches(':focus-visible')) showFit('');
   });
   button.addEventListener('focus', () => {
    if (button.matches(':focus-visible')) showFit(reason, button);
   });
   button.addEventListener('blur', () => {
    if (fitTarget === button) showFit('');
   });
  }
  const picture=document.createElement('span');
  picture.className='trait-picture';
  if(record){
   const img=document.createElement('img');
   loadThumbnail(record.thumb,img);
   img.alt='';
   img.loading='lazy';
   img.decoding='async';
   img.width=140;
   img.height=140;
   picture.append(img);
  }
  const label=document.createElement('span');
  label.className='trait-name';
  label.textContent=option.text;
  button.append(picture,label);
  button.addEventListener('click',() => {
   if (reason) {
    showFit(reason, button);
    return;
   }
   showFit('');
   select.value=option.value;
   select.onchange();
   renderTraits();
  });
  return button;
 }));
 grid.scrollTop=scroll;
 if(focus)grid.querySelector('[data-id="'+CSS.escape(focus)+'"]')?.focus({preventScroll:true});
 document.getElementById('empty-traits').hidden=shown.length!==0;
}
for(const button of document.querySelectorAll('[data-family]'))button.onclick=()=>showFamily(button.dataset.family);
search.oninput=renderTraits;
function cycleTrait(delta){const select=selects[currentGroup],opts=[...select.options];let next=select.selectedIndex;for(let n=0;n<opts.length;n++){next=(next+delta+opts.length)%opts.length;if(!opts[next].disabled){select.value=opts[next].value;select.onchange();renderTraits();break}}}
document.getElementById('trait-prev').onclick=()=>cycleTrait(-1);document.getElementById('trait-next').onclick=()=>cycleTrait(1);
function syncSelects(){for(const[g,s]of Object.entries(selects))s.value=choices[g];updateOptions();updateViewOptions();renderTraits()}
const handDevices = new Set(['myoelectric', 'hand-right-plain', 'hand-right-color', 'hand-left-plain', 'hand-left-color']);
function isRetiredHand(recipe) {
 if (!handDevices.has(recipe.Prosthetic)) return false;
 const device = model.prosthetics.find(item => item.id === recipe.Prosthetic);
 return (device?.fitByCharacter?.[recipe.Character]?.anchor.y ?? 0) >= 900;
}
const retiredHandNote = 'This short forearm no longer uses the small hand socket. Choose a short upper-arm style for the full-length hand.';
const updateCompatibility = updateOptions;
updateOptions = () => {
 updateCompatibility();
 for (const option of selects.Prosthetic.options) {
  if (!isRetiredHand({...choices, Prosthetic: option.value})) continue;
  option.disabled = true;
  option.title = retiredHandNote;
 }
};
const renderPortrait = draw;
draw = (prior) => {
 if (isRetiredHand(choices) && !matchingEdition(choices, mobilityView.value)) {
  choices.Prosthetic = 'none';
  selects.Prosthetic.value = 'none';
  selectionNote = retiredHandNote;
 }
 return renderPortrait(prior);
};

let customShuffleCatalog;
shuffle.onclick = async () => {
 const prior = {...choices};
 const locked = keepLimbs.checked;
 const priorPose = mobilityView.value;
 const priorEdition = selectedEdition;
 const sourceSequence = sequence;
 const version = ++lookupVersion;
 const keptProsthetic = isRetiredHand(prior) ? 'none' : prior.Prosthetic;
 const groups = Object.keys(prior);
 const sameLook = (recipe, pose) => pose === priorPose && groups.every(group => prior[group] === recipe[group]);

 shuffle.disabled = true;
 try {
  // Retired sockets have no bearing on the sampled outfit or pose.
  const catalog = customShuffleCatalog ??= (await editionRecipes).map(([look, pose]) =>
   [isRetiredHand(look) ? {...look, Prosthetic: 'none'} : look, pose]);
  if (version !== lookupVersion || sourceSequence !== sequence) return;

  // Every numbered look gets one entry, so rare traits keep their approved
  // frequency and the correlations between traits are preserved.
  let pool = locked ? catalog.filter(([recipe, pose]) =>
   pose === priorPose && recipe.Character === prior.Character &&
   recipe.Prosthetic === keptProsthetic && !sameLook(recipe, pose)) : catalog;
  let recipe, pose;
  if (!locked && pool.length) {
   const candidate = pool[Math.floor(Math.random() * pool.length)];
   if (sameLook(...candidate)) pool = catalog.filter(([recipe, pose]) => !sameLook(recipe, pose));
   else [recipe, pose] = candidate;
  }
  if (!recipe && pool.length) {
   [recipe, pose] = pool[Math.floor(Math.random() * pool.length)];
  } else if (locked) {
   // Custom limbs may have no numbered match. Reuse complete outfits from the
   // catalog and accept only outfits that resolve with the locked limbs.
   pool = [...catalog];
   while (pool.length) {
    const index = Math.floor(Math.random() * pool.length);
    const [outfit] = pool[index];
    pool[index] = pool.at(-1);
    pool.pop();
    if (priorPose !== 'standing' && !supportedMobilityBottoms.has(outfit.Bottoms)) continue;
    const look = {...outfit, Character: prior.Character, Prosthetic: keptProsthetic};
    if (sameLook(look, priorPose)) continue;
    try {
     const fitted = resolveRecipe(model, look);
     if (!await hasFittedEyeColor(fitted)) continue;
     recipe = fitted.choices;
     pose = priorPose;
     break;
    } catch {
     // This outfit is incompatible with the locked arms or device.
    }
   }
  }
  if (version !== lookupVersion || sourceSequence !== sequence) return;
  if (!recipe) {
   status.textContent = 'Switch a locked trait to get a different look.';
   return;
  }

  const renderSequence = sequence + 1;
  leaveProposal();
  selectedEdition = null;
  mobilityView.value = pose;
  Object.assign(choices, resolveRecipe(model, recipe).choices);
  selectionNote = '';
  syncSelects();
  await draw(prior);
  if (version !== lookupVersion || renderSequence !== sequence) return;
  if (lastError) selectedEdition = priorEdition;
  else document.getElementById('edition-number').value = '';
 } catch (error) {
  if (version === lookupVersion) status.textContent = 'Could not mix this look. ' + error.message;
 } finally {
  shuffle.disabled = false;
 }
};
let keepAddress = viewParameters.has('edition') || viewParameters.has('recipe');
document.getElementById('reset').onclick = async () => {
 const version = ++lookupVersion;
 const priorChoices = {...choices};
 const priorEdition = selectedEdition;
 const renderSequence = sequence + 1;
 leaveProposal();
 selectedEdition = null;
 selectionNote = '';
 Object.assign(choices, resolveRecipe(model,basePreviewRecipe).choices);
 mobilityView.value = 'standing';
 characterFraming.value = 'uniform';
 outfitSetSelect.value = '';
 document.getElementById('arm-label-frame').checked = false;
 syncSelects();
 await draw(priorChoices);
 if (version !== lookupVersion || renderSequence !== sequence) return;
 if (lastError) {
  selectedEdition = priorEdition;
  return;
 }
 document.getElementById('edition-number').value = '';
};
document.getElementById('copy-look').onclick = async () => {
 if (!lastSuccessful || save.disabled) return;
 const shared = new URL(location.pathname,location.origin);
 const edition = matchingEdition(lastSuccessful,lastView.pose);
 if (edition) shared.searchParams.set('edition',edition.number);
 else {
  shared.searchParams.set('recipe',JSON.stringify(lastSuccessful));
  shared.searchParams.set('pose',lastView.pose);
 }
 try {
  await navigator.clipboard.writeText(shared.href);
  status.textContent='Look link copied.';
 } catch {
  history.replaceState(null,'',shared);
  status.textContent='Copy the address in your browser to share this look.';
 }
};
const canvasWrap=document.querySelector('.canvas-wrap');
const exportLink=document.getElementById('open-export');
new MutationObserver(()=>{
 canvasWrap.classList.toggle('rendering',save.disabled);
 if(save.disabled){
  exportLink.hidden=true;
  exportLink.removeAttribute('href');
 } else {
  renderTraits();
 }
}).observe(save,{attributeFilter:['disabled']});
showFamily('style');

let selectedEdition = null;
let lookupVersion = 0;

function matchingEdition(recipe, pose) {
 if (!selectedEdition || selectedEdition.pose !== pose) return null;
 return Object.entries(selectedEdition.choices).every(([group,id])=>recipe[group]===id) ? selectedEdition : null;
}

async function loadEdition(input, permalink = true) {
 const version = ++lookupVersion;
 const match = /^#?\s*(\d{1,4})$/.exec(input.trim());
 const number = match && Number(match[1]);
 if (!number || number > 6900) {
  status.textContent='Enter a collection number from 1 to 6900.';
  return;
 }
 const priorSequence = sequence;
 const priorChoices = {...choices};
 const priorEdition = selectedEdition;
 try {
  const edition=await readLocalEdition(number);
  if (version !== lookupVersion || sequence !== priorSequence) return;
  const recipe=resolveRecipe(model,edition.choices);
  selectedEdition=edition;
  keepAddress=permalink;
  Object.assign(choices,recipe.choices);
  mobilityView.value=edition.pose;
  selectionNote='';
  syncSelects();
  await draw(priorChoices);
  if(version !== lookupVersion) return;
  if(lastError) { selectedEdition=priorEdition; return; }
  if (matchingEdition(choices,mobilityView.value)) {
   document.getElementById('starter-name').textContent='Nubbies #'+number;
   document.getElementById('edition-number').value=number;
  }
 } catch(error) {
  if(version===lookupVersion) status.textContent=error.message;
 }
}
document.getElementById('edition-form').addEventListener('submit',event=>{
 event.preventDefault();
 loadEdition(document.getElementById('edition-number').value);
});

function updateCard(recipe, edition) {
 document.getElementById('starter-name').textContent=edition ? 'Nubbies #'+edition.number : 'Custom Nubbie';
 document.getElementById('card-pose').textContent=mobilityView.selectedOptions[0].textContent;
 const fields=['Background','Headwear','Clothing','Bottoms','Hair','EyeColor','Character','Prosthetic'];
 const details=document.getElementById('card-details');
 details.replaceChildren(...fields.flatMap(group=>{
  const term=document.createElement('dt');
  const value=document.createElement('dd');
  term.textContent=names[group];
  value.textContent=[...selects[group].options].find(option=>option.value===recipe[group])?.textContent ?? recipe[group];
  return [term,value];
 }));
}
const cardTabs=[...document.querySelectorAll('[role=tab][data-card]')];
function openCardTab(tab) {
 for(const item of cardTabs){
  const active=item===tab;
  item.setAttribute('aria-selected',String(active));
  item.tabIndex=active?0:-1;
  document.getElementById(item.getAttribute('aria-controls')).hidden=!active;
 }
}
for(const [index,tab] of cardTabs.entries()){
 tab.onclick=()=>openCardTab(tab);
 tab.onkeydown=event=>{
  if(!['ArrowRight','ArrowLeft','Home','End'].includes(event.key))return;
  event.preventDefault();
  const delta=event.key==='ArrowLeft'?-1:1;
  const next=cardTabs[event.key==='Home'?0:event.key==='End'?cardTabs.length-1:(index+delta+cardTabs.length)%cardTabs.length];
  openCardTab(next);next.focus();
 };
}
async function startMaker(){
 const response=await fetch('traits.json');
 if(!response.ok)throw Error('Trait pictures are unavailable.');
 traitRecords=(await response.json()).records;
 renderTraits();
 if(viewParameters.has('edition')) await loadEdition(viewParameters.get('edition'));
 else if(!viewParameters.has('recipe')) await loadEdition(String(1+Math.floor(Math.random()*6900)),false);
 if(!lastSuccessful)await draw();
 document.getElementById('edition-go').disabled=false;
 document.getElementById('reset').disabled=!lastSuccessful;
}
startMaker().catch(error=>{status.textContent=error.message;});
// Keep an image link available in browsers that handle downloads in an app panel.
save.onclick=()=>{try{const data=canvas.toDataURL('image/png'),link=document.getElementById('open-export'),download=document.createElement('a');link.href=data;link.dataset.recipe=JSON.stringify(lastSuccessful);link.dataset.pose=lastView.pose;link.dataset.framing=lastView.framing;link.hidden=false;download.href=data;download.download='nubbies-pfp.png';download.click();status.textContent='Your PNG is ready. Check your downloads, or open the image below.'}catch(e){status.textContent='Could not export this picture. Wait for it to finish rendering, then try again.'}};

let donationFeedbackTimer;
document.getElementById('donation-address').addEventListener('click',async event=>{
 const button=event.currentTarget;
 const feedback=document.getElementById('donation-feedback');
 try {
  await navigator.clipboard.writeText(button.textContent.trim());
  feedback.textContent='Address copied.';
 } catch {
  const range=document.createRange();
  range.selectNodeContents(button);
  const selection=window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  feedback.textContent='Address selected. Copy to clipboard.';
 }

 clearTimeout(donationFeedbackTimer);
 donationFeedbackTimer = setTimeout(() => { feedback.textContent = ''; }, 3000);
});
