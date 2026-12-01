/* North-up photographs use the same local coordinates as the footprint paths.
   Translating a roof vertically moves its own photograph with the extrusion. */
function roofImagery(data, redraw) {
  const cache = new Map();
  const keys = new Set(data.keys.map(([x,y]) => x+','+y));
  const span = data.span;
  function layer(url, x, y, w, h) {
    let entry = cache.get(url);
    if (!entry) {
      const img = new Image();
      entry = {img, x, y, w, h, pattern:null};
      cache.set(url, entry);
      img.onload = redraw;
      img.src = url;
    }
    return entry;
  }
  function paint(ctx, b, entry) {
    if (!entry?.img.naturalWidth) return;
    if (!entry.pattern) {
      entry.pattern = ctx.createPattern(entry.img, 'no-repeat');
      entry.pattern.setTransform(new DOMMatrix().translate(entry.x,entry.y)
        .scale(entry.w/entry.img.naturalWidth,entry.h/entry.img.naturalHeight));
    }
    ctx.fillStyle = entry.pattern;
    ctx.fill(b.path, 'evenodd');
  }
  function intersects(box,x,y,w,h) {
    return box[0] < x+w && box[2] > x && box[1] < y+h && box[3] > y;
  }
  let overview, campus;
  const visible = new Map();
  function prepare(box, z) {
    visible.clear();
    overview = layer(data.overview,0,0,data.width,data.height);
    campus = intersects(box,...data.campusBox) ? layer(data.campus,...data.campusBox) : null;
    if (z >= .44 && !data.compact) {
      for (let x=Math.floor(box[0]/span); x<=Math.floor(box[2]/span); x++) {
        for (let y=Math.floor(box[1]/span); y<=Math.floor(box[3]/span); y++) {
          const key=x+','+y;
          if (keys.has(key)) visible.set(key,layer('buildings/recent/'+x+'-'+y+'.webp',x*span,y*span,span,span));
        }
      }
    }
    const keep = new Set([overview,campus,...visible.values()]);
    for (const [url,entry] of cache) if (!keep.has(entry)) cache.delete(url);
  }
  function fill(ctx,b) {
    const [l,t,r,bt] = b.box;
    const x0=Math.floor(l/span), x1=Math.floor(r/span), y0=Math.floor(t/span), y1=Math.floor(bt/span);
    const tile = visible.get(x0+','+y0);
    if (x0===x1 && y0===y1 && tile?.img.naturalWidth) {paint(ctx,b,tile);return;}
    paint(ctx,b,overview);
    if (campus && intersects(b.box,...data.campusBox)) paint(ctx,b,campus);
    for (let x=x0; x<=x1; x++) for (let y=y0; y<=y1; y++) paint(ctx,b,visible.get(x+','+y));
  }
  function ground(ctx,alpha) {
    ctx.save();ctx.globalAlpha=alpha;
    // Draw one composite for each area so overlapping zoom levels keep the same opacity.
    for (const entry of [overview,campus,...visible.values()].filter(e=>e?.img.naturalWidth)) {
      ctx.fillStyle='#e9ece4';ctx.globalAlpha=1;ctx.fillRect(entry.x,entry.y,entry.w,entry.h);
      ctx.globalAlpha=alpha;ctx.drawImage(entry.img,entry.x,entry.y,entry.w,entry.h);
    }
    ctx.restore();
  }
  return {prepare,fill,ground};
}

function wallOrientation(lines) {
  let largest=0;
  for (const ring of lines) {
    let twiceArea=0;
    for (let i=0; i<ring.length; i+=2) {
      const j=(i+2)%ring.length;
      twiceArea+=ring[i]*ring[j+1]-ring[j]*ring[i+1];
    }
    if (Math.abs(twiceArea)>Math.abs(largest)) largest=twiceArea;
  }
  return Math.sign(largest) || 1;
}

function buildingWalls(ctx, b, dz, zoom) {
  const campus=b.source==='T', commercial=b.type==='Commercial building'||b.type==='Shopping center';
  const tone=b.wallTone || (campus?[163,136,111]:commercial?[159,155,145]:[157,147,129]);
  const stories=b.stories||0, showBands=zoom>.7 && stories>=3 && dz*zoom>10;
  for (const ring of b.lines) {
    for (let i=0;i<ring.length;i+=2) {
      const j=(i+2)%ring.length,x=ring[i],y=ring[i+1],nx=ring[j],ny=ring[j+1];
      const dx=nx-x,dy=ny-y;
      if (dx*b.winding>=0) continue;
      const length=Math.hypot(dx,dy);
      const light=1+.19*b.winding*(-.82*dy-.38*dx)/length;
      ctx.fillStyle='rgb('+tone.map(c=>Math.round(c*light)).join(',')+')';
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(nx,ny);ctx.lineTo(nx,ny-dz);ctx.lineTo(x,y-dz);ctx.closePath();ctx.fill();
      if (showBands && Math.abs(dx)*zoom>8) {
        ctx.strokeStyle='rgba(76,70,65,.28)';ctx.lineWidth=.7/zoom;
        ctx.beginPath();
        for(let s=1;s<stories;s++) {
          const offset=dz*s/stories;
          ctx.moveTo(x,y-offset);ctx.lineTo(nx,ny-offset);
        }
        ctx.stroke();
      }
    }
  }
}
