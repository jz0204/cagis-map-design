(() => {
  'use strict';
  const d=window.BUILDINGS, base=window.CONTEXT, surveys=window.SURVEYS;
  const $=id=>document.getElementById(id), canvas=$('map'), frame=$('frame');
  const ctx=canvas.getContext('2d'), hitCtx=document.createElement('canvas').getContext('2d');
  const periods=[
    [1939,'Before 1940','#873e4c'],[1969,'1940–69','#a95039'],[1989,'1970–89','#c17c36'],
    [2009,'1990–2009','#6b7640'],[2026,'2010–26','#20696f'],[0,'Undated','#959589']
  ];
  const state={mode:'buildings',year:2026,future:false,forms:true,plan:false,groundPhoto:true,pace:1,tilt:false,materials:true,age:false,annex:false,surface:true,change:true,campusGround:true,feature:null,undated:true,compare:false,preset:'whole',selected:null,left:0,right:surveys.length-1,split:.5,overlay:false};
  const camera={x:0,y:0,z:.03,w:1,h:1,min:.01,max:4.2};
  const grid=new Map(), grouped=new Map(), counts=new Map();
  const pointers=new Map();
  const loaded=new Map(), detailCache=new Map(), activeDetail=new Map();
  const campusPhoto=[5400,6550,3100,2530];
  const campus=d.places[0];
  let gesture=null,timer=null,surveyTimer=null,animating=false,detailTimer=0,detailRevision=0;
  let imagesInView=new Set();
  const number=n=>n.toLocaleString('en-US');

  function pathFor(lines,close) {
    const path=new Path2D();
    for(const line of lines){
      if(!line.length)continue;
      path.moveTo(line[0],line[1]);
      for(let i=2;i<line.length;i+=2)path.lineTo(line[i],line[i+1]);
      if(close)path.closePath();
    }
    return path;
  }
  function bounds(lines) {
    let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
    for(const line of lines)for(let i=0;i<line.length;i+=2){l=Math.min(l,line[i]);r=Math.max(r,line[i]);t=Math.min(t,line[i+1]);b=Math.max(b,line[i+1]);}
    return [l,t,r,b];
  }
  const city=pathFor(d.boundary,true), cityBox=bounds(d.boundary);
  const parks=pathFor(base.parks.flat(),true);
  const block=500;
  const gridKey=(x,y)=>x+':'+y;
  const buildings=d.buildings.map(([id,year,source,type,name,lines],index)=>{
    const box=bounds(lines),path=pathFor(lines,true),era=year ? periods.findIndex(p=>p[0]>=year) : 5;
    for(let x=Math.floor(box[0]/block);x<=Math.floor(box[2]/block);x++){
      for(let y=Math.floor(box[1]/block);y<=Math.floor(box[3]/block);y++){
        const key=gridKey(x,y);if(!grid.has(key))grid.set(key,[]);grid.get(key).push(index);
      }
    }
    if(!grouped.has(year))grouped.set(year,{path:new Path2D(),era});
    grouped.get(year).path.addPath(path);counts.set(year,(counts.get(year)||0)+1);
    const stories=window.CITY_GEO.floors[id]||0, measurement=window.BUILDING_HEIGHTS[id]||0;
    const meters=measurement?Math.abs(measurement)/10:3.2*(stories||1);
    return {id,year,source,type:d.types[type],name,path,box,era,lines,stories,measurement,meters,winding:wallOrientation(lines)};
  });
  // Drop the inventory rows after compiling paths and indexing their coordinate rings.
  d.buildings=null;
  const roofPhotos=roofImagery(window.RECENT_IMAGERY,drawSoon);
  const maxRise=Math.ceil(buildings.reduce((h,b)=>Math.max(h,b.meters),0)*1.3);
  const named=buildings.filter(b=>b.name).sort((a,b)=>a.name.localeCompare(b.name));
  const names=new Map();
  for(const b of named)if(!names.has(b.name.toLowerCase()))names.set(b.name.toLowerCase(),b);
  let futureModel;
  function scenario(){return futureModel ||= cityFuture(window.CITY_FUTURE,pathFor,bounds);}
  const landscape=cityLayers(window.CITY_GEO,window.CITY_LAND,pathFor,drawSoon,(c,s,z,box)=>scenario().tint(c,s,z,box));
  const landmarkPlaces=d.places.map(([name,x,y])=>({name,x,y,type:'Landmark',major:true}));
  for(const [name,lon,lat,type] of [['Bryan',-96.37,30.668,'City'],['Northgate',-96.3467,30.6198,'Neighborhood']]){
    const x=6378137*lon*Math.PI/180-d.origin[0],y=d.origin[1]-6378137*Math.log(Math.tan(Math.PI/4+lat*Math.PI/360));
    landmarkPlaces.push({name,type,x,y,major:true});
  }
  const allPlaces=[...landmarkPlaces,...landscape.places,...landscape.streets];
  const minYear=Math.min(...[...counts.keys()].filter(Boolean));
  $('time').min=minYear;
  function nearby(box) {
    const out=new Set();
    for(let x=Math.floor(box[0]/block);x<=Math.floor(box[2]/block);x++)
      for(let y=Math.floor(box[1]/block);y<=Math.floor(box[3]/block);y++)
        for(const i of grid.get(gridKey(x,y))||[])out.add(i);
    return out;
  }
  function pitch(){return (state.tilt && state.mode==='buildings') ? 0.68 : 1;}
  function world(sx,sy){return [camera.x+(sx-camera.w/2)/camera.z,camera.y+(sy-camera.h/2)/(camera.z*pitch())];}
  function screen(x,y){return [(x-camera.x)*camera.z+camera.w/2,(y-camera.y)*camera.z*pitch()+camera.h/2];}
  function viewBox(){return [...world(0,0),...world(camera.w,camera.h)];}
  function constrain(){
    const extent=state.mode==='photos'?[0,0,d.width,d.height]:[-13000,-9600,39000,32000];
    for(const [key,start,end,view] of [['x',extent[0],extent[2],camera.w],['y',extent[1],extent[3],camera.h/pitch()]]){
      const half=view/(2*camera.z);
      camera[key]=half*2>=end-start?(start+end)/2:Math.max(start+half,Math.min(end-half,camera[key]));
    }
  }
  function setPreset(which) {
    const box=which==='whole'?cityBox:[campus[1]-2050,campus[2]-1700,campus[1]+2050,campus[2]+1600];
    fitBox(box,which);
  }
  function fitBox(box,which='custom'){
    state.preset=which;
    const top=camera.w<650?86:36, bottom=camera.w<650?145:150;
    const usable=Math.max(camera.h*.45,camera.h-top-bottom);
    const margin=camera.w<650?28:110;
    camera.z=Math.max(camera.min,Math.min((camera.w-margin)/(box[2]-box[0]),usable/((box[3]-box[1])*pitch())));
    camera.x=(box[0]+box[2])/2;camera.y=(box[1]+box[3])/2+(bottom-top)/(2*camera.z*pitch());
    constrain();cameraChanged();
  }
  function zoomAt(factor,x=camera.w/2,y=camera.h/2) {
    const ref=world(x,y);
    camera.z=Math.max(camera.min,Math.min(camera.max,camera.z*factor));
    camera.x=ref[0]-(x-camera.w/2)/camera.z;camera.y=ref[1]-(y-camera.h/2)/(camera.z*pitch());
    state.preset='custom';constrain();cameraChanged();
  }
  function focusBuilding(b) {
    camera.x=(b.box[0]+b.box[2])/2;camera.y=(b.box[1]+b.box[3])/2;
    camera.z=Math.min(camera.max,Math.max(.48,Math.min(camera.w/700,camera.h/500, camera.w/((b.box[2]-b.box[0])*2+100))));
    state.preset='custom';constrain();cameraChanged();
  }
  function cameraChanged(){
    $('whole').setAttribute('aria-pressed',state.preset==='whole');$('campus').setAttribute('aria-pressed',state.preset==='campus');
    scheduleDetail();drawSoon();
  }
  function resize(){
    camera.w=frame.clientWidth;camera.h=frame.clientHeight;
    const ratio=Math.min(2,window.devicePixelRatio||1);canvas.width=Math.round(camera.w*ratio);canvas.height=Math.round(camera.h*ratio);
    camera.min=.55*Math.min((camera.w-16)/(cityBox[2]-cityBox[0]),(camera.h-55)/(cityBox[3]-cityBox[1]));
    if(state.preset==='custom'){constrain();cameraChanged();}else setPreset(state.preset);
  }
  function drawSoon(){
    if(animating)return;animating=true;
    requestAnimationFrame(()=>{animating=false;draw();});
  }
  function visible(b){if(b.projected)return scenario().included(b,state);return b.year ? b.year<=state.year : state.undated;}
  function toMap(){
    ctx.translate(camera.w/2-camera.x*camera.z,camera.h/2-camera.y*camera.z*pitch());ctx.scale(camera.z,camera.z*pitch());
  }
  function roofColor(b){
    if(state.age)return periods[b.era][2];
    if(state.change&&!state.future&&b.year&&b.year>state.year-5)return '#ae5936';
    if(!b.year)return '#b9b5a8';
    return b.source==='T'?'#c89d80':'#b6ad99';
  }
  function rise(b){
    // Web Mercator map units are larger than ground meters at this latitude.
    return b.meters/.86*Math.sqrt(1-pitch()**2)/pitch();
  }
  function hasRoofPhoto(b){
    return state.materials&&!state.age&&state.year>=2024&&(!b.year||b.year<=2024)&&camera.z>=.13;
  }
  function roof(b){
    if(b.projected){scenario().roof(ctx,b,camera.z);return;}
    ctx.fillStyle=roofColor(b);ctx.fill(b.path,'evenodd');
    if(hasRoofPhoto(b))roofPhotos.fill(ctx,b);
    if(camera.z>.27){
      const recent=state.change&&!state.future&&b.year>state.year-5;
      ctx.lineWidth=(recent?1.35:.65)/camera.z;ctx.strokeStyle=recent?'#b75835':'#4d514859';ctx.stroke(b.path);
    }
  }
  function modelBlock(b){
    const dz=rise(b);
    buildingWalls(ctx,b,dz,camera.z);
    ctx.save();ctx.translate(0,-dz);roof(b);ctx.restore();
  }
  function shadows(items){
    ctx.fillStyle='rgba(57,54,56,.17)';
    for(const b of items){
      const h=b.meters/.86;
      ctx.save();ctx.translate(h*.48,h*.30);ctx.fill(b.path,'evenodd');ctx.restore();
    }
  }
  function outlines(photo){
    const pitched=state.tilt&&!photo;
    if(camera.z<.13){
      for(const [year,g] of grouped){
        if(!photo&&((year>state.year)||(!year&&!state.undated)))continue;
        if(photo){ctx.lineWidth=.7/camera.z;ctx.strokeStyle='#f9df8e';ctx.stroke(g.path);}
        else{
          ctx.fillStyle=roofColor({year,era:g.era});ctx.fill(g.path);
          if(camera.z<.08){ctx.strokeStyle=ctx.fillStyle;ctx.lineWidth=.35/camera.z;ctx.stroke(g.path);}
        }
      }
      if(!photo&&state.future&&state.forms)scenario().small(ctx,state,camera.z);
      if(!pitched)return;
    }
    const region=viewBox();region[3]+=pitched?maxRise:0;
    const items=[...nearby(region)].map(i=>buildings[i]).filter(b=>photo||visible(b));
    if(!photo&&state.future&&state.forms)items.push(...scenario().visible(region,state));
    if(pitched){items.sort((a,b)=>a.box[3]-b.box[3]);if(camera.z>=.13)shadows(items);}
    for(const b of items){
      if(photo){ctx.lineWidth=1.1/camera.z;ctx.strokeStyle='#ffdf8c';ctx.stroke(b.path);}
      else if(pitched&&(camera.z>=.13||rise(b)*camera.z*pitch()>1.4))modelBlock(b);
      else if(camera.z>=.13)roof(b);
    }
  }
  function builtMap(){
    const box=viewBox(),ground=state.future&&state.groundPhoto&&camera.z>=.22;
    ctx.save();toMap();
    if(ground||(state.materials&&!state.age&&state.year>=2024&&camera.z>=.13)){
      const region=box.slice();if(pitch()<1)region[3]+=maxRise;
      roofPhotos.prepare(region,camera.z);if(ground)roofPhotos.ground(ctx,.42);
    }
    landscape.base(ctx,state,camera,parks,city,box);
    if(state.future&&state.plan)scenario().corridors(ctx,camera.z,box);
    outlines(false);ctx.restore();
  }
  function pin(){
    const b=state.selected||(state.mode==='buildings'?state.feature?.building:null);
    if(state.feature&&!state.feature.building){
      const [x,y]=screen(state.feature.x,state.feature.y);ctx.beginPath();ctx.arc(x,y,6,0,Math.PI*2);
      ctx.fillStyle='#087d72';ctx.fill();ctx.lineWidth=2;ctx.strokeStyle='#fff';ctx.stroke();
    }
    if(!b||(state.mode==='buildings'&&!visible(b)))return;
    if(state.mode==='photos'&&!state.overlay)return;
    ctx.save();toMap();if(pitch()<1)ctx.translate(0,-rise(b));ctx.fillStyle='#ffe59770';ctx.fill(b.path,'evenodd');ctx.lineWidth=4.3/camera.z;ctx.strokeStyle='#fff9e4';ctx.stroke(b.path);
    ctx.lineWidth=2.3/camera.z;ctx.strokeStyle='#352723';ctx.stroke(b.path);ctx.restore();
    const [x,y]=screen((b.box[0]+b.box[2])/2,b.box[1]-(pitch()<1?rise(b):0));
    if(x<0||x>camera.w||y<52||y>camera.h-18)return;
    const text=b.name||b.type;
    ctx.font='600 12px "DM Sans",sans-serif';ctx.textBaseline='middle';
    const w=Math.min(camera.w-12,ctx.measureText(text).width+14),ax=Math.max(4,Math.min(camera.w-w-4,x-w/2));
    ctx.fillStyle='#293632';ctx.fillRect(ax,y-26,w,20);ctx.fillStyle='#fff9eb';ctx.fillText(text,ax+7,y-16,w-14);
  }
  function labels(){
    const items=landmarkPlaces.slice();
    if(camera.z<.11)items.unshift({name:'College Station',type:'City',x:11000,y:9200,major:true});
    const priorityParks=new Set(['Veterans Park And Athletic Complex','Bee Creek','Lick Creek','Central','Wolf Pen Creek','Richard Carter']);
    items.push(...landscape.places.filter(p=>camera.z>.18||((camera.z>.08||priorityParks.has(p.name))&&p.type==='Park')));
    if(camera.z>.4){
      const box=viewBox();
      for(const i of nearby(box)){
        const b=buildings[i];if(!visible(b)||!b.name||b===state.selected)continue;
        items.push({name:b.name,type:'Building',x:(b.box[0]+b.box[2])/2,y:(b.box[1]+b.box[3])/2-(pitch()<1?rise(b):0)});
      }
    }
    landscape.label(ctx,items,camera,screen,pitch());
  }
  function scale(){
    const lat=Math.atan(Math.sinh((d.origin[1]-camera.y)/6378137));
    const groundPerPixel=Math.cos(lat)/camera.z;
    const len=[5,10,20,50,100,200,500,1000,2000,5000].filter(v=>v/groundPerPixel<=88).pop()||5;
    const px=len/groundPerPixel,y=camera.h-(camera.w<720?159:18);
    ctx.fillStyle='#fbf9efe8';ctx.fillRect(7,y-19,px+13,26);
    ctx.fillStyle='#29302a';ctx.fillRect(12,y,px,1.5);ctx.fillRect(12,y-3,1.4,4);ctx.fillRect(12+px-1,y-3,1.4,4);
    ctx.font='11px "DM Sans",sans-serif';ctx.textBaseline='alphabetic';ctx.fillText(len>=1000?len/1000+' km':len+' m',12,y-5);
    ctx.fillStyle='#fbf9efe8';ctx.fillRect(camera.w-35,y-47,24,32);ctx.fillStyle='#29302a';
    ctx.fillText('N',camera.w-27,y-32);ctx.beginPath();ctx.moveTo(camera.w-23,y-29);ctx.lineTo(camera.w-27,y-19);ctx.lineTo(camera.w-23,y-21);ctx.lineTo(camera.w-19,y-19);ctx.fill();
  }
  function draw(){
    if(!camera.w)return;
    ctx.setTransform(canvas.width/camera.w,0,0,canvas.height/camera.h,0,0);
    ctx.fillStyle='#e9ece4';ctx.fillRect(0,0,camera.w,camera.h);
    if(state.mode==='buildings'){builtMap();labels();}else drawPhotographs();
    pin();scale();
  }

  function imageAt(url){
    imagesInView.add(url);
    let entry=loaded.get(url);
    if(!entry){
      const img=new Image();entry={img,ready:false};loaded.set(url,entry);
      img.onload=()=>{entry.ready=true;drawSoon();};img.onerror=()=>{entry.failed=true;drawSoon();};img.src=url;
    }
    return entry.ready?entry.img:null;
  }
  const hatch=document.createElement('canvas');hatch.width=hatch.height=14;
  const hatchContext=hatch.getContext('2d');hatchContext.fillStyle='#e1e3dc';hatchContext.fillRect(0,0,14,14);
  hatchContext.strokeStyle='#cbd0c6';hatchContext.beginPath();hatchContext.moveTo(0,14);hatchContext.lineTo(14,0);hatchContext.stroke();
  const noFlight=ctx.createPattern(hatch,'repeat');
  function clipPhoto(index,left,right){
    if(right-left<1)return;
    ctx.save();ctx.beginPath();ctx.rect(left,0,Math.max(0,right-left),camera.h);ctx.clip();
    const survey=surveys[index],area=survey.box||[0,0,d.width,d.height];
    if(survey.year<1980){ctx.fillStyle=noFlight;ctx.fillRect(left,0,right-left,camera.h);}
    const baseImg=imageAt(survey.overview);
    ctx.save();toMap();
    if(baseImg)ctx.drawImage(baseImg,...area);
    const [l,t]=world(left,0),[r,b]=world(right,camera.h);
    if(camera.z>.095){
      const [x,y,w,h]=campusPhoto;
      if(l<x+w&&r>x&&t<y+h&&b>y){
        const campusImg=imageAt(survey.campus);if(campusImg)ctx.drawImage(campusImg,x,y,w,h);
      }
    }
    if(camera.z>(survey.year===2024?.36:.095)&&window.ATLAS_TILES){
      const span=survey.span;
      for(const [tx,ty] of (survey.keys||window.ATLAS_TILES)){
        const x=tx*span,y=ty*span;
        if(x>r||x+span<l||y>b||y+span<t)continue;
        const url=survey.tileDir?survey.tileDir+tx+'-'+ty+'.webp':'buildings/tiles/'+survey.legacyId+'-'+tx+'-'+ty+'.webp';
        const tile=imageAt(url);if(tile)ctx.drawImage(tile,x,y,span,span);
      }
      // The six legacy campus chips have finer sampling than their city tiles.
      if(survey.legacyId!=null&&l<campusPhoto[0]+campusPhoto[2]&&r>campusPhoto[0]&&t<campusPhoto[1]+campusPhoto[3]&&b>campusPhoto[1]){
        const campusImg=imageAt(survey.campus);if(campusImg)ctx.drawImage(campusImg,...campusPhoto);
      }
    }
    const live=activeDetail.get(index);
    if(live){const [x,y,r,b]=live.box;ctx.drawImage(live.img,x,y,r-x,b-y);}
    ctx.restore();ctx.restore();
  }
  function drawPhotographs(){
    const seam=state.split*camera.w,box=viewBox();
    if(box[0]<0||box[1]<0||box[2]>d.width||box[3]>d.height){
      const reference={...state,year:flightYears[state.right],future:false,change:false,campusGround:false,annex:false,feature:null};
      ctx.save();toMap();landscape.base(ctx,reference,camera,parks,city,box);ctx.restore();
    }
    imagesInView=new Set();
    if(state.compare){clipPhoto(state.left,0,seam);clipPhoto(state.right,seam,camera.w);}
    else clipPhoto(state.right,0,camera.w);
    for(const key of loaded.keys())if(!imagesInView.has(key))loaded.delete(key);
    ctx.save();toMap();
    if(state.overlay)outlines(true);
    ctx.lineWidth=1.3/camera.z;ctx.setLineDash([5/camera.z,4/camera.z]);ctx.strokeStyle='#fbf4d4bb';ctx.stroke(city);ctx.restore();
    if(!state.compare)return;
    ctx.fillStyle='#27272099';ctx.fillRect(seam-2,0,4,camera.h);ctx.fillStyle='#fff9e9';ctx.fillRect(seam-1,0,2,camera.h);
    const mid=camera.h*.5;
    ctx.beginPath();ctx.arc(seam,mid,12,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#333731';ctx.font='600 15px Arial';ctx.textBaseline='middle';ctx.textAlign='center';ctx.fillText('↔',seam,mid);ctx.textAlign='left';
    ctx.font='600 12px "DM Sans",Arial';
    function tag(txt,x){const w=ctx.measureText(txt).width+12;ctx.fillStyle='#252b27df';ctx.fillRect(x,camera.h-62,w,20);ctx.fillStyle='#fff9e9';ctx.fillText(txt,x+6,camera.h-52);}
    if(seam>90)tag(surveys[state.left].label,11);
    if(camera.w-seam>90)tag(surveys[state.right].label,camera.w-ctx.measureText(surveys[state.right].label).width-23);
  }
  function detailKey(idx,box,w,h){return [idx,...box,w,h].join(',');}
  function scheduleDetail(){
    clearTimeout(detailTimer);const revision=++detailRevision;
    if(state.mode!=='photos')return;
    const indexes=state.compare?[...new Set([state.left,state.right])]:[state.right];
    const early=indexes.map(i=>surveys[i]).find(s=>s.year<1980);
    $('flight-area').hidden=!early;
    const coverage=early?'Hatching marks areas outside the early flight. ':'';
    const sourceLabels=indexes.map(i=>surveys[i].year===2024?'USDA NAIP · 0.6 m source':
      surveys[i].year===1940?'Mark Zarfoss / City GIS':surveys[i].legacyId==null?'College Station GIS':'Texas Geographic Information Office');
    const localNote=coverage+[...new Set(sourceLabels)].join(' / ');
    const vb=viewBox();
    if(camera.z<=.16||!$('native-detail').checked||!navigator.onLine){
      activeDetail.clear();$('resolution').textContent=localNote;return;
    }
    $('resolution').textContent=coverage+'Retrieving source imagery…';
    detailTimer=setTimeout(async()=>{
      const box=vb.map(Math.round), width=Math.min(1500,Math.round(camera.w*1.3));
      const height=Math.round(width*(box[3]-box[1])/(box[2]-box[0]));
      const results=await Promise.all(indexes.map(async i=>{
        const key=detailKey(i,box,width,height);
        let item=detailCache.get(key);
        if(!item){
          const img=new Image();img.crossOrigin='anonymous';img.referrerPolicy='no-referrer';
          const globalBox=[d.origin[0]+box[0],d.origin[1]-box[3],d.origin[0]+box[2],d.origin[1]-box[1]];
          const q=new URLSearchParams({bbox:globalBox.join(','),bboxSR:3857,imageSR:3857,size:width+','+height,format:'jpg',f:'image',adjustAspectRatio:'false'});
          const survey=surveys[i];
          if(survey.year===2024){
            if(window.ATLAS_TILES)return true;
            const scene=window.RECENT_IMAGERY.sourceBounds.find(([,l,b,r,t])=>l<=globalBox[0]&&b<=globalBox[1]&&r>=globalBox[2]&&t>=globalBox[3]);
            if(!scene)return false;
            const params=new URLSearchParams({collection:'naip',item:scene[0],assets:'image',coord_crs:'EPSG:3857',dst_crs:'EPSG:3857',reproject:'bilinear'});
            for(const band of [1,2,3])params.append('bidx',band);
            img.src='https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/'+globalBox.join(',')+'/'+width+'x'+height+'.webp?'+params;
          }else if(survey.legacyId==null){
            q.set('format','png32');q.set('transparent','true');img.src=survey.service+'/export?'+q;
          }else img.src=survey.service+'/exportImage?'+q;
          try{await img.decode();if(img.width!==width||img.height!==height)return false;}catch{return false;}
          item={img,box};detailCache.set(key,item);
          if(detailCache.size>14)detailCache.delete(detailCache.keys().next().value);
        }
        if(revision===detailRevision)activeDetail.set(i,item);
        return true;
      }));
      if(revision!==detailRevision)return;
      const all=results.every(Boolean);
      $('resolution').textContent=all?coverage+'Source detail · '+[...new Set(sourceLabels)].join(' / '):localNote+' · Available local detail shown.';
      drawSoon();
    },320);
  }

  let historyYear=2026, scenarioYear=2035, historyUndated=true, undatedChoice=null;
  const flightYears=surveys.map(s=>s.year);
  $('survey-time').max=surveys.length-1;
  $('native-detail').checked=!window.ATLAS_TILES;
  function positionText(x,y){
    const latitude=Math.atan(Math.sinh((d.origin[1]-y)/6378137))*180/Math.PI;
    const longitude=(d.origin[0]+x)/6378137*180/Math.PI;
    return latitude.toFixed(5)+'° N · '+Math.abs(longitude).toFixed(5)+'° W';
  }
  function updateDetails(photo){
    const b=state.selected,f=state.feature;
    $('selected').hidden=!(b||f);$('look').hidden=photo;
    if(b){
      $('feature-type').textContent=b.source==='T'?'Texas A&M building':'Building footprint';
      $('building-name').textContent=b.name||b.type;
      $('building-date').textContent=b.year?(b.source==='T'?'University record · ':'Parcel estimate · ')+b.year:'Construction year unknown';
      const storyText=b.stories?b.stories+(b.stories===1?' reported story.':' reported stories.'):'';
      const height=b.measurement?b.meters.toFixed(1)+' m · '+(b.measurement>0?'municipal LiDAR. ':'municipal building-height record. ')+storyText:
        storyText?'Estimated height '+b.meters.toFixed(1)+' m from '+storyText:'Illustrative height 3.2 m. Height and story count unavailable.';
      const material=(!photo&&hasRoofPhoto(b))?' Roof imagery from fall 2024.':'';
      const source=b.source==='P'?'Year estimated from a single-improvement parcel. ':'';
      $('building-source').textContent=source+height+material+(!photo&&!visible(b)?' This roof is hidden in the selected year.':'');
      $('coordinates').textContent=positionText((b.box[0]+b.box[2])/2,(b.box[1]+b.box[3])/2);
    }else if(f){
      $('feature-type').textContent=f.type;$('building-name').textContent=f.name;
      $('building-date').textContent=f.type==='Address'?'Municipal address point':f.type==='Street'?'Current street alignment':'Mapped location';
      $('building-source').textContent=f.type==='Street'?'The selected street is highlighted on the street map.':'';
      if(f.type==='Illustrative building'){
        $('building-date').textContent='Scenario year '+f.year+' · '+f.building.meters.toFixed(1)+' m assumed height';
        $('building-source').textContent='2021 plan · '+f.building.plan+'. This footprint and height use a local building of similar form as a reference.';
      }else if(f.type==='Thoroughfare plan'){
        $('building-date').textContent=f.isNew?'Proposed alignment':'Future classification on an existing alignment';
        $('building-source').textContent='City Thoroughfare Plan. The mapped alignment has no construction year in the scenario.';
      }else if(f.type==='Plan designation'){
        $('building-date').textContent='2021 Comprehensive Plan';
        $('building-source').textContent='Future land use and character designation at this location.';
      }else if(f.type==='Scenario cell'){
        $('building-date').textContent='Modeled development in '+f.year;
        $('building-source').textContent='30 m land cell · '+['half the recent rate','recent rate','1.5× the recent rate'][state.pace]+'. '+(scenario().designation(hitCtx,f.x,f.y)||'At the plan-area boundary')+' · 2021 plan.';
      }else if(f.type==='Land-cover change'){
        $('building-date').textContent=f.from+'–'+f.to+' observations';
        $('building-source').textContent='USGS land cover · 30 m cell. Developed classes represent low-, medium- and high-intensity development.';
      }else if(f.type==='Tree'){
        $('building-date').textContent=f.planted?'Recorded planting · '+f.planted:'Texas A&M tree inventory';
        $('building-source').textContent='Mapped tree location. Canopy symbols are schematic.';
      }
      $('coordinates').textContent=positionText(f.x,f.y);
    }
    $('live').textContent=b||f?$('building-name').textContent+'. '+$('building-date').textContent:'';
  }
  function update(){
    const photo=state.mode==='photos',future=state.future;
    $('outline-mode').setAttribute('aria-pressed',!photo);$('photo-mode').setAttribute('aria-pressed',photo);
    $('perspective').setAttribute('aria-pressed',state.tilt&&!photo);
    $('photo-pair').hidden=!state.compare;$('photo-solo').hidden=state.compare;
    $('comparison').textContent=state.compare?'Time lapse':'Compare surveys';$('comparison').setAttribute('aria-pressed',state.compare);
    $('flight-year').value=surveys[state.right].label;$('survey-time').value=state.right;
    $('build-time').hidden=photo;$('photo-time').hidden=!photo;$('key').hidden=photo;$('photos-note').hidden=!photo;
    $('history-tab').setAttribute('aria-pressed',!future);$('scenario-tab').setAttribute('aria-pressed',future);
    document.querySelector('.dock').classList.toggle('scenario',future&&!photo);
    $('phase').textContent=future?'Growth scenario':'City history';$('year').value=state.year;
    $('time').min=future?2026:minYear;$('time').max=future?2040:2026;$('time').value=state.year;
    $('time').setAttribute('aria-valuetext',state.year+(future?', growth scenario':', historical view'));
    $('undated').checked=state.undated;$('undated').disabled=future;$('pace-label').hidden=!future;
    $('growth-focus').hidden=!future;$('future-layers').hidden=!future;$('plan-key').hidden=!state.plan;
    $('change-layer').disabled=future;$('pace').value=state.pace;
    const timeline=future?[2026,2030,2035,2040]:[minYear,1925,1960,1995,2026];
    if($('ticks').dataset.mode!==String(future)){
      $('ticks').dataset.mode=String(future);
      $('ticks').replaceChildren(...timeline.map(year=>{
        const tick=document.createElement('span');tick.textContent=year;
        tick.style.left=(year-timeline[0])/(timeline.at(-1)-timeline[0])*100+'%';return tick;
      }));
    }
    $('change-key').hidden=future||!state.change||state.year<1990;
    if(future){
      const cells=window.CITY_LAND.counts[state.pace][state.year-2027]||0;
      $('count-title').textContent='Modeled new land';$('count').textContent=(cells*.0009).toFixed(2)+' km²';
      $('count-note').textContent=' · '+number(scenario().count(state))+' illustrative buildings';
    }else{
      let n=0;for(const [yr,total] of counts)if(yr>0&&yr<=state.year)n+=total;
      const present=state.year===2026&&state.undated, surfaceYear=1985+5*Math.floor((Math.min(state.year,2025)-1985)/5);
      $('count-title').textContent=present?'Mapped buildings':'Dated footprints';$('count').textContent=number(present?buildings.length:n);
      $('count-note').textContent=(state.surface&&state.year>=1985?' · '+surfaceYear+' land cover':state.year<1985?' · Modern street reference':'')+(!present&&state.undated?' · Undated outlines shown':'');
    }
    updateDetails(photo);drawSoon();
  }
  function setMode(mode){
    stop();state.mode=mode;activeDetail.clear();
    if(mode==='photos'&&['Illustrative building','Plan designation','Thoroughfare plan','Scenario cell'].includes(state.feature?.type))state.feature=null;
    update();
    if(mode!=='photos')loaded.clear();
    if(state.preset==='custom'){constrain();cameraChanged();}else setPreset(state.preset);
  }
  function stop(){
    if(timer!==null)clearInterval(timer);timer=null;$('play').classList.remove('on');$('play').setAttribute('aria-label','Play city timeline');
    if(surveyTimer!==null)clearInterval(surveyTimer);surveyTimer=null;$('photo-play').textContent='Play surveys';
  }
  function setYear(value){
    const year=Number(value);
    if(!state.future)state.undated=undatedChoice??(year===2026);
    state.year=year;refreshCell();
    if(state.future)scenarioYear=year;else{historyYear=year;historyUndated=state.undated;}
    update();
  }
  function refreshCell(){
    if(state.feature?.building){
      const b=state.feature.building;state.feature=scenario().included(b,state)?scenario().feature(b,state):null;
    }
    if(['Plan designation','Thoroughfare plan'].includes(state.feature?.type)&&(!state.future||!state.plan))state.feature=null;
    if(['Scenario cell','Land-cover change'].includes(state.feature?.type)){
      state.feature=landscape.cellAt(state.feature.x,state.feature.y,state);
    }
  }
  function timeline(future){
    if(future===state.future)return;
    stop();if(!state.future)historyUndated=state.undated;
    state.future=future;state.undated=future||historyUndated;setYear(future?scenarioYear:historyYear);
  }
  function play(){
    if(timer!==null){stop();return;}
    const end=state.future?2040:2026;
    if(state.year===end)setYear(state.future?2026:minYear);
    $('play').classList.add('on');$('play').setAttribute('aria-label','Pause city timeline');
    timer=setInterval(()=>{
      const milestones=[1900,1914,1938,1950,1965,1980,1985,1990,1995,2000,2005,2010,2015,2020,2025,2026];
      setYear(state.future?Math.min(end,state.year+1):milestones.find(year=>year>state.year)||end);
      if(state.year===end)stop();
    },state.future?720:680);
  }
  function select(b,focus){
    stop();state.selected=b;state.feature=null;if(b&&focus)focusBuilding(b);update();
  }
  function focusPlace(f){
    stop();state.feature=f;state.selected=null;camera.x=f.x;camera.y=f.y;
    const span=f.type==='Street'?2200:f.type==='Address'?450:1300;
    camera.z=Math.min(1.8,Math.min(camera.w,camera.h)/span);state.preset='custom';constrain();cameraChanged();update();
  }
  function pick(sx,sy){
    if(state.mode==='photos'&&!state.overlay)return;
    const [x,y]=world(sx,sy),pad=6/camera.z,pitched=pitch()<1;
    const region=[x-pad,y-pad,x+pad,y+pad+(pitched?maxRise:0)];
    const candidates=[...nearby(region)].map(i=>buildings[i]);
    if(state.mode==='buildings'&&state.future&&state.forms)candidates.push(...scenario().visible(region,state));
    if(pitched)candidates.sort((a,b)=>b.box[3]-a.box[3]);
    let best=null,dist=Infinity;
    for(const b of candidates){
      if(state.mode==='buildings'&&!visible(b))continue;
      const roofY=y+(pitched?rise(b):0);
      if(hitCtx.isPointInPath(b.path,x,roofY,'evenodd')||(pitched&&hitCtx.isPointInPath(b.path,x,y,'evenodd'))){best=b;break;}
      const dx=(b.box[0]+b.box[2])/2-x,dy=((b.box[1]+b.box[3])/2-roofY)*pitch(),dd=Math.hypot(dx,dy);
      if(camera.z>=.13&&dd<dist&&dd<=pad){dist=dd;best=b;}
    }
    if(best?.projected){
      stop();state.selected=null;state.feature=scenario().feature(best,state);
      if(camera.z<.16)focusBuilding(best);update();return;
    }
    if(!best&&state.mode==='buildings'){
      let site=(state.future&&state.plan?scenario().corridorAt(hitCtx,x,y,camera.z):null)||landscape.cellAt(x,y,state)||landscape.at(x,y,state,camera.z);
      if(!site&&state.future&&state.plan){
        const name=scenario().designation(hitCtx,x,y);
        if(name)site={type:'Plan designation',x,y,name};
      }
      if(!site){
        let nearest=13;
        for(const p of [...landmarkPlaces,...landscape.places]){
          const [px,py]=screen(p.x,p.y),d=Math.hypot(px-sx,py-sy);
          if(d<nearest){site=p;nearest=d;}
        }
      }
      if(site){stop();state.selected=null;state.feature=site;update();return;}
      if(camera.z>=.13){
        hitCtx.lineWidth=Math.max(6,8/camera.z);
        const street=landscape.streets.find(road=>hitCtx.isPointInStroke(road.path,x,y));
        if(street){stop();state.selected=null;state.feature={...street,x,y};update();return;}
      }
    }
    select(best,Boolean(best)&&camera.z<.16);
  }
  function setSplit(value){
    state.split=Math.min(1,Math.max(0,value));$('wipe').value=Math.round(state.split*100);drawSoon();
  }
  function point(e){const b=canvas.getBoundingClientRect();return [e.clientX-b.left,e.clientY-b.top];}
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;const p=point(e);pointers.set(e.pointerId,p);canvas.setPointerCapture(e.pointerId);
    if(pointers.size===1)gesture={start:p,moved:false,pinch:false,wipe:state.mode==='photos'&&state.compare&&Math.abs(p[0]-state.split*camera.w)<16};
    else if(gesture){gesture.pinch=true;gesture.wipe=false;}
  });
  canvas.addEventListener('pointermove',e=>{
    const p=point(e);
    if(!gesture||!pointers.has(e.pointerId)){canvas.classList.toggle('wiping',state.mode==='photos'&&state.compare&&Math.abs(p[0]-state.split*camera.w)<16);return;}
    const old=pointers.get(e.pointerId),prev=[...pointers.values()];pointers.set(e.pointerId,p);
    if(pointers.size===2){
      const [a,b]=[...pointers.values()],[c,f]=prev;
      const oldDist=Math.hypot(c[0]-f[0],c[1]-f[1]),newDist=Math.hypot(a[0]-b[0],a[1]-b[1]);
      if(oldDist>1&&newDist>1){zoomAt(newDist/oldDist,(c[0]+f[0])/2,(c[1]+f[1])/2);
        camera.x-=(a[0]+b[0]-c[0]-f[0])/(2*camera.z);camera.y-=(a[1]+b[1]-c[1]-f[1])/(2*camera.z*pitch());constrain();cameraChanged();}
    }else if(pointers.size===1){
      if(gesture.wipe){gesture.moved=true;setSplit(p[0]/camera.w);return;}
      if(Math.hypot(p[0]-gesture.start[0],p[1]-gesture.start[1])>4)gesture.moved=true;
      if(gesture.moved||gesture.pinch){camera.x-=(p[0]-old[0])/camera.z;camera.y-=(p[1]-old[1])/(camera.z*pitch());state.preset='custom';canvas.classList.add('drag');constrain();cameraChanged();}
    }
  });
  function endPointer(e,cancel){
    if(!pointers.has(e.pointerId))return;
    if(gesture&&!cancel&&!gesture.moved&&!gesture.pinch&&!gesture.wipe&&pointers.size===1)pick(...point(e));
    pointers.delete(e.pointerId);if(!pointers.size){gesture=null;canvas.classList.remove('drag','wiping');}
  }
  canvas.addEventListener('pointerup',e=>endPointer(e,false));canvas.addEventListener('pointercancel',e=>endPointer(e,true));
  canvas.addEventListener('dblclick',e=>{e.preventDefault();zoomAt(1.75,...point(e));});
  canvas.addEventListener('wheel',e=>{e.preventDefault();zoomAt(Math.exp(-Math.sign(e.deltaY)*.19),...point(e));},{passive:false});
  canvas.addEventListener('keydown',e=>{
    const pan={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if(pan){e.preventDefault();camera.x+=pan[0]*50/camera.z;camera.y+=pan[1]*50/(camera.z*pitch());state.preset='custom';constrain();cameraChanged();}
    if(['+','='].includes(e.key)){e.preventDefault();zoomAt(1.6);}
    if(e.key==='-'){e.preventDefault();zoomAt(1/1.6);}
    if(e.key==='Enter'){e.preventDefault();pick(camera.w/2,camera.h/2);}
    if(e.key==='Escape')select(null,false);
  });
  $('whole').onclick=()=>{$('query').value='';select(null,false);setPreset('whole');};$('campus').onclick=()=>{$('query').value='';select(null,false);setPreset('campus');};
  $('zoom-in').onclick=()=>zoomAt(1.8);$('zoom-out').onclick=()=>zoomAt(1/1.8);
  $('outline-mode').onclick=()=>setMode('buildings');$('photo-mode').onclick=()=>{
    if(state.mode==='photos')return;state.compare=false;
    state.right=Math.max(0,flightYears.findLastIndex(year=>year<=state.year));$('right-survey').value=state.right;setMode('photos');
  };
  $('time').oninput=e=>{stop();setYear(e.target.value);};$('play').onclick=play;
  $('clear').onclick=()=>{select(null,false);canvas.focus();};
  function surveyPair(left,right){
    state.compare=true;state.left=left;state.right=right;$('left-survey').value=left;$('right-survey').value=right;setSplit(.5);
  }
  $('look').onclick=()=>{
    const b=state.selected;if(!b&&!state.feature)return;
    const dates=flightYears;
    let left=0,right=dates.length-1;
    if(b?.year){
      right=dates.findIndex(y=>y>=b.year);if(right<0)right=dates.length-1;
      right=Math.max(1,right);left=right-1;
    }
    surveyPair(left,right);setMode('photos');if(b)focusBuilding(b);
  };
  $('kyle').onclick=()=>{
    const building=names.get('kyle field');if(!building)return;
    toggleLayers(false);surveyPair(flightYears.indexOf(2012),flightYears.indexOf(2018));select(building,true);setMode('photos');
  };
  $('campus-flights').onclick=()=>{
    toggleLayers(false);select(null,false);surveyPair(flightYears.indexOf(1940),flightYears.indexOf(2025));setMode('photos');setPreset('campus');
  };
  $('south-flights').onclick=()=>{
    const place=landmarkPlaces.find(p=>p.name==='Wellborn');
    toggleLayers(false);select(null,false);surveyPair(flightYears.indexOf(2004),flightYears.indexOf(2025));setMode('photos');
    fitBox([place.x-2300,place.y-2100,place.x+2300,place.y+2100]);
  };
  $('native-detail').onchange=()=>{activeDetail.clear();scheduleDetail();drawSoon();};
  $('flight-area').onclick=()=>{
    const s=(state.compare?[surveys[state.left],surveys[state.right]]:[surveys[state.right]]).find(record=>record.year<1980);
    if(s){const [x,y,w,h]=s.box;fitBox([x,y,x+w,y+h]);}
  };
  $('wipe').oninput=e=>setSplit(Number(e.target.value)/100);
  $('overlay').onchange=e=>{state.overlay=e.target.checked;drawSoon();};
  $('roof-photos').onchange=e=>{state.materials=e.target.checked;update();};
  $('undated').onchange=e=>{state.undated=e.target.checked;undatedChoice=state.undated;historyUndated=state.undated;update();};
  for(const [id,key] of [['left-survey','left'],['right-survey','right']]){
    const sel=$(id);sel.replaceChildren(...surveys.map((s,i)=>new Option(s.label,i)));sel.value=state[key];
    sel.onchange=()=>{stop();state[key]=Number(sel.value);activeDetail.clear();update();scheduleDetail();drawSoon();};
  }
  function showSurvey(i){
    state.right=i;$('right-survey').value=i;
    if(!state.compare){state.future=false;setYear(flightYears[i]);}else update();
    activeDetail.clear();scheduleDetail();drawSoon();
  }
  $('comparison').onclick=()=>{stop();state.compare=!state.compare;activeDetail.clear();update();scheduleDetail();};
  $('survey-time').oninput=e=>{stop();showSurvey(Number(e.target.value));};
  $('photo-play').onclick=()=>{
    if(surveyTimer!==null){stop();return;}
    if(state.right===surveys.length-1)showSurvey(0);
    $('photo-play').textContent='Pause surveys';
    surveyTimer=setInterval(()=>{showSurvey(state.right+1);if(state.right===surveys.length-1)stop();},1800);
  };
  attachCitySearch([...names.values()],allPlaces,window.CITY_ADDRESSES,(item,type)=>{
    if(type==='Building'){
      if(state.mode==='buildings'&&!visible(item)){
        if(item.year)setYear(item.year);else{state.undated=true;undatedChoice=true;historyUndated=true;}
      }
      select(item,true);
    }else focusPlace(item);
  });
  function toggleLayers(open){
    $('layers').hidden=!open;$('layers-btn').setAttribute('aria-expanded',open);
  }
  $('layers-btn').onclick=()=>toggleLayers($('layers').hidden);$('close-layers').onclick=()=>toggleLayers(false);
  $('history-tab').onclick=()=>timeline(false);$('scenario-tab').onclick=()=>timeline(true);
  $('future-ground').onchange=e=>{state.groundPhoto=e.target.checked;drawSoon();};
  $('plan-layer').onchange=e=>{state.plan=e.target.checked;refreshCell();update();};
  $('future-forms').onchange=e=>{state.forms=e.target.checked;refreshCell();update();};
  $('growth-focus').onclick=()=>{
    stop();state.tilt=true;state.forms=true;$('future-forms').checked=true;
    state.feature=null;state.selected=null;
    if(state.year===2026)setYear(2035);
    const [x,y]=scenario().focus;
    fitBox([x-590,y-480,x+590,y+480]);update();
  };
  $('pace').onchange=e=>{state.pace=Number(e.target.value);refreshCell();update();};
  $('perspective').onclick=()=>{
    if(state.mode==='photos'){state.tilt=true;setMode('buildings');return;}
    state.tilt=!state.tilt;update();if(state.preset==='custom'){constrain();cameraChanged();}else setPreset(state.preset);
  };
  $('age-colors').onchange=e=>{state.age=e.target.checked;$('legend').hidden=!state.age;drawSoon();};
  $('surface-layer').onchange=e=>{state.surface=e.target.checked;update();};
  $('change-layer').onchange=e=>{state.change=e.target.checked;refreshCell();update();};
  $('campus-detail').onchange=e=>{state.campusGround=e.target.checked;drawSoon();};
  $('annexations').onchange=e=>{state.annex=e.target.checked;drawSoon();};
  $('legend').replaceChildren(...periods.map(([,label,color])=>{
    const li=document.createElement('li'),i=document.createElement('i');i.style.background=color;li.append(i,document.createTextNode(label));return li;
  }));
  $('about').onclick=$('methods').onclick=()=>{stop();$('method').showModal();};$('close-method').onclick=()=>$('method').close();
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
  new ResizeObserver(resize).observe(frame);document.fonts.ready.then(drawSoon);
  update();resize();$('loading').hidden=true;
})();
