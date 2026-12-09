// The title has its own canvases. The skin preview is rendered by HomeSkin.
(() => {
    const home=document.getElementById('screen-home');
    const pair=[...home.querySelectorAll('.title-dance canvas')];
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    let visible=false, frame=0;
    function paint(canvas,time,side){
        const size=Math.round(canvas.clientWidth*Math.min(devicePixelRatio||1,2));
        if(!size)return;
        if(canvas.width!==size || canvas.height!==size)canvas.width=canvas.height=size;
        const ctx=canvas.getContext('2d');
        ctx.setTransform(size/100,0,0,size/100,0,0);
        ctx.clearRect(0,0,100,100);
        if(side){ctx.translate(100,0);ctx.scale(-1,1)}
        const beat=time*.0028+side*.7, hue=side?162:31;
        // A travelling bend folds the tail back while the head rocks inward.
        for(let i=0;i<=46;i++){
            const u=i/46, sway=Math.sin(beat+u*4);
            const x=45+23*Math.sin(2*Math.PI*u+.1)+30*u**4+sway*(4+4*u);
            const y=13+65*u-6*Math.cos(2*Math.PI*u)+3*Math.cos(beat+5*u), r=1.6+10.5*Math.sin(u*Math.PI*.54);
            const g=ctx.createRadialGradient(x-r*.25,y-r*.4,r*.08,x,y,r);
            g.addColorStop(0,'hsl('+hue+' 85% 77%)');
            g.addColorStop(.65,'hsl('+hue+' 79% '+(58+2*Math.cos(i*.65))+'%)');
            g.addColorStop(1,'hsl('+hue+' 77% 42%)');
            ctx.fillStyle=g;ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fill();
            if(i===46){
                for(const [dx,dy] of [[2,-6],[8,-2]]){
                    ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(x+dx,y+dy,4.5,0,2*Math.PI);ctx.fill();
                    ctx.fillStyle='#242122';ctx.beginPath();ctx.arc(x+dx+1.4,y+dy,2.65,0,2*Math.PI);ctx.fill();
                }
            }
        }
    }
    function draw(time){
        frame=0;
        if(!visible||document.hidden)return;
        pair.forEach((canvas,i)=>paint(canvas,reduced.matches?0:time,i));
        if(!reduced.matches)frame=requestAnimationFrame(draw);
    }
    function restart(){cancelAnimationFrame(frame);draw(performance.now())}
    new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;restart()}).observe(pair[0]);
    new ResizeObserver(restart).observe(pair[0]);
    document.addEventListener('visibilitychange',restart);
    reduced.addEventListener('change',restart);
})();

