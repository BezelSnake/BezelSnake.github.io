// Run beside the staged proxy and its ws dependency before activating a relay release.
'use strict';
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {setTimeout:delay} = require('node:timers/promises');
const http = require('node:http');
const WS = require('ws');
const {createRelay} = require('./proxy');
const {createRelayPolicy} = require('./relay-policy');

async function run() {
    const policy = createRelayPolicy({allowedOrigins:['https://example.org'],allowedPorts:'444,475',
        listedArena:addr=>addr==='8.8.8.8:555'});
    const {parseTarget}=require('./proxy');
    for(const target of ['8.8.8.8:475','8.8.8.8:555'])policy.validateTarget(parseTarget(target));
    assert.throws(()=>policy.validateTarget(parseTarget('8.8.4.4:555')));
    assert.throws(()=>policy.validateTarget(parseTarget('127.0.0.1:475')));
    const arena=http.createServer(), games=new WS.Server({noServer:true});
    games.on('connection',socket=>socket.on('message',packet=>socket.send(packet)));
    let attempts=0, reset=false, denied=false;
    arena.on('upgrade',(req,socket,head)=>{
        attempts++;
        if(reset){reset=false;socket.destroy();return}
        if(denied){socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');return}
        games.handleUpgrade(req,socket,head,ws=>games.emit('connection',ws));
    });
    arena.listen(0,'127.0.0.1');
    await once(arena,'listening');
    const relay=createRelay({mode:'local',port:0,serverDirectory:false,greetingTimeoutMs:80,logger:false});
    const address=await relay.listen();
    const url='ws://127.0.0.1:'+address.port+'/relay?target=127.0.0.1:'+arena.address().port;
    const clients=[];
    const join=(lag,value)=>new Promise((resolve,reject)=>{
        const ws=new WS(url);
        clients.push(ws);
        ws.on('error',reject);
        ws.on('message',(data,binary)=>{
            if(binary){assert.equal(data[0],value);resolve();return}
            const status=JSON.parse(data);
            if(status.event==='hello')setTimeout(()=>ws.send(Buffer.of(value)),lag);
            if(status.event==='error')reject(Error(status.message));
        });
    });
    try{
        await Promise.all([join(350,1),join(0,2)]);
        assert.equal(attempts,2);
        assert.equal(games.clients.size,2);
        reset=true;await join(0,3);assert.equal(attempts,4);
        denied=true;await assert.rejects(join(0,4),/HTTP 429/);assert.equal(attempts,5);
        console.log('Passed delayed opener, concurrent clients, one transient retry and terminal 429.');
    }finally{
        for(const ws of clients)ws.terminate();
        await relay.close();games.close();arena.close();
    }
}
run().catch(error=>{console.error(error);process.exitCode=1});
