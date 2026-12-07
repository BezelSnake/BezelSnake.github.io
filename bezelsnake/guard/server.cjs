// One private bot memory per active player. This process never opens game sockets.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {randomFillSync} = require('node:crypto');
const vm = require('node:vm');
const {WebSocketServer} = require('ws');

const bot = new WebAssembly.Module(fs.readFileSync(path.join(__dirname, 'guard.wasm')));
const maxBytes = 4 * (8 + 32*9 + 2048*4 + 512*3);
const decision = new vm.Script('engine.decide(words, time)');
const ntlInit = new vm.Script(['ntl-host.js','ntl-engine.js'].map(file=>
    fs.readFileSync(path.join(__dirname,file),'utf8')).join('\n'));
const ntlDecision = new vm.Script('engine.load_snapshot(words,time)<0 ? -1 : decideNtl(packet)');
const clients = new Set();
const origins = new Set(['https://bezelsnake.io', 'https://www.bezelsnake.io']);
const wss = new WebSocketServer({noServer:true, perMessageDeflate:false, maxPayload:maxBytes});
const server = http.createServer((req,res)=>{
    if(req.url !== '/healthz'){res.writeHead(404).end();return}
    res.writeHead(200, {'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify({service:'bezel-guard',protocol:1,active:clients.size}));
});
server.on('upgrade',(req,socket,head)=>{
    const [pathname,query] = req.url.split('?',2);
    const params = new URLSearchParams(query);
    const mode = params.get('bot') ?? 'wyrm';
    const length = Number(params.get('kiosk') ?? 2000);
    if(pathname !== '/bezel-guard' || !['wyrm','ntl'].includes(mode) ||
       !Number.isInteger(length) || length<1000 || length>10000 ||
       (mode==='ntl' && params.has('kiosk')) || !origins.has(req.headers.origin) ||
       req.headers['sec-websocket-protocol'] !== 'bezel-guard-v1'){
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;
    }
    if(clients.size>=20){socket.end('HTTP/1.1 503 Busy\r\nConnection: close\r\n\r\n');return}
    wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws,mode,length));
});
wss.on('connection',(ws,mode,length)=>{
    let api;
    try{
        api=new WebAssembly.Instance(bot,{wasi_snapshot_preview1:{
            random_get:(ptr,len)=>{randomFillSync(new Uint8Array(api.memory.buffer,ptr,len));return 0}
        }}).exports;
        api._initialize();
    }catch{ws.close(1011,'Engine unavailable');return}
    const session={ws,lastSeen:performance.now()};
    api.set_kiosk(length);
    const packet=new Float32Array(api.memory.buffer,api.input(),maxBytes/4);
    const frame=vm.createContext({engine:api,words:0,time:0,packet,aim:0});
    const script=mode==='ntl' ? ntlDecision : decision;
    if(mode==='ntl') ntlInit.runInContext(frame);
    clients.add(session);
    let latest=-1,credit=3,updatedAt=session.lastSeen;
    ws.on('message',(data,binary)=>{
        const now=performance.now();
        credit=Math.min(3,credit+(now-updatedAt)/40);updatedAt=now;
        if(!binary || data.length<32 || data.length%4 || credit<1){
            ws.close(1008,'Invalid update');return;
        }
        credit--;
        try{
            const seq=data.readFloatLE(0);
            if(!Number.isInteger(seq)||seq<=latest||seq>16000000){ws.close(1008,'Invalid sequence');return}
            new Uint8Array(api.memory.buffer,api.input(),data.length).set(data);
            frame.words=data.length/4;frame.time=now;
            // Node's watchdog measures elapsed time, including periods when
            // systemd throttles this service under its CPU quota.
            const state=script.runInContext(frame,{timeout:175});
            const aim=mode==='ntl' ? frame.aim : api.aim();
            if(state<0 || !Number.isFinite(aim)){ws.close(1008,'Invalid arena snapshot');return}
            latest=seq;session.lastSeen=now;
            const reply=Buffer.alloc(12);
            reply.writeUInt32LE(seq,0);reply.writeFloatLE(aim,4);reply.writeUInt32LE(state,8);
            ws.send(reply);
        }catch{ws.close(1011,'Decision unavailable')}
    });
    ws.on('error',()=>ws.terminate());
    ws.on('close',()=>clients.delete(session));
});
setInterval(()=>{
    const now=performance.now();
    for(const {ws,lastSeen} of clients)if(now-lastSeen>10000)ws.terminate();
},2000).unref();
server.listen(Number(process.env.GUARD_PORT||4178),'127.0.0.1',()=>{
    console.log('Mass protector listening on',server.address().port);
});
