// Socket-free host for the same Grove room, running in a dedicated worker.
// WASI gets a monotonic clock, per-room randomness and a diagnostic sink.
// There are no filesystem, network or player account imports.
function roomImports(memory, random = dst => crypto.getRandomValues(dst)){
    const view=()=>new DataView(memory().buffer);
    return {wasi_snapshot_preview1:{
        random_get(ptr,len){
            for(let p=ptr;p<ptr+len;p+=65536)random(new Uint8Array(memory().buffer,p,Math.min(ptr+len-p,65536)));
            return 0;
        },
        environ_sizes_get(a,b){const d=view();d.setUint32(a,0,true);d.setUint32(b,0,true);return 0;},
        environ_get(){return 0;},
        clock_time_get(clock,precision,ptr){
            view().setBigUint64(ptr,BigInt(Math.round(performance.now()*1e6)),true);return 0;
        },
        sched_yield(){return 0;},
        fd_write(fd,iov,n,written){
            const d=view(),decoder=new TextDecoder();let count=0,message='';
            for(let i=0;i<n;i++){
                const p=d.getUint32(iov+8*i,true),len=d.getUint32(iov+8*i+4,true);
                message+=decoder.decode(new Uint8Array(d.buffer,p,len));count+=len;
            }
            d.setUint32(written,count,true);
            if(message.trim())console.warn('Grove',message.slice(0,500));
            return 0;
        },
        proc_exit(code){throw Error('Grove stopped ('+code+')');}
    }};
}
function check(api,result){
    if(result!==0)throw Error(new TextDecoder().decode(new Uint8Array(api.memory.buffer,api.error_text(),api.error_len())));
}
function deliver(api,bytes,time){
    const ptr=api.reserve_input(bytes.byteLength);
    new Uint8Array(api.memory.buffer,ptr,bytes.byteLength).set(bytes);
    check(api,api.input(time));
}

// A 7 ms tick adds 0–7 ms of phase delay. Two 3.75 ms legs give a
// nominal round-trip of 7.5–14.5 ms (8–14 ms rounded on the HUD).
const STEP=7, LEG=3.75;
// Budget one millisecond for running the simulation, encoding and handing
// frames back to the browser. Input timestamps stay on Grove's tick clock.
const DISPATCH=LEG-1;
let api, epoch, tick=0, pausedAt=null, timer;
const inputs=[];
function fail(error){
    clearTimeout(timer);
    postMessage({error:String(error.message || error)});
    self.close();
}
// Start the real room while its configuration dialog is open. A new Grove
// starts with a staggered influx of coiled snakes. Let the server itself play
// through that transient, including foraging, collisions, drops and respawns.
let target,goal,joining=false,ready=false,early=false,deadline=Infinity;
let reportAt=0,parkedAt=null;
async function open(size){
    const res=await fetch('./grove.wasm?v=1213c');
    if(!res.ok)throw Error('Grove could not load. Open the game once while connected.');
    api=(await WebAssembly.instantiate(await res.arrayBuffer(),roomImports(()=>api.memory))).instance.exports;
    check(api,api.open_room(size));
    target=[20,30,40,10][size];
    // Small is the live configuration. Larger worlds cost more per tick.
    // Battledome keeps its special starting roster visible at first entry.
    goal=[210,120,90,0][size]*1000;
    prepare();
}
function prepare(){
    clearTimeout(timer);
    if(!api || pausedAt!==null || ready)return;
    try{
        // Yield between batches so Join now, cancellation and hiding the
        // page take effect promptly. Never increase dt or skip a game tick.
        const until=performance.now()+24;
        for(;;){
            const admitted=api.bot_count()>=target;
            const now=performance.now();
            if(admitted && (tick*STEP>=goal || early || now>=deadline)){
                if(joining){
                    joining=false;
                    ready=true;
                    postMessage({ready:true,bots:api.bot_count(),tick});
                }
                return;
            }
            if(joining && now>=reportAt){
                postMessage({warming:api.bot_count(),target,seconds:Math.floor(tick*STEP/1000),goal:goal/1000});
                reportAt=now+250;
            }
            if(now>=until){
                timer=setTimeout(prepare,0);
                return;
            }
            check(api,api.step());
            tick++;
        }
    }catch(error){fail(error);}
}
function pump(){
    if(pausedAt!==null)return;
    try{
        const now=performance.now();
        // Do not fast-forward the entire arena across system sleep.
        if(now-epoch-tick*STEP>250)epoch=now-tick*STEP-STEP;
        // Schedule each tick once at the return deadline. The input cutoff is
        // still the original server tick, so commands arriving in the return
        // leg wait for the following tick. Avoid a second, often clamped timer.
        while(Math.floor((tick+1)*STEP+DISPATCH-(now-epoch))<=0){
            const until=(tick+1)*STEP;
            while(inputs.length && inputs[0].at-epoch<=until){
                const action=inputs.shift();
                deliver(api,action.bytes,Math.max(tick*STEP,action.at-epoch)/1000);
            }
            check(api,api.step());
            tick++;
            const n=api.data_len();
            if(n){
                const pos=api.data(), buffer=api.memory.buffer.slice(pos,pos+n);
                postMessage({buffer},[buffer]);
            }
        }
        timer=setTimeout(pump,Math.floor(epoch+(tick+1)*STEP+DISPATCH-performance.now()));
    }catch(error){fail(error);}
}
self.onmessage=({data})=>{
    if(data.size!==undefined){open(data.size).catch(fail);return;}
    if(data.leave){
        clearTimeout(timer);
        inputs.length=0;
        epoch=undefined;
        ready=joining=false;
        pausedAt=null;
        parkedAt=performance.now();
        try{
            check(api,api.leave_player());
            check(api,api.step());
            tick++;
        }catch(error){fail(error);}
        return;
    }
    if(data.join){
        joining=true;
        early=false;
        reportAt=0;
        const now=performance.now();
        pausedAt=data.hidden?now:null;
        // Park between visits without spending CPU on the home screen.
        // Catch up a short break on return, never a whole night of sleep.
        if(parkedAt!==null){
            goal=tick*STEP+Math.min(5000,now-parkedAt);
            parkedAt=null;
            deadline=now+300;
        }else deadline=now+15000;
        prepare();
        return;
    }
    if(data.early){
        if(joining){
            early=true;
            prepare();
        }
        return;
    }
    if('hidden' in data){
        if(data.hidden && pausedAt===null){
            pausedAt=performance.now();
            clearTimeout(timer);
        }else if(!data.hidden && pausedAt!==null){
            const gap=performance.now()-pausedAt;
            if(epoch!==undefined)epoch+=gap;
            deadline+=gap;
            pausedAt=null;
            if(epoch!==undefined)pump();
            else if(parkedAt===null)prepare();
        }
        return;
    }
    if(!ready || !data.bytes)return;
    const at=data.at-performance.timeOrigin;
    inputs.push({bytes:data.bytes,at:at+LEG});
    if(epoch===undefined){
        epoch=(pausedAt??at)-tick*STEP;
        pump();
    }
};
