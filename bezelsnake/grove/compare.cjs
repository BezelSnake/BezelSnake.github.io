const fs=require("node:fs"),crypto=require('node:crypto'),assert=require('node:assert/strict');
const path=require("node:path"),vm=require("node:vm");
const {roomImports,deliver,check}=vm.runInNewContext(
    fs.readFileSync(path.join(__dirname,"room.js"),"utf8")+"\n;({roomImports,deliver,check})",
    {self:{},DataView,TextDecoder,Uint8Array,performance,console}
);
function start(filename){
    let api, counter=0;
    const module=new WebAssembly.Module(fs.readFileSync(filename));
    api=new WebAssembly.Instance(module,roomImports(()=>api.memory,dst=>{
        for(let i=0;i<dst.length;i++) dst[i]=++counter&255;
    })).exports;
    check(api,api.open_room(0));
    return api;
}
function pair(){
    return [start("reference.wasm"),start(path.join(__dirname,"grove.wasm"))];
}
if(fs.existsSync("dome-test.wasm")){
    const dome=start("dome-test.wasm");
    const counts={1000:0,2000:0,3000:0,4000:0};
    for(let life=0;life<10000;life++){
        assert.equal(dome.starting_score(0,life),6200);
        for(let seat=1;seat<10;seat++){
            const score=dome.starting_score(seat,life);
            assert.ok(Object.hasOwn(counts,score));
            counts[score]++;
        }
    }
    for(const [score,n] of Object.entries(counts)){
        assert.ok(Math.abs(n/90000-([1000,4000].includes(+score)?0.125:0.375))<0.01);
    }
    check(dome,dome.open_room(3));
    for(let i=0;i<6000;i++)check(dome,dome.step());
    assert.equal(dome.bot_count(),10);
    console.log({dome:counts});
}
for(const established of [false,true]){
    const all=pair(),hash=crypto.createHash('sha256');
    let packets=0,bytes=0,nonempty=0,arrival=established?30000:0;
    let visitBytes=0;
    for(let i=0;i<(established?32500:5100);i++){
        if(established && i===31000){
            assert.ok(visitBytes>1000);
            for(const api of all)check(api,api.leave_player());
            arrival=31200;
            visitBytes=0;
        }
        const [ref,candidate]=all.map(api=>{
            if(i===arrival && arrival){
                const login=new Uint8Array(32);
                login[0]=115; login[1]=30; login[25]=4;
                login.set(Buffer.from('Test'),26);login[31]=255;
                deliver(api,login,i*.007+.004);
            }
            if(arrival && i>arrival){
                if(i%37===3)deliver(api,Uint8Array.of(251),i*.007+.004);
                if(i%13===0)deliver(api,Uint8Array.of((i/13*7)%251),i*.007+.004);
                if(i%153===0)deliver(api,Uint8Array.of(i%306?253:254),i*.007+.004);
            }
            check(api,api.step());
            return Buffer.from(api.memory.buffer,api.data(),api.data_len());
        });
        if(!arrival && all[0].bot_count()===20)arrival=i+1;
        assert.equal(ref.compare(candidate),0,'tick '+i);
        if(i<arrival)assert.equal(candidate.length,0,'unclaimed player frame');
        if(candidate.length)nonempty++;
        visitBytes+=candidate.length;
        for(let j=0;j<candidate.length;){j+=4+candidate.readUInt32LE(j);packets++;}
        bytes+=candidate.length;hash.update(candidate);
    }
    assert.ok(arrival && bytes>10000 && packets>100 && visitBytes>1000);
    console.log({established,arrival,nonempty,packets,bytes,digest:hash.digest("hex")});
}