const ArenaMenu=(()=>{
    const input=document.getElementById('input-server'), panel=document.getElementById('arena-picker');
    const list=document.getElementById('arena-options'), note=document.getElementById('arena-picker-note');
    const api='https://api.bezelsnake.io', cacheKey='bezel-arena-directory-v1';
    const assetRoot=document.currentScript.src;
    let rows=[],matches=[],active=null,query='',loading=null,refreshed=0,stamp=0,routeMs=null;
    let mayComplete=false,selectedAddress='';
    const id=s=>String(s.id).padStart(4,'0');
    function accept(data){
        if(!Number.isFinite(data?.updated)||data.updated<stamp||!Array.isArray(data.rows)||data.rows.length>4096)return false;
        const valid=data.rows.filter(r=>r && Number.isInteger(r.id) && r.id>0 &&
            typeof r.v4==='string' && typeof r.v6==='string' && (r.v4||r.v6) &&
            (r.ms===null || (Number.isFinite(r.ms)&&r.ms>=0)));
        if(!valid.length)return false;
        rows=valid;stamp=data.updated;
        return true;
    }
    try{accept(JSON.parse(localStorage.getItem(cacheKey)))}catch{}
    async function download(url){
        const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),4500);
        try{
            const res=await fetch(url,{signal:controller.signal,cache:'no-store',credentials:'omit'});
            if(!res.ok)throw Error('Directory unavailable');
            return await res.json();
        }finally{clearTimeout(timer)}
    }
    async function measureRelay(){
        // Take a warm HTTP round trip so DNS and TLS setup do not dominate.
        const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),4000);
        try{
            let best=Infinity;
            for(let i=0;i<3;i++){
                const start=performance.now();
                const r=await fetch(api+'/bezel-route-time',{cache:'no-store',credentials:'omit',signal:controller.signal});
                if(r.status!==204)return;
                if(i)best=Math.min(best,performance.now()-start);
            }
            routeMs=Math.round(best);
        }catch{}finally{clearTimeout(timer)}
    }
    async function refresh(){
        if(loading)return loading;
        if(Date.now()-refreshed<60000)return;
        refreshed=Date.now();
        const initial=rows.length?null:download(new URL('arenas.json',assetRoot)).then(data=>{
            if(accept(data)&&!panel.hidden)render(mayComplete);
        }).catch(()=>{});
        loading=(async()=>{
            try{
                const data=await download(api+'/bezel-arenas.json');
                if(!accept(data))throw Error('Empty directory');
                try{localStorage.setItem(cacheKey,JSON.stringify(data))}catch{}
            }catch{
                await initial;
            }finally{
                loading=null;
                if(!panel.hidden)render(mayComplete);
            }
        })();
        return loading;
    }
    function position(){
        if(panel.hidden)return;
        const box=input.getBoundingClientRect(),vv=window.visualViewport;
        const left=vv?.offsetLeft??0,top=vv?.offsetTop??0;
        const height=vv?.height??innerHeight, width=vv?.width??innerWidth;
        const w=Math.min(545,width-16), below=top+height-box.bottom-10,above=box.top-top-10;
        const upwards=below<140 && above>below;
        panel.style.width=w+'px';
        panel.style.left=Math.min(left+width-w-8,Math.max(left+8,box.left+(box.width-w)/2))+'px';
        list.style.maxHeight=Math.max(38,Math.min(245,(upwards?above:below)-note.offsetHeight-6))+'px';
        panel.style.top=(upwards?box.top-panel.offsetHeight-3:box.bottom+3)+'px';
    }
    function close(){
        panel.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');
        active=null;
    }
    function select(row,address){
        input.value=query=id(row);
        selectedAddress=address||row.v4||row.v6;
        mayComplete=false;input.focus({preventScroll:true});close();
    }
    function highlight(key){
        active=key;
        for(const el of list.children)el.setAttribute('aria-selected',String(el.dataset.id===active));
        if(key)input.setAttribute('aria-activedescendant','arena-row-'+key);
        else input.removeAttribute('aria-activedescendant');
    }
    function render(complete){
        const q=query.trim().toLowerCase();
        matches=rows.filter(r=>!q || id(r).startsWith(q) || (!/^\d{1,4}$/.test(q) &&
            (r.v4.toLowerCase().startsWith(q)||r.v6.toLowerCase().startsWith(q))));
        matches.sort((a,b)=>(a.ms??Infinity)-(b.ms??Infinity)||a.id-b.id);
        if(complete && /^\d{1,3}$/.test(q) && matches.length===1 && input.value===query &&
           input.selectionStart===input.value.length){
            input.value=id(matches[0]);input.setSelectionRange(q.length,input.value.length);
        }
        const fragment=document.createDocumentFragment();
        for(const r of matches){
            const row=document.createElement('div'), key=id(r);
            row.className='arena-result';row.id='arena-row-'+key;row.dataset.id=key;row.setAttribute('role','option');
            const ping=r.ms===null||r.ms===undefined?'—':(r.ms+(routeMs??0))+' ms';
            for(const [v,cls] of [[key,'arena-id'],[r.v4||'—','arena-v4'],[r.v6||'','arena-v6'],[ping,'arena-ping']]){
                const span=document.createElement('span');span.className=cls;span.textContent=v;row.append(span);
            }
            fragment.append(row);
        }
        list.replaceChildren(fragment);
        highlight(matches.some(r=>id(r)===active)?active:null);
        const cached=stamp && Date.now()-stamp>30*60000;
        note.textContent=!matches.length ? (loading?'Loading arenas…':rows.length?'No matches. You can also enter an IP and port.':'Directory unavailable. Enter an IP and port.') :
            (cached?'Saved directory · ':'')+(routeMs===null?'Relay-to-arena ping':'Estimated ping via relay')+' · fastest first';
        position();
    }
    function open(){
        const measured=Date.now()-refreshed>=60000;
        panel.hidden=false;input.setAttribute('aria-expanded','true');
        refresh();render(false);
        if(measured)measureRelay().then(()=>{if(!panel.hidden)render(false)});
    }
    input.addEventListener('focus',()=>{query=input.value;mayComplete=false;open()});
    input.addEventListener('click',()=>{if(panel.hidden){query=input.value;open()}});
    input.addEventListener('input',e=>{
        query=input.value;active=null;selectedAddress='';
        mayComplete=!e.isComposing && !e.inputType?.startsWith('delete');
        if(panel.hidden)open();
        render(mayComplete);list.scrollTop=0;
    });
    input.addEventListener('keydown',e=>{
        if(e.isComposing)return;
        if(e.key==='Escape'&&!panel.hidden){e.preventDefault();e.stopPropagation();close();return}
        if(e.key==='Tab'){close();return}
        if(e.key==='Enter'&&!panel.hidden && active){e.preventDefault();select(matches.find(r=>id(r)===active));return}
        if(!['ArrowDown','ArrowUp'].includes(e.key))return;
        e.preventDefault();if(panel.hidden)open();
        if(!matches.length)return;
        const index=matches.findIndex(r=>id(r)===active), dir=e.key==='ArrowDown'?1:-1;
        const next=index<0?(dir>0?0:matches.length-1):Math.max(0,Math.min(matches.length-1,index+dir));
        highlight(id(matches[next]));
        const row=list.children[next];
        if(row.offsetTop<list.scrollTop)list.scrollTop=row.offsetTop;
        else if(row.offsetTop+row.offsetHeight>list.scrollTop+list.clientHeight)list.scrollTop=row.offsetTop+row.offsetHeight-list.clientHeight;
    });
    list.addEventListener('mousedown',e=>e.preventDefault());
    list.addEventListener('click',e=>{
        const item=e.target.closest('[data-id]');
        if(!item)return;
        const row=matches.find(r=>id(r)===item.dataset.id);
        select(row,e.target.classList.contains('arena-v6')?row.v6:row.v4);
    });
    document.addEventListener('pointerdown',e=>{if(e.target!==input&&!panel.contains(e.target))close()});
    document.addEventListener('focusin',e=>{if(e.target!==input&&!panel.contains(e.target))close()});
    window.addEventListener('resize',position);
    window.visualViewport?.addEventListener('resize',position);
    document.addEventListener('scroll',e=>{if(!panel.hidden&&!panel.contains(e.target))position()},true);
    function address(){
        const value=input.value.trim();
        if(!value)return input.dataset.previous||'51.91.19.175:444';
        if(!/^\d{1,5}$/.test(value))return value;
        const r=rows.find(r=>id(r)===value);
        if(!r)return null;
        return selectedAddress && (selectedAddress===r.v4 || selectedAddress===r.v6)
            ?selectedAddress:r.v4||r.v6;
    }
    return {address,close,
        prompt(){input.focus();query=input.value;open()}
    };
})();
