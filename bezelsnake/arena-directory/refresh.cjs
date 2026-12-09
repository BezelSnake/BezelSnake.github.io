// Publish one shared measurement per official host, independent of menu traffic.
'use strict';
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const fs = require('node:fs/promises');
const path = require('node:path');
const {SOURCE_URL,decodeDirectory} = require('/opt/bezelsnake-relay/current/server-directory.js');
const run = promisify(execFile);

async function refresh() {
    const response=await fetch(SOURCE_URL,{signal:AbortSignal.timeout(8000)});
    if(!response.ok) throw Error('Official directory returned '+response.status);
    const byId=new Map();
    for(const [address,{sid}] of decodeDirectory(await response.text())){
        const row=byId.get(sid) || {id:sid,v4:'',v6:'',ms:null};
        row[address.startsWith('[')?'v6':'v4']=address;
        byId.set(sid,row);
    }
    const rows=[...byId.values()];
    if(!rows.length)throw Error('Official directory contains no arenas');
    const host=row=>new URL('ws://'+(row.v4||row.v6)).hostname.replace(/^\[|\]$/g,'');
    const queue=[...new Set(rows.map(host))], times=new Map();
    async function worker(){
        while(queue.length){
            const ip=queue.pop();
            try{
                const {stdout}=await run('/usr/bin/ping',['-n','-c','2','-W','1','-w','3',ip],{timeout:4500,env:{LC_ALL:'C'}});
                const avg=stdout.match(/= [\d.]+\/([\d.]+)\//);
                if(avg) times.set(ip,Math.round(Number(avg[1])));
            }catch{} // Keep hosts without a measurement selectable.
        }
    }
    await Promise.all(Array.from({length:5},worker));
    for(const row of rows)row.ms=times.get(host(row))??null;
    const file=path.join(process.env.STATE_DIRECTORY,'arenas.json');
    await fs.writeFile(file+'.next',JSON.stringify({updated:Date.now(),rows})+'\n',{mode:0o644});
    await fs.rename(file+'.next',file);
}
refresh().catch(err=>{console.error(err.message);process.exitCode=1});
