"""Regression replays for arena shortcuts and passive steering, using local fixtures."""
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright
from rain_replay import play

PAGE = (Path(__file__).resolve().parents[1] / "index.html").as_uri()


def key_twice(page, key):
    page.keyboard.press(key)
    page.keyboard.press(key)


def private_round(page):
    page.click("#btn-private")
    page.click("#private-form [type=submit]")
    page.evaluate("GameState.privateArena.pendingBots=0")
    page.focus("#game-canvas")
    page.keyboard.press("t")
    assert not page.evaluate("!!ArenaTools.guard")
    page.keyboard.press("t")
    assert page.evaluate("ArenaTools.guard.phase") == "Foraging"
    assert page.evaluate("""()=>{
        const a=GameState.privateArena,p=GameState.player;
        a.addFood(p.x+40,p.y+20,4,0,clock());
        return ArenaTools.guard.heading(p,clock()+120)>0;
    }""")
    page.mouse.move(210, 310)
    assert not page.evaluate("!!ArenaTools.guard")
    key_twice(page, "k")
    assert page.evaluate("ArenaTools.assist")
    page.evaluate("drawWorld(clock())")
    assert page.is_visible("#spine-overlay")
    key_twice(page, "k")
    page.keyboard.down("r")
    page.evaluate("drawWorld(clock())")
    assert page.is_visible("#spine-overlay") and not page.evaluate("ArenaTools.assist")
    page.keyboard.up("r")
    assert page.is_hidden("#spine-overlay")
    key_twice(page, "t")
    result = page.evaluate("""()=>{
        const p=GameState.player,arena=GameState.privateArena,g=ArenaTools.guard;
        const start=clock()+200;arena.lastTime=start;
        p.score=100;g.heading(p,start+200);
        if(!g.center)throw Error('no early coil');
        p.sct=40;p.score=1100;p.syncSize();g.center=null;
        // Leave enough simulated time for the full body to pass its start point.
        for(let i=1;i<=1650;i++){
            if(!arena.tick(start+i*16))throw Error('unprovoked death');
        }
        const r=(p.sct+p.fam)*p.msl/TAU;
        return [g.phase,Math.hypot(p.x-g.center.x,p.y-g.center.y)/r];
    }""")
    assert result[0] == "Kiosking" and .85 < result[1] < 1.15, result
    assert page.evaluate("""()=>{
        const p=GameState.player,r=85;const x=p.x+160,y=p.y;
        const other={x:x+r,y,radius:15,segments:Array.from({length:121},(_,i)=>({
            x:x+r*Math.cos(i*TAU/120),y:y+r*Math.sin(i*TAU/120)
        }))};
        GameState.snakes.set(-10,other);
        const g=new MassGuard();g.heading(p,clock());
        if(!g.peer || g.phase!=='Kiosking beside a coil')return false;
        const outside=Math.hypot(g.center.x-x,g.center.y-y)>g.peer.r+(p.sct+p.fam)*p.msl/TAU;
        other.segments=other.segments.slice(0,54);
        GameState.snakes.delete(-10);
        return outside && !g.kiosk(other);
    }""")
    assert page.evaluate("""()=>{
        const me={x:0,y:0,radius:10};
        function wall(x){return {radius:10,segments:[{x,y:-100},{x,y:100}]}}
        const left=wall(-15),right=wall(15);GameState.snakes.set(-1,left);GameState.snakes.set(-2,right);
        const narrow=Spine.guides(me,1);
        for(const pt of right.segments)pt.x+=5;
        const wider=Spine.guides(me,1);
        GameState.snakes.delete(-1);GameState.snakes.delete(-2);
        return narrow.length===1&&!narrow[0].fits&&wider.length===1&&wider[0].fits;
    }""")
    page.keyboard.press("Escape")
    assert page.is_hidden("#spine-overlay") and not page.evaluate("!!ArenaTools.guard")


def online_round(page):
    polls = []

    def fixture_team(route):
        query = parse_qs(urlsplit(route.request.url).query)
        polls.append(query.get("msg", [""])[0])
        route.fulfill(json=[{"nick": query["nick"][0]}])

    page.route("https://ntl-slither.com/**", fixture_team)
    play(page)
    page.focus("#game-canvas")
    assert page.evaluate("""TeamClient.connect({teamId:'0123456789test123',authKey:'0123456789test456'})""")
    page.evaluate("""()=>{
        Settings.eyeAnnouncement=true;Settings.eyeMessage='Help, I am trapped';saveSettings();
        network.ws={readyState:1,bufferedAmount:0,send(data){window.sent.push([...data])}};
        window.sent=[];AimInput.point(1000,0);AimInput.mouseDX=1000;
    }""")
    for mode in ("wyrm", "ntl"):
        page.evaluate("mode=>network.connectionTimingMode=mode",mode)
        page.keyboard.down("e")
        assert page.evaluate("!!ArenaTools.eyes")
        assert page.evaluate("""()=>{
            const p=GameState.player;sent.length=0;
            for(let i=1;i<12;i++){
                const t=clock()+50*i;
                if(network.connectionTimingMode==='ntl'){
                    const a=ArenaTools.axis(p,t,1000,0);
                    network.ntl.frame(network,p,t,5,a.x,a.y,false,false,false);
                }else AimInput.sample(p,t);
            }
            return sent.some(row=>row.length===1&&row[0]>90&&row[0]<165)
        }"""), mode
        page.keyboard.up("e")
        assert not page.evaluate("!!ArenaTools.eyes")
    assert not page.evaluate("Settings.eyeAnnouncement || readSettings().eyeAnnouncement")
    page.wait_for_timeout(4200)
    assert sum(bool(m) for m in polls) == 1, polls
    page.evaluate("TeamClient.leave();network.endpoint='139.84.170.60:444'")
    page.keyboard.down("e")
    assert not page.evaluate("!!ArenaTools.eyes")
    page.keyboard.up("e")
    page.evaluate("$('team-panel').hidden=false")
    key_twice(page,"t")
    assert not page.evaluate("!!ArenaTools.guard")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome",args=["--enable-unsafe-swiftshader"])
        page=browser.new_page(viewport={"width":960,"height":640})
        page.add_init_script("requestAnimationFrame=()=>1")
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(PAGE)
        private_round(page)
        online_round(page)
        assert not errors,errors
        browser.close()
    print("Arena shortcut, coil, clearance, online heading and one-shot chat replays passed.")
