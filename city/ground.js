/* University surface surveys have modern geometry. Planting dates are sparse. */
function campusGround(data, pathFor) {
  const lines=new Set(['steps','driveways','markings']);
  const paths=Object.fromEntries(Object.entries(data.geometry).map(([name,rings])=>[name,pathFor(rings,!lines.has(name))]));
  const treesByBlock=new Map(),block=240;
  const key=(x,y)=>Math.floor(x/block)+','+Math.floor(y/block);
  for(const [x,y,species,planted] of data.trees){
    const id=key(x,y);
    if(!treesByBlock.has(id))treesByBlock.set(id,[]);
    treesByBlock.get(id).push({x,y,name:data.treeNames[species],type:'Tree',planted});
  }
  function inView(left,top,right,bottom){
    const found=[];
    for(let x=Math.floor(left/block);x<=Math.floor(right/block);x++){
      for(let y=Math.floor(top/block);y<=Math.floor(bottom/block);y++){
        for(const t of treesByBlock.get(x+','+y)||[])if(t.x>=left&&t.x<=right&&t.y>=top&&t.y<=bottom)found.push(t);
      }
    }
    return found;
  }
  function visible(tree,year){return tree.planted?tree.planted<=year:year>=2026;}
  function trees(ctx,state,camera,box){
    if(camera.z<.14||!state.campusGround)return;
    const {z}=camera,groups=[new Path2D(),new Path2D(),new Path2D()];
    for(const t of inView(box[0]-8,box[1]-8,box[2]+8,box[3]+8)){
      if(!visible(t,state.year))continue;
      const group=(Math.abs(t.x+t.y))%3,r=3.6;
      groups[group].moveTo(t.x+r,t.y);groups[group].arc(t.x,t.y,r,0,Math.PI*2);
    }
    const colors=['#9cbca4','#b1c7a4','#a5bba1'];
    for(let i=0;i<groups.length;i++){
      ctx.fillStyle=colors[i];ctx.fill(groups[i]);
      if(z>.6){ctx.strokeStyle='#70977e75';ctx.lineWidth=.65/z;ctx.stroke(groups[i]);}
    }
  }
  function terrain(ctx,state,z){
    if(!state.campusGround||z<.07||state.year<2026)return;
    for(const [layer,color] of [['gardens','#c6d8b6'],['runways','#b7b7b0'],['parking','#d9d9d2'],['pavement','#fcfaed'],['fields','#add1ac'],['water','#90c4da']]){
      ctx.fillStyle=color;ctx.fill(paths[layer],'evenodd');
    }
    if(z<.13)return;
    ctx.fillStyle='#f7f3e6';ctx.strokeStyle='#d5d0bc';ctx.lineWidth=Math.max(.45/z,.7);
    ctx.fill(paths.sidewalks,'evenodd');ctx.stroke(paths.sidewalks);
    ctx.lineWidth=4;ctx.strokeStyle='#f8f6ed';ctx.stroke(paths.driveways);
    ctx.lineWidth=Math.max(.55/z,.9);ctx.strokeStyle='#f5f8e8';ctx.stroke(paths.markings);
    if(z>.33){
      ctx.fillStyle='#e6d8ba';ctx.fill(paths.ramps,'evenodd');
      ctx.strokeStyle='#beb9a8';ctx.lineWidth=Math.max(.5/z,.65);ctx.stroke(paths.steps);
    }
  }
  function at(x,y,state,z){
    if(!state.campusGround||z<.14)return null;
    const pad=Math.max(4,5/z);
    let best=null,near=pad;
    for(const t of inView(x-pad,y-pad,x+pad,y+pad)){
      const distance=Math.hypot(x-t.x,y-t.y);
      if(distance<near&&visible(t,state.year)){best=t;near=distance;}
    }
    return best;
  }
  return {terrain,trees,at};
}
