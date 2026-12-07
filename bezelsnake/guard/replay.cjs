// Deterministic full turns using the same packed snapshots as the browser.
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {randomFillSync}=require('node:crypto');
const read=name=>fs.readFileSync(path.join(__dirname,name));
const moduleWasm=new WebAssembly.Module(read('guard.wasm'));
const ntl=new vm.Script(read('ntl-host.js')+'\n'+read('ntl-engine.js'));
const stepNtl=new vm.Script('decideNtl(packet)');

function session(mode,kiosk=2000) {
    const engine=new WebAssembly.Instance(moduleWasm,{wasi_snapshot_preview1:{
        random_get(ptr,len){randomFillSync(new Uint8Array(engine.memory.buffer,ptr,len));return 0}
    }}).exports;
    engine._initialize();engine.set_kiosk(kiosk);
    const packet=new Float32Array(engine.memory.buffer,engine.input(),engine.max_bytes()/4);
    const frame=vm.createContext({packet,time:0,aim:0});
    if(mode==='ntl') ntl.runInContext(frame);
    return (score,snakes,foods=[])=>{
        frame.time+=80;
        const rows=[1,20000,0,snakes[0].x,snakes[0].y,score,snakes.length,foods.length];
        for(const s of snakes){
            rows.push(s.x,s.y,0,0,s.angle,s.angle,s.scale,s.speed,s.points.length);
            for(const p of s.points) rows.push(p.x,p.y,0,0);
        }
        for(const f of foods) rows.push(...f);
        packet.set(rows);
        assert.equal(engine.load_snapshot(rows.length,frame.time),0);
        const state=mode==='ntl' ? stepNtl.runInContext(frame,{timeout:175}) : engine.decide(rows.length,frame.time);
        const aim=mode==='ntl' ? frame.aim : engine.aim();
        assert.ok(state>=0 && state<=6 && Number.isFinite(aim));
        return {phase:state&3,boost:!!(state&4),aim};
    };
}

function snake(x=20000,y=20000,angle=0,scale=1,speed=5.78) {
    const points=Array.from({length:80},(_,i)=>({
        x:x-(80-i)*12*Math.cos(angle),y:y-(80-i)*12*Math.sin(angle)
    }));
    return {x,y,angle,scale,speed,points};
}
function kiosk() {
    const s=snake();
    s.points=Array.from({length:64},(_,i)=>{
        const a=(i-64)*2*Math.PI/64;
        return {x:s.x+110*Math.sin(a),y:s.y+110*(1-Math.cos(a))};
    });
    return s;
}
for(const mode of ['wyrm','ntl']){
    const run=session(mode);
    const me=snake();
    assert.equal(run(1999,[me]).phase,0);
    const food=[[me.x+150,me.y+80,8]];
    for(let i=0;i<4;i++) var gather=run(1999,[me],food);
    assert.ok(Math.abs(gather.aim-Math.atan2(80,150))<.01);
    assert.equal(run(2100,[kiosk()]).phase,2);
    const enemy=snake(me.x+95,me.y-110,Math.PI/2,1,8);
    const cut=run(2100,[kiosk(),enemy]);
    assert.equal(cut.phase,2);
    assert.equal(cut.boost,mode==='wyrm');
    for(let i=0;i<8;i++) var clear=run(2100,[kiosk()]);
    assert.equal(clear.boost,false);
    assert.equal(clear.phase,2);
}
const me=kiosk(), far=snake(20600,20080,0);
assert.equal(session('wyrm')(2000,[me,far]).boost,false);
assert.equal(session('wyrm',4000)(3999,[me]).phase,0);
assert.equal(session('wyrm',4000)(4000,[me]).phase,2);
const closure=snake(20200,20000,0);
closure.points=[{x:20050,y:19850},{x:20050,y:20150}];
assert.equal(session('wyrm')(2100,[me,closure,snake(20025,19935,Math.PI/2)]).boost,false);

// A crossing player leaves a continuous wall behind the head. Check actual
// clearance while both players move, including between the 80 ms decisions.
for (const side of [-1,1]) {
    const guard=session('wyrm'), us=kiosk(), them=snake(us.x+100,us.y+side*115,-side*Math.PI/2,1,8);
    const cutStart=them.y;
    let boosted=false, minDistance=Infinity, phase=0;
    for (let tick=0;tick<210;tick++) {
        const command=guard(2300,[us,them]);
        phase=command.phase;
        if(tick<5 && command.boost) boosted=true;
        us.points.push({x:us.x,y:us.y});us.points.shift();
        them.points.push({x:them.x,y:them.y});them.points.shift();
        for(let i=0;i<4;i++) {
            const delta=Math.atan2(Math.sin(command.aim-us.angle),Math.cos(command.aim-us.angle));
            us.angle+=Math.max(-.0825,Math.min(.0825,delta));
            us.speed+=Math.max(-.35,Math.min(.35,(command.boost?12:5.78)-us.speed));
            us.x+=us.speed*.625*Math.cos(us.angle); us.y+=us.speed*.625*Math.sin(us.angle);
            them.y-=side*them.speed*.625;
            const rear=them.y+side*960;
            const nearestY=Math.max(Math.min(them.y,rear),Math.min(Math.max(them.y,rear),us.y));
            minDistance=Math.min(minDistance,Math.hypot(us.x-them.x,us.y-nearestY));
        }
    }
    assert.ok(boosted && minDistance>29,`crossing from ${cutStart}: boost=${boosted}, clearance=${minDistance}`);
    assert.equal(phase,2);
}

// Start with a straight body and feed back each returned heading with a
// finite turn rate. The coil has to form through motion and stay near itself.
const steer=session('wyrm'), body=snake(20000,20000,0,1.45);
const tail=body.points, distancePerTick=body.speed*31.25*.08;
let coiled=0, lateSeparation=0;
for(let tick=0;tick<1000;tick++){
    const {phase,aim,boost}=steer(2000,[body]);
    assert.equal(boost,false);
    const delta=Math.atan2(Math.sin(aim-body.angle),Math.cos(aim-body.angle));
    body.angle+=Math.max(-.28,Math.min(.28,delta));
    tail.push({x:body.x,y:body.y});tail.shift();
    body.x+=distancePerTick*Math.cos(body.angle);
    body.y+=distancePerTick*Math.sin(body.angle);
    if(phase===2) coiled++;
    if(tick>300){
        const gap=Math.min(...tail.slice(0,-12).map(p=>Math.hypot(p.x-body.x,p.y-body.y)));
        lateSeparation=Math.max(lateSeparation,gap);
    }
}
assert.ok(coiled>850,`Only ${coiled} ticks spent kiosking`);
assert.ok(lateSeparation<160,`Head strayed ${lateSeparation.toFixed(1)} units from coil`);
console.log(`Both VM modes passed. Wyrm held the coil for ${coiled} of 1,000 ticks.`);
