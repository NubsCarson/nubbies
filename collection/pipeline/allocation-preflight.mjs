import {resolveRecipe} from './resolve-recipe.mjs';

function canRoute(left,right,edges,counts){
  const n=left.length+right.length+2,source=n-2,sink=n-1,capacity=Array.from({length:n},()=>new Array(n).fill(0));
  left.forEach((id,i)=>capacity[source][i]=counts.left[id]);
  right.forEach((id,j)=>capacity[left.length+j][sink]=counts.right[id]);
  for(const[a,b]of edges)capacity[left.indexOf(a)][left.length+right.indexOf(b)]=counts.total;
  let flow=0;
  while(true){const parent=new Array(n).fill(-1),queue=[source];parent[source]=source;for(let h=0;h<queue.length&&parent[sink]<0;h++)for(let v=0;v<n;v++)if(parent[v]<0&&capacity[queue[h]][v]>0){parent[v]=queue[h];queue.push(v);}
    if(parent[sink]<0)break;let amount=Infinity;for(let v=sink;v!==source;v=parent[v])amount=Math.min(amount,capacity[parent[v]][v]);
    for(let v=sink;v!==source;v=parent[v]){capacity[parent[v]][v]-=amount;capacity[v][parent[v]]+=amount;}flow+=amount;
  }
  return flow;
}

export function allocationDomains(model){
  return Object.fromEntries(Object.keys(resolveRecipe(model).choices).map(group=>[group,(group==='Prosthetic'?model.prosthetics:model.library.groups[group]).filter(a=>a.enabled!==false&&a.id!=='teal-track-jacket').map(a=>({id:a.id,label:a.label}))]));
}

// These tables are derived from the same resolver as the actual layer compositor.
// Marginal flow checks are necessary conditions, not a multiway recipe certificate.
export function allocationRelations(model,domains=allocationDomains(model)){
  return [['Hair','Headwear','Expression'],['Character','Prosthetic','Clothing','Bottoms'],['Bag','Drink'],['Clothing','Bottoms','Bag','Accessory'],...(domains.HairClip?[['Hair','Headwear','HairClip']]:[])].map(groups=>{
    let tuples=[{}];for(const group of groups)tuples=tuples.flatMap(t=>domains[group].map(a=>({...t,[group]:a.id})));
    const resolves=recipe=>{try{resolveRecipe(model,recipe);return true;}catch{return false;}};
    const rows=tuples.filter(t=>{
      if(resolves(t))return true;
      // Attachment compatibility can depend on the arm rig even though this
      // relation only lists the outfit slots.
      return groups.includes('Bag')&&groups.includes('Clothing')&&
        domains.Character.some(({id})=>resolves({...t,Character:id}));
    }).map(t=>groups.map(g=>t[g]));
    return {groups,rows};
  });
}

