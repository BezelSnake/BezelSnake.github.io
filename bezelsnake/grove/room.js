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

// A 7 ms tick adds 0â€“7 ms of phase delay. Two 3.75 ms legs give a
// nominal round-trip of 7.5â€“14.5 ms (8â€“14 ms rounded on the HUD).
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
async function open(size){
    const res=await fetch('./grove.wasm?v=1213a');
    if(!res.ok)throw Error('Grove could not load. Open the game once while connected.');
    api=(await WebAssembly.instantiate(await res.arrayBuffer(),roomImports(()=>api.memory))).instance.exports;
    check(api,api.open_room(size));
    // Run the real staggered admissions before login, just as when joining
    // an established room. No manual bot creation or teleporting.
    const target=[20,30,40,10][size];
    let reportAt=performance.now()+250;
    while(api.bot_count()<target && tick*STEP<(target/2+2)*1000){
        check(api,api.step());
        tick++;
        if(tick%32===0 && performance.now()>=reportAt){
            postMessage({warming:api.bot_count(),target});
            reportAt=performance.now()+250;
        }
    }
    postMessage({ready:true,bots:api.bot_count()});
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
    if('hidden' in data){
        if(data.hidden && pausedAt===null){
            pausedAt=performance.now();
            clearTimeout(timer);
        }else if(!data.hidden && pausedAt!==null){
            if(epoch!==undefined)epoch+=performance.now()-pausedAt;
            pausedAt=null;
            if(epoch!==undefined)pump();
        }
        return;
    }
    const at=data.at-performance.timeOrigin;
    inputs.push({bytes:data.bytes,at:at+LEG});
    if(epoch===undefined){
        epoch=(pausedAt??at)-tick*STEP;
        pump();
    }
};
