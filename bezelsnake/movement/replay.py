"""Compare the shipped browser client with a native build of movement.c.

Requires Python, Playwright, Chrome and Zig 0.13.0. Run:
    python replay.py [path-to-zig]
"""
import ctypes as C
import math
from pathlib import Path
import struct
import subprocess
import sys
import tempfile

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
F, I, P = C.c_float, C.c_int, C.c_void_p
FLOATS = C.POINTER(F)


def native(lib):
    dll = C.CDLL(str(lib))
    signatures = {
        "configure": (None, [I] + [F] * 7),
        "start_frame": (F, [C.c_double, I]), "packet_buffer": (P, []),
        "spawn_snake": (P, [I, I, I]), "turn_id": (I, [I, I]),
        "apply_turn": (I, [P, I]), "move_snake": (I, [P, I, I, I]),
        "resize_snake": (None, [P, F, I]), "mouse_axis": (I, [F, F]),
        "aim_angle": (F, [I, I]), "sample_heading": (I, [P, I, I, F]),
        "key_turn": (I, [P, I, I, F]), "step_snake": (I, [P, F, I]),
        "boost_due": (I, [I, I, F, F]), "read_snake": (FLOATS, [P]),
        "camera_frame": (FLOATS, [P, F, I, I, I, F, F]),
        "outline": (I, [P, F, F, F, F]), "bead_buffer": (FLOATS, []),
        "destroy_snake": (None, [P]),
    }
    for name, (result, args) in signatures.items():
        fn = getattr(dll, name)
        fn.restype, fn.argtypes = result, args
    return dll


def u24(n):
    return list(n.to_bytes(3, "big"))


def u16(n):
    return list(struct.pack(">H", n))


def packet(op, data):
    return [0, 0, ord(op), *data]


def fixture():
    setup = packet("a", [*u24(21600), *u16(300), *u16(256), 0, 0, 48,
                         *u16(425), *u16(50), *u16(1200), *u16(33),
                         *u16(28), *u16(430), 19, 42])
    spawn = packet("s", [0, 1, *u24(0), 48, *u24(0), *u16(4500), *u24(5300000),
                          0, *u24(6000), *u24(5000), 0, 0, 255,
                          *u24(6000 - 42 * 5 * 24), *u24(5000),
                          *([211, 127] * 23), 0, 0])
    return setup, spawn


