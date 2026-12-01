(() => {
  'use strict';
  const data = window.ATLAS_DATA;
  const byId = id => document.getElementById(id);
  const map = byId('map');
  const ctx = map.getContext('2d');
  const frame = map.parentElement;
  const years = data.frames.map(item => item.year);
  const labels = {
    11:'Open water', 21:'Developed open space', 22:'Low-intensity development',
    23:'Medium-intensity development', 24:'High-intensity development',
    31:'Barren land', 41:'Deciduous forest', 42:'Evergreen forest', 43:'Mixed forest',
    52:'Shrubland', 71:'Grassland', 81:'Pasture / hay', 82:'Cultivated crops',
    90:'Woody wetlands', 95:'Emergent wetlands'
  };
  const groups = [
    ['Developed', '#824258', [22,23,24]], ['Developed open space', '#d5b098', [21]],
    ['Forest, shrub & wetland', '#a0b09a', [41,42,43,52,90,95]],
    ['Fields & grass', '#e5daba', [71,81,82]], ['Water', '#76a4aa', [11]],
    ['Barren', '#c1b7a4', [31]]
  ];
  const cover = Object.fromEntries(groups.flatMap(([,color,codes]) => codes.map(code => [code,color])));
  const growth = {old:'#66374d', gain:'#ce6738', loss:'#317f88'};
  const background = {11:'#a6c3bf',21:'#e7dbc8',31:'#d7d0bd',41:'#c4d0ba',42:'#bfceb8',
    43:'#c4d0ba',52:'#d0d5bc',71:'#e8e2cd',81:'#eae4d1',82:'#e5dfc9',90:'#c1cfbf',95:'#c6d4c5'};
  const built = code => code >= 22 && code <= 24;
  const state = {index:years.length-1, baseline:0, mode:'growth', location:'whole', selection:null, ready:false};
  const camera = {x:0,y:0,zoom:1,width:1,height:1,min:1,max:8};
  const raw = [];
  const raster = document.createElement('canvas');
  raster.width = data.width;
  raster.height = data.height;
  const painter = raster.getContext('2d');
  const basePath = new Path2D();
  for (const ring of data.rings) {
    ring.forEach(([x,y], i) => i ? basePath.lineTo(x,y) : basePath.moveTo(x,y));
    basePath.closePath();
  }
  const allPoints = data.rings.flat();
  const city = {
    left:Math.min(...allPoints.map(p => p[0])), right:Math.max(...allPoints.map(p => p[0])),
    top:Math.min(...allPoints.map(p => p[1])), bottom:Math.max(...allPoints.map(p => p[1]))
  };
  const campus = data.places.find(p => p[0] === 'Texas A&M');
  const cityCenter = [(city.left+city.right)/2,(city.top+city.bottom)/2];
  const pixelBuffer = painter.createImageData(data.width,data.height);
  const pixelWords = new Uint32Array(pixelBuffer.data.buffer);
  const littleEndian = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
  const words = Array.from({length:256},() => new Uint32Array(256));
  let timer = null;
  let drawing = false;
  let activeRaster = '';
  const touches = new Map();
  let gesture = null;

  function packed(hex) {
    const rgb = parseInt(hex.slice(1), 16);
    return littleEndian ? (255 << 24) | ((rgb & 255) << 16) | (rgb & 65280) | (rgb >> 16) : (rgb << 8) | 255;
  }

  function renderRaster() {
    const key = [state.mode,state.index,state.baseline].join('/');
    if (!state.ready || key === activeRaster) return;
    const current = raw[state.index];
    const baseline = raw[state.baseline];
    for (const a of Object.keys(labels).map(Number)) {
      for (const b of Object.keys(labels).map(Number)) {
        let color = cover[b];
        if (state.mode === 'growth') {
          color = built(b) ? (built(a) ? growth.old : growth.gain) : (built(a) ? growth.loss : background[b]);
        }
        words[a][b] = packed(color);
      }
    }
    for (let i=0; i<current.length; i++) pixelWords[i] = words[baseline[i]][current[i]];
    painter.putImageData(pixelBuffer,0,0);
    activeRaster = key;
  }

  function toWorld(x,y) {
    return [camera.x+(x-camera.width/2)/camera.zoom,camera.y+(y-camera.height/2)/camera.zoom];
  }
  function toScreen(x,y) {
    return [(x-camera.x)*camera.zoom+camera.width/2,(y-camera.y)*camera.zoom+camera.height/2];
  }
  function limitCamera() {
    for (const [axis,length,view] of [['x',data.width,camera.width],['y',data.height,camera.height]]) {
      const half = view / (2*camera.zoom);
      camera[axis] = half*2 >= length ? length/2 : Math.max(half,Math.min(length-half,camera[axis]));
    }
  }
  function setExtent(which) {
    state.location = which;
    const width = which === 'whole' ? city.right-city.left : 180;
    const height = which === 'whole' ? city.bottom-city.top : 145;
    const [x,y] = which === 'whole' ? cityCenter : [campus[1],campus[2]];
    const marginX = camera.width < 500 ? 27 : 56;
    const headroom = camera.height < 420 ? 70 : 92;
    camera.zoom = Math.max(camera.min,Math.min((camera.width-marginX)/width,(camera.height-headroom)/height,camera.max));
    camera.x = x;
    camera.y = y - 8/camera.zoom;
    limitCamera();
    updateExtentButtons();
    requestDraw();
  }
  function updateExtentButtons() {
    for (const [id,which] of [['whole','whole'],['campus','campus']]) {
      byId(id).setAttribute('aria-pressed',String(state.location === which));
    }
  }
  function zoomAt(factor,x=camera.width/2,y=camera.height/2) {
    const world = toWorld(x,y);
    camera.zoom = Math.min(camera.max,Math.max(camera.min,camera.zoom*factor));
    camera.x = world[0] - (x-camera.width/2)/camera.zoom;
    camera.y = world[1] - (y-camera.height/2)/camera.zoom;
    state.location = 'custom';
    limitCamera();
    updateExtentButtons();
    requestDraw();
  }
  function resize() {
    const box = frame.getBoundingClientRect();
    camera.width = frame.clientWidth;
    camera.height = frame.clientHeight;
    if (!camera.width || !box.height) return;
    const dpr = Math.min(2,window.devicePixelRatio || 1);
    map.width = Math.round(camera.width*dpr);
    map.height = Math.round(camera.height*dpr);
    camera.min = Math.min((camera.width-14)/(city.right-city.left),(camera.height-50)/(city.bottom-city.top))*.75;
    camera.max = Math.max(8,camera.min*6);
    if (state.location !== 'custom') setExtent(state.location);
    else {camera.zoom=Math.max(camera.min,camera.zoom);limitCamera();requestDraw();}
  }
  function requestDraw() {
    if (drawing) return;
    drawing=true;
    requestAnimationFrame(() => { drawing=false; draw(); });
  }
  function draw() {
    if (!state.ready) return;
    renderRaster();
    const {width:w,height:h,zoom:z} = camera;
    ctx.setTransform(map.width/w,0,0,map.height/h,0,0);
    ctx.fillStyle='#eeeade';ctx.fillRect(0,0,w,h);
    ctx.save();
    ctx.translate(w/2-camera.x*z,h/2-camera.y*z);
    ctx.scale(z,z);
    ctx.imageSmoothingEnabled = z < 1;
    ctx.drawImage(raster,0,0);
    const exterior=new Path2D();
    exterior.rect(0,0,data.width,data.height);
    exterior.addPath(basePath);
    ctx.fillStyle='rgba(248,245,237,.64)';
    ctx.fill(exterior,'evenodd');
    ctx.strokeStyle='#fff8e9';ctx.lineWidth=3/z;ctx.stroke(basePath);
    ctx.strokeStyle='#4a4444';ctx.lineWidth=1.15/z;ctx.setLineDash([5/z,2.4/z]);ctx.stroke(basePath);
    ctx.restore();
    drawLabels();
    drawScale();
    if (state.selection) drawPin();
  }
  function drawLabels() {
    const occupied = [];
    const narrow = camera.width < 440;
    ctx.font='600 '+(narrow ? 10 : 12)+'px "DM Sans",Arial,sans-serif';
    ctx.textBaseline='middle';
    const maxDensity = camera.zoom >= 1.8;
    for (const [name,wx,wy,tier] of data.places) {
      if (tier && !maxDensity) continue;
      const [x,y]=toScreen(wx,wy);
      if (x < 6 || x>camera.width-7 || y < 55 || y > camera.height-32) continue;
      const tw=ctx.measureText(name).width;
      const right = x+tw+12 < camera.width;
      const tx = right ? x+6 : x-6-tw;
      const rect = [tx-2,y-8,tx+tw+3,y+8];
      if (occupied.some(r => r[0]<rect[2] && rect[0]<r[2] && r[1]<rect[3] && rect[1]<r[3])) continue;
      occupied.push(rect);
      ctx.beginPath();ctx.arc(x,y,2.4,0,Math.PI*2);ctx.fillStyle='#322b27';ctx.fill();
      ctx.strokeStyle='#faf5e7';ctx.lineWidth=1;ctx.stroke();
      ctx.lineJoin='round';ctx.strokeStyle='#f9f5e6';ctx.lineWidth=3.6;ctx.strokeText(name,tx,y);
      ctx.fillStyle='#35312b';ctx.fillText(name,tx,y);
    }
  }
  function drawScale() {
    const {width:w,height:h} = camera;
    const maxMi = 90 / camera.zoom * data.meters / 1609.344;
    const miles = [0.125,.25,.5,1,2,5,10].filter(value => value<=maxMi).pop() || .125;
    const length = miles*1609.344/data.meters*camera.zoom;
    const x=13,y=h-13;
    ctx.fillStyle='rgba(249,247,237,.92)';ctx.fillRect(x-5,y-18,length+12,25);
    ctx.fillStyle='#322e29';ctx.fillRect(x,y,length,1.6);ctx.fillRect(x,y-3,1.5,4);ctx.fillRect(x+length-1,y-3,1.5,4);
    ctx.font='11px "DM Sans",Arial';ctx.textBaseline='alphabetic';ctx.fillText(miles+' mi',x,y-5);
    ctx.fillStyle='rgba(249,247,237,.92)';ctx.fillRect(w-35,h-46,23,39);
    ctx.fillStyle='#3c3630';ctx.textAlign='center';ctx.font='600 10px "DM Sans",Arial';ctx.fillText('N',w-23,h-32);
    ctx.beginPath();ctx.moveTo(w-23,h-29);ctx.lineTo(w-27,h-14);ctx.lineTo(w-23,h-17);ctx.lineTo(w-19,h-14);ctx.closePath();ctx.fill();ctx.textAlign='left';
  }
  function drawPin() {
    const [x,y]=toScreen(state.selection.x+.5,state.selection.y+.5);
    if(x<0||y<0||x>camera.width||y>camera.height)return;
    ctx.beginPath();ctx.arc(x,y,7,0,Math.PI*2);ctx.strokeStyle='white';ctx.lineWidth=4;ctx.stroke();ctx.strokeStyle='#252423';ctx.lineWidth=1.7;ctx.stroke();
    const title=labels[raw[state.index][state.selection.offset]];
    ctx.font='600 12px "DM Sans",Arial';ctx.textBaseline='middle';
    const boxWidth=ctx.measureText(title).width+16;
    const boxX=Math.max(3,Math.min(camera.width-boxWidth-3,x-boxWidth/2));
    const boxY=y<82 ? y+13 : y-33;
    ctx.fillStyle='#322e2b';ctx.fillRect(boxX,boxY,boxWidth,22);
    ctx.fillStyle='#fffaf0';ctx.fillText(title,boxX+8,boxY+11);
  }

  function renderInfo() {
    const item=data.frames[state.index];
    const sqMi=item.developed*data.meters**2/2589988.110336;
    byId('year').value=item.year;
    byId('time').value=state.index;
    byId('time').setAttribute('aria-valuetext',String(item.year));
    byId('area').textContent=sqMi.toFixed(1);
    byId('share').textContent=Math.round(100*item.developed/data.cityCells)+'% of the mapped city area in '+item.year;
    const maxCount=Math.max(...data.frames.map(f=>f.developed));
    const chart=byId('chart');
    chart.replaceChildren(...data.frames.map((f,i)=>{
      const bar=document.createElement('i');
      bar.style.height=100*f.developed/maxCount+'%';
      bar.classList.toggle('active',i===state.index);
      return bar;
    }));
    chart.setAttribute('aria-label',data.frames.map(f=>f.year+': '+(f.developed*.0009/2.58998811).toFixed(1)+' square miles').join(', '));
    const baselineYear=years[state.baseline];
    const compare=byId('compare');
    compare.replaceChildren(...years.slice(0,state.index+1).map((year,i)=>new Option(year,i)));
    compare.value=state.baseline;
    compare.disabled=state.index===0;
    byId('compare-label').hidden=state.mode!=='growth';
    const changeKey=[
      [state.index===state.baseline?'Developed in '+baselineYear:'Developed in both years',growth.old],
      ...(state.index!==state.baseline ? [['Gained since '+baselineYear,growth.gain],['Lost since '+baselineYear,growth.loss]] : []),
      ['Other land cover','#d5d9c4']
    ];
    const entries=state.mode==='cover' ? groups : changeKey;
    byId('legend').replaceChildren(...entries.map(([name,color])=>{
      const li=document.createElement('li');
      const swatch=document.createElement('i');swatch.className='swatch';swatch.style.backgroundColor=color;
      li.append(swatch,document.createTextNode(name));return li;
    }));
    byId('city-reading').hidden=Boolean(state.selection);
    byId('cell-reading').hidden=!state.selection;
    if (state.selection) {
      const pos=state.selection.offset;
      byId('cell-name').textContent=labels[raw[state.index][pos]];
      byId('cell-year').textContent='Mapped classification in '+item.year;
      byId('cell-history').replaceChildren(...years.map((year,i)=>{
        const code=raw[i][pos], button=document.createElement('button'), swatch=document.createElement('i');
        button.type='button';button.title=year+' · '+labels[code];
        button.setAttribute('aria-label',button.title);
        button.setAttribute('aria-pressed',String(i===state.index));
        swatch.style.backgroundColor=cover[code];button.append(swatch,document.createTextNode(year));
        button.onclick=()=>{stop();setYear(i);byId('cell-history').children[i].focus();};
        return button;
      }));
    }
    byId('growth-mode').setAttribute('aria-pressed',String(state.mode==='growth'));
    byId('cover-mode').setAttribute('aria-pressed',String(state.mode==='cover'));
  }

  function setYear(index) {
    state.index=Math.max(0,Math.min(years.length-1,Number(index)));
    state.baseline=Math.min(state.baseline,state.index);
    renderInfo();requestDraw();
  }
  function stop() {
    if (timer!==null) clearInterval(timer);
    timer=null;byId('play').classList.remove('playing');byId('play').setAttribute('aria-label','Play timeline');
  }
  function togglePlay() {
    if (!state.ready) return;
    if (timer!==null) {stop();return;}
    if (state.index===years.length-1) setYear(0);
    byId('play').classList.add('playing');byId('play').setAttribute('aria-label','Pause timeline');
    timer=setInterval(()=>{setYear(state.index+1);if(state.index===years.length-1)stop();},1100);
  }
  function inspect(x,y) {
    if(!state.ready) return;
    const [wx,wy]=toWorld(x,y).map(Math.floor);
    if (wx<0||wy<0||wx>=data.width||wy>=data.height) return;
    stop();state.selection={x:wx,y:wy,offset:wy*data.width+wx};
    renderInfo();requestDraw();
    byId('announce').textContent=years[state.index]+' · '+labels[raw[state.index][state.selection.offset]]+'. Cell history available in Map details.';
  }
  function clearSelection() {state.selection=null;renderInfo();requestDraw();}
  function position(e) {const box=map.getBoundingClientRect();return [e.clientX-box.left,e.clientY-box.top];}
  map.addEventListener('pointerdown',e=>{
    if (e.button!==0) return;
    const p=position(e);touches.set(e.pointerId,p);
    map.setPointerCapture(e.pointerId);
    if(touches.size===1) gesture={start:p,drag:false,pinch:false};
    else if(gesture) gesture.pinch=true;
  });
  map.addEventListener('pointermove',e=>{
    if(!touches.has(e.pointerId)||!gesture)return;
    const old=touches.get(e.pointerId),p=position(e);
    const previous=[...touches.values()];
    touches.set(e.pointerId,p);
    if(touches.size===2) {
      const [a,b]=[...touches.values()], [c,d]=previous;
      const previousDist=Math.hypot(c[0]-d[0],c[1]-d[1]);
      const nextDist=Math.hypot(a[0]-b[0],a[1]-b[1]);
      if(previousDist>1 && nextDist>1) {
        const mx=(c[0]+d[0])/2,my=(c[1]+d[1])/2;
        zoomAt(nextDist/previousDist,mx,my);
        camera.x-=(a[0]+b[0]-c[0]-d[0])/(2*camera.zoom);
        camera.y-=(a[1]+b[1]-c[1]-d[1])/(2*camera.zoom);
        limitCamera();requestDraw();
      }
    } else if(touches.size===1) {
      if(Math.hypot(p[0]-gesture.start[0],p[1]-gesture.start[1])>4)gesture.drag=true;
      if(gesture.drag||gesture.pinch){
        camera.x-=(p[0]-old[0])/camera.zoom;camera.y-=(p[1]-old[1])/camera.zoom;
        state.location='custom';map.classList.add('drag');limitCamera();updateExtentButtons();requestDraw();
      }
    }
  });
  function endPointer(e,cancelled) {
    if(!touches.has(e.pointerId))return;
    const wasClick=gesture&&!cancelled&&!gesture.drag&&!gesture.pinch&&touches.size===1;
    touches.delete(e.pointerId);
    if(wasClick)inspect(...position(e));
    if(!touches.size){gesture=null;map.classList.remove('drag');}
  }
  map.addEventListener('pointerup',e=>endPointer(e,false));
  map.addEventListener('pointercancel',e=>endPointer(e,true));
  map.addEventListener('wheel',e=>{
    e.preventDefault();zoomAt(Math.exp(-Math.sign(e.deltaY)*.14),...position(e));
  },{passive:false});
  map.addEventListener('keydown',e=>{
    const pan={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if(pan){e.preventDefault();camera.x+=pan[0]*48/camera.zoom;camera.y+=pan[1]*48/camera.zoom;
      state.location='custom';limitCamera();updateExtentButtons();requestDraw();}
    if(e.key==='+'||e.key==='='){e.preventDefault();zoomAt(1.5);}
    if(e.key==='-'){e.preventDefault();zoomAt(1/1.5);}
    if(e.key==='Enter'){e.preventDefault();inspect(camera.width/2,camera.height/2);}
    if(e.key==='Escape')clearSelection();
  });
  byId('whole').onclick=()=>setExtent('whole');
  byId('campus').onclick=()=>setExtent('campus');
  byId('zoom-in').onclick=()=>zoomAt(1.5);
  byId('zoom-out').onclick=()=>zoomAt(1/1.5);
  byId('clear-cell').onclick=()=>{clearSelection();map.focus();};
  byId('time').oninput=e=>{stop();setYear(e.target.value);};
  byId('compare').onchange=e=>{stop();state.baseline=Number(e.target.value);renderInfo();requestDraw();};
  byId('play').onclick=togglePlay;
  for(const [button,mode] of [['growth-mode','growth'],['cover-mode','cover']]){
    byId(button).onclick=()=>{state.mode=mode;renderInfo();requestDraw();};
  }
  const method=byId('method');
  byId('open-method').onclick=()=>{stop();method.showModal();};
  byId('close-method').onclick=()=>method.close();
  method.addEventListener('click',e=>{if(e.target===method){
    const r=method.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)method.close();
  }});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
  new ResizeObserver(resize).observe(frame);
  document.fonts.ready.then(requestDraw);
  byId('ticks').replaceChildren(...years.map(y=>{const s=document.createElement('span');s.textContent=y;return s;}));

  async function load() {
    const decoder=document.createElement('canvas');
    decoder.width=data.width;decoder.height=data.height;
    const reader=decoder.getContext('2d',{willReadFrequently:true});
    for (const f of data.frames) {
      const img=new Image();
      img.src='data:image/png;base64,'+f.png;
      await img.decode();
      if(img.width!==data.width||img.height!==data.height)throw Error('Unexpected map dimensions');
      reader.drawImage(img,0,0);
      const rgb=reader.getImageData(0,0,data.width,data.height).data;
      const layer=new Uint8Array(data.width*data.height);
      for(let i=0;i<layer.length;i++) layer[i]=rgb[i*4];
      raw.push(layer);
    }
    state.ready=true;byId('loading').hidden=true;renderInfo();resize();requestDraw();
  }
  load().catch(error=>{
    byId('loading').textContent='The map data could not be read. Reload to try again.';
    console.error(error);
  });
})();
