// NTL 9.79 reads these arena fields in its own decision routine. Each player
// has a separate VM context, including the single pending action timer.
const rQ=2000, KP=25, fP=.85, fL=.38, KL=.22, cL=-.8, _L=.16;
const oH=true, playing=true, gsc=1, EN=[1], jN=[1], gG=[];
let snake, hf, i0, RN, Os, Z4, $4, Uf, QK=[], BK=[], NK=[];
let B4, s4, L, boost=false, timerAt=Infinity, timerAction=null;
function Tl(value) { boost=Boolean(value); }
function setTimeout(fn,delay) { timerAt=time+delay; timerAction=fn; return 1; }
function clearTimeout() { timerAt=Infinity; timerAction=null; }

function decideNtl(packet) {
    i0=packet[1]; RN=packet[2]; Os=RN>0 && RN<i0*.98-1;
    const cameraX=packet[3]-i0, cameraY=packet[4]-i0;
    Z4=Math.hypot(cameraX,cameraY); $4=Math.atan2(cameraY,cameraX);
    // The client has already applied the server's score table. Encode the
    // integer inside its truncation interval for NTL's score calculation.
    EN[0]=1+(packet[5]+5+.25)/15;
    let at=8;
    hf=[];
    for (let id=0;id<packet[6];id++) {
        const peer={id,xx:packet[at],yy:packet[at+1],fx:packet[at+2],fy:packet[at+3],
            ang:packet[at+4],ehang:packet[at+5],sc:packet[at+6],sp:packet[at+7],
            alive_amt:1,sct:0,fam:0,pts:[]};
        const count=packet[at+8]; at+=9;
        for (let i=0;i<count;i++,at+=4) {
            peer.pts.push({xx:packet[at],yy:packet[at+1],fx:packet[at+2],fy:packet[at+3]});
        }
        if (id===0) {
            snake=peer;
            if (!peer.pts.length) peer.pts.push({xx:peer.xx,yy:peer.yy,fx:0,fy:0});
            peer.lnp=peer.pts[peer.pts.length-1];
        } else hf.push(peer);
    }
    hf.push(snake);
    Uf=packet[7];
    for (let i=0;i<Uf;i++,at+=3) {
        QK[i]=packet[at]; BK[i]=packet[at+1]; NK[i]=packet[at+2];
    }
    if (B4===undefined) { B4=Math.cos(snake.ang); s4=Math.sin(snake.ang); }
    if (time>=timerAt && timerAction) {
        const action=timerAction; clearTimeout(); action();
    }
    bot.go();
    aim=Math.atan2(s4,B4);
    return (bot.B$==="circle" ? 2 : bot.B$==="tocircle" ? 1 : 0) + (boost ? 4 : 0);
}