def trace():
    frames = []
    for j in range(720):
        cmds = []
        phase = j % 90
        if j % 9 == 0:
            cmds.append(packet("7" if j % 18 else "d",
                               [(5*j) % 256, (5*j+35) % 256, 192 if phase < 38 else 81]))
        if j and j % 13 == 0:
            cmds.append(packet("G", u16((j*1397) % 65536)))
        if j and j % 57 == 0:
            cmds.append(packet("N", [*u16((j*1573) % 65536), *u24(6500000)]))
        if j % 93 == 20:
            cmds.append(packet("h", [0, 1, *u24(2500000)]))
        if j % 114 == 77:
            cmds.append(packet("r", [0, 1]))
        if j % 89 == 3:
            cmds.append(packet("=", [*u16((j*1234) % 65536), *u16(1200+j//4), *u16(1000+j//6)]))
        angle = j*.021
        dx, dy = round(210*math.cos(angle)), round(135*math.sin(angle))
        if j % 91 == 5:
            dx = dy = 0
        dt = [1000/60, 1000/120, 1000/144, 1000/30][(j//120) % 4]
        frames.append(dict(dt=53 if j%79==11 else dt, cmds=cmds, dx=dx, dy=dy,
                           left=15<=phase<28, right=53<=phase<70,
                           boost=phase<38, lag=200<=j<222))
    return frames


def reference(api, spawn, frames):
    def load(data):
        C.memmove(api.packet_buffer(), bytes(data), len(data))
        return len(data)
    api.configure(19, 42, .033, 4.8, 4.25, .5, 12, .43)
    me = api.spawn_snake(load(spawn), 27, 0)
    assert me
    now, x, y, boosted, last_boost = 1000., 0, 0, False, -1000.
    gaze = 0.
    out = []
    try:
        for f in frames:
            now += f["dt"]
            packed = api.mouse_axis(f["dx"], f["dy"])
            if packed:
                x, y = packed >> 16, C.c_int16(packed).value
            ticks = math.ceil(f["dt"] / (1000/60)) if f["dt"] > 40 else 1
            dt = f["dt"] / ticks
            # All fixture packets and inputs arrive at the end of this frame.
            # During recovery the earlier intervals use the previous heading.
            for _ in range(1, ticks):
                api.start_frame(dt, f["lag"])
                assert api.step_snake(me, gaze, False)
                cx, cy, z = api.camera_frame(me, 1, True, True, f["boost"], 960, 640)[:3]
                api.outline(me, cx-480/z-84, cy-320/z-84, cx+480/z+84, cy+320/z+84)
            api.start_frame(dt, f["lag"])
            wire = []
            key = api.key_turn(me, f["left"], f["right"], now)
            if key >= 0:
                wire.append([252, key])
            if api.boost_due(f["boost"], boosted, now, last_boost):
                boosted, last_boost = f["boost"], now
                wire.append([253 if boosted else 254])
            aim = api.sample_heading(me, x, y, now)
            if aim >= 0:
                wire.append([aim])
            for cmd in f["cmds"]:
                op = chr(cmd[2])
                size = load(cmd)
                if op in "d7":
                    assert api.turn_id(size, 1) == 1
                    api.apply_turn(me, 1)
                elif op in "hr":
                    fam = int.from_bytes(cmd[5:], "big") / 16777215 if op=="h" else api.read_snake(me)[16]
                    api.resize_snake(me, fam, op=="r")
                else:
                    assert api.move_snake(me, size, 3, True)
            gaze = api.aim_angle(x, y)
            assert api.step_snake(me, gaze, False)
            cx, cy, z = api.camera_frame(me, 1, True, True, boosted, 960, 640)[:3]
            n = api.outline(me, cx-480/z-84, cy-320/z-84, cx+480/z+84, cy+320/z+84)
            state = api.read_snake(me)[:28]
            pts = api.bead_buffer()[:n*5]
            out.append((wire, [state[0]+state[13], state[1]+state[14], *state[2:9],
                               cx, cy, z, state[15], state[16]],
                        [v for i,v in enumerate(pts) if i%5<2]))
    finally:
        api.destroy_snake(me)
    return out


BROWSER = """([setup,spawn,frames])=>{
    const feed=a=>network.dispatch(new DataView(Uint8Array.from(a).buffer));
    feed(setup);feed(spawn);
    const p=GameState.player, sent=[];
    if(!(p instanceof OnlineSnake)||!p.handle)throw Error('Native snake missing');
    network.ws={readyState:1,bufferedAmount:0,send:b=>sent.push(Array.from(b))};
    Settings.lookAhead=Settings.autoZoom=true;
    zoomTarget=1;Motion.time=t;network.timestampFrames=true;
    // Rendering gets its actual camera, body and neck below. Skip drawing pixels during this replay.
    renderer.render=()=>true;ArenaLabels.draw=()=>{};
    const results=frames.map(f=>{
        t+=f.dt;f.cmds.forEach(a=>network.acceptFrame(new DataView(Uint8Array.from(a).buffer),t));
        // These inputs have already been sampled at the native frame boundary.
        // The separate pointer test exercises events between frames.
        AimInput.point(f.dx,f.dy);
        AimInput.left=f.left;AimInput.right=f.right;GameState.inputs.boost=f.boost;
        Motion.lagging=f.lag;gameLoop(t);
        return [sent.splice(0),[p.visualHead.x,p.visualHead.y,p.angle,p.wang,p.visualHead.angle,p.wehang,
            p.sp,p.tsp,p.sfr,GameState.camera.x,GameState.camera.y,CONFIG.CAMERA_ZOOM,
            p.body.count,p.body.fullness],p.segments.flatMap(pt=>[pt.x,pt.y])];
    });
    if(network.rejected)throw Error('Rejected replay packets');
    const previous=p;
    feed(spawn);
    if(previous.handle||!GameState.player.handle)throw Error('ID replacement leaked a handle');
    const eater=GameState.player;
    feed([0,0,70,4,3,1,185,218,50]); // Sector (4,3), world position (1209,986).
    t+=500;
    feed([0,0,101,64]);gameLoop(t);
    feed([0,0,60,4,3,185,218,0,1]); // Eat by snake 1.
    const first=FoodEffects.sample(t)[0],middle=FoodEffects.sample(t+164)[0];
    const heading=eater.ang+eater.fa,reach=(43-24*.25)*.75;
    const x=1209*.75+(eater.x+Math.cos(heading)*reach)*.25;
    const y=986*.75+(eater.y+Math.sin(heading)*reach)*.25;
    if(!first||!middle||first.x!==1209||first.y!==986||!(Math.abs(eater.fa)>.01)||
       !(Math.hypot(middle.x-x,middle.y-y)<1e-6)||!(middle.radius<first.radius)||
       FoodEffects.sample(t+328).length)throw Error('Online food suction');
    const remote=spawn.slice();remote[4]=2;feed(remote);
    const other=GameState.snakes.get(2);
    feed([0,0,52,0,2,64,150]);feed([0,0,103,0,2,64,0]);
    if(!other||other.dir!==2||other.sp<=8||GameState.player.sp!==4.5)throw Error('Remote packet routing');
    feed([0,0,115,0,2,1]);
    for(let i=0;i<50;i++){t+=16;gameLoop(t);}
    if(other.handle||GameState.snakes.has(2))throw Error('Remote retirement');
    const own=GameState.player;network.clearWorld();
    if(own.handle||GameState.snakes.size)throw Error('Session cleanup');
    for(const protocol of [11,14]){
        const legacy=setup.slice(0,26);legacy[25]=protocol;feed(legacy);
        const first=spawn.slice();
        if(protocol===11)first.splice(26,1);
        first.splice(-2,2,211,127);
        feed(first);
        const me=GameState.player,previousCount=me.sct;
        feed([0,0,110,4,176,3,232,128,0,0]);
        feed([0,0,71,129,126]);
        if(me.sct!==previousCount+1||me.xx!==1201||me.yy!==998)throw Error('Legacy knot handling');
        network.clearWorld();
    }
    return results;
}"""


def check_wyrm_pointer(page, setup, spawn):
    """Exercise event-time sends and the strict native gate, with no paint callbacks."""
    page.reload()
    packets = page.evaluate("""([setup,spawn])=>{
        const feed=a=>network.dispatch(new DataView(Uint8Array.from(a).buffer));
        feed(setup);feed(spawn);
        OnlineFrames.stop(); // This check drives the clock explicitly, including the socket swap.
        const packets=[], timers=new Map();
        let nextTimer=0;
        window.setTimeout=(fn,delay)=>{timers.set(++nextTimer,{fn,at:t+delay});return nextTimer};
        window.clearTimeout=id=>timers.delete(id);
        const wake=time=>{
            t=time;
            for(const [id,timer] of [...timers]){
                if(timer.at<=time){timers.delete(id);timer.fn();}
            }
        };
        const socket={readyState:1,bufferedAmount:0,send:b=>packets.push([t,...b])};
        network.ws=socket;
        const point=(time,x,y)=>{
            t=time;
            window.dispatchEvent(new PointerEvent(AimInput.eventName,
                {clientX:480+x,clientY:320+y,isPrimary:true,pointerId:1}));
        };
        point(1001,120,0);
        point(1015,0,120);
        point(1025,-120,0); // Most recent axis wins.
        if(timers.size!==1)throw Error('Expected one pending heading');
        wake(1035); // Exactly 34 ms is still inside the gate.
        wake(1036);
        point(1110,-120,0); // Same byte must stay quiet.
        socket.bufferedAmount=100000;
        point(1120,0,-120);
        socket.bufferedAmount=0;
        t=1130;advanceWorld(t,GameState.player); // Retry through the normal frame.
        point(1135,120,0);
        releaseControls();wake(1185);
        advanceWorld(t,GameState.player);
        point(1190,120,0); // Fresh pointer input after returning.
        point(1260,120,1); // New axis, but still heading byte zero.
        point(1265,0,-120); // The previous wobble must not delay this correction.
        point(1270,120,0);
        point(1275,0,-120); // Return to the sent direction before the timer.
        wake(1316);
        t=1320;
        canvas.dispatchEvent(new PointerEvent('pointerdown',{clientX:600,clientY:320,
            pointerType:'mouse',pointerId:1,isPrimary:true,button:0}));
        window.dispatchEvent(new KeyboardEvent('keydown',{code:'Space'}));
        t=1328;window.dispatchEvent(new PointerEvent('pointerup',{button:0}));
        t=1330;window.dispatchEvent(new KeyboardEvent('keyup',{code:'Space'}));
        wake(1370);wake(1371); // Gated boost release works between paints.
        point(1380,0,120);point(1385,0,-120);
        network.ws={...socket,send:()=>{throw Error('Old heading crossed sessions')}};
        wake(1450);
        network.clearWorld();
        return packets;
    }""", [setup, spawn])
    assert packets == [[1001,0],[1036,125],[1130,188],[1190,0],[1265,188],
                       [1320,0],[1320,253],[1371,254],[1380,62]], packets


def check_missed_paint(page, setup, spawn):
    """Keep real turns and elapsed travel while paint or the GPU is late."""
    page.reload()
    page.evaluate("""([setup,spawn])=>{
        const timers=new Map();let id=0,timerRuns=0;
        window.setTimeout=(fn,delay)=>{timers.set(++id,{fn,at:t+delay});return id};
        window.clearTimeout=i=>timers.delete(i);
        function until(end){
            for(;;){
                const first=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
                if(!first || first[1].at>end)break;
                t=Math.max(t,first[1].at);timers.delete(first[0]);first[1].fn();
                if(++timerRuns>100)throw Error('Timer did not yield');
            }
            t=end;
        }
        const view=a=>new DataView(Uint8Array.from(a).buffer);
        const sent=[];network.ws={readyState:1,bufferedAmount:0,send:b=>sent.push([...b])};
        network.timestampFrames=true;
        network.dispatch(view(setup));network.dispatch(view(spawn));
        const p=GameState.player,draws=[];
        renderer.render=()=>{draws.push(t);return true};
        let ready=false;OnlineFrames.gpuReady=()=>ready;
        gameLoop(t);
        until(1055);
        window.dispatchEvent(new PointerEvent(AimInput.eventName,{isPrimary:true,clientX:480,clientY:500}));
        until(1070);
        if(p.ang!==0 || !sent.some(b=>b[0]===62))throw Error('Unconfirmed turn');
        network.acceptFrame(view([0,0,52,64]),t);
        until(1101);
        if(!(p.ang>0) || draws.length!==1)throw Error('Physics blocked by busy GPU');
        const before=p.ang;
        ready=true;network.acceptFrame(view([0,0,69,192]),t);
        until(1121);
        if(!(p.ang<before) || draws.length!==2)throw Error('Confirmed reversal missed the next free submission');
        network.acceptFrame(view([0,0,52,0]),t);
        t+=90;gameLoop(t);
        if(p.ang!==0 || Math.abs(p.visualHead.x-p.segments[0].x)>.01)throw Error('Body did not settle');
        const x=p.xx;
        t+=90;gameLoop(t);
        if(Math.abs((p.xx-x)-90/8*p.sp/4)>.01)throw Error('Lost or double-counted elapsed motion');
        const pos=p.xx;
        t+=4000;gameLoop(t);
        if(p.xx-pos>120/8*p.sp/4+.01)throw Error('Unbounded resume');
        // Desktop low-latency accepts the receipt immediately. A healthy refresh
        // paints it once; if that refresh is missing, the pending timer paints it.
        Graphics.lowLatencyAccepted=true;
        const start=t,period=OnlineFrames.period,initial=draws.length;
        until(start+6);network.acceptFrame(view([0,0,52,64]),t);
        if(p.lastHeadingAt!==t || Math.abs(p.wang-Math.PI/2)>.001 || draws.length!==initial)
            throw Error('Turn receipt delayed or duplicate desktop draw');
        until(start+period-.1);gameLoop(t);
        if(draws.length!==initial+1 || p.ang<=0 || OnlineFrames.turnTimer!==null)
            throw Error('Healthy refresh missed the turn or left a retry pending');
        const painted=t;
        until(painted+6);network.acceptFrame(view([0,0,69,192]),t);
        until(painted+OnlineFrames.period-.1);
        if(draws.length!==initial+1)throw Error('Desktop turn redrew before a refresh was due');
        until(painted+OnlineFrames.period+2);
        if(draws.length!==initial+2 || draws.at(-1)!==OnlineFrames.lastExtra)
            throw Error('Missed refresh did not submit the latest confirmed turn');
        gameLoop(t);
        if(draws.length!==initial+2)throw Error('Recovery painted the same turn twice');
        network.clearWorld();until(t+200);
        if(OnlineFrames.timer!==null || OnlineFrames.fence!==null)throw Error('Clock outlived session');
    }""", [setup, spawn])


def check_desktop_frame_queue(page, setup, spawn):
    """Exercise the actual HUD, mouse listener and animation loop during a GPU stall."""
    page.reload()
    page.evaluate("""([setup,spawn])=>{
        const view=a=>new DataView(Uint8Array.from(a).buffer);
        const draws=[],commands=[];
        const timers=new Map();let nextTimer=0;
        window.setTimeout=(fn,delay)=>{timers.set(++nextTimer,{fn,at:t+delay});return nextTimer};
        window.clearTimeout=id=>timers.delete(id);
        network.ws={readyState:1,bufferedAmount:0,send:b=>commands.push(b[0])};
        network.timestampFrames=true;
        network.dispatch(view(setup));network.dispatch(view(spawn));
        const p=GameState.player;
        let busy=false;
        OnlineFrames.gpuReady=()=>!busy;
        renderer.render=()=>{draws.push(p.ang);return true};
        const move=(target,x,y,type='mouse')=>target.dispatchEvent(new PointerEvent(AimInput.eventName,{
            pointerType:type,isPrimary:true,pointerId:1,clientX:x,clientY:y,bubbles:true
        }));
        move(canvas,600,320);
        gameLoop(t);
        busy=true;
        t+=16;gameLoop(t); // Permit one frame of CPU/GPU overlap.
        if(draws.length!==2)throw Error('Serialized normal rendering');
        t+=60;move($('team-toggle'),480,500);
        if(commands.at(-1)!==62)throw Error('Collapsed Team button swallowed the mouse turn');
        $('team-panel').hidden=false;
        t+=60;move($('team-toggle'),320,320);
        if(commands.at(-1)!==62)throw Error('Team panel leaked steering');
        $('team-panel').hidden=true;
        network.acceptFrame(view([0,0,52,64]),t);
        t+=16;gameLoop(t);
        let retry=timers.get(OnlineFrames.drawRetry);
        if(!retry)throw Error('No retry between paints');
        t=retry.at;retry.fn(); // The previous draw is still in flight.
        t+=12;gameLoop(t);
        if(draws.length!==2||p.ang<=0)throw Error('Queued stale draws or stalled simulation');
        retry=timers.get(OnlineFrames.drawRetry);
        if(!retry)throw Error('No retry between paints');
        busy=false;
        t+=2;network.acceptFrame(view([0,0,69,192]),t);
        t=retry.at;retry.fn();
        if(draws.length!==3||draws[2]!==p.ang)throw Error('Missed latest confirmed pose');
        if(Math.abs(p.wang-1.5*Math.PI)>.001||p.lastHeadingAt!==t-2)throw Error('Recovery drew an outdated turn');
        busy=true;
        canvas.dispatchEvent(new PointerEvent('pointerdown',{pointerType:'touch',pointerId:2,clientX:480,clientY:140}));
        t+=16;gameLoop(t);
        if(draws.length!==4)throw Error('Desktop queue policy applied to touch');
        network.clearWorld();
    }""", [setup, spawn])


def check_desktop_turn_shape(page, setup, spawn):
    """Compare identical mouse turns and arena replies with and without the draw adjustment."""
    def run(adjust):
        page.reload()
        return page.evaluate("""([setup,spawn,adjust])=>{
            const feed=a=>network.dispatch(new DataView(Uint8Array.from(a).buffer),t);
            feed(setup);feed(spawn);
            const p=GameState.player,api=OnlineMotion.api,wire=[],frames=[];
            if(!adjust)p.shapeDesktopTurn=()=>{};
            network.ws={readyState:1,bufferedAmount:0,send:b=>wire.push([t,...b])};
            Motion.time=t;
            let peak=0,sharper=0,confirmedAt,firstNeck=null,firstFace=null;
            for(let i=0;i<48;i++){
                t+=16;
                const touch=i>=40;
                if(i===40)canvas.dispatchEvent(new PointerEvent('pointerdown',{
                    pointerType:'touch',isPrimary:true,pointerId:2,clientX:480,clientY:520
                }));
                if(i===0 || i===16)window.dispatchEvent(new PointerEvent(AimInput.eventName,{
                    pointerType:'mouse',isPrimary:true,pointerId:1,
                    clientX:480,clientY:i===16?120:520
                }));
                if(i===3){confirmedAt=t;feed([0,0,52,64]);}
                if(i===19)feed([0,0,69,220]);
                advanceWorld(t,p);
                p.update(t,onlineView());
                const beads=OnlineMotion.floats(api.bead_buffer(),p.segments.length*5);
                let distance=0;
                for(const [j,pt] of p.segments.entries()){
                    const k=j*5;
                    if(j)distance+=Math.hypot(beads[k]-beads[k-5],beads[k+1]-beads[k-4]);
                    const shift=Math.hypot(pt.x-beads[k],pt.y-beads[k+1]);
                    if((j===0 || j===p.segments.length-1 || distance>=2*p.radius || touch || i<3) && shift!==0)
                        throw Error('Moved an anchored bead or adjusted an ineligible turn');
                    peak=Math.max(peak,shift/p.radius);
                }
                const neck=Math.atan2(p.y-p.segments[1].y,p.x-p.segments[1].x);
                if(Math.abs(angleDiff(p.ang,neck))>Math.abs(angleDiff(p.ang,p.wehang))+.0001)
                    throw Error('Neck turned away from actual heading');
                if(i>=3 && i<16){
                    if(Math.abs(angleDiff(p.ang,neck))<Math.abs(angleDiff(p.ang,p.wehang))-1e-6)sharper++;
                    if(firstNeck===null && neck>Math.PI/18)firstNeck=t-confirmedAt;
                    if(firstFace===null && angleDiff(p.drawFaceAngle,0)>Math.PI/18)firstFace=t-confirmedAt;
                }
                if((touch || i<3) && p.drawFaceAngle!==p.ehang)throw Error('Unexpected face lead');
                frames.push([...OnlineMotion.floats(api.read_snake(p.handle),29),GameState.camera.x,GameState.camera.y]);
            }
            network.clearWorld();
            return {wire,frames,peak,sharper,firstNeck,firstFace};
        }""", [setup, spawn, adjust])

    base, changed = run(False), run(True)
    assert base["wire"] == changed["wire"] and len(base["wire"]) >= 2
    assert base["frames"] == changed["frames"]
    assert 0 < changed["peak"] < .055 and changed["sharper"] > 0
    for key in ("firstNeck", "firstFace"):
        assert changed[key] is not None and changed[key] < base[key], (key, changed[key], base[key])
    print("Desktop 10-degree turn threshold (ms), neck / face:",
          [(r["firstNeck"], r["firstFace"]) for r in (base, changed)])


def check_control_receipts(page, setup, spawn):
    page.reload()
    page.evaluate("""([setup,spawn])=>{
        const view=b=>new DataView(Uint8Array.from(b).buffer);
        network.dispatch(view(setup));network.dispatch(view(spawn));
        const remote=spawn.slice();remote[4]=2;network.dispatch(view(remote));
        const p=GameState.player,other=GameState.snakes.get(2);
        network.timestampFrames=false;
        network.ws={readyState:1,bufferedAmount:0,send:()=>{}};
        const draws=[];
        OnlineFrames.gpuReady=()=>true;
        renderer.render=()=>{draws.push(t);return true};
        gameLoop(t);
        t+=60;gameLoop(t);
        t++;window.dispatchEvent(new PointerEvent(AimInput.eventName,{isPrimary:true,clientX:480,clientY:500}));
        if(network.lastAngle!==62)throw Error('Pointer aim was not sent');
        const last=draws.length;
        t+=3;network.acceptFrame(view([52,0,2,64]),t); // The other snake turns.
        t++;network.acceptFrame(view([51,108]),t);      // Own speed only.
        if(draws.length!==last)throw Error('Unrelated data triggered a turn draw');
        t+=3;network.acceptFrame(view([0,1,112,34,52,64]),t); // Bundled pong and matching own turn.
        if(draws.length!==last+1 || other.wang<1.5 || p.sp!==6 || p.ang<=0 || p.lastHeadingAt!==t)
            throw Error('Bundled turn was delayed or processed out of order');
        network.pingAt=Motion.pingAt=t;
        t+=10;network.acceptFrame(view([112]),t);
        t+=33;network.pollFrames();
        if(network.lastPong!==10 || network.pingAt!==null)throw Error('Displayed ping includes the render queue');
        network.pingAt=Motion.pingAt=t;
        network.dispatch(view([0,0,112]),t-1);
        if(network.pingAt!==t)throw Error('Stale pong cleared a later ping');
        // Delay only the pong; keep delivering game traffic and advancing frames.
        network.ws.send=()=>{};network.pingAt=null;
        network.sendPing();
        for(let i=0;i<50;i++){
            t+=16;
            network.acceptFrame(view([51,108]),t);
            network.notePingGap('frame',t);
            advanceWorld(t,p);
        }
        if(Motion.lagging)throw Error('A late pong slowed a healthy stream');
        network.acceptFrame(view([112]),t);
        const peak=network.captureSession().worstForegroundPing;
        if(peak.roundTripMs!==800 || peak.maxFrameGapMs!==16 || peak.maxPacketGapMs!==16)
            throw Error('Late heartbeat was not distinguished from a stalled browser');
        network.sendPing();t+=850;advanceWorld(t,p);
        if(!Motion.lagging)throw Error('Stalled stream never entered lag recovery');
        network.acceptFrame(view([51,108]),t);advanceWorld(t,p);
        if(Motion.lagging)throw Error('Traffic resumed but the simulation stayed slow');
        network.acceptFrame(view([112]),t);
        if(network.worstPing.maxFrameGapMs!==850 || network.worstPing.maxPacketGapMs!==850)
            throw Error('Missing frame and receive gaps for stalled browser');
        network.clearWorld();
    }""", [setup, spawn])


def check_grove_interval(page, setup, spawn):
    """Check actual emitted headings on both sides of Grove's tick boundary."""
    for mode in ('wyrm', 'ntl'):
        page.reload()
        sent = page.evaluate("""([mode,setup,spawn])=>{
            const key='wyrm-server-timing-v1', saved=localStorage.getItem(key);
            localStorage.setItem(key,JSON.stringify({version:1,records:[
                {serverKey:Grove.address,intervalMs:34,updatedAt:1}]}));
            const interval=ServerTiming.select(Grove.address).intervalMs;
            if(saved===null)localStorage.removeItem(key);else localStorage.setItem(key,saved);
            if(interval!==7 || ServerTiming.select(Grove.socket).intervalMs!==7 ||
               ServerTiming.select('51.91.19.175:444').intervalMs!==16 ||
               ServerTiming.select('198.244.231.35:444').intervalMs!==34 ||
               ServerTiming.select('132.226.129.231:444').intervalMs!==34)
                throw Error('Incorrect Grove timing scope');
            const sent=[];
            network.connectionTimingMode=mode;
            network.angleIntervalMs=interval;
            network.selectedTarget=Grove.address;
            network.ws={readyState:1,bufferedAmount:0,send:b=>sent.push([t,...b])};
            network.timestampFrames=true;
            for(const bytes of [setup,spawn])
                network.dispatch(new DataView(Uint8Array.from(bytes).buffer),t);
            const p=GameState.player;
            function sample(at,x,y){
                t=at;
                if(mode==='ntl')network.ntl.frame(network,p,t,0,x,y,false,false,false);
                else { AimInput.point(x,y); AimInput.sample(p,t); }
            }
            sample(1000,120,0);
            sample(1006,0,-120);
            sample(1007,0,120);
            sample(1013,0,-120);
            sample(1014,-120,0);
            sample(1021,-120,0);
            if(mode==='ntl'){
                AimInput.bind();
                const timers=new Map();
                let id=0;
                window.setTimeout=(fn,ms)=>{timers.set(++id,{fn,due:t+ms});return id;};
                window.clearTimeout=i=>timers.delete(i);
                const move=(at,x,y)=>{
                    t=at;
                    window.dispatchEvent(new MouseEvent('mousemove',{clientX:480+x,clientY:320+y}));
                };
                move(1022,120,0);
                move(1024,0,-120);
                const pending=timers.get(network.angleTimer);
                if(timers.size!==1 || pending?.due!==1028)throw Error('Expected one queued Grove heading');
                t=pending.due;timers.clear();pending.fn();
                move(1029,0,120);
                sample(1035,0,120);
                if(timers.size)throw Error('Frame left a duplicate Grove heading queued');
            }
            network.clearWorld();
            return sent;
        }""", [mode, setup, spawn])
        expected = [[1000,0],[1007,62],[1014,125]]
        if mode=='ntl':
            expected += [[1028,188],[1035,62]]
        assert sent == expected, (mode,sent)


def check_ntl(page, setup, spawn):
    """Exercise the two independent rate limits and the one-pixel dead zone."""
    page.reload()
    page.click("#btn-settings")
    page.check('input[name="steering-method"][value="ntl"]')
    assert page.is_hidden("#wyrm-steering-controls") and page.locator("#ntl-aim-ms").count() == 0
    page.reload()
    assert page.text_content("#steering-timing-mode").startswith("Auto by server")
    packets = page.evaluate("""([setup,spawn]) => {
        const sent=[];
        network.connectionTimingMode='ntl';
        network.angleIntervalMs=ServerTiming.select("example.test:444").intervalMs;
        network.ws={readyState:1,bufferedAmount:0,send:b=>sent.push([t,...b])};
        network.timestampFrames=true;
        const feed=bytes=>network.acceptFrame(new DataView(Uint8Array.from(bytes).buffer),t);
        feed(setup);feed(spawn);
        Motion.time=t;
        function frame(time,dx,dy){
            t=time;
            window.dispatchEvent(new MouseEvent('mousemove',{clientX:480+dx,clientY:320+dy}));
            advanceWorld(t,GameState.player);
        }
        frame(1000,20,0);
        frame(1034,0,20);
        frame(1035,0,20);
        frame(1070,0,20); // An unchanged sample still starts the next interval.
        frame(1071,-20,0);
        frame(1105,-20,0);
        feed([0,0,69,64]); // Change the server's wanted angle to pi/2.
        frame(1140,1,0);
        const key=type=>window.dispatchEvent(new KeyboardEvent(type,{code:'Space'}));
        key('keydown');
        t=1190; key('keyup');
        frame(1190,1,0);
        frame(1191,1,0);
        network.clearWorld();
        return sent;
    }""", [setup, spawn])
    assert packets == [[1000,0],[1035,62],[1105,125],[1140,62],
                       [1140,253],[1191,254]], packets


def check_audi_motion(page, setup, spawn):
    """Replay Audi's high turn rate, instant reversals and irregular body packets."""
    page.reload()
    page.evaluate("""([setup,spawn])=>{
        setup[19]=3;setup[20]=132; // 0.900 radians per scaled tick.
        function run(audi,method){
            network.clearWorld();network.reset();AimInput.reset();
            network.audiSession=audi?{target:'26.223.173.248:8080'}:null;
            network.connectionTimingMode=method;network.angleIntervalMs=50;
            const wire=[],poses=[];
            network.ws={readyState:1,bufferedAmount:0,send:b=>wire.push([...b])};
            const feed=bytes=>network.dispatch(new DataView(Uint8Array.from(bytes).buffer),t);
            t=1000;feed(setup);feed(spawn);Motion.time=t;
            const p=GameState.player;
            if(OnlineFrames.active()!==(method==='wyrm'))throw Error('Wrong display schedule');
            const ntlPose=audi||method==='ntl';
            if((p.tsp===0)!==ntlPose)throw Error('Wrong movement model at spawn');
            AimInput.usingMouse=true;AimInput.hasAxis=true;
            function advance(dt,x,y){
                t+=dt;AimInput.axisX=AimInput.mouseDX=x;AimInput.axisY=AimInput.mouseDY=y;
                if(method==='wyrm')OnlineFrames.advance(t);
                else advanceWorld(t,p);
                p.update(t);
                poses.push([p.xx,p.yy,p.ang,p.wang,p.ehang,p.drawFaceAngle,p.tsp,p.chl,
                            ...p.segments.flatMap(k=>[k.x,k.y])]);
            }
            advance(8,1000,0);advance(52,-1000,0);
            if(JSON.stringify(wire)!=='[[0],[125]]')throw Error('Reversal was rewritten '+JSON.stringify(wire));
            if(p.ang!==0)throw Error('Local input changed the authoritative heading');
            feed([0,0,55,0,64,94]);advance(8,-1000,0);
            if(Math.abs(p.ang-.9*p.scang*p.spang)>.0001)throw Error('Wrong server turn rate');
            feed([0,0,100,128,128,94]);advance(16,-1000,0);
            for(let i=0;i<86;i++)advance(16,-1000,0);
            if(p.chl<2)throw Error('Head stopped at a missing body update');
            feed([0,0,71,128,0]);advance(200,0,1000);
            feed([0,0,100,64,64,160]);advance(12,0,1000);
            if(network.rejected)throw Error('Movement packet rejected');
            return poses;
        }
        const reference=run(false,'ntl');
        for(const mode of ['wyrm','ntl']){
            const actual=run(true,mode);
            for(let i=0;i<reference.length;i++){
                if(actual[i].length!==reference[i].length ||
                   actual[i].some((v,k)=>!Number.isFinite(v)||Math.abs(v-reference[i][k])>.0001))
                    throw Error(mode+' diverged from NTL pose at frame '+i);
            }
        }
        run(false,'wyrm'); // Same advertised rate on a different server after leaving Audi.
        network.ws=null;network.clearWorld();
    }""", [setup, spawn])


def main():
    zig = sys.argv[1] if len(sys.argv)>1 else "zig"
    setup, spawn = fixture()
    frames = trace()
    with tempfile.TemporaryDirectory() as tmp:
        lib = Path(tmp)/("motion.dll" if sys.platform=="win32" else "motion.so")
        target = ["-target","x86_64-windows-gnu"] if sys.platform=="win32" else []
        subprocess.run([zig,"cc",*target,"-shared","-O3","-ffp-contract=off","-o",str(lib),
                        str(HERE/"movement.c")],check=True)
        api = native(lib)
        try:
            expected = reference(api, spawn, frames)
        finally:
            if sys.platform=="win32":
                import _ctypes
                _ctypes.FreeLibrary(api._handle)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
        page = browser.new_page(viewport={"width":960,"height":640})
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.add_init_script("window.t=1000;performance.now=()=>t;requestAnimationFrame=()=>1;")
        page.goto((HERE.parent/"index.html").as_uri())
        actual = page.evaluate(BROWSER, [setup,spawn,frames])
        check_wyrm_pointer(page, setup, spawn)
        check_missed_paint(page, setup, spawn)
        check_desktop_frame_queue(page, setup, spawn)
        check_desktop_turn_shape(page, setup, spawn)
        check_control_receipts(page, setup, spawn)
        check_grove_interval(page, setup, spawn)
        check_ntl(page, setup, spawn)
        check_audi_motion(page, setup, spawn)
        browser.close()
        assert not errors, errors
    max_head = max_face = max_camera = max_bead = samples = sent = 0
    for i, ((wire, state, beads), (commands, observed, points)) in enumerate(zip(expected, actual)):
        assert commands==wire, (i, commands, wire)
        assert len(beads)==len(points) and len(points)>=2, (i,len(beads),len(points))
        assert all(math.isfinite(x) for x in observed+points)
        sent += len(commands)
        samples += len(points)//2
        max_head=max(max_head, math.dist(state[:2],observed[:2]))
        max_face=max(max_face,*[abs(math.remainder(a-b,2*math.pi)) for a,b in zip(state[2:6],observed[2:6])])
        max_camera=max(max_camera,math.dist(state[9:11],observed[9:11]))
        max_bead=max(max_bead,*[math.dist(beads[j:j+2],points[j:j+2]) for j in range(0,len(points),2)])
        for j in [6,7,8,11,12,13]:
            assert abs(state[j]-observed[j])<.001,(i,j,state[j],observed[j])
    assert len(actual)==len(frames) and sent>100
    assert max_head<.02 and max_face<.002 and max_camera<.02 and max_bead<.03
    print(f"{len(frames)} frames, {sent} identical outgoing commands, {samples} bead positions")
    print(f"Max difference: head {max_head:.6f}, camera {max_camera:.6f}, bead {max_bead:.6f} world units, angle {math.degrees(max_face):.6f} degrees")


if __name__ == "__main__":
    main()