export function inspectAllocation(model,worksheet,{expectedSupply=6900,retiredBrownCount=1724}={}){
  const domains=allocationDomains(model),errors=[],pending=[],counts={},totals={},supply=worksheet.targetSupply;
  if(supply!==expectedSupply)errors.push({code:'supply',expected:expectedSupply,actual:supply});
  const supplied={...(worksheet.groups??{})};
  if(Object.hasOwn(supplied,'Prosthetic')&&Object.hasOwn(worksheet,'Prosthetic'))errors.push({code:'duplicate_prosthetic_slot'});
  if(Object.hasOwn(worksheet,'Prosthetic'))supplied.Prosthetic=worksheet.Prosthetic;
  for(const group of Object.keys(supplied))if(!Object.hasOwn(domains,group))errors.push({code:'unknown_group',group});
  for(const[group,assets]of Object.entries(domains)){
    const values=supplied[group],byId=new Map;counts[group]={};let total=0;
    if(!Array.isArray(values)){pending.push({code:'missing_group',group});continue;}
    for(const row of values){if(!row||typeof row.id!=='string'){errors.push({code:'invalid_row',group});continue;}if(byId.has(row.id))errors.push({code:'duplicate_asset',group,id:row.id});byId.set(row.id,row);if(!assets.some(a=>a.id===row.id))errors.push({code:'unknown_asset',group,id:row.id});}
    for(const asset of assets){const value=byId.get(asset.id)?.count;
      if(value===null||value===undefined){pending.push({code:'missing_count',group,id:asset.id});continue;}
      if(!Number.isInteger(value)||value<0){errors.push({code:'invalid_count',group,id:asset.id,value});continue;}
      counts[group][asset.id]=value;total+=value;
    }
    totals[group]=total;if(assets.every(a=>Object.hasOwn(counts[group],a.id))&&total!==supply)errors.push({code:'slot_total',group,expected:supply,actual:total});
  }
  const retirement=worksheet.retiredBrownTousledCrop,assignment=retirement?.replacementAssignment;
  if(retiredBrownCount){
    if(retirement?.frozenCount!==retiredBrownCount||retirement?.nextEditionIncluded!==false)errors.push({code:'retired_brown_record',expectedFrozenCount:retiredBrownCount});
    if(!assignment||typeof assignment!=='object'||Array.isArray(assignment))pending.push({code:'retired_brown_assignment',count:retiredBrownCount});
    else{let total=0;for(const[id,n]of Object.entries(assignment)){if(!domains.Hair.some(a=>a.id===id)||!Number.isInteger(n)||n<0){errors.push({code:'invalid_retirement_assignment',id,count:n});continue;}total+=n;if(counts.Hair[id]!==undefined&&n>counts.Hair[id])errors.push({code:'retirement_exceeds_hair_count',id,retirementCount:n,slotCount:counts.Hair[id]});}if(total!==retiredBrownCount)errors.push({code:'retirement_total',expected:retiredBrownCount,actual:total});}
  }
  const complete=Object.entries(domains).every(([g,a])=>a.every(v=>Object.hasOwn(counts[g]??{},v.id))),flowChecks=[];let capacityUpperBound=null;
  if(complete&&!errors.length){
    const relations=allocationRelations(model,domains);capacityUpperBound=1;const related=new Set;
    for(const relation of relations){const active=relation.rows.filter(row=>row.every((id,i)=>counts[relation.groups[i]][id]>0));capacityUpperBound*=active.length;relation.groups.forEach(g=>related.add(g));
      for(let i=0;i<relation.groups.length;i++)for(let j=i+1;j<relation.groups.length;j++){
        const leftGroup=relation.groups[i],rightGroup=relation.groups[j],left=domains[leftGroup].filter(a=>counts[leftGroup][a.id]>0).map(a=>a.id),right=domains[rightGroup].filter(a=>counts[rightGroup][a.id]>0).map(a=>a.id),edges=[...new Map(active.map(row=>[JSON.stringify([row[i],row[j]]),[row[i],row[j]]])).values()],flow=canRoute(left,right,edges,{left:counts[leftGroup],right:counts[rightGroup],total:supply});
        flowChecks.push({groups:[leftGroup,rightGroup],routable:flow,required:supply});if(flow!==supply)errors.push({code:'incompatible_marginals',groups:[leftGroup,rightGroup],routable:flow,required:supply});
      }
    }
    for(const[group,assets]of Object.entries(domains))if(!related.has(group))capacityUpperBound*=assets.filter(a=>counts[group][a.id]>0).length;
    if(capacityUpperBound<supply)errors.push({code:'unique_capacity_upper_bound',capacity:capacityUpperBound,required:supply});
  }
  return {status:errors.length?'invalid':pending.length?'awaiting_explicit_counts_or_retirement_decision':'necessary_checks_passed',targetSupply:supply,countsComplete:complete,slotTotals:totals,missingCountCount:pending.filter(p=>p.code==='missing_count').length,pending,errors,flowChecks,uniqueRecipeCapacityUpperBound:capacityUpperBound,artworkApprovalRecorded:worksheet.artworkApproved===true,allocationApprovalRecorded:worksheet.allocationApproved===true,exactJointRecipePlanCertified:false,authorizedToRender:false,scope:'Read-only preflight. Pairwise flows and an upper capacity bound do not prove a complete multiway exact-count plan or unique artwork. No count, approval, image or edition is assigned by this function.'};
}
