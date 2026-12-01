/* The city basemap and simulation share the footprint atlas's local Web Mercator coordinates. */
function cityLayers(data, land, pathFor, drawSoon, drawPlan) {
  const ground=campusGround(window.CAMPUS_GROUND,pathFor);
  const roadPaths=Array.from({length:5},()=>new Path2D());
  const streetLabels=[];
  const streets=[];
  const streetByName=new Map();
  const shortName=s=>s.replace(/\bDrive\b/g,'Dr').replace(/\bAvenue\b/g,'Ave').replace(/\bRoad\b/g,'Rd').replace(/\bParkway\b/g,'Pkwy').replace(/\bStreet\b/g,'St').replace(/\bBoulevard\b/g,'Blvd').replace(/\bFreeway\b/g,'Fwy');
  for(const [name,rank,segments] of data.roads){
    if(!segments.length)continue;
    const path=pathFor(segments,false);
    roadPaths[rank].addPath(path);
    if(!name)continue;
    let street=streetByName.get(name);
    if(!street){
      street={name,type:'Street',rank,path:new Path2D(),length:0};
      streetByName.set(name,street);streets.push(street);
    }
    street.path.addPath(path);street.rank=Math.max(street.rank,rank);
    for(const line of segments){
      let length=0;
      for(let i=2;i<line.length;i+=2)length+=Math.hypot(line[i]-line[i-2],line[i+1]-line[i-1]);
      if(length<14)continue;
      const num=Math.max(1,Math.floor(length/(rank>=2?800:400)));
      let distance=0,mark=length/(num*2),j=0;
      for(let i=2;i<line.length&&j<num;i+=2){
        const dx=line[i]-line[i-2],dy=line[i+1]-line[i-1],len=Math.hypot(dx,dy);
        while(len&&distance+len>=mark&&j<num){
          const f=(mark-distance)/len,x=line[i-2]+f*dx,y=line[i-1]+f*dy;
          streetLabels.push({name:shortName(name),x,y,rank,dx,dy,length});
          if(length>street.length&&j===Math.floor(num/2)){street.length=length;street.x=x;street.y=y;}
          j++;mark=(j+.5)*length/num;
        }
        distance+=len;
      }
    }
  }
  const water=pathFor(data.water.flat(),true);
  const streams=pathFor(data.streams.map(a=>a[1]),false);
  const rail=pathFor(data.rail,false),trail=pathFor(data.trails,false);
  const annex=data.annex.map(([year,rings])=>[year,pathFor(rings,true)]);
  const places=data.parks.map(([name,type,x,y])=>({name,type,x,y}));
  const loadImage=url=>{const im=new Image();im.onload=drawSoon;im.src=url;return im;};
  const images=land.images.map(loadImage),changes=land.changes.map(loadImage);
  let modelPixels,modelKey='';
  const model=document.createElement('canvas');
  const source=new Image();
  source.onload=()=>{
    model.width=source.width;model.height=source.height;
    const c=model.getContext('2d',{willReadFrequently:true});c.drawImage(source,0,0);
    modelPixels=c.getImageData(0,0,model.width,model.height).data;
    c.clearRect(0,0,model.width,model.height);drawSoon();
  };
  source.src=land.ranks;

  function surface(ctx,state,z){
    if(!state.surface||state.year<1985)return;
    const i=Math.min(images.length-1,Math.floor((state.year-1985)/5)),im=images[i];
    if(!im?.naturalWidth)return;
    ctx.globalAlpha=Math.max(.20,Math.min(.96,.13/z));
    ctx.drawImage(im,-13000,-9600,52000,41600);ctx.globalAlpha=1;
  }
  function observedChange(ctx,state){
    if(!state.change||state.future||state.year<1990)return;
    const i=Math.min(changes.length-1,Math.floor((state.year-1990)/5)),im=changes[i];
    if(!im?.naturalWidth)return;
    ctx.imageSmoothingEnabled=false;ctx.drawImage(im,0,0,26000,22400);ctx.imageSmoothingEnabled=true;
  }
  function scenario(ctx,state,z){
    if(state.year<2027||!modelPixels)return;
    const key=state.year+'/'+state.pace;
    if(modelKey!==key){
      const c=model.getContext('2d'),result=c.createImageData(model.width,model.height);
      for(let i=0;i<modelPixels.length;i+=4){
        const first=modelPixels[i+state.pace];
        if(first>0&&first<=state.year-2026){
          result.data[i]=105;result.data[i+1]=55;result.data[i+2]=148;result.data[i+3]=190;
        }
      }
      c.putImageData(result,0,0);modelKey=key;
    }
    ctx.globalAlpha=state.forms&&z>.13?.42:1;
    ctx.imageSmoothingEnabled=false;ctx.drawImage(model,0,0,26000,22400);ctx.imageSmoothingEnabled=true;ctx.globalAlpha=1;
  }
  const sample=document.createElement('canvas');sample.width=sample.height=1;
  const sampler=sample.getContext('2d',{willReadFrequently:true});
  function cellAt(x,y,state){
    if(x<0||y<0||x>=26000||y>=22400)return null;
    const col=Math.floor(x/25),row=Math.floor(y/25);
    if(state.future&&modelPixels){
      const first=modelPixels[4*(row*model.width+col)+state.pace];
      if(first&&first+2026<=state.year)return {name:'Modeled development',type:'Scenario cell',x,y,year:first+2026};
    }else if(!state.future&&state.change&&state.year>=1990){
      const i=Math.min(changes.length-1,Math.floor((state.year-1990)/5)),im=changes[i];
      if(im?.naturalWidth){
        sampler.clearRect(0,0,1,1);sampler.drawImage(im,col,row,1,1,0,0,1,1);
        const [r,g,,alpha]=sampler.getImageData(0,0,1,1).data;
        if(alpha)return {name:r>g?'Newly developed land':'Land left the developed class',type:'Land-cover change',x,y,from:1985+i*5,to:1990+i*5};
      }
    }
    return null;
  }
  function base(ctx,state,camera,parkPath,cityPath,box){
    const z=camera.z;
    surface(ctx,state,z);
    ctx.fillStyle=state.year<1985?'#e6ecde':'#dbe9d4';ctx.fill(parkPath,'evenodd');
    ctx.fillStyle='#a9d1e2';ctx.fill(water,'evenodd');
    ctx.lineWidth=Math.max(.55/z,2.2);ctx.strokeStyle='#a1cbdc';ctx.stroke(streams);
    if(state.annex){
      for(const [year,shape] of annex)if(year<=state.year){
        ctx.fillStyle='#117b6613';ctx.fill(shape,'evenodd');
        ctx.strokeStyle='#368378';ctx.lineWidth=.9/z;ctx.stroke(shape);
      }
    }
    ground.terrain(ctx,state,z);if(state.future&&state.plan)drawPlan(ctx,state,z,box);
    observedChange(ctx,state);scenario(ctx,state,z);
    ctx.lineCap='round';ctx.lineJoin='round';
    ctx.globalAlpha=state.year<1985?.42:1;
    const widths=[6,8,11,15,21].map((m,i)=>Math.min(55,Math.max([.68,1.0,1.5,2.1,2.7][i],m*z)));
    for(let i=0;i<5;i++){
      ctx.strokeStyle=i===4?'#c7ad78':'#c7c6b9';ctx.lineWidth=(widths[i]+(i>1?1.4:.8))/z;ctx.stroke(roadPaths[i]);
      ctx.strokeStyle=i===4?'#ffe3a4':i===3?'#fff9e6':'#fffef8';ctx.lineWidth=widths[i]/z;ctx.stroke(roadPaths[i]);
    }
    if(z>.09){
      ctx.setLineDash([3/z,2.5/z]);ctx.lineWidth=Math.max(1/z,1.7);
      ctx.strokeStyle='#78a482';ctx.stroke(trail);ctx.setLineDash([]);
    }
    ctx.lineWidth=Math.max(.8/z,2.5);ctx.strokeStyle='#959b99';ctx.stroke(rail);
    ctx.setLineDash([4/z,4/z]);ctx.strokeStyle='#f5f2e8';ctx.lineWidth=.9/z;ctx.stroke(rail);ctx.setLineDash([]);
    ctx.globalAlpha=1;ctx.strokeStyle=z<.10?'#4b796a97':'#668b778a';ctx.lineWidth=(z<.1?1.15:.85)/z;ctx.setLineDash([4/z,3/z]);ctx.stroke(cityPath);ctx.setLineDash([]);
    ground.trees(ctx,state,camera,box);
    if(state.feature?.path){
      ctx.strokeStyle='#147dac';ctx.lineWidth=Math.max(4/z,9);ctx.stroke(state.feature.path);
    }
  }
  function label(ctx,items,camera,screen,pitch){
    const {w,h,z}=camera,boxes=[],seen=new Map();
    const small=w<650;
    function paint(name,x,y,kind,color,angle=0,size=12){
      if(x<12||x>w-12||y<12||y>h-12)return;
      const font=(kind==='street'?'400 ':'600 ')+size+'px "DM Sans",sans-serif';
      ctx.font=font;
      const txt=ctx.measureText(name).width,sw=Math.abs(Math.cos(angle))*txt+Math.abs(Math.sin(angle))*size,sh=Math.abs(Math.sin(angle))*txt+Math.abs(Math.cos(angle))*size;
      const rect=[x-sw/2-4,y-sh/2-3,x+sw/2+4,y+sh/2+3];
      if(rect[0]<3||rect[2]>w-3||boxes.some(b=>b[0]<rect[2]&&rect[0]<b[2]&&b[1]<rect[3]&&rect[1]<b[3]))return;
      const prev=seen.get(name)||[];
      if(prev.some(([px,py])=>Math.hypot(x-px,y-py)<(kind==='street'?200:130)))return;
      boxes.push(rect);prev.push([x,y]);seen.set(name,prev);
      ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.textAlign='center';ctx.textBaseline='middle';
      if(kind==='route'){
        ctx.fillStyle='#fffdf4';ctx.strokeStyle='#ac915e';ctx.lineWidth=.9;ctx.beginPath();ctx.roundRect(-txt/2-4,-size/2-2,txt+8,size+4,3);ctx.fill();ctx.stroke();
        ctx.fillStyle='#72572c';ctx.fillText(name,0,0);ctx.restore();return;
      }
      ctx.lineWidth=kind==='street'?2.8:3.8;ctx.lineJoin='round';ctx.strokeStyle='#fffef6e8';ctx.strokeText(name,0,0);
      ctx.fillStyle=color;ctx.fillText(name,0,0);ctx.restore();
    }
    for(const p of items){
      const [x,y]=screen(p.x,p.y);
      paint(p.name,x,y,'place',p.type==='Park'?'#316b44':p.type==='Water'?'#30738c':p.type==='Building'?'#6f5a53':'#324e47',0,p.type==='City'?(small?17:21):p.major?(small?12:15):11);
    }
    const minRank=z<.065?3:z<.12?2:z<.25?1:0;
    const candidates=[];
    for(const s of streetLabels){
      if(s.rank<minRank||s.name.length>46||(/^(On|Off) Ramp|Turn Lane/i.test(s.name)&&z<.4))continue;
      const [x,y]=screen(s.x,s.y);
      if(x<8||x>w-8||y<8||y>h-8)continue;
      if(s.length*z<Math.min(115,s.name.length*4+15)&&s.rank<3)continue;
      candidates.push({s,x,y});
    }
    candidates.sort((a,b)=>b.s.rank-a.s.rank||b.s.length-a.s.length);
    for(const {s,x,y} of candidates){
      let angle=Math.atan2(s.dy*pitch,s.dx);
      if(angle>Math.PI/2)angle-=Math.PI;if(angle< -Math.PI/2)angle+=Math.PI;
      const route=s.name.match(/^(?:State Hwy|State Highway) (\d+)|^(FM) (\d+)/i);
      if(s.rank>=2&&z<.14&&(route||/^Earl Rudder Fwy/i.test(s.name))){
        const number=route?(route[1]?'TX '+route[1]:'FM '+route[3]):'TX 6';
        paint(number,x,y,'route','#72572c',0,10);continue;
      }
      paint(s.name,x,y,'street',s.rank>=3?'#6f5d49':'#6a6d66',angle,s.rank>=3?11:10);
    }
  }
  return {base,label,places,cellAt,at:ground.at,streets:streets.filter(s=>Number.isFinite(s.x))};
}
