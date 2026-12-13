"""Regression replays for arena shortcuts and passive steering, using local fixtures."""
from pathlib import Path
from contextlib import contextmanager
import os
import subprocess
from websockets.sync.client import connect
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright
from rain_replay import play

PAGE = (Path(__file__).resolve().parents[1] / "index.html").as_uri()


@contextmanager
def local_bot(page):
    directory = Path(__file__).resolve().parents[1] / "guard"
    proc = subprocess.Popen(["node", "server.cjs"], cwd=directory, text=True,
                            env={**os.environ,"GUARD_PORT":"0"}, stdout=subprocess.PIPE)
    sockets = []
    routes = []
    try:
        port = int(proc.stdout.readline().split()[-1])
        def bridge(route):
            routes.append(route)
            query = urlsplit(route.url).query
            socket = connect(f"ws://127.0.0.1:{port}/bezel-guard?{query}", proxy=None,
                             origin="https://bezelsnake.io", subprotocols=["bezel-guard-v1"])
            sockets.append(socket)
            def forward(packet):
                socket.send(packet)
                route.send(socket.recv(timeout=2))
            route.on_message(forward)
            route.on_close(lambda *_: socket.close())
        page.route_web_socket("**/bezel-guard*", bridge)
        yield routes
    finally:
        for socket in sockets:
            socket.close()
        proc.terminate()
        proc.wait(timeout=5)


def key_twice(page, key):
    page.keyboard.press(key)
    page.keyboard.press(key)


def choose_guard(page):
    page.click("#btn-settings")
    assert page.locator("#guard-length").input_value()=="2000"
    page.locator("#guard-length").focus()
    page.keyboard.press("End")
    assert page.locator("#guard-length-value").inner_text()=="10,000"
    page.check("input[name=guard-mode][value=ntl]")
    assert page.locator("#guard-length").is_hidden()
    assert page.locator("#guard-ntl").is_visible()
    assert page.evaluate("readSettings().guardMode==='ntl' && readSettings().kioskLength===10000")
    page.click("#btn-home")
    page.click("#btn-settings")
    assert page.is_checked("input[name=guard-mode][value=ntl]")
    assert page.is_checked("input[name=steering-method][value=wyrm]")
    page.check("input[name=guard-mode][value=wyrm]")
    assert page.locator("#guard-length").input_value()=="10000"
    page.check("input[name=guard-mode][value=ntl]")
    page.click("#btn-home")


def guard_round(page,routes):
    # Guards use a remote service, so replay these inputs in a synthetic online
    # round. Use the local food helper only to populate a controlled scene.
    page.evaluate("""()=>{
        window.sceneBuilder=new FoodArena('small','hex');
        sceneBuilder.start();
        GameState.privateArena=null;
        network.connectionTimingMode='wyrm';
        AimInput.bind();
    }""")
    page.focus("#game-canvas")
    page.keyboard.press("t")
    assert not page.evaluate("!!ArenaTools.guard")
    page.keyboard.press("t")
    page.wait_for_function("ArenaTools.guard?.phase==='Foraging'",polling=20)
    page.evaluate("const p=GameState.player;sceneBuilder.addFood(p.x+180,p.y+80,8,0,clock())")
    page.wait_for_function("ArenaTools.guard.angle>.25 && ArenaTools.guard.angle<.6",polling=20)
    page.evaluate("""()=>{
        const p=GameState.player,x=p.x+120,y=p.y+12;
        const other=sceneBuilder.makeSnake(900,'Replay',0,x,y,Math.PI,
            [{x:x+84,y},{x:x+42,y}]);
        other.sp=12;other.ehang=Math.PI;
    }""")
    page.wait_for_function("GameState.inputs.boost && Math.abs(ArenaTools.guard.angle)>1",polling=20)
    page.evaluate("GameState.snakes.delete(900)")
    page.mouse.move(210, 310)
    assert not page.evaluate("!!ArenaTools.guard")
    assert not page.evaluate("GameState.inputs.boost")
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
    page.evaluate("""()=>{
        const p=GameState.player;
        p.score=2100;
        p.pts=Array.from({length:48},(_,i)=>{
            const a=(i/48)*TAU;
            return {xx:p.xx+130*Math.sin(a),yy:p.yy+130*(1-Math.cos(a)),fx:0,fy:0};
        });
    }""")
    page.wait_for_function("ArenaTools.guard?.phase==='Kiosking'",polling=20)
    routes[-1].close(code=1012,reason="Fixture restart")
    page.wait_for_function("!ArenaTools.guard && !GameState.inputs.boost",polling=20)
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
    key_twice(page, "t")
    page.wait_for_function("ArenaTools.guard?.phase==='Foraging'",polling=20)
    assert page.evaluate("ArenaTools.guard.packet[8+8]>0")
    key_twice(page, "t")
    assert not page.evaluate("!!ArenaTools.guard || GameState.inputs.boost")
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


