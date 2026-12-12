// BezelSnake appearance controls. GPL-3.0. Protocol fields, head placement
// and tether motion adapted from OM Rajput's Wyrm (see Wyrm-COPYRIGHT.txt).
// NTL artwork is optional local data. Never evaluate extension code.
const Wardrobe = (() => {
    const el=id=>document.getElementById(id);
    const key='bezel-wardrobe-1', specs=new Map(TAG_SPECS.map((s,i)=>[s[0],i]));
    const num=x=>Number.isInteger(x)?x:typeof x==='string'&&/^\d{1,4}$/.test(x)?Number(x):-1;
    const validTag=x=>specs.has(num(x))?num(x):-1;
    const validCosmetic=x=>num(x)>=0&&num(x)<32?num(x):255;
    const markerID=x=>{const id=num(x);return id>=0&&id<742||id>=996&&id<=1000?id:1000;};
    let cosmetic=255,tagId=-1,tab='skin',version=0,art={},atlas=null,iconSheet=null;
    function load(){
        let data;
        try{data=JSON.parse(localStorage.getItem(key));}catch{}
        cosmetic=validCosmetic(data?.cosmetic);tagId=validTag(data?.tagId);
    }
    function save(){
        try{localStorage.setItem(key,JSON.stringify({cosmetic,tagId}));}catch{}
        refreshChoice();
    }
    load();
    // The ordinary 8-byte skin prefix can carry a public tag. Preset 255
    // tells peers to use the colour runs that follow the prefix.
    function encodeTag(block,skin,grove=false){
        // Grove currently echoes 0 instead of the accessory byte. Preserve
        // the choice for Bezel peers in three spare skin bytes on Grove only.
        const backup=grove&&cosmetic!==255;
        if(tagId<0&&!backup)return block;
        const preset=!block.length;
        if(preset){
            block=[255,255,255,0,0,0,0,0];
            for(const c of WyrmLook.presets[skin]||[0]){
                if(block.length>8&&block.at(-1)===c&&block.at(-2)<255)block[block.length-2]++;
                else block.push(1,c);
            }
        }
        if(tagId>=0){
            block[0]=tagId<60?254:255;block[1]=tagId<60?18:38;
            block[2]=preset?skin:255;block[6]=tagId<60?tagId:tagId-200;
        }
        if(backup){
            block[3]=0x42;block[4]=0x5a;block[5]=cosmetic;
        }
        return block;
    }
    function decodeTag(v,start,n,grove=false){
        let id=-1,preset=null,backup=255;
        if(n>=8){
            if(grove&&v.getUint16(start+3)===0x425a)backup=validCosmetic(v.getUint8(start+5));
            const mark=v.getUint8(start),kind=v.getUint8(start+1),b=v.getUint8(start+6);
            const free=mark===254&&kind===18, pub=mark===255&&kind===38;
            if(free||pub){
                id=validTag(free?(b<60?b:-1):b+(b<168?200:500));
                const p=v.getUint8(start+2);
                if(p<WyrmLook.presets.length)preset=p;
            }
        }
        return {id,preset,backup};
    }

    // Cropping rectangles on the supplied 870 x 333 reference, in wire ID
    // order (the reference displays the last row first). Final two numbers
    // are the visible width in head radii and forward offset in head radii.
    const hats=[
        ['Sport shades',54,283,56,37,2.04,.46],['Graduation',148,267,69,62,2.44,-.93],
        ['Star glasses',257,278,57,47,2.12,.48],['Headphones',354,275,68,50,2.72,-.32],
        ['Eyebrows',463,291,54,18,1.85,-.01],['Spiked collar',558,283,60,33,2.19,-1.42],
        ['Disguise',662,274,64,48,2.05,.54],['Cape',772,280,60,43,2.3,-2],
        ['Crown',52,209,59,51,2.08,-.99],['Antlers',144,214,75,39,2.94,-1.01],
        ['Unicorn',271,195,28,64,.78,-1.40],['Angel wings',343,211,88,45,3.89,-1.13],
        ['Bat wings',433,213,109,43,4,-1.12],['Dragon wings',543,214,99,46,3.96,-1.2],
        ['Bear ears',661,218,66,36,2.39,-.69],['Rabbit ears',746,208,98,52,2.68,-1.09],
        ['Cat ears',48,149,68,39,2.31,-.78],['Dreadlocks',141,143,75,48,2.9,-.72],
        ['Blond hair',252,142,66,51,2.36,-.67],['Red curls',355,141,73,55,2.54,-.79],
        ['Dark hair',455,141,68,55,2.48,-.71],['Mohawk',575,143,32,53,1.04,-1.14],
        ['Cat-eye glasses',657,143,76,52,2.28,.49],['Spirals',757,151,75,39,2.08,.47],
        ['Round glasses',46,81,72,49,2.22,.48],['3D glasses',142,82,82,49,2.14,.47],
        ['Heart glasses',246,85,78,42,2.18,.5],['Monocle',366,85,45,41,1.4,.45],
        ['Deerstalker',462,72,56,65,2.01,-.82],['Visor',559,85,66,42,2.19,.51],
        ['Cap',668,73,56,61,2.03,-.91],['Hard hat',764,68,62,70,2.17,-.91]
    ];
    // Distinct local sticker illustrations. IDs identify the design other
    // clients render, independently of which illustration pack is installed.
    const motifs=Array.from(
        '🍒🍊🍉🍓🍏🫐🍑🍍🥝🍇🍋🍌🍄🌶🥑🥥'+
        '🐸🦊🐱🐼🐵🦁🐯🐰🐨🐷🐮🐹🐧🐤🦆🦉'+
        '🐢🐙🐬🐠🐳🦋🐞🐝🐌🦀🦑🐍🦎🐲🦖🦄'+
        '🌈🌞🌛⭐🌎🪐🌊⚡🔥💧❄🌪🌋🌵🌲🍀'+
        '🌸🌻🌹🌷🍃🍁🌴🌺🎋🌱🌿💐🌼🪷🌾🌳'+
        '🍕🍩🍔🍟🍭🍪🍦🍰🍫🍬🥐🍿🥞🍣🍜🥕'+
        '🎧🎸🎤🎷🥁🎺🎹🎨🎭📷🎮🕹🎯🎈🎁🎀'+
        '🚀🛸🛩🚁🚂🚗🏎🛵🚲🛹⛵🚢🚜🚑🚕🚒'+
        '💎👑🏆🥇⚽🏀🏈⚾🎾🏐🏓🏸🏹⛳🥊⛸'+
        '💜💙💚💛🧡💗🤍🖤💖💕💫🌟✨🌀🌠☄'+
        '🔔🔮🧲🪄');
    function canvas(w,h=w){
        const c=document.createElement('canvas');c.width=w;c.height=h;return c;
    }
    const sheet=new Image();
    sheet.onload=()=>{atlas=null;version++;redrawTiles();};
    sheet.src='menu/cosmetics.png?v=8658198b09be';
    const cell=80;
    const crop=i=>[i%16*cell,Math.floor(i/16)*cell,cell,cell];
    function makeAtlas(){
        if(atlas)return atlas;
        atlas=canvas(16*cell,13*cell);
        const c=atlas.getContext('2d',{willReadFrequently:true});
        if(sheet.naturalWidth){
            hats.forEach(([,x,y,w,h],i)=>{
                const [l,t]=crop(i);
                c.drawImage(sheet,x,y,w,h,l,t,cell,cell);
            });
            // The tiles in the supplied screenshot have a near-black matte.
            const block=c.getImageData(0,0,atlas.width,2*cell),p=block.data;
            for(let i=0;i<p.length;i+=4){
                const peak=Math.max(p[i],p[i+1],p[i+2]);
                if(peak<=14){p[i+3]=0;continue;}
                p[i+3]=Math.min(255,(peak-14)*12);
                for(let j=i;j<i+3;j++)p[j]=Math.min(255,p[j]*1.24);
            }
            c.putImageData(block,0,0);
        }
        TAG_SPECS.forEach(([id,w,h,bx,by,base,accent],i)=>{
            const [x,y]=crop(i+32);
            if(art.tags&&(i>=60||art.allTags)){
                c.drawImage(art.tags,...crop(i),x,y,cell,cell);
                return;
            }
            c.save();c.translate(x+40,y+40);
            c.rotate(Math.PI);
            const g=c.createLinearGradient(-16,-26,15,31);
            g.addColorStop(0,accent);g.addColorStop(1,base);
            c.beginPath();c.arc(0,0,35,0,Math.PI*2);
            c.fillStyle=g;c.fill();c.lineWidth=3;c.strokeStyle='#f6fbff';c.stroke();
            c.beginPath();c.arc(0,0,29,0,Math.PI*2);c.fillStyle='#121928cf';c.fill();
            c.font='42px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
            c.textAlign='center';c.textBaseline='middle';c.fillStyle='white';
            c.fillText(motifs[i],0,2,49);c.restore();
        });
        return atlas;
    }
    function bindAtlas(batch){
        if(batch.lookVersion===version)return;
        const gl=batch.context;
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D,batch.lookTexture);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,makeAtlas());
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
        gl.activeTexture(gl.TEXTURE0);batch.lookVersion=version;
    }
    function sprite(add,i,x,y,w,h,angle,alpha){
        const r=Math.hypot(w,h)*.5;
        add(x,y,r,[2*r/w,2*r/h,0],21,[Math.cos(angle),Math.sin(angle),i],alpha);
    }
    const ropes=new WeakMap();
    const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
    const accents=TAG_SPECS.map(s=>[rgb(s[5]),rgb(s[6])]);
    function tether(key,i,head,face,scale,demo,add,opacity){
        const ax=head.x-8*scale*Math.cos(face),ay=head.y-8*scale*Math.sin(face);
        const now=performance.now(),seg=4*scale;
        let r=ropes.get(key);
        if(!r||r.id!==i||now-r.at>400||Math.hypot(r.x[0]-ax,r.y[0]-ay)>(demo?3:32)*seg){
            r={id:i,x:new Float32Array(10),y:new Float32Array(10),
               vx:new Float32Array(10),vy:new Float32Array(10),angle:face+Math.PI,phase:0};
            for(let j=0;j<10;j++){
                r.x[j]=ax-j*seg*Math.cos(face);r.y[j]=ay-j*seg*Math.sin(face);
            }
            ropes.set(key,r);
        }
        r.at=now;
        const {x,y,vx,vy}=r;
        x[0]=ax;y[0]=ay;
        const mb=6.94;
        // NTL's default per-draw motion with float storage, quantized angles
        // for short links, and a hard cap on link extension.
        if(!demo||!reduced.matches){
            r.phase+=1/23;
            for(let j=1;j<10;j++){
                if(demo){
                    vx[j]-=.3*scale;
                    vy[j]+=.14*scale*Math.cos(r.phase-7*j/9);
                }
                let dx=x[j]-x[j-1],dy=y[j]-y[j-1];
                const fits=n=>dx>=-n&&dy>=-n&&dx<n&&dy<n;
                const q=fits(4)?32:fits(8)?16:fits(16)?8:fits(127)?1:0;
                const a=!dx&&!dy?face:Math.fround(q?Math.atan2(Math.floor(dy*q),Math.floor(dx*q)):Math.atan2(dy,dx));
                vx[j]+=.005*mb*(.2*mb*scale*Math.cos(a)-dx);
                vy[j]+=.005*mb*(.2*mb*scale*Math.sin(a)-dy);
                x[j]+=mb/17*vx[j];y[j]+=mb/17*vy[j];
                vx[j]*=.05*mb;vy[j]*=.05*mb;
                dx=x[j]-x[j-1];dy=y[j]-y[j-1];
                const len=Math.hypot(dx,dy);
                if(len>seg){x[j]=x[j-1]+seg*dx/len;y[j]=y[j-1]+seg*dy/len;}
            }
            const da=Math.atan2(y[9]-y[8],x[9]-x[8])-r.angle;
            r.angle+=.15*Math.atan2(Math.sin(da),Math.cos(da));
        }
        for(let pass=0;pass<4;pass++){
            const width=(5-pass)*.5*scale;
            for(let j=9;j>(pass?2:1);j--){
                const dx=(x[j]-x[j-1])*.5,dy=(y[j]-y[j-1])*.5;
                add(x[j]-dx,y[j]-dy,Math.hypot(dx,dy)+width+1,accents[i][pass?1:0],22,[dx,dy,width],opacity*(pass?.5:1));
            }
        }
        const [,w,h,bx,by]=TAG_SPECS[i],s=.285*scale;
        const original=art.tags&&(i>=60||art.allTags);
        const a=r.angle,u=original?(bx+w/2)*s:9*scale,v=original?(by+h/2)*s:0;
        sprite(add,32+i,x[9]+u*Math.cos(a)-v*Math.sin(a),y[9]+u*Math.sin(a)+v*Math.cos(a),
            original?w*s:30*scale,original?h*s:30*scale,a,opacity);
    }
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    function draw(batch,add,s,face,alpha,demo,member){
        const id=member&&member.cosmetic!==255?member.cosmetic:s.cosmetic;
        const i=specs.get(member&&member.tagId!==-1?member.tagId:s.tagId);
        if(!hats[id]&&i===undefined)return;
        bindAtlas(batch);
        const head=s.visualHead;
        if(hats[id]){
            const [,,,,,width,shift]=hats[id],r=s.radius;
            const w=width*r,h=w*hats[id][4]/hats[id][3];
            sprite(add,id,head.x+Math.cos(face)*shift*r,head.y+Math.sin(face)*shift*r,w,h,face-Math.PI/2,alpha);
        }
        if(i!==undefined)tether(s.previewKey||s,i,head,face,s.sc,demo,add,alpha);
    }
    // The buttons are stationary targets. Only their leader ends move.
    const quick=[...document.querySelectorAll('[data-quick]')];
    const pins=el('skin-leaders'),pinContext=pins.getContext('2d');
    function leaders(shape,w,h,ratio){
        if(!pinContext||!quick.length)return;
        const c=pinContext;
        if(pins.width!==Math.round(w*ratio)||pins.height!==Math.round(h*ratio)){
            pins.width=Math.round(w*ratio);pins.height=Math.round(h*ratio);
        }
        c.setTransform(ratio,0,0,ratio,0,0);c.clearRect(0,0,w,h);
        c.lineJoin=c.lineCap='round';
        const compact=h<110;
        const {points,radius}=shape;
        const leads=[
            [points[Math.round(points.length*.75)],.19,false,-.35],
            [points[0],.77,false,-.24],
            [points[4],.64,true,.38]
        ];
        for(const [p,anchor,below,side] of leads){
            const px=p.x,py=p.y+radius*side;
            const start=anchor*w,y=below?h-14:14;
            c.beginPath();c.moveTo(start,y);
            c.lineTo(start+(px-start)*.5,y);c.lineTo(px,py);
            c.strokeStyle='#0a0e18';c.lineWidth=compact?3:4;c.stroke();
            c.strokeStyle='#6daaff';c.lineWidth=1.45;c.stroke();
            c.beginPath();c.arc(px,py,compact?3:4,0,Math.PI*2);
            c.fillStyle='white';c.fill();c.lineWidth=2;c.strokeStyle='#0c1325';c.stroke();
        }
    }

    function newButton(label){
        const b=document.createElement('button');
        b.type='button';b.title=label;b.setAttribute('aria-label',label);
        return b;
    }
    function paintTile(b){
        const i=Number(b.dataset.cell),c=b.querySelector('canvas').getContext('2d');
        c.clearRect(0,0,80,80);c.save();c.translate(40,40);
        let w,h;
        if(i<32){w=hats[i][3];h=hats[i][4];}
        else{
            const n=i-32;c.rotate(Math.PI);
            [w,h]=art.tags&&(n>=60||art.allTags)?TAG_SPECS[n].slice(1,3):[1,1];
        }
        const f=(i<32?70:78)/Math.max(w,h);
        c.drawImage(makeAtlas(),...crop(i),-f*w/2,-f*h/2,w*f,h*f);
        c.restore();
    }
    function redrawTiles(){
        document.querySelectorAll('.look-grid [data-cell]').forEach(paintTile);
    }
    let tipTimer,pinned=false,tipScroll=0;
    const tip=el('look-tip');
    function hideTip(){
        clearTimeout(tipTimer);tip.hidden=true;pinned=false;
    }
    function showTip(b,pin=false){
        if(pinned&&!pin)return;
        clearTimeout(tipTimer);
        pinned=pin;tipScroll=el('look-scroll').scrollTop;
        const rect=b.getBoundingClientRect();
        tip.hidden=false;
        const x=Math.max(8,Math.min(innerWidth-tip.offsetWidth-8,rect.left+rect.width/2-tip.offsetWidth/2));
        const y=rect.top>tip.offsetHeight+15?rect.top-tip.offsetHeight-7:rect.bottom+6;
        tip.style.left=x+'px';tip.style.top=y+'px';
    }
    function makeGrid(kind){
        const grid=el(kind+'-grid'),tags=kind==='tags';
        if(grid.childElementCount)return;
        const count=tags?specs.size:32;
        for(let k=0;k<count;k++){
            const id=tags?TAG_SPECS[k][0]:(3-Math.floor(k/8))*8+k%8;
            const b=newButton(tags?'NTL tag '+id:hats[id][0]);
            b.dataset.id=id;b.dataset.cell=tags?k+32:id;
            const cv=canvas(80);
            b.append(cv);
            if(tags){
                const number=document.createElement('small');
                number.textContent=id;b.append(number);
            }
            paintTile(b);
            b.onclick=()=>{
                hideTip();
                if(tags)tagId=tagId===id?-1:id;
                else cosmetic=cosmetic===id?255:id;
                save();
            };
            grid.append(b);
        }
        // Exactly 30 rows in Tags. Cosmetics reserve a separate 3 x 5 group.
        const locked=document.createElement('div');
        locked.className='locked-group';locked.setAttribute('role','group');
        locked.setAttribute('aria-label','Full Wyrm extras');
        for(let j=0;j<(tags?240-count:15);j++){
            const b=newButton('Full Wyrm only');
            b.removeAttribute('title');
            b.onmouseenter=()=>showTip(b);
            b.onfocus=()=>showTip(b);
            b.onmouseleave=()=>{if(!pinned)tipTimer=setTimeout(hideTip,350);};
            b.onclick=()=>showTip(b,true);
            locked.append(b);
        }
        grid.append(locked);
    }
    function refreshChoice(){
        if(tab==='skin')return;
        const tags=tab==='tags',value=tags?tagId:cosmetic,none=tags?value<0:value===255;
        el('look-choice').textContent=none?(tags?'No tag':'No cosmetic'):(tags?'NTL tag '+value:hats[value][0]);
        el('look-clear').disabled=none;
        el(tab+'-grid').querySelectorAll('[data-id]').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.id===value)));
    }
    function selectTab(next){
        tab=next;hideTip();
        const skin=tab==='skin';
        el('skin-studio').dataset.tab=tab;
        document.querySelectorAll('[data-tab]').forEach(b=>{
            if(b.tagName==='BUTTON')b.setAttribute('aria-pressed',String(b.dataset.tab===tab));
        });
        el('studio-palette').hidden=!skin;
        document.querySelector('.studio-controls').hidden=!skin;
        el('wardrobe-panel').hidden=skin;
        el('tag-source').hidden=tab!=='tags';
        el('tags-grid').hidden=tab!=='tags';
        el('cosmetics-grid').hidden=tab!=='cosmetics';
        el('studio-snake').setAttribute('aria-label',skin?'Skin pattern from head to tail':'Live snake preview');
        if(skin)return;
        makeGrid(tab);refreshChoice();el('look-scroll').scrollTop=0;
        requestAnimationFrame(()=>{
            if(tab===next&&el('skin-studio').open){
                const active=el(tab+'-grid').querySelector('[aria-pressed="true"]');
                if(active)active.scrollIntoView({block:'nearest'});
            }
        });
    }

    const markerIds=[1000,999,998,997,996,...Array.from({length:742},(_,i)=>i)];
    const markerIndex=id=>id>=996?742+id-996:id;
    const iconCrop=i=>[i%30*28,Math.floor(i/30)*28,28,28];
    function icons(){
        if(art.icons)return art.icons;
        if(iconSheet)return iconSheet;
        iconSheet=canvas(840,700);
        const c=iconSheet.getContext('2d');
        MARKER_PALETTE.forEach(([a,b],i)=>{
            const [x,y]=iconCrop(i);
            c.save();c.translate(x+14,y+14);
            c.strokeStyle='#081223';c.lineWidth=2.8;c.lineJoin='round';
            c.fillStyle=a;c.beginPath();
            const shape=i>=742?[1,4,3,2,0][i-742]:i%6;
            if(shape===0)c.arc(0,0,10,0,Math.PI*2);
            else if(shape===1)c.roundRect(-9,-9,18,18,4);
            else if(shape===2){
                c.moveTo(0,10);c.bezierCurveTo(-25,-6,-7,-15,0,-6);
                c.bezierCurveTo(7,-15,25,-6,0,10);
            }else if(shape===4){
                c.moveTo(-10,-10);c.lineTo(10,10);c.moveTo(-10,10);c.lineTo(10,-10);
                c.stroke();c.strokeStyle=a;c.lineWidth=3;c.stroke();c.restore();return;
            }else{
                const n=shape===3?4:10;
                for(let p=0;p<n;p++){
                    const ang=p*2*Math.PI/n;
                    const r=n===10&&p%2?6:12;
                    c.lineTo(Math.sin(ang)*r,-Math.cos(ang)*r);
                }
            }
            c.closePath();c.fill();c.stroke();
            if(i<=742||i===745){
                c.beginPath();c.arc(0,0,4.5,0,Math.PI*2);c.fillStyle=b;c.fill();
            }
            c.restore();
        });
        return iconSheet;
    }
    function drawMarker(ctx,id,x,y,size){
        const slot=markerIndex(markerID(id));
        ctx.drawImage(icons(),...iconCrop(slot),x-size/2,y-size/2,size,size);
    }
    function refreshMap(){
        const id=Settings.markerId;
        el('map-show-team').checked=Settings.showTeamMarkers;
        el('map-show-self').checked=Settings.showSelfMarker;
        el('marker-name').textContent='Your icon · '+id;
        const c=el('marker-sample').getContext('2d');
        c.clearRect(0,0,112,112);drawMarker(c,id,56,56,66);
        el('marker-grid').querySelectorAll('[aria-pressed="true"]').forEach(b=>b.setAttribute('aria-pressed','false'));
        el('map-id-'+id)?.setAttribute('aria-pressed','true');
    }
    function markerGrid(){
        const grid=el('marker-grid');
        grid.replaceChildren();
        const fragment=document.createDocumentFragment();
        const url='url('+icons().toDataURL()+')';
        grid.style.setProperty('--sheet',url);
        for(const id of markerIds){
            const b=newButton('Map icon '+id);
            b.id='map-id-'+id;b.dataset.marker=id;
            const [x,y]=iconCrop(markerIndex(id));
            const icon=document.createElement('i');
            icon.style.backgroundPosition=-x+'px '+(-y)+'px';
            b.setAttribute('aria-pressed',String(Settings.markerId===id));
            b.append(icon,String(id));fragment.append(b);
        }
        grid.append(fragment);
    }
    function jump(){
        el('marker-search').value='';
        filterMarkers();
        el('map-id-'+Settings.markerId)?.scrollIntoView({block:'nearest'});
    }
    function filterMarkers(){
        const s=el('marker-search').value.trim();
        let count=0;
        for(const b of el('marker-grid').children){
            b.hidden=!b.dataset.marker.startsWith(s);
            if(!b.hidden)count++;
        }
        el('marker-grid').classList.toggle('no-matches',!count);
        el('marker-grid').scrollTop=0;
    }
    // Only extracted images are retained. Read fixed image fields as data,
    // never import, inject or evaluate selected JavaScript files.
    function catalog(){
        return new Promise((resolve,reject)=>{
            const req=indexedDB.open('bezel-local-art',1);
            req.onupgradeneeded=()=>req.result.createObjectStore('packs');
            req.onsuccess=()=>resolve(req.result);
            req.onerror=()=>reject(req.error);
        });
    }
    async function storage(value){
        const db=await catalog();
        try{
            return await new Promise((resolve,reject)=>{
                const tx=db.transaction('packs',value===undefined?'readonly':'readwrite');
                const store=tx.objectStore('packs');
                const request=value===undefined?store.get(1):value?store.put(value,1):store.delete(1);
                tx.oncomplete=()=>resolve(request.result);
                tx.onabort=()=>reject(tx.error);
            });
        }finally{db.close();}
    }
    const png=c=>new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(Error('Image unavailable')),'image/png'));
    async function readImage(blob,w,h){
        const image=await createImageBitmap(blob);
        if(image.width!==w||image.height!==h){image.close();throw Error('Wrong sheet size');}
        return image;
    }
    async function embedded(url,type){
        const prefix='data:image/'+type+';base64,';
        if(typeof url!=='string'||!url.startsWith(prefix)||url.length>95000)throw Error('Invalid image');
        const bytes=Uint8Array.from(atob(url.slice(prefix.length)),ch=>ch.charCodeAt(0));
        const img=await createImageBitmap(new Blob([bytes],{type:'image/'+type}));
        if(img.width>1024||img.height>1024) {img.close();throw Error('Large image');}
        return img;
    }
    async function drawEmbedded(data,type,ctx,position){
        // Bound concurrent image decodes and close each bitmap after use.
        const batchSize=10;
        for(let start=0;start<data.length;start+=batchSize){
            await Promise.all(data.slice(start,start+batchSize).map(async(url,index)=>{
                const img=await embedded(url,type);
                try{ctx.drawImage(img,...position(start+index));}finally{img.close();}
            }));
        }
    }
    async function readPack(file,out){
        if(file.size>12*1024*1024)throw Error('File too large');
        const name=file.name.toLowerCase();
        if(name==='wyrm_tags.png'){
            const img=await readImage(file,2048,2048),c=canvas(cell*16,cell*11),ctx=c.getContext('2d');
            TAG_SPECS.forEach((spec,i)=>ctx.drawImage(img,...spec.slice(7),...crop(i)));
            img.close();out.tags=c;out.allTags=true;
        }else if(name==='fstags.js'){
            if(out.allTags)return;
            const text=(await file.text()).trim();
            const match=/^window\.fstags\s*=\s*JSON\.parse\('(\[.*\])'\);?$/s.exec(text);
            if(!match)throw Error('Unexpected file');
            const tags=JSON.parse(match[1]);
            if(!Array.isArray(tags)||tags.length!==104)throw Error('Different tag version');
            const c=canvas(cell*16,cell*11),ctx=c.getContext('2d');
            await drawEmbedded(tags.map(t=>t.fst_src),'webp',ctx,j=>crop(60+j));
            out.tags=c;out.allTags=false;
        }else if(name==='main-mt.js'){
            const text=await file.text(),pos=text.indexOf('D9=742,(s9=[');
            if(pos<0)throw Error('Different marker version');
            const start=text.indexOf('[',pos),end=text.indexOf(']',start);
            const data=JSON.parse(text.slice(start,end+1));
            if(!Array.isArray(data)||data.length!==742)throw Error('Different icon set');
            const tail=text.slice(end,end+15000);
            for(const key of ['s9[996]','s9[997]','s9[998]','s9[999]','[1e3]']){
                const k=tail.indexOf(key+'="');
                if(k<0)throw Error('Missing marker');
                const i=k+key.length+2;
                data.push(tail.slice(i,tail.indexOf('"',i)));
            }
            const c=canvas(840,700),ctx=c.getContext('2d');
            ctx.imageSmoothingEnabled=false;
            await drawEmbedded(data,'png',ctx,iconCrop);
            out.icons=c;
        }else throw Error('Unknown file');
    }
    function setArt(next){
        art=next;atlas=null;version++;
        el('tag-source-note').textContent=art.tags?(art.allTags?'164 local NTL tags':'104 local NTL tags'):'Original previews · NTL IDs';
        el('marker-source-note').textContent=art.icons?'747 local NTL icons':'Original previews · NTL IDs';
        el('art-delete').disabled=!art.icons&&!art.tags;
        redrawTiles();refreshMap();
        if(el('marker-grid').childElementCount){markerGrid();filterMarkers();}
    }
    let revision=0;
    async function restore(){
        const at=revision;
        try{
            const data=await storage();
            if(!data)return;
            const next={allTags:!!data.allTags};
            if(data.tags)next.tags=await readImage(data.tags,16*cell,11*cell);
            if(data.icons)next.icons=await readImage(data.icons,840,700);
            if(at===revision)setArt(next);
        }catch{/* Storage may be disabled. Original previews always work. */}
    }
    async function importFiles(input){
        if(!input.files?.length)return;
        const status=el('art-status'),out={...art};
        revision++;input.disabled=true;el('art-delete').disabled=true;
        status.textContent='Reading local artwork…';
        try{
            if(input.files.length>3)throw Error('Too many files');
            for(const file of input.files)await readPack(file,out);
            const data={allTags:!!out.allTags};
            for(const key of ['tags','icons']){
                if(!out[key])continue;
                const copy=canvas(out[key].width,out[key].height);
                copy.getContext('2d').drawImage(out[key],0,0);
                data[key]=await png(copy);
            }
            setArt(out);
            try{await storage(data);status.textContent='Artwork saved in this browser.';}
            catch{status.textContent='Artwork active for this visit. Browser storage is unavailable.';}
        }catch{
            status.textContent='Could not read that pack. Choose an unmodified file listed above. This version supports NTL 9.79 and the 2048 px Wyrm sheet.';
        }finally{input.value='';input.disabled=false;el('art-delete').disabled=!art.icons&&!art.tags;}
    }
    function bind(){
        restore();
        tip.onmouseenter=()=>clearTimeout(tipTimer);
        tip.onmouseleave=()=>{if(!pinned)hideTip();};
        tip.querySelector('button').onclick=hideTip;
        el('look-scroll').onscroll=e=>{if(e.target.scrollTop!==tipScroll)hideTip();};
        el('skin-studio').addEventListener('pointerdown',e=>{
            if(!tip.contains(e.target)&&!e.target.closest('.locked-group'))hideTip();
        });
        el('look-clear').onclick=()=>{if(tab==='tags')tagId=-1;else cosmetic=255;save();};
        el('marker-picker').ontoggle=()=>{
            if(!el('marker-picker').open)return;
            if(!el('marker-grid').childElementCount)markerGrid();
            if(el('marker-search').value)filterMarkers();else jump();
        };
        el('marker-search').oninput=filterMarkers;
        el('marker-current').onclick=jump;
        el('marker-default').onclick=()=>{Settings.markerId=1000;saveSettings();refreshMap();jump();};
        el('marker-grid').onclick=e=>{
            const b=e.target.closest('button[data-marker]');if(!b)return;
            Settings.markerId=markerID(b.dataset.marker);saveSettings();refreshMap();
        };
        for(const [id,k] of [['map-show-team','showTeamMarkers'],['map-show-self','showSelfMarker']]){
            el(id).onchange=e=>{Settings[k]=e.target.checked;saveSettings();};
        }
        for(const b of document.querySelectorAll('[data-art-import]'))b.onclick=()=>{
            hideTip();el('art-status').textContent='';
            el('art-delete').disabled=!art.icons&&!art.tags;
            el('art-import').showModal();
        };
        el('art-files').onchange=e=>importFiles(e.target);
        el('art-done').onclick=()=>el('art-import').close();
        el('art-delete').onclick=async()=>{
            revision++;
            try{await storage(null);setArt({});el('art-status').textContent='Original previews restored.';}
            catch{setArt({});el('art-status').textContent='Previews restored for this visit. Storage could not be cleared.';}
        };
        window.addEventListener('storage',e=>{if(e.key===key||e.key===null){load();refreshChoice();}});
    }
    return {bind,selectTab,leaders,hideTip,draw,encodeTag,decodeTag,markerID,validTag,validCosmetic,refreshMap,drawMarker,
        get cosmetic(){return cosmetic;},get tagId(){return tagId;},get tab(){return tab;}};
})();
