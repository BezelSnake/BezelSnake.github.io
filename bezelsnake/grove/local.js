// A private binary transport. Only the static worker and engine assets are
// loaded. All input, ticks and server frames stay in this browser tab.
class GroveSocket {
    constructor(size,background){
        this.offline=true;
        this.background=background;
        this.url='offline://grove';
        this.readyState=0;
        this.bufferedAmount=0;
        this.worker=new Worker('grove/room.js?v=1213b',{name:'Bezel Grove'});
        this.visibility=()=>this.worker.postMessage({hidden:document.hidden});
        document.addEventListener('visibilitychange',this.visibility);
        this.worker.onerror=e=>this.fail(e.message);
        this.worker.onmessage=({data})=>{
            if(this.readyState>=2)return;
            if(data.error){this.fail(data.error);return;}
            if(data.warming!==undefined){this.progress(data.warming,data.target);return;}
            if(data.ready){
                this.readyState=1;
                this.bots=data.bots;
                this.onopen();
                return;
            }
            const batch=new DataView(data.buffer);
            for(let i=0;i<data.buffer.byteLength && this.readyState===1;){
                const n=batch.getUint32(i,true);
                i+=4;
                this.frame(new DataView(data.buffer,i,n));
                i+=n;
            }
        };
        this.worker.postMessage({size:{small:0,normal:1,large:2,dome:3}[size]});
        if(document.hidden)this.visibility();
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
        this.readyState=3;
        document.removeEventListener('visibilitychange',this.visibility);
        this.worker.terminate();
    }
}
