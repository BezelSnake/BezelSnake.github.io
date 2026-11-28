/* Local canvas renderer. All geometry is derived from the simulated world's tiles. */
(() => {
  'use strict';
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  // Trace tile boundaries as continuous curved paths, including islands and lakes.
  function regions(values, w, h) {
    const stride = w + 1, edges = new Map();
    function add(id, from, to) {
      let region = edges.get(id);
      if (!region) { region = new Map(); edges.set(id, region); }
      const bucket = region.get(from);
      if (bucket) bucket.push(to);
      else region.set(from,[to]);
    }
    for (let y=0, i=0;y<h;y++) for (let x=0;x<w;x++,i++) {
      const id = values[i];
      if (id < 0) continue;
      const v = y*stride+x;
      if (!y || values[i-w] !== id) add(id, v, v+1);
      if (x===w-1 || values[i+1] !== id) add(id, v+1, v+stride+1);
      if (y===h-1 || values[i+w] !== id) add(id, v+stride+1, v+stride);
      if (!x || values[i-1] !== id) add(id, v+stride, v);
    }
    const paths = new Map();
    for (const [id,region] of edges) {
      const path = new Path2D();
      while (region.size) {
        const first = region.keys().next().value;
        let current = first;
        const xs=[], ys=[];
        do {
          xs.push(current%stride);
          ys.push(Math.floor(current/stride));
          const exits=region.get(current);
          if (!exits) break;
          const next=exits.pop();
          if (!exits.length) region.delete(current);
          current = next;
        } while (current !== first);
        const n=xs.length;
        if (n<3) continue;
        // Feather grid corners but preserve narrow channels and single-tile islands.
        const px=[],py=[];
        for (let j=0;j<n;j++) {
          const a=(j+n-1)%n,b=(j+1)%n;
          px[j]=xs[j]*.66+(xs[a]+xs[b])*.17;
          py[j]=ys[j]*.66+(ys[a]+ys[b])*.17;
        }
        path.moveTo((px[n-1]+px[0])/2,(py[n-1]+py[0])/2);
        for (let j=0;j<n;j++) {
          const b=(j+1)%n;
          path.quadraticCurveTo(px[j],py[j],(px[j]+px[b])/2,(py[j]+py[b])/2);
        }
        path.closePath();
      }
      paths.set(id,path);
    }
    return paths;
  }
  function maskPath(mask,w,h) { return regions(mask,w,h).get(1) || new Path2D(); }

  function gridHash(x,y,salt) {
    let n=Math.imul(x,374761393)^Math.imul(y,668265263)^salt;
    n=Math.imul(n^(n>>>13),1274126177);
    return ((n^(n>>>16))>>>0)/4294967295;
  }
  function field(x,y,salt) {
    const ix=Math.floor(x),iy=Math.floor(y);
    const dx=x-ix,dy=y-iy;
    const u=dx*dx*(3-2*dx),v=dy*dy*(3-2*dy);
    return (gridHash(ix,iy,salt)*(1-u)+gridHash(ix+1,iy,salt)*u)*(1-v) +
      (gridHash(ix,iy+1,salt)*(1-u)+gridHash(ix+1,iy+1,salt)*u)*v;
  }

  function physicalMap(world) {
    const {width:w,height:h,terrain}=world;
    const mask=Int8Array.from(terrain, value=>value ? 1 : -1);
    const distance=Float32Array.from(terrain,value=>value ? 0 : 1000);
    for(let i=0;i<mask.length;i++) {
      const x=i%w;
      if (x>0) distance[i]=Math.min(distance[i],distance[i-1]+1);
      if (i>=w) {
        distance[i]=Math.min(distance[i],distance[i-w]+1);
        if(x>0) distance[i]=Math.min(distance[i],distance[i-w-1]+1.414);
        if(x<w-1) distance[i]=Math.min(distance[i],distance[i-w+1]+1.414);
      }
    }
    for(let i=mask.length-1;i>=0;i--) {
      const x=i%w;
      if (x<w-1) distance[i]=Math.min(distance[i],distance[i+1]+1);
      if (i<mask.length-w) {
        distance[i]=Math.min(distance[i],distance[i+w]+1);
        if(x>0) distance[i]=Math.min(distance[i],distance[i+w-1]+1.414);
        if(x<w-1) distance[i]=Math.min(distance[i],distance[i+w+1]+1.414);
      }
    }
    const seaContours=[2.8,5.9,9.2].map(limit=>maskPath(Int8Array.from(distance,d=>d<=limit?1:-1),w,h));
    const peaks=new Path2D(),litPeaks=new Path2D();
    let salt=883;
    for(const ch of String(world.seed)) salt=Math.imul(salt^ch.charCodeAt(0),16777619);
    // Soft relief models broad folds underneath the finer engraved mountain strokes.
    const relief=document.createElement('canvas');
    relief.width=w*2; relief.height=h*2;
    const rc=relief.getContext('2d');
    const shades=rc.createImageData(relief.width,relief.height);
    for(let y=0,p=0;y<relief.height;y++) for(let x=0;x<relief.width;x++,p+=4) {
      const tx=Math.floor(x/2),ty=Math.floor(y/2),tile=ty*w+tx;
      if(!terrain[tile]) continue;
      const grain=gridHash(x,y,salt)-.5;
      const broad=field(x*.046,y*.056,salt)-.5;
      const ridge=field(x*.15,y*.17,salt+23)-.5;
      let val=grain*.07+broad*.24+ridge*.11;
      if(terrain[tile]===2) val+=ridge*.17;
      if(tx && ty && terrain[tile]===2 && terrain[tile-w-1]===1) val+=.07;
      const light=val>0;
      shades.data[p]=light?247:18;
      shades.data[p+1]=light?234:34;
      shades.data[p+2]=light?182:39;
      shades.data[p+3]=Math.floor(Math.abs(val)*255);
    }
    rc.putImageData(shades,0,0);
    for(let y=2;y<h-2;y++) for(let x=2;x<w-2;x++) {
      const i=y*w+x,rand=gridHash(x,y,salt);
      if(terrain[i]!==2 || terrain[i-w]!==2 || rand<.91) continue;
      const px=x+rand*.5, py=y+.6, hh=.48+gridHash(x+3,y,salt)*.82;
      peaks.moveTo(px-hh*.84,py+hh*.34);
      peaks.lineTo(px,py-hh*.62);
      peaks.lineTo(px+hh*.9,py+hh*.34);
      peaks.moveTo(px,py-hh*.62);
      peaks.lineTo(px+hh*.27,py+hh*.1);
      litPeaks.moveTo(px-hh*.84,py+hh*.44);
      litPeaks.lineTo(px-.05,py-hh*.47);
    }
    const seas=[];
    for (let half=0;half<2;half++) {
      let best=-Infinity,loc=null;
      for(let y=11;y<h-10;y+=2) for(let x=15+Math.floor(half*w*.48);x<(half? w-15:w*.49);x+=2) {
        const d=Math.min(distance[y*w+x],distance[y*w+x-8]+2,distance[y*w+x+8]+2);
        const score=d-.15*Math.abs(y-h*(half?.75:.27))-.16*Math.abs(x-w*(half?.76:.23));
        if(d>8 && score>best) { best=score; loc={x,y,name:half?'EASTERN DEEP':'WESTERN SEA'}; }
      }
      if(loc) seas.push(loc);
    }
    return {coast:maskPath(mask,w,h),uplands:maskPath(Int8Array.from(terrain,v=>v===2?1:-1),w,h),
      seaContours,relief,peaks,litPeaks,seas};
  }

  function labelCenters(world) {
    const {width:w,height:h,owners}=world;
    const inner=new Uint16Array(owners.length);
    const stats=new Map();
    for(let i=0;i<owners.length;i++) {
      const id=owners[i]; if(id<=0) continue;
      const x=i%w,y=Math.floor(i/w);
      const edge=!x || !y || owners[i-1]!==id || owners[i+1]!==id || owners[i-w]!==id || owners[i+w]!==id;
      inner[i]=edge?1:Math.min(inner[i-1],inner[i-w])+1;
      if(!stats.has(id)) stats.set(id,{x:0,y:0,n:0,best:-1e8});
      const s=stats.get(id);
      s.x+=x; s.y+=y; s.n++;
    }
    for(let i=owners.length-1;i>=0;i--) {
      const id=owners[i]; if(id<=0) continue;
      if(inner[i]>1) inner[i]=Math.min(inner[i],inner[i+1]+1,inner[i+w]+1);
      const s=stats.get(id),x=i%w,y=Math.floor(i/w);
      const score=inner[i]-.26*Math.hypot(x-s.x/s.n,y-s.y/s.n);
      if(score>s.best) {s.best=score; s.cx=x+.5; s.cy=y+.5; s.span=inner[i];}
    }
    return stats;
  }

  function brightColor(hex) {
    const n=parseInt(hex.slice(1),16);
    return ((n>>16)*.299+((n>>8)&255)*.587+(n&255)*.114)>139;
  }

  class AtlasMap {
    constructor(canvas,onSelect=()=>{}) {
      this.canvas=canvas;
      this.ctx=canvas.getContext('2d');
      this.onSelect=onSelect;
      this.mode='political';
      this.zoom=1;
      this.selected=null;
      this.placement=null;
      this.pointers=new Map();
      this.dragged=false;
      this.frame=0;
      canvas.style.touchAction='none';
      canvas.style.cursor='grab';
      canvas.addEventListener('wheel',event=>{
        event.preventDefault();
        const point=this.point(event);
        const amount=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?200:1);
        this.zoomAt(Math.exp(clamp(-amount*.002,-.8,.8)),point.x,point.y);
      },{passive:false});
      canvas.addEventListener('pointerdown',event=>{
        if(!this.world || event.button!==0) return;
        const point=this.point(event);
        this.pointers.set(event.pointerId,point);
        if(this.pointers.size===1) { this.origin=point; this.dragged=false; }
        else this.dragged=true;
        canvas.setPointerCapture(event.pointerId);
        canvas.style.cursor=this.placement?'crosshair':'grabbing';
      });
      canvas.addEventListener('pointermove',event=>{
        const previous=this.pointers.get(event.pointerId);
        const point=this.point(event);
        if(this.placement) {
          this.placement.hover=point;
          this.paintSoon();
        }
        if(!previous) return;
        this.pointers.set(event.pointerId,point);
        if(this.pointers.size===2) {
          const other=[...this.pointers.entries()].find(([id])=>id!==event.pointerId)[1];
          const before=Math.hypot(previous.x-other.x,previous.y-other.y),after=Math.hypot(point.x-other.x,point.y-other.y);
          if(before>2) this.zoomAt(after/before,(other.x+point.x)/2,(other.y+point.y)/2);
          this.dragged=true;
        } else if(this.pointers.size===1) {
          const t=this.transform();
          if(Math.hypot(point.x-this.origin.x,point.y-this.origin.y)>4) this.dragged=true;
          if(this.dragged) {
            canvas.style.cursor='grabbing';
            this.cx-=(point.x-previous.x)/t.sx; this.cy-=(point.y-previous.y)/t.sy;
            this.limitPan(); this.paintSoon();
          }
        }
      });
      const release=(event,choose)=>{
        if(!this.pointers.has(event.pointerId)) return;
        const point=this.point(event);
        if(choose && !this.dragged && this.pointers.size===1 && Math.hypot(point.x-this.origin.x,point.y-this.origin.y)<=4) {
          const tile=this.tileAt(point);
          if(this.placement) {
            this.placement.target=tile;
            this.placement.hover=point;
            this.paintSoon();
            this.placement.onTile(tile);
          } else {
            const id=this.world.owners[tile];
            this.onSelect(id>0?id:null);
          }
        }
        this.pointers.delete(event.pointerId);
        if(!this.pointers.size) canvas.style.cursor=this.placement?'crosshair':'grab';
      };
      canvas.addEventListener('pointerup',e=>release(e,true));
      canvas.addEventListener('pointercancel',e=>release(e,false));
      canvas.addEventListener('lostpointercapture',e=>release(e,false));
      canvas.addEventListener('pointerleave',()=>{
        if(this.placement && !this.pointers.size) {
          this.placement.hover=null;
          this.paintSoon();
        }
      });
      canvas.addEventListener('keydown',event=>this.placementKey(event));
      this.observer=new ResizeObserver(()=>this.paintSoon());
      this.observer.observe(canvas);
    }

    point(e) {
      const box=this.canvas.getBoundingClientRect();
      return {x:(e.clientX-box.left)*this.canvas.clientWidth/box.width,
        y:(e.clientY-box.top)*this.canvas.clientHeight/box.height};
    }
    tileAt(point) {
      const {w,h,ox,oy,sx,sy}=this.transform();
      if(point.x<0 || point.y<0 || point.x>=w || point.y>=h) return -1;
      const x=Math.floor((point.x-ox)/sx),y=Math.floor((point.y-oy)/sy);
      if(x<0 || y<0 || x>=this.world.width || y>=this.world.height) return -1;
      return y*this.world.width+x;
    }
    validTarget(tile) {
      return this.world.terrain[tile]>0 && !this.capitals.has(tile)
        && (this.placement.owner===0 || this.world.owners[tile]===this.placement.owner);
    }
    initialTarget() {
      const {ox,oy,sx,sy,w,h}=this.transform();
      let best=-1, bestRank=Infinity, bestDistance=Infinity;
      for(let i=0;i<this.world.owners.length;i++) {
        if(!this.validTarget(i)) continue;
        const x=ox+(i%this.world.width+.5)*sx, y=oy+(Math.floor(i/this.world.width)+.5)*sy;
        const visible=x>=0 && x<w && y>=0 && y<h;
        const rank=(visible?0:2)+(this.world.owners[i]===0?0:1);
        const distance=(x-w/2)**2+(y-h/2)**2;
        if(rank<bestRank || (rank===bestRank && distance<bestDistance)) {
          best=i; bestRank=rank; bestDistance=distance;
        }
      }
      return best;
    }
    showKeyboardTarget(tile) {
      const placement=this.placement;
      placement.target=tile;
      placement.hover=null;
      if(tile>=0) {
        const {ox,oy,sx,sy,w,h}=this.transform();
        const x=ox+(tile%this.world.width+.5)*sx, y=oy+(Math.floor(tile/this.world.width)+.5)*sy;
        const pad=Math.min(24,w/4,h/4);
        this.cx+=(x-clamp(x,pad,w-pad))/sx;
        this.cy+=(y-clamp(y,pad,h-pad))/sy;
        this.limitPan();
      }
      this.canvas.dispatchEvent(new CustomEvent('atlas-target',{detail:{tile,valid:this.validTarget(tile)}}));
      this.paintSoon();
    }
    setPlacement(ownerId,onTile) {
      this.placement=ownerId==null?null:{owner:ownerId,onTile,hover:null,target:-1};
      this.canvas.style.cursor=this.placement?'crosshair':'grab';
      if(this.placement && this.world) this.showKeyboardTarget(this.initialTarget());
      this.paintSoon();
    }
    placementKey(event) {
      if(!this.placement || !this.world || event.ctrlKey || event.metaKey || event.altKey) return;
      const steps={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
      const move=steps[event.key];
      if(!move && event.key!=='Enter' && event.key!==' ') return;
      event.preventDefault();
      const {hover,target}=this.placement;
      let tile=hover?this.tileAt(hover):target;
      if(tile<0) tile=this.initialTarget();
      if(move && tile>=0) {
        const {width,height}=this.world;
        const x=clamp(tile%width+move[0],0,width-1);
        const y=clamp(Math.floor(tile/width)+move[1],0,height-1);
        tile=y*width+x;
      }
      this.showKeyboardTarget(tile);
      if(!move && !event.repeat) this.placement.onTile(tile);
    }
    transform() {
      const w=this.canvas.clientWidth,h=this.canvas.clientHeight;
      const stretch=clamp((w/h)/(this.world.width/this.world.height),.84,1.43);
      const sy=Math.min(w/(this.world.width*stretch),h/this.world.height)*this.zoom;
      const sx=sy*stretch;
      return {sx,sy,ox:w/2-this.cx*sx,oy:h/2-this.cy*sy,w,h};
    }
    limitPan() {
      this.cx=clamp(this.cx,0,this.world.width);
      this.cy=clamp(this.cy,0,this.world.height);
    }
    zoomAt(factor, x, y) {
      if(!this.world || !Number.isFinite(factor) || factor<=0) return;
      const t=this.transform(),wx=(x-t.ox)/t.sx,wy=(y-t.oy)/t.sy;
      this.zoom=clamp(this.zoom*factor,.65,5);
      const next=this.transform();
      this.cx=wx-(x-next.w/2)/next.sx; this.cy=wy-(y-next.h/2)/next.sy;
      this.limitPan(); this.paintSoon();
    }
    zoomBy(factor) { this.zoomAt(factor,this.canvas.clientWidth/2,this.canvas.clientHeight/2); }
    resetView() {
      if(!this.world) return;
      this.cx=this.world.width/2; this.cy=this.world.height/2; this.zoom=1; this.paintSoon();
    }
    setMode(mode) { if(mode==='terrain' || mode==='political') { this.mode=mode; this.paintSoon(); } }
    select(id) { this.selected=id; this.paintSoon(); }
    setWorld(world) {
      if(!world) return;
      const old=this.world;
      const fresh=!old || world.seed!==old.seed || world.width!==old.width || world.height!==old.height;
      this.world=world;
      this.capitals=new Set(world.nations.filter(n=>n.alive).map(n=>n.capital));
      if(fresh) { this.physical=physicalMap(world); this.resetView(); }
      if(fresh || !this.paths || old.owners.length!==world.owners.length || world.owners.some((id,i)=>id!==old.owners[i])) {
        this.paths=regions(world.owners,world.width,world.height);
        this.centers=labelCenters(world);
      }
      this.paintSoon();
    }
    paintSoon() {
      if(this.frame) return;
      this.frame=requestAnimationFrame(()=>{this.frame=0;this.paint();});
    }
    paint() {
      if(!this.world || !this.ctx || !this.paths) return;
      const c=this.ctx,canvas=this.canvas,p=this.physical,t=this.transform();
      const {sx,sy,w,h,ox,oy}=t;
      if(w<1 || h<1) return;
      const dpr=Math.min(window.devicePixelRatio||1,2);
      if(canvas.width!==Math.round(w*dpr) || canvas.height!==Math.round(h*dpr)) {
        canvas.width=Math.round(w*dpr); canvas.height=Math.round(h*dpr);
      }
      c.setTransform(dpr,0,0,dpr,0,0);
      const ocean=c.createLinearGradient(0,h,w,0);
      ocean.addColorStop(0,'#152730'); ocean.addColorStop(.55,'#203740'); ocean.addColorStop(1,'#192b37');
      c.fillStyle=ocean; c.fillRect(0,0,w,h);
      c.save();
      c.translate(ox,oy); c.scale(sx,sy);
      const unit=Math.sqrt(sx*sy);
      const minX=-ox/sx,maxX=(w-ox)/sx,minY=-oy/sy,maxY=(h-oy)/sy;
      c.strokeStyle='rgba(149,181,186,.115)'; c.lineWidth=.65/unit;
      c.beginPath();
      const grid=16,firstX=Math.floor(minX/grid)*grid,firstY=Math.floor(minY/grid)*grid;
      for(let x=firstX;x<=maxX;x+=grid){c.moveTo(x,minY);c.lineTo(x,maxY);}
      for(let y=firstY;y<=maxY;y+=grid){c.moveTo(minX,y);c.lineTo(maxX,y);}
      c.stroke();
      c.fillStyle='rgba(176,204,207,.28)';
      const tick=.82/unit;
      for(let x=firstX;x<=maxX;x+=grid) for(let y=firstY;y<=maxY;y+=grid) c.fillRect(x-tick,y-tick,tick*2,tick*2);
      c.lineJoin='round'; c.lineCap='round';
      const shelves=['rgba(120,156,153,.32)','rgba(109,147,151,.21)','rgba(104,138,148,.12)'];
      for(let i=2;i>=0;i--){
        c.fillStyle='rgba(122,164,151,.032)'; c.fill(p.seaContours[i]);
        c.strokeStyle=shelves[i]; c.lineWidth=.75/unit; c.stroke(p.seaContours[i]);
      }
      c.strokeStyle='rgba(11,29,34,.9)'; c.lineWidth=1.05; c.stroke(p.coast);
      c.fillStyle=this.mode==='terrain'?'#84937c':'#a9a993'; c.fill(p.coast);
      if(this.mode==='political') {
        for(const nation of this.world.nations) {
          const shape=this.paths.get(nation.id); if(!shape) continue;
          c.fillStyle=nation.color; c.fill(shape);
        }
      } else {
        c.fillStyle='#a5a28b'; c.fill(p.uplands);
      }
      c.imageSmoothingEnabled=true;
      c.drawImage(p.relief,0,0,this.world.width,this.world.height);
      c.strokeStyle=this.mode==='terrain'?'rgba(43,52,43,.68)':'rgba(39,45,37,.37)';
      c.lineWidth=.15; c.stroke(p.peaks);
      c.strokeStyle='rgba(255,238,185,.42)'; c.lineWidth=.11; c.stroke(p.litPeaks);
      c.strokeStyle=this.mode==='terrain'?'rgba(50,52,39,.35)':'rgba(43,42,37,.55)';
      c.lineWidth=Math.max(.28,1.05/unit);
      for(const [id,shape] of this.paths) if(id>0) c.stroke(shape);
      c.strokeStyle='rgba(225,221,178,.85)'; c.lineWidth=Math.max(.2,.95/unit); c.stroke(p.coast);
      if(this.placement) {
        this.highlightPlacement(c,t);
      } else if(this.selected && this.paths.has(this.selected)) {
        c.strokeStyle='#fff2c5'; c.lineWidth=Math.max(.32,2.1/unit);
        c.stroke(this.paths.get(this.selected));
      }
      c.restore();
      this.labels(c,t);
      if(this.placement) this.targetMarker(c,t);
    }

    highlightPlacement(c,{sx,sy,ox,oy,w,h}) {
      const {owner}=this.placement;
      const shape=this.paths.get(owner);
      if(!shape) return;
      const unit=Math.sqrt(sx*sy);
      c.save();
      c.strokeStyle='#5c4727'; c.lineWidth=3.4/unit; c.stroke(shape);
      c.strokeStyle='#f0ce7f'; c.lineWidth=1.8/unit; c.stroke(shape);
      c.clip(shape);
      if(owner>0) {
        const cap=this.world.nations.find(n=>n.id===owner)?.capital;
        if(cap>=0) {
          const coverage=new Path2D();
          coverage.rect(0,0,this.world.width,this.world.height);
          coverage.rect(cap%this.world.width,Math.floor(cap/this.world.width),1,1);
          c.clip(coverage,'evenodd');
        }
      }
      // Draw in CSS pixels to keep the hatching legible at any zoom level.
      c.transform(1/sx,0,0,1/sy,-ox/sx,-oy/sy);
      c.fillStyle='rgba(255,219,137,.36)';
      c.fillRect(0,0,w,h);
      c.strokeStyle='rgba(96,70,27,.55)'; c.lineWidth=1;
      c.beginPath();
      for(let x=-h;x<w;x+=9) { c.moveTo(x,h); c.lineTo(x+h,0); }
      c.stroke();
      c.restore();
    }

    targetMarker(c,{ox,oy,sx,sy}) {
      const {hover,target}=this.placement;
      const tile=hover?this.tileAt(hover):target;
      if(tile<0) return;
      const x=ox+(tile%this.world.width+.5)*sx, y=oy+(Math.floor(tile/this.world.width)+.5)*sy;
      const valid=this.validTarget(tile);
      const radius=clamp(Math.min(sx,sy)*.6,7,14);
      c.save();
      c.translate(x,y);
      c.beginPath();
      c.arc(0,0,radius,0,2*Math.PI);
      if(valid) {
        for(let i=0;i<4;i++) {
          c.moveTo(radius-2,0); c.lineTo(radius+4,0);
          c.rotate(Math.PI/2);
        }
      } else {
        const arm=radius*.45;
        c.moveTo(-arm,-arm); c.lineTo(arm,arm);
        c.moveTo(-arm,arm); c.lineTo(arm,-arm);
      }
      c.lineWidth=4.2; c.strokeStyle='rgba(26,32,35,.94)'; c.stroke();
      c.lineWidth=1.8; c.strokeStyle=valid?'#fff0b8':'#ffaaa0'; c.stroke();
      c.restore();
    }

    labels(c,{sx,sy,w,h,ox,oy}) {
      const occupied=[];
      function blocked(box) {
        return occupied.some(a=>a.left<box.right && a.right>box.left && a.top<box.bottom && a.bottom>box.top);
      }
      c.textBaseline='middle'; c.textAlign='center'; c.lineJoin='round';
      // Capitals are placed in screen pixels so they stay legible at every map scale.
      for(const n of this.world.nations) {
        if(!n.alive || n.capital<0 || n.capital==null) continue;
        const x=ox+(n.capital%this.world.width+.5)*sx,y=oy+(Math.floor(n.capital/this.world.width)+.5)*sy;
        if(x<0 || x>w || y<0 || y>h) continue;
        const size=this.selected===n.id?5.5:4.1;
        c.beginPath();
        for(let j=0;j<8;j++){
          const theta=-Math.PI/2+j*Math.PI/4,r=j%2 ? size*.38 : size;
          const px=x+Math.cos(theta)*r,py=y+Math.sin(theta)*r;
          if(j) c.lineTo(px,py); else c.moveTo(px,py);
        }
        c.closePath(); c.fillStyle='#fff0c2'; c.fill();
        c.strokeStyle='#3c4135'; c.lineWidth=1.15; c.stroke();
        occupied.push({left:x-size-1,right:x+size+1,top:y-size-1,bottom:y+size+1});
      }
      const order=this.world.nations.filter(n=>this.centers.has(n.id))
        .sort((a,b)=>(b.id===this.selected)-(a.id===this.selected)||b.land-a.land);
      for(const n of order) {
        const s=this.centers.get(n.id),isSelected=this.selected===n.id;
        if(s.n<7 && !isSelected) continue;
        const name=n.name.toLocaleUpperCase();
        const pixels=Math.sqrt(s.n*sx*sy);
        let font=clamp(pixels*.115,10,18);
        if(isSelected) font=Math.max(font,13);
        c.font='600 '+font.toFixed(1)+'px Georgia, "Times New Roman", serif';
        c.letterSpacing=clamp(font*.12,.8,2.1)+'px';
        const width=c.measureText(name).width;
        if(width>pixels*1.04 && !isSelected && this.zoom<1.2) {
          font=clamp(font*(pixels*1.04)/width,9,font);
          c.font='600 '+font.toFixed(1)+'px Georgia, "Times New Roman", serif';
        }
        const half=c.measureText(name).width/2, x=ox+s.cx*sx, centerY=oy+s.cy*sy;
        let target=null;
        for(const offset of [0,-font*.9,font*.9,-font*1.65,font*1.65]) {
          const y=centerY+offset;
          const box={left:x-half-2,right:x+half+2,top:y-font*.53,bottom:y+font*.53};
          if(box.left<0 || box.right>w || box.top<0 || box.bottom>h || blocked(box)) continue;
          target={box,y};break;
        }
        if(!target) continue;
        const lightSurface=this.mode==='terrain' || brightColor(n.color);
        c.strokeStyle=lightSurface?'rgba(245,233,194,.43)':'rgba(29,36,35,.62)';
        c.lineWidth=2.15; c.strokeText(name,x,target.y);
        c.fillStyle=lightSurface?'#263536':'#fff0cc'; c.fillText(name,x,target.y);
        occupied.push(target.box);
      }
      if(w>350 && this.zoom>.80){
        c.font='italic '+clamp(9.5*Math.sqrt(this.zoom),10,15)+'px Georgia, serif';
        c.letterSpacing='1.7px'; c.fillStyle='rgba(170,200,201,.65)';
        for(const sea of this.physical.seas){
          const x=ox+sea.x*sx,y=oy+sea.y*sy,half=c.measureText(sea.name).width/2;
          const box={left:x-half,right:x+half,top:y-7,bottom:y+7};
          if(box.left>8 && box.right<w-8 && box.top>8 && box.bottom<h-8 && !blocked(box)) c.fillText(sea.name,x,y);
        }
      }
      c.letterSpacing='0px';
    }
  }
  window.AtlasMap=AtlasMap;
})();
