/* The plan layer and the illustrative forms share the street map's coordinate grid. */
function cityFuture(data, pathFor, bounds) {
  const block=600, planGrid=new Map(), formGrid=new Map(), corridorGrid=new Map();
  const count=Array.from({length:3},()=>Array(15).fill(0));
  const overview=Array.from({length:3},()=>Array.from({length:15},()=>new Path2D()));
  const designationColor=name=>{
    if (/Park|Natural|Rural/.test(name)) return '#78a67b';
    if (/University|Institutional/.test(name)) return '#b48278';
    if (/Residential|Conservation/.test(name)) return '#d0ad69';
    return '#967db0';
  };
  function insert(grid,record) {
    const [l,t,r,b]=record.box;
    for(let x=Math.floor(l/block);x<=Math.floor(r/block);x++)for(let y=Math.floor(t/block);y<=Math.floor(b/block);y++){
      const key=x+','+y;if(!grid.has(key))grid.set(key,[]);grid.get(key).push(record);
    }
  }
  function insideBox(grid,box) {
    const items=new Set();
    for(let x=Math.floor(box[0]/block);x<=Math.floor(box[2]/block);x++)for(let y=Math.floor(box[1]/block);y<=Math.floor(box[3]/block);y++){
      for(const row of grid.get(x+','+y)||[])if(row.box[0]<=box[2]&&row.box[2]>=box[0]&&row.box[1]<=box[3]&&row.box[3]>=box[1])items.add(row);
    }
    return items;
  }
  for(const [index,lines] of data.plans){
    const name=data.designations[index];
    insert(planGrid,{name,color:designationColor(name),path:pathFor(lines,true),box:bounds(lines)});
  }
  for(const [isNew,name,lines] of data.corridors){
    insert(corridorGrid,{isNew:Boolean(isNew),name,path:pathFor(lines,false),box:bounds(lines)});
  }
  for(const [x,y,template,angle,plan,...steps] of data.buildings){
    const [name,height,shape]=data.templates[template],a=angle*Math.PI/180,cs=Math.cos(a),sn=Math.sin(a),ring=[];
    for(let i=0;i<shape.length;i+=2)ring.push(x+cs*shape[i]-sn*shape[i+1],y+sn*shape[i]+cs*shape[i+1]);
    const lines=[ring],path=pathFor(lines,true),gabled=/home/.test(name);
    const b={projected:true,x,y,name,meters:height/10,lines,path,box:bounds(lines),steps,
      plan:data.designations[plan],angle:a,gabled,winding:wallOrientation(lines),wallTone:gabled?[160,137,164]:[142,135,160]};
    insert(formGrid,b);
    steps.forEach((step,pace)=>{
      if(step){overview[pace][step].addPath(path);count[pace][step]++;}
    });
  }
  for(const arr of count)for(let i=1;i<arr.length;i++)arr[i]+=arr[i-1];
  function included(b,state){const first=b.steps[state.pace];return state.future&&state.forms&&first>0&&first<=state.year-2026;}
  function visible(box,state){return [...insideBox(formGrid,box)].filter(b=>included(b,state));}
  function small(ctx,state,z){
    ctx.fillStyle='#644478';ctx.strokeStyle='#684a7d';ctx.lineWidth=.45/z;
    for(let i=1;i<=state.year-2026;i++){
      const path=overview[state.pace][i];ctx.fill(path);if(z<.08)ctx.stroke(path);
    }
  }
  function tint(ctx,state,z,box){
    if(!state.future||!state.plan)return;
    ctx.lineWidth=.9/z;ctx.lineJoin='round';
    for(const p of insideBox(planGrid,box)){
      ctx.fillStyle=p.color+'38';ctx.strokeStyle=p.color+'b8';ctx.fill(p.path,'evenodd');ctx.stroke(p.path);
    }
  }
  function designation(hitCtx,x,y){
    for(const p of planGrid.get(Math.floor(x/block)+','+Math.floor(y/block))||[]){
      if(hitCtx.isPointInPath(p.path,x,y,'evenodd'))return p.name;
    }
    return '';
  }
  function corridors(ctx,z,box){
    ctx.save();ctx.lineWidth=Math.max(1.25/z,2);ctx.lineCap='round';ctx.setLineDash([5/z,4/z]);
    for(const c of insideBox(corridorGrid,box)){
      ctx.strokeStyle=c.isNew?'#544278':'#9d5832';ctx.stroke(c.path);
    }
    ctx.restore();
  }
  function corridorAt(hitCtx,x,y,z){
    const pad=5/z;hitCtx.save();hitCtx.lineWidth=2*pad;
    const items=insideBox(corridorGrid,[x-pad,y-pad,x+pad,y+pad]);let feature=null;
    for(const c of items)if(hitCtx.isPointInStroke(c.path,x,y)){
      feature={type:'Thoroughfare plan',name:c.name,x,y,isNew:c.isNew};break;
    }
    hitCtx.restore();return feature;
  }
  function roof(ctx,b,z) {
    ctx.fillStyle=b.gabled?'#ae8fbe':'#a497bf';ctx.fill(b.path);
    if(z>=.31&&b.gabled){
      ctx.save();ctx.clip(b.path);ctx.translate(b.x,b.y);ctx.rotate(b.angle);
      ctx.fillStyle='#cbb3d4';ctx.fillRect(-120,-120,240,120);
      ctx.lineWidth=.65/z;ctx.strokeStyle='#866e95';ctx.beginPath();ctx.moveTo(-120,0);ctx.lineTo(120,0);ctx.stroke();ctx.restore();
    }
    ctx.lineWidth=.85/z;ctx.strokeStyle='#654776';ctx.stroke(b.path);
  }
  function feature(b,state){
    return {type:'Illustrative building',name:b.name,x:b.x,y:b.y,year:2026+b.steps[state.pace],building:b};
  }
  return {visible,included,small,tint,corridors,corridorAt,designation,roof,feature,focus:data.focus,count:(state)=>count[state.pace][state.year-2026]||0};
}
