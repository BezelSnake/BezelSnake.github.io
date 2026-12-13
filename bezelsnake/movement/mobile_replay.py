"""Exercise real touch contacts in Chromium. Run with the replay.py dependencies."""
from pathlib import Path

from playwright.sync_api import sync_playwright

from replay import fixture


def check(browser):
    context = browser.new_context(viewport={"width": 390, "height": 844},
                                  is_mobile=True, has_touch=True,
                                  user_agent="Mozilla/5.0 (Linux; Android 14) Chrome/130 Mobile")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    # Manually render one frame when needed. A long bot match must not affect gesture timing.
    page.add_init_script("requestAnimationFrame=()=>1")
    page.goto((Path(__file__).resolve().parents[1] / "index.html").as_uri())
    client = context.new_cdp_session(page)

    def fingers(kind, *points):
        client.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [
            {"x": x, "y": y, "id": finger} for finger, x, y in points]})

    def boost():
        return page.evaluate("GameState.inputs.boost")

    def snapped(key, value):
        page.locator("#" + key).fill(str(value))
        assert page.evaluate("Settings." + key) == value

    assert page.locator("#android-cutout").is_visible()
    assert page.evaluate("document.documentElement.scrollHeight===innerHeight && $('screen-home').scrollHeight<=$('screen-home').clientHeight+1")
    page.locator("#home-more").tap()
    assert page.locator("#edit-skin").is_visible()
    page.locator("#home-more").tap()
    page.locator("#fullscreen").tap()
    assert page.evaluate("!!document.fullscreenElement")
    page.locator("#fullscreen").tap()
    page.locator("#btn-settings").tap()
    assert page.locator("#tap-options").is_visible() and page.locator("#button-options").is_hidden()
    snapped("tapGap", 500)
    snapped("tapHold", 325)
    snapped("touchGain", 2)
    page.locator("#btn-home").tap()
    page.locator("#btn-private").tap()
    page.select_option("#private-mode","food")
    page.locator("#private-form [type=submit]").tap()
    bar=page.locator("#mobile-zoom")
    rect=bar.bounding_box()
    assert rect and rect["y"]<=4 and abs(rect["x"]+rect["width"]/2-195)<1
    fingers("touchStart",(1,167,22))
    fingers("touchMove",(1,193,22))
    page.wait_for_function("zoomTarget/CONFIG.DEFAULT_ZOOM > .8",polling=10)
    first_scale=page.evaluate("zoomTarget")
    fingers("touchMove",(1,194,22))
    page.wait_for_function("before=>zoomTarget>before",arg=first_scale,polling=10)
    assert page.evaluate("!TouchControls.steering && !GameState.inputs.boost && zoomTarget===CONFIG.CAMERA_ZOOM")
    fingers("touchEnd")
    fingers("touchStart", (1, 105, 400))
    assert not boost()
    initial = page.evaluate("TouchControls.heading")
    vector = page.evaluate("[TouchControls.steering.vx,TouchControls.steering.vy]")
    fingers("touchMove", (1, 145, 422))
    assert page.evaluate("TouchControls.heading") != initial
    after = page.evaluate("[TouchControls.steering.vx,TouchControls.steering.vy]")
    assert abs(after[0] - vector[0] - 80) < .01 and abs(after[1] - vector[1] - 44) < .01
    page.evaluate("drawWorld(performance.now())")
    assert page.locator("#touch-arrow").is_visible()
    fingers("touchEnd")
    assert not boost()
    heading = page.evaluate("TouchControls.heading")
    fingers("touchStart", (1, 150, 490))
    assert abs(page.evaluate("TouchControls.heading") - heading) < .00001 and not boost()
    fingers("touchEnd")
    fingers("touchStart", (1, 150, 490))
    assert boost()
    fingers("touchCancel")
    assert not boost() and page.locator("#touch-arrow").is_hidden()
    fingers("touchStart", (1, 150, 490))
    page.wait_for_timeout(360)
    fingers("touchEnd")
    fingers("touchStart", (1, 150, 490))
    assert not boost(), "Long first contact counted as a tap"
    fingers("touchEnd")
    page.wait_for_timeout(530)
    fingers("touchStart", (1, 150, 490))
    assert not boost(), "Expired double tap"
    fingers("touchCancel")
    page.locator("#private-leave").tap()
    page.locator("#btn-settings").tap()
    page.locator('[name=touch-mode][value=button]').check()
    snapped("boostSize", 68)
    snapped("boostOpacity", 45)
    assert page.locator("#tap-options").is_hidden()
    page.once("dialog", lambda dialog: dialog.dismiss())
    page.locator("#miss-boost").click()
    assert not page.locator("#miss-boost").is_checked()

    def play():
        page.locator("#btn-home").click()
        page.locator("#btn-private").click()
        page.select_option("#private-mode","food")
        page.locator("#private-form [type=submit]").click()

    play()
    button = page.locator("#touch-boost").bounding_box()
    circle = page.locator("#touch-boost span").bounding_box()
    assert button["width"] - circle["width"] >= 32 and circle["width"] == 68
    bx, by = circle["x"]-7, circle["y"] + circle["height"]/2
    fingers("touchStart", (1, bx, by))
    assert boost()
    fingers("touchStart", (1, bx, by), (2, 110, 360))
    assert page.evaluate("TouchControls.steering!==null")
    fingers("touchEnd")
    assert not boost()
    # Lift contacts individually in both orders; CDP touchEnd lifts the whole group.
    page.evaluate("""()=>{
        function event(target,type,id,x=120,y=440){
            target.dispatchEvent(new PointerEvent(type,{pointerType:'touch',pointerId:id,
                clientX:x,clientY:y,isPrimary:id===1,bubbles:true,cancelable:true}));
        }
        for(const first of [1,2]){
            event(canvas,'pointerdown',1);
            event($('touch-boost'),'pointerdown',2);
            event(window,'pointerup',first);
            if(GameState.inputs.boost!==(first===1) || !!TouchControls.steering!==(first===2))
                throw Error('Lifting one contact disrupted the other');
            event(window,'pointerup',3-first);
            if(GameState.inputs.boost || TouchControls.steering)throw Error('Stuck contact');
        }
    }""")
    fingers("touchStart", (1, 100, 350))
    fingers("touchMove", (1, 115, 355))
    fingers("touchStart", (1, 115, 355), (2, 265, 350))
    page.wait_for_timeout(160)
    assert not boost(), "Experiment ran without opt-in"
    fingers("touchEnd")
    page.locator("#private-leave").tap()
    page.locator("#btn-settings").tap()
    page.once("dialog", lambda dialog: dialog.accept())
    page.locator("#miss-boost").click()
    assert page.locator("#miss-boost").is_checked()
    play()
    fingers("touchStart", (1, 100, 350))
    fingers("touchStart", (1, 100, 350), (2, 265, 350))
    page.wait_for_timeout(160)
    assert not boost(), "Two resting contacts caused a boost"
    fingers("touchMove", (1, 115, 355), (2, 265, 350))
    assert boost()
    fingers("touchMove", (1, 115, 355), (2, 285, 350))
    page.wait_for_function("!GameState.inputs.boost", polling=10, timeout=1500)
    assert not boost(), "A moving second finger kept boosting"
    fingers("touchEnd")
    page.locator("#private-leave").click()
    page.locator("#btn-settings").click()
    page.locator('[name=mobile-zoom-edge][value=bottom]').check()
    play()
    rect=bar.bounding_box()
    assert rect and abs(rect["y"]+rect["height"]-844)<1 and abs(rect["x"]+rect["width"]/2-195)<1
    page.locator("#private-leave").click()
    page.locator("#btn-settings").click()
    page.locator('[name=mobile-zoom-method][value=pinch]').check()
    assert page.locator("#miss-boost").is_disabled() and not page.locator("#miss-boost").is_checked()
    play()
    assert bar.is_hidden()
    fingers("touchStart",(1,100,400))
    fingers("touchStart",(1,100,400),(2,200,400))
    initial,heading=page.evaluate("[zoomTarget,TouchControls.heading]")
    fingers("touchMove",(1,85,400),(2,230,400))
    page.wait_for_function("before=>Math.abs(zoomTarget/before-1.45)<.001",arg=initial,polling=10)
    fingers("touchMove",(1,105,400),(2,185,400))
    page.wait_for_function("before=>Math.abs(zoomTarget/before-.8)<.001",arg=initial,polling=10)
    assert page.evaluate("TouchControls.heading")==heading and not boost()
    fingers("touchEnd")
    assert page.evaluate("!TouchControls.pinch && !TouchControls.steering && !TouchControls.lastTap")
    # First finger lifts mid-pinch. The remaining finger resumes from its new
    # position with precisely the aim vector from before the pinch.
    page.evaluate("""()=>{
        const fire=(type,id,x,y)=>canvas.dispatchEvent(new PointerEvent(type,{
            pointerType:'touch',pointerId:id,clientX:x,clientY:y,bubbles:true,cancelable:true}));
        fire('pointerdown',10,110,400);fire('pointerdown',11,210,430);
        const s=TouchControls.steering,oldX=s.vx,oldY=s.vy;
        fire('pointermove',11,245,435);
        fire('pointerup',10,110,400);
        if(TouchControls.pinch || s.id!==11 || s.vx!==oldX || s.vy!==oldY)throw Error('Pinch handoff jumped');
        fire('pointermove',11,248,439);
        if(Math.abs(s.vx-oldX-3*Settings.touchGain)>.001 ||
           Math.abs(s.vy-oldY-4*Settings.touchGain)>.001)throw Error('Steering resumed from stale coordinates');
        fire('pointercancel',11,248,439);
    }""")
    page.reload()
    assert page.evaluate("Settings.mobileZoomMethod==='pinch' && Settings.mobileZoomEdge==='bottom'")
    assert page.evaluate("!TouchControls.experimental && Settings.mobileBoostMode==='button' && Settings.touchGain===2 && Settings.boostOpacity===45")
    # Same arrow input enters both existing online modes through their normal controls.
    for mode in ("wyrm", "ntl"):
        page.reload()
        page.evaluate("""([mode,packets])=>{
            Settings.steeringMethod=network.connectionTimingMode=mode;AimInput.bind();
            window.wire=[];network.ws={readyState:1,bufferedAmount:0,send:b=>wire.push([...b])};
            for(const bytes of packets)network.dispatch(new DataView(Uint8Array.from(bytes).buffer));
        }""", [mode, fixture()])
        fingers("touchStart", (1, 125, 440))
        fingers("touchMove", (1, 40, 560))
        page.wait_for_timeout(80)  # Wyrm and NTL each gate outbound headings.
        page.evaluate("advanceWorld(performance.now(), GameState.player)")
        assert page.evaluate("!AimInput.usingMouse && AimInput.hasAxis && AimInput.mouseDX<0 && AimInput.mouseDY>0 && !GameState.inputs.boost")
        assert page.evaluate("wire.some(b=>b.length===1 && b[0]>62 && b[0]<125)"), (mode, page.evaluate("wire"))
        fingers("touchCancel")
        # A confirmed mobile Wyrm turn may be submitted half a 60 Hz frame
        # after the previous extra draw. NTL continues through its regular path.
        page.evaluate("""mode=>{
            const t=performance.now();
            performance.now=()=>t;
            Motion.time=t-10;OnlineFrames.lastExtra=OnlineFrames.lastDraw=t-10;
            OnlineFrames.period=1000/60;OnlineFrames.gpuReady=()=>true;
            let draws=0;
            OnlineFrames.drawBetween=()=>{draws++};
            network.timestampFrames=true;
            network.lastAngle=62;
            network.acceptFrame(new DataView(Uint8Array.of(0,0,52,64).buffer),t);
            if(draws!==(mode==='wyrm'?1:0))throw Error('Unexpected confirmed-turn redraw in '+mode);
        }""",mode)
    page.reload()
    for width, height in [(844,390),(667,375),(568,320),(740,280),(320,568),(360,740),(390,844)]:
        page.set_viewport_size({"width":width,"height":height})
        assert page.evaluate("document.documentElement.scrollWidth===innerWidth && $('screen-home').scrollHeight<=$('screen-home').clientHeight+1"), (width, height)
        if width > height:
            assert page.evaluate("""() => {
                const rect = s => document.querySelector(s).getBoundingClientRect();
                const [skin,join,results] = ['.home-skin','.home-join','.home-round'].map(rect);
                return skin.width>0 && results.width>0 && skin.right<=join.left && join.right<=results.left &&
                    skin.top===join.top && join.top===results.top && rect('#btn-private').bottom<=innerHeight;
            }"""), (width, height)
    assert not errors, errors
    context.close()
    print("Mobile replay passed: private, Wyrm and NTL touch, fullscreen, layout, boost, settings and opt-in.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
        check(browser)
        browser.close()
