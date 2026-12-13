// Each tab owns one room. A socket represents just one visit to that room.
// The worker never opens a network connection to the live game.
class GroveSocket {
    static room=null;
    static prepare(size){
        const room=this.room;
        // Opening the size picker shouldn't discard a previous match.
        if(room && (room.played || room.size===size))return;
        this.dispose();
        try{this.create(size);}catch{/* Let the normal Play path report startup errors. */}
    }
    static create(size){
        const worker=new Worker('grove/room.js?v=1213d',{name:'Bezel Grove'});
        const room={worker,size,played:false,client:null};
        this.room=room;
        const fail=message=>{
            if(this.room!==room)return;
            this.dispose();
            room.client?.fail(message);
        };
        worker.onerror=e=>fail(e.message);
        worker.onmessage=({data})=>{
            if(this.room!==room)return;
            if(data.error)fail(data.error);
            else room.client?.receive(data);
        };
        worker.postMessage({size:{small:0,normal:1,large:2,dome:3}[size]});
        return room;
    }
    static cancelPreview(){
        if(!this.room?.client && !this.room?.played)this.dispose();
    }
    static dispose(){
        this.room?.worker.terminate();
        this.room=null;
    }
    constructor(size,background){
        this.offline=true;
        this.background=background;
        this.url='offline://grove';
        this.readyState=0;
        this.bufferedAmount=0;
        if(GroveSocket.room?.size!==size)GroveSocket.dispose();
        this.room=GroveSocket.room || GroveSocket.create(size);
        this.room.client=this;
        this.worker=this.room.worker;
        this.visibility=()=>this.worker.postMessage({hidden:document.hidden});
        document.addEventListener('visibilitychange',this.visibility);
        this.worker.postMessage({join:true,hidden:document.hidden});
    }
    receive(data){
        if(this.readyState>=2)return;
        if(data.warming!==undefined){this.progress(data);return;}
        if(data.ready){
            this.readyState=1;
            this.bots=data.bots;
            this.entryTick=data.tick;
            this.onopen();
            return;
        }
        // A previous visit may still have queued frames. The worker sends
        // ready in FIFO order, after processing the previous leave command.
        if(this.readyState!==1)return;
        this.room.played=true;
        const batch=new DataView(data.buffer);
        for(let i=0;i<data.buffer.byteLength && this.readyState===1;){
            const n=batch.getUint32(i,true);
            i+=4;
            this.frame(new DataView(data.buffer,i,n));
            i+=n;
        }
    }
    joinNow(){
        if(this.readyState===0)this.worker.postMessage({early:true});
    }
    send(packet){
        if(this.readyState!==1)return;
        const bytes=ArrayBuffer.isView(packet)
            ? new Uint8Array(packet.buffer,packet.byteOffset,packet.byteLength)
            : new Uint8Array(packet);
        this.worker.postMessage({bytes,at:performance.timeOrigin+performance.now()});
    }
    fail(message){
        if(this.readyState>=2)return;
        console.error('Offline Grove',message);
        this.onerror();
    }
    close(){
        if(this.readyState>=2)return;
        this.readyState=3;
        document.removeEventListener('visibilitychange',this.visibility);
        this.room.client=null;
        if(GroveSocket.room!==this.room)return;
        if(!this.room.played)GroveSocket.dispose();
        else this.worker.postMessage({leave:true});
    }
}
