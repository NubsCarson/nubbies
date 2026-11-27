export const waistCrop = Object.freeze({left:494,top:1002,width:343,height:51});
export const waistLayers = Object.freeze(['Bottoms','Clothing','Hand / limb']);
const {left,top,width,height}=waistCrop;
const pixel=(x,y)=>((y-top)*width+x-left)*4;
const clamp=v=>Math.min(1,Math.max(0,v));

// Close only narrow translucent slivers between an existing opaque upper
// edge and an opaque waistband in the same column. Sample the pants just
// below the edge and put the new pixels under the original waistband.
export function waistBackingPixels(bottom,clothing,body){
  if(!bottom||!body)return null;
  const alpha=(b,x,y)=>b?.[pixel(x,y)+3]??0;
  let patch=null;
  for(const [start,end] of [[494,553],[767,836]])for(let x=start+1;x<end;x++){
    let first=1010;
    while(first<=1050&&alpha(bottom,x,first)<190)first++;
    if(first<1015||first>1045)continue;
    let upper=first-1;
    while(upper>=first-8&&alpha(clothing,x,upper)<190&&alpha(body,x,upper)<190)upper--;
    if(first-upper<2||first-upper>6)continue;
    const opacity=Math.round(255*clamp((x-start)/5)*clamp((end-x)/5));
    const sample=pixel(x,first+2);
    if(bottom[sample+3]<190)continue;
    for(let y=upper+1;y<first;y++){
      const at=pixel(x,y),a=at+3;
      const open=(255-bottom[a])*(255-(clothing?.[a]??0))*(255-body[a]);
      if(open<255*255*48)continue;
      patch??=new Uint8Array(width*height*4);
      patch[at]=bottom[sample];
      patch[at+1]=bottom[sample+1];
      patch[at+2]=bottom[sample+2];
      patch[a]=opacity;
    }
  }
  return patch;
}