def phone_round(browser):
    page=browser.new_page(viewport={"width":320,"height":640},is_mobile=True,has_touch=True)
    page.add_init_script("requestAnimationFrame=()=>1")
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.route("https://ntl-slither.com/**",lambda route:route.fulfill(json=[
        {"nick":parse_qs(urlsplit(route.request.url).query)["nick"][0]}]))
    touch=page.context.new_cdp_session(page)
    with local_bot(page) as routes:
        page.goto(PAGE)
        assert page.is_hidden("#phone-actions")
        play(page)
        assert page.is_hidden("#team-toggle")
        bot=page.locator("#phone-bot")
        eyes=page.locator("#phone-eyes")
        b=bot.locator("span").bounding_box()
        e=eyes.locator("span").bounding_box()
        assert b["y"]==e["y"] and e["x"]-(b["x"]+b["width"])==30
        contact={"id":2,"x":e["x"]+10,"y":e["y"]+12}
        steer={"id":1,"x":150,"y":340}
        touch.send("Input.dispatchTouchEvent",{"type":"touchStart","touchPoints":[steer]})
        touch.send("Input.dispatchTouchEvent",{"type":"touchStart","touchPoints":[steer,contact]})
        assert page.evaluate("!!ArenaTools.eyes && !!TouchControls.steering && !GameState.inputs.boost")
        touch.send("Input.dispatchTouchEvent",{"type":"touchCancel","touchPoints":[]})
        assert eyes.get_attribute("aria-pressed")=="false" and not page.evaluate("!!ArenaTools.eyes")
        eyes.tap()
        assert not page.evaluate("!!ArenaTools.eyes")
        bot.tap()
        page.wait_for_function("ArenaTools.guard?.phase==='Foraging'",polling=20)
        assert bot.get_attribute("aria-pressed")=="true"
        bot.tap()
        assert not page.evaluate("!!ArenaTools.guard")
        # The online replay supplies frames directly. Attach a stub transport
        # so the on-screen Leave button exercises its actual online path.
        page.evaluate("network.ws={readyState:1,bufferedAmount:0,close(){},send(){}}")
        page.tap("#private-leave")
        page.tap("#btn-settings")
        page.locator("#team-id").fill("0123456789test123")
        page.locator("#team-key").fill("0123456789test456")
        page.tap("#team-connect")
        page.wait_for_function("TeamClient.snapshot().chatAvailable",polling=20)
        page.tap("#btn-home")
        play(page)
        team=page.locator("#team-toggle")
        t=page.locator("#team-toggle-label").bounding_box()
        assert t["x"]==b["x"] and t["y"]>=b["y"]+b["height"]
        team.tap()
        page.wait_for_function("ArenaTools.guard?.phase==='Foraging'",polling=20)
        assert page.is_visible("#team-panel") and page.is_visible("#team-guard-status")
        page.locator("#team-chat-input").fill("Replay only")
        page.tap("#team-chat-send")
        assert page.locator("#team-chat-input").input_value()==""
        page.tap("#team-panel-close")
        count=len(routes)
        team.tap()
        assert len(routes)==count and bot.get_attribute("aria-pressed")=="true"
        # Simulate keyboard-reduced landscape space and check the composer is reachable.
        page.set_viewport_size({"width":667,"height":290})
        page.tap("#team-chat-input")
        page.tap("#team-panel-close")
        page.locator("#game-canvas").tap(position={"x":260,"y":170})
        assert not page.evaluate("!!ArenaTools.guard")
        team.tap()
        page.wait_for_function("ArenaTools.guard?.phase==='Foraging'",polling=20)
        routes[-1].close(code=1012,reason="Fixture restart")
        page.wait_for_function("!ArenaTools.guard",polling=20)
        assert bot.get_attribute("aria-pressed")=="false" and "Bot off" in page.inner_text("#team-guard-status")
        page.tap("#team-panel-leave")
        assert team.is_hidden()
        assert not errors,errors
    page.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome",args=["--enable-unsafe-swiftshader"])
        page=browser.new_page(viewport={"width":960,"height":640})
        page.add_init_script("requestAnimationFrame=()=>1")
        errors=[]
        page.on("pageerror",lambda e:errors.append(str(e)))
        with local_bot(page) as routes:
            page.goto(PAGE)
            assert page.is_hidden("#phone-actions")
            guard_round(page,routes)
            assert parse_qs(urlsplit(routes[-1].url).query)=={"bot":["wyrm"],"kiosk":["2000"]}
            choose_guard(page)
            online_round(page)
            assert parse_qs(urlsplit(routes[-1].url).query)=={"bot":["ntl"]}
        assert not errors,errors
        phone_round(browser)
        browser.close()
    print("Arena shortcut, coil, clearance, online heading and one-shot chat replays passed.")
