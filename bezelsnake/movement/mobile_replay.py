"""Exercise real touch contacts in Chromium. Run with the replay.py dependencies."""
import math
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
    assert page.evaluate("phoneInput && requestedLowLatency && Settings.phoneLowLatency && !Settings.lowLatency")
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
    page.locator("#private-form [type=submit]").tap()
    page.locator("#phone-zoom summary").tap()
    page.locator("#phone-zoom-slider").fill("5")
    assert page.evaluate("Settings.phoneZoom===5 && Math.abs(zoomTarget-.043)<1e-6 && !TouchControls.steering && !GameState.inputs.boost")
    page.locator("#phone-zoom-slider").fill("85")
    page.locator("#phone-zoom summary").tap()
    fingers("touchStart", (1, 105, 400))
    assert not boost()
    initial = page.evaluate("TouchControls.heading")
    vector = page.evaluate("[TouchControls.steering.vx,TouchControls.steering.vy]")
    fingers("touchMove", (1, 145, 422))
    assert page.evaluate("TouchControls.heading") != initial
    after = page.evaluate("[TouchControls.steering.vx,TouchControls.steering.vy]")
    expected = math.atan2(vector[1]+44,vector[0]+80)
    assert abs(math.atan2(after[1],after[0])-expected)<.01
    assert math.hypot(*after)<=16.01
    fingers("touchMove", (1, 320, 422))
    fingers("touchMove", (1, 307, 422))
    page.wait_for_function("AimInput.axisX < -900", polling=10)
    assert page.locator("#touch-arrow").is_visible(), "Visual input waited for a world frame"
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
    # At the default gain a long sweep used to require dragging all the way back.
    page.evaluate("Settings.touchGain=1")
    fingers("touchStart", (1,80,490))
    fingers("touchMove", (1,290,490))
    page.wait_for_function("AimInput.axisX>950", polling=10)
    fingers("touchMove", (1,277,490))
    page.wait_for_function("AimInput.axisX < -950", polling=10)
    fingers("touchCancel")
    page.evaluate("Settings.touchGain=2")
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
        page.locator("#btn-home").tap()
        page.locator("#btn-private").tap()
        page.locator("#private-form [type=submit]").tap()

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
    page.reload()
    assert page.evaluate("!TouchControls.experimental && Settings.mobileBoostMode==='button' && Settings.touchGain===2 && Settings.boostOpacity===45")
    # Same arrow input enters both existing online modes through their normal controls.
    for mode in ("wyrm", "ntl"):
        page.reload()
        page.evaluate("""([mode,packets])=>{
            Settings.steeringMethod=network.connectionTimingMode=mode;AimInput.bind();
            network.angleIntervalMs=33;
            window.wire=[];network.ws={readyState:1,bufferedAmount:0,send:b=>wire.push([...b])};
            for(const bytes of packets)network.dispatch(new DataView(Uint8Array.from(bytes).buffer));
        }""", [mode, fixture()])
        fingers("touchStart", (1, 125, 440))
        fingers("touchMove", (1, 40, 560))
        # Neither rendering nor physics gets a frame here. Both wire gates must still drain.
        page.wait_for_function("wire.some(b=>b.length===1 && b[0]>62 && b[0]<125)", polling=10, timeout=1500)
        assert page.evaluate("!AimInput.usingMouse && AimInput.hasAxis && AimInput.mouseDX<0 && AimInput.mouseDY>0 && !GameState.inputs.boost")
        assert page.evaluate("wire.some(b=>b.length===1 && b[0]>62 && b[0]<125)"), (mode, page.evaluate("wire"))
        fingers("touchCancel")
    fingers("touchStart", (1,125,440))
    page.evaluate("""()=>{
        const p=GameState.player,ws=network.ws,contact=TouchControls.steering.id;
        const device=PhoneDisplay;
        for(let i=0;i<180;i++)device.observe(i*16);
        device.observe(3600);
        if(device.backedOff)throw Error('Normal frames or a single stall disabled the display');
        for(let i=1;i<=70;i++)device.observe(3600+i*40);
        if(!device.backedOff || requestedLowLatency || Settings.phoneLowLatency ||
           gl.getContextAttributes().desynchronized || gl.canvas===canvas ||
           GameState.player!==p || network.ws!==ws || TouchControls.steering.id!==contact)
            throw Error('Live display fallback lost the match or touch, or retained the low-latency context');
        if(!drawWorld(performance.now()) || gl.getError()!==gl.NO_ERROR)throw Error('Fallback render failed');
    }""")
    fingers("touchMove", (1, 225, 440))
    assert page.evaluate("AimInput.axisX>800")
    fingers("touchEnd")
    page.reload()
    assert page.evaluate("!requestedLowLatency && Settings.phoneZoom===85")
    for width, height in [(844,390),(667,375),(568,320),(320,568),(360,740),(390,844)]:
        page.set_viewport_size({"width":width,"height":height})
        assert page.evaluate("document.documentElement.scrollWidth===innerWidth && $('screen-home').scrollHeight<=$('screen-home').clientHeight+1"), (width, height)
    assert not errors, errors
    context.close()
    print("Mobile replay passed: 1x reversal after a 210 px sweep and 13 px return, between-frame headings, live display fallback, zoom, boost and layout.")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
        check(browser)
        browser.close()
