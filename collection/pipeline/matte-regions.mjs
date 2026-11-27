// Binary artist-selection operations shared by the pose-specific matte preparations.
export function connectedRegion(mask,width,seeds){
  if(!Number.isInteger(width)||width<1||mask.length%width)throw Error('Invalid matte width.');
  const n=mask.length,visited=new Uint8Array(n),queue=new Uint32Array(n);let start=0,end=0;
  for(const i of seeds)if(i>=0&&i<n&&mask[i]&&!visited[i]){visited[i]=1;queue[end++]=i;}
  while(start<end){const i=queue[start++],x=i%width;for(const j of [x?i-1:-1,x+1<width?i+1:-1,i-width,i+width])if(j>=0&&j<n&&mask[j]&&!visited[j]){visited[j]=1;queue[end++]=j;}}
  return visited;
}

export function fillMatteHoles(mask,width){
  const n=mask.length,seeds=[];
  for(let x=0;x<width;x++)seeds.push(x,n-width+x);
  for(let i=0;i<n;i+=width)seeds.push(i,i+width-1);
  const outside=connectedRegion(Uint8Array.from(mask,v=>v?0:1),width,seeds);
  return Uint8Array.from(outside,v=>v?0:1);
}
