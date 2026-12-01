(async()=>{
 const size=1254, portraitHeight=1450, scale=.865, outputWidth=Math.round(size*scale), offset=Math.floor((size-outputWidth)/2);
 const localGame=document.getElementById('play-local');
 if(localGame && ['127.0.0.1','localhost'].includes(location.hostname))localGame.hidden=false;
 const base=new URL('./',document.baseURI);
 const fixedGroups=new Set(['Background','Border','Text overlay']);
 const file4333='traits/layers/a06cdea76cd0c112f9cc3dbc413e72448455455335ad25bb6529302e732c8440.png';
 const mime=['image/png','image/webp'];
 const assetURL=file=>new URL(file,base);
 const surface=(width=size,height=size)=>new OffscreenCanvas(width,height);
 const ctx=c=>c.getContext('2d',{willReadFrequently:true});
 const put=(canvas,image,x=0,y=0)=>ctx(canvas).drawImage(image,x,y);
 async function checked(file,options){
  const result=await fetch(assetURL(file),options);
  if(!result.ok)throw Error('Unable to read '+file+' ('+result.status+').');
  return result;
 }
 async function gunzip(file){
  const r=await checked(file);
  return new Response(r.body.pipeThrough(new DecompressionStream('gzip')));
 }
 const layers=(await gunzip('layers.json.gz')).json();
 const thumbs=(await gunzip('thumbs.json.gz')).json();
 const config=(await gunzip('art-settings.json.gz')).json();
 const editions=(await gunzip('editions.json.gz')).json();
 const geometry=await import(assetURL('waist-geometry.js'));
 const {crewCap,fitHeadwearLayers}=await import(assetURL('headwear-fit.js'));
 const {sleeveProfile,fitClothingLayers,cleanTemplateEdge}=await import(assetURL('clothing-fit.js'));
 const {fitProstheticLayer,maskSocketOverlap}=await import(assetURL('prosthetic-fit.js'));
 const storage=await import(assetURL('art-storage.js'));
 const readSpec=checked('art-source.json').then(response=>response.json());
 async function packed(prefix,id,signal){
  const map=await (prefix==='layers'?layers:thumbs), tuple=map[id];
  if(!tuple)throw Error('Art unavailable: '+id);
  const [group,start,length,kind]=tuple;
  const bytes=await storage.readArweave(await readSpec,'packs/'+prefix+'-'+group+'.bin',
   {start,length,sha256:tuple.at(-1)},signal);
  return {tuple,blob:new Blob([bytes],{type:mime[kind]})};
 }
 async function piece(id,signal){
  const {tuple,blob}=await packed('layers',id,signal);
  const image=await createImageBitmap(blob);
  try {
   const [left,top,width,height,canvasWidth,canvasHeight]=tuple.slice(4);
   if(image.width!==width||image.height!==height)throw Error('Art dimensions changed: '+id);
   const canvas=surface(canvasWidth,canvasHeight);
   put(canvas,image,left,top);
   return canvas;
  }finally{image.close()}
 }
 // Decode only thumbnails near the scroller, and release unused object URLs.
 const observer=new IntersectionObserver(entries=>{
  for(const entry of entries)if(entry.isIntersecting){
   const img=entry.target;observer.unobserve(img);
   packed('thumbs',img.dataset.art).then(({blob})=>{
    if(!img.isConnected)return;
    const url=URL.createObjectURL(blob);
    img.onload=img.onerror=()=>URL.revokeObjectURL(url);img.src=url;
   }).catch(()=>{});
  }
 },{rootMargin:'100px'});
 window.loadThumbnail=(id,img)=>{img.dataset.art=id;observer.observe(img);};
 const grid=document.getElementById('trait-grid');
 new MutationObserver(records=>{for(const record of records)for(const node of record.removedNodes)node.querySelectorAll?.('img[data-art]').forEach(img=>observer.unobserve(img));}).observe(grid,{childList:true});
 const cut=(canvas,mask,mode)=>{const c=ctx(canvas);c.globalCompositeOperation=mode;c.drawImage(mask,0,0);c.globalCompositeOperation='source-over';};
 const crop=(canvas,x,y,w,h)=>ctx(canvas).getImageData(x,y,w,h);
 function rgba(canvas,patch,w,h,x,y){ctx(canvas).putImageData(new ImageData(new Uint8ClampedArray(patch),w,h),x,y);}
 function lowerLegs(left,right){
  const c=surface(),g=ctx(c);
  g.drawImage(left,0,0,650,size,0,0,650,size);
  g.drawImage(right,650,0,size-650,size,650,0,size-650,size);
  return c;
 }
 function blackMaskRow(top){
  const mask=surface(), g=ctx(mask);g.fillStyle='#fff';g.fillRect(0,top,size,size-top);return mask;
 }
 function hemMask(hem){
  const mask=surface(), g=ctx(mask);
  g.fillStyle='#fff';
  for(const[x,y]of hem)g.fillRect(x,y,1,size-y);
  return mask;
 }
 function handMask(body){
  const mask=surface(),g=ctx(mask);
  for(const [left,width]of [[462,78],[799,50]]) g.drawImage(body,left,1153,width,30,left,1153,width,30);
  return mask;
 }
 function extendLongBottom(canvas){
  const bottom=crop(canvas,0,size-1,size,1).data;
  let count=0;
  for(let x=0;x<size;x++)if(bottom[x*4+3]>128)count++;
  if(count<=80)return canvas;
  const extended=surface(size,portraitHeight), c=ctx(extended);
  c.drawImage(canvas,0,0,size,1173,0,0,size,1173);
  c.imageSmoothingQuality='high';
  c.drawImage(canvas,0,1173,size,81,0,1173,size,portraitHeight-1173);
  return extended;
 }
 // Native portraits use Catmull–Rom bicubic affine sampling. Interpolate
 // premultiplied channels so transparent edges keep the underlying colors.
 function scalePortrait(avatar){
  const w=avatar.width,h=avatar.height,dw=outputWidth,dh=size-44;
  const source=crop(avatar,0,0,w,h).data;
  const horizontal=new Float32Array(dw*h*4);
  function axis(length,limit){
   const indices=new Uint16Array(length*4), weights=new Float32Array(length*4);
   for(let i=0;i<length;i++){
    const pos=i/scale, int=Math.floor(pos), t=pos-int, t2=t*t,t3=t2*t;
    const coeff=[-.5*t+t2-.5*t3,1-2.5*t2+1.5*t3,.5*t+2*t2-1.5*t3,-.5*t2+.5*t3];
    for(let j=0;j<4;j++){indices[i*4+j]=Math.max(0,Math.min(limit-1,int-1+j));weights[i*4+j]=coeff[j];}
   }
   return {indices,weights};
  }
  const xMap=axis(dw,w), yMap=axis(dh,h);
  for(let y=0;y<h;y++)for(let x=0;x<dw;x++){
   const dst=(y*dw+x)*4,o=x*4;
   let r=0,g=0,b=0,a=0;
   for(let k=0;k<4;k++){
    const src=(y*w+xMap.indices[o+k])*4, weight=xMap.weights[o+k];
    const alpha=source[src+3]*weight;
    r+=source[src]*alpha/255;g+=source[src+1]*alpha/255;b+=source[src+2]*alpha/255;a+=alpha;
   }
   horizontal[dst]=r;horizontal[dst+1]=g;horizontal[dst+2]=b;horizontal[dst+3]=a;
  }
  const image=new ImageData(dw,dh);
  for(let y=0;y<dh;y++)for(let x=0;x<dw;x++){
   const dst=(y*dw+x)*4,o=y*4;
   let r=0,g=0,b=0,a=0;
   for(let k=0;k<4;k++){
    const src=(yMap.indices[o+k]*dw+x)*4,weight=yMap.weights[o+k];
    r+=horizontal[src]*weight;g+=horizontal[src+1]*weight;b+=horizontal[src+2]*weight;a+=horizontal[src+3]*weight;
   }
   if(a<=.001)continue;
   image.data[dst]=r*255/a;image.data[dst+1]=g*255/a;image.data[dst+2]=b*255/a;image.data[dst+3]=a;
  }
  const resized=surface(dw,dh);ctx(resized).putImageData(image,0,0);return resized;
 }
 function fittedEyeLayer(settings,recipe){
  const base=recipe.layers.find(layer=>layer.name==='Base').asset.file;
  const {EyeColor,Expression}=recipe.choices;
  return settings.eyes.find(color=>color.id===EyeColor)?.files?.[base+'|'+Expression];
 }
 window.hasFittedEyeColor=async recipe=>recipe.choices.EyeColor==='green'||Boolean(fittedEyeLayer(await config,recipe));
 window.editionRecipes=editions;
 let numberedPortraits;
 window.readLocalEdition=async number=>{
  const row=(await editions)[number-1];
  if(!row)throw Error('Edition not found.');
  return {number,choices:row[0],pose:row[1],image:row[2]};
 };
 window.localPortrait=async (model,recipe,pose,edition,signal,exact=true)=>{
  if(exact&&edition){
   const spec=await readSpec;
   const name=edition.number+'.webp';
   const portraitIndex='catalog/numbered-portraits.json.gz';
   if(spec.art[portraitIndex]){
    const archive=spec.numberedGateways?{...spec,gateways:spec.numberedGateways}:spec;
    numberedPortraits??=storage.readArweave(archive,portraitIndex,null).then(bytes=>
     new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
    ).catch(error=>{numberedPortraits=undefined;throw error;});
    const entry=(await numberedPortraits)[edition.number-1];
    let bytes;
    if(Array.isArray(entry)){
     const [pack,start,length,sha256]=entry;
     bytes=await storage.readArweave(archive,pack,{start,length,sha256},signal);
    }else{
     bytes=await storage.readArweave({...archive,art:{[name]:entry}},name,null,signal);
    }
    return createImageBitmap(new Blob([bytes],{type:'image/webp'}));
   }
   if(spec.localEditionArchive&&edition.image){
    const bytes=await storage.readArweave({...spec,art:{[name]:edition.image}},name,null,signal);
    return createImageBitmap(new Blob([bytes],{type:'image/webp'}));
   }
   if(edition.number===4333){
    const bytes=await storage.readArweave(spec,name,null,signal);
    return createImageBitmap(new Blob([bytes],{type:'image/webp'}));
   }
  }
  const settings=await config;
  const {choices}=recipe;
  const rows=recipe.layers.map(l=>({...l,asset:{...l.asset}}));
  const bag=model.library.groups.Bag.find(a=>a.id===choices.Bag);
  if(bag?.pocketFile===null){const pocket=rows.find(l=>l.name==='Pocket foreground');if(pocket)pocket.asset.file=null;}
  const expression=model.library.groups.Expression.find(a=>a.id===choices.Expression);
  const eye=fittedEyeLayer(settings,recipe);
  if(!eye&&choices.EyeColor!=='green')throw Error('Eye color has no fitted layer for this face.');
  if(eye){
   const at=expression.beforeHair?rows.findIndex(l=>l.name==='Expression')+1:rows.findIndex(l=>l.name==='Hair');
   rows.splice(at,0,{name:'Eye color',role:'overlay',asset:{file:eye}});
  }
  const bottom=model.library.groups.Bottoms.find(a=>a.id===choices.Bottoms);
  const hemName=bottom?.sourceTemplateId??choices.Bottoms;
  const seated=pose==='chair';
  const sleeve=sleeveProfile(model,choices,rows);
  const relevant=rows.filter(l=>l.asset.file&&l.name!=='Text overlay');
  const captions=settings.captions[choices.TextOverlay]??[];
  const customCableRoom=!edition&&choices.Background==='q-blue-cables-posted';
  const selected=new Map(await Promise.all(relevant.map(async l=>{
   const crew=choices.Headwear===crewCap;
   if(crew&&l.name==='Base'){
    const [body,fullHead]=await Promise.all([piece(l.asset.file,signal),piece('base/base.png',signal)]);
    // The old cap's base has a scalp cutout. Restore the original upper head
    // for the shallow brim, retaining the registered body and expression.
    const g=ctx(body);g.clearRect(0,0,size,358);g.drawImage(fullHead,0,0,size,358,0,0,size,358);
    return [l.name,body];
   }
   const hoodHem=l.name==='Headwear'&&choices.Headwear==='scream-ghostface-mask';
   const replacement=hoodHem?'hood-hem.webp':crew&&l.name==='Headwear'?'crew-cap-registered.webp':
    customCableRoom&&l.name==='Background'?'blue-cable-room-clean.webp':null;
   if(!replacement)return [l.name,await piece(l.asset.file,signal)];
   const response=await fetch(window.nubbiesAssetURL(replacement),{signal});
   if(!response.ok)throw Error('Art unavailable: '+replacement);
   const image=await createImageBitmap(await response.blob());
   const scene=hoodHem?await piece(l.asset.file,signal):surface();
   if(hoodHem)ctx(scene).clearRect(0,508,size,image.height);
   put(scene,image,0,hoodHem?508:0);
   image.close();
   return [l.name,scene];
  })));
  const blank=sleeve ? (relevant.find(l=>l.name==='Clothing')?.asset.file===sleeve.blank ? selected.get('Clothing') : await piece(sleeve.blank,signal)) : null;
  fitClothingLayers(selected,choices.Clothing,sleeve,blank);
  if(!edition)cleanTemplateEdge(selected,choices.Clothing);
  const socket=model.prosthetics.find(device=>device.id===choices.Prosthetic)?.fitByCharacter?.[choices.Character];
  fitProstheticLayer(selected.get('Prosthetic study'),socket);
  if(selected.has('Prosthetic study'))maskSocketOverlap(selected,socket);
  if(socket?.anchor.y===762 && choices.Character==='right-full-left-short' &&
    relevant.some(row=>row.name==='Hand foreground' &&
      row.asset.file===model.rig.jacketForeground[choices.Character])){
   // The shared jacket cuff leaves a narrow cut at the left socket when
   // the other arm is full length. Back it with the rig's sleeveless arm.
   const file=model.rig.clothingArmFits[choices.Character].plain.foreground;
   const donor=await piece(file,signal);
   const arm=ctx(selected.get('Hand / limb'));
   const contact=[810,750,40,32];
   arm.save();
   arm.globalCompositeOperation='destination-over';
   arm.drawImage(donor,...contact,...contact);
   arm.restore();
  }
  if(socket && socket.anchor.y>=900 && choices.Clothing==='tailored-track-jacket'){
   const torso=model.rig.clothingArmFits?.['short-upper-arms']?.[choices.Clothing]?.file;
   const jacket=selected.get('Clothing');
   if(torso && torso!==relevant.find(layer=>layer.name==='Clothing')?.asset.file){
    const donor=await piece(torso,signal);
    const g=ctx(jacket);
    g.save();
    g.globalCompositeOperation='destination-over';
    // The short-sleeve variant has the continuous side seams and ribbed hem.
    // Copy its torso below both cuffs, retaining the selected sleeve above.
    const sideX=socket.anchor.x<size/2 ? 400 : 700;
    const sideWidth=socket.anchor.x<size/2 ? 215 : 180;
    g.drawImage(donor,sideX,832,sideWidth,225,sideX,832,sideWidth,225);
    // Replace the cut variant's stepped waistband edge with the donor's
    // uninterrupted ribbing on the receiving side, below the sleeve.
    g.globalCompositeOperation='source-over';
    g.drawImage(donor,sideX,959,sideWidth,98,sideX,959,sideWidth,98);
    g.restore();
   }
  }
  // Registered sockets already sit over a rounded partial arm. Use the
  // painted socket's own silhouette where it covers skin or clothing.
  const masks=rows.filter(l=>l.asset.occlusion&&l.asset.occlusion.maskFile!==socket?.maskFile&&
   !(choices.Headwear===crewCap&&l.name==='Headwear'&&l.asset.occlusion.targetGroup==='Hair')&&
   selected.has(l.asset.occlusion.targetGroup));
  const parts=await Promise.all(masks.map(async l=>piece(l.asset.occlusion.maskFile,signal)));
  masks.forEach((l,index)=>cut(selected.get(l.asset.occlusion.targetGroup),parts[index],'destination-in'));
  fitHeadwearLayers(selected,choices);
  if(choices.Character==='radial-deficiency-right-full-left'&&rows.find(l=>l.name==='Hand foreground')?.asset.file===file4333){
   const restored=surface();
   ctx(restored).putImageData(crop(selected.get('Hand / limb'),475,916,65,80),475,916);
   put(restored,selected.get('Hand foreground'));
   selected.set('Hand foreground',restored);
  }
  const {left,top,width,height}=geometry.waistCrop;
  const waist=geometry.waistBackingPixels(...geometry.waistLayers.map(name=>selected.has(name)?crop(selected.get(name),left,top,width,height).data:null));
  const avatar=surface(size,portraitHeight), g=ctx(avatar), canvas=surface();
  const topLayers=[];
  const materialFrame=model.library.groups.Border.find(b=>b.id===choices.Border)?.fitAvatarInside;
  let lower,baseMask,bodyMask;
  const standingBasePixels=pose==='standing'&&choices.Bottoms==='navy-gym-shorts'?crop(selected.get('Base'),0,1120,size,134).data:null;
  if(pose==='standing'){
   lower=lowerLegs(...await Promise.all(['mobility/leftProsthesis','mobility/prosthesis'].map(id=>piece(id,signal))));
   baseMask=blackMaskRow(1173);
  }else{
   lower=await piece('mobility/'+pose,signal);
   baseMask=seated?await piece('mobility/base-cut',signal):blackMaskRow(1173);
   if(seated)bodyMask=await piece('mobility/body-'+choices.Character,signal);
  }
  for(const [name,original] of selected){
   let art=original;
   if(fixedGroups.has(name)){
    if(relevant.find(l=>l.name===name)?.role!=='overlay'||(name==='Border'&&materialFrame))put(canvas,art);
    else topLayers.push(art);
    continue;
   }
   if(name==='Base'){
    put(avatar,lower,0,portraitHeight-size);
    cut(art,baseMask,'destination-out');
   }
   if(name==='Bottoms'){
    if(waist){const backing=surface();rgba(backing,waist,width,height,left,top);put(avatar,backing);}
    if(pose==='standing'&&choices.Bottoms==='navy-gym-shorts'){
     const legImage=standingBasePixels;
     const backing=new Uint8ClampedArray(legImage.length);
     for(const [x0,x1]of[[465,633],[682,843]])for(let x=x0;x<=x1;x++){
      let y=50;
      while(y<130&&legImage[(y*size+x)*4+3]<240)y++;
      if(y===130)continue;
      const offset=(Math.min(y+6,133)*size+x)*4;
      for(let t=0;t<y+2;t++)backing.set(legImage.subarray(offset,offset+4),(t*size+x)*4);
     }
     const layer=surface();rgba(layer,backing,size,134,0,1120);put(avatar,layer);
    }
    if(pose==='standing'&&!supportedMobilityBottoms.has(choices.Bottoms))art=extendLongBottom(art);
   }
   if(seated&&name==='Hand / limb')cut(art,choices.Character==='both-full-arms'&&choices.Clothing==='vest'?baseMask:bodyMask,'destination-out');
   if(seated&&name==='Hand foreground')cut(art,handMask(bodyMask),'destination-out');
   if(seated&&name==='Bottoms'&&settings.hems[hemName])cut(art,hemMask(settings.hems[hemName]),'destination-out');
   g.drawImage(art,0,0);
  }
  put(canvas,scalePortrait(avatar),offset,44);
  for(const art of topLayers)put(canvas,art);
  const text=await Promise.all(captions.map(l=>piece(l.file,signal)));
  text.forEach((art,i)=>put(canvas,art,captions[i].left??0,captions[i].top??0));
  return canvas.transferToImageBitmap();
 };
 const script=document.createElement('script');
 const engine=await gunzip('engine.js.gz');
 const codeURL=URL.createObjectURL(await engine.blob().then(b=>new Blob([b],{type:'text/javascript'})));
 script.src=codeURL;
 script.onload=()=>{
  URL.revokeObjectURL(codeURL);
  const maker=document.createElement('script');
  maker.src=assetURL('maker.js');
  document.head.append(maker);
 };
 script.onerror=()=>{URL.revokeObjectURL(codeURL);document.getElementById('status').textContent='Could not start the browser renderer.';};
 document.head.append(script);
})().catch(error=>{document.getElementById('status').textContent=error.message;console.error(error);});
