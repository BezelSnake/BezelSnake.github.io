"""Play Grove from a cold tab with Chrome's network disabled. No live game connections."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright

GAME = Path(__file__).resolve().parents[1]


class Local(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def offline(browser, url, phone=False):
    context = browser.new_context(viewport=dict(width=390 if phone else 960, height=844 if phone else 620),
                                  is_mobile=phone, has_touch=phone)
    errors = []
    def tab():
        page = context.new_page()
        page.set_default_timeout(15000)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda c: print(c.text[:300]) if c.type=="error" and "resource" not in c.text else None)
        page.on("websocket", lambda socket: errors.append(socket.url))
        page.on("request", lambda r: errors.append(r.url) if not r.url.startswith(url) else None)
        return page
    first = tab()
    first.goto(url, wait_until="domcontentloaded")
    first.wait_for_function("navigator.serviceWorker.controller && $('offline-ready').textContent.includes('Ready')")
    first.close()
    context.set_offline(True)
    page = tab()
    touch=context.new_cdp_session(page) if phone else None
    page.goto(url, wait_until="domcontentloaded")
    page.wait_for_function("typeof AppUI!=='undefined' && !!OnlineMotion.api")
    page.evaluate("Settings.rainEnabled=true")
    def dialog():
        if not page.is_visible('#btn-private'):
            page.click('#home-more')
        page.click('#btn-private')
        assert page.locator('#private-mode option').all_text_contents()==[
            "132.226.129.231:443 - Offline", "Infinite Food Gen"]
        assert page.locator('#private-mode').input_value()=='grove'
        assert page.locator('#private-size').input_value()=='small'
        assert page.locator('#private-size option:disabled').count()==0
        assert page.is_hidden('#private-advanced')

    def leave():
        page.keyboard.press('Escape')
        page.wait_for_function("!GameState.player && !network.ws && !GameState.privateArena")
        assert page.evaluate("network.connectionTimingMode==='wyrm' && Settings.steeringMethod==='wyrm' && AimInput.eventName!=='mousemove'")

    sizes=[('small',20,3400),('normal',30,4164),('large',40,4808),('dome',10,2400)]
    for size,n,radius in sizes[:1] if phone else sizes:
        dialog()
        page.select_option('#private-size',size)
        page.click('#private-form button[type=submit]')
        try:
            page.wait_for_function("!network.ws || (!!GameState.player && GameState.food.size>0 && network.txAngles>0)",timeout=32000)
            assert page.evaluate("!!network.ws")
        except Exception:
            print(size,errors,page.evaluate("[$('status-text').textContent,network.rx,network.rejected,network.ws?.bots,network.txAngles]"))
            raise
        assert page.evaluate("()=>[network.ws?.bots,GameState.protocol,network.connectionTimingMode,AimInput.eventName,network.rejected,Settings.steeringMethod,ArenaBoundary.sample(clock())?.serverRadius,network.angleIntervalMs,gl.getError()]")==[n,19,'ntl','mousemove',0,'wyrm',radius,7,0]
        assert page.is_hidden('#phone-bot') and page.is_hidden('#team-toggle')
        if size=='small':
            if phone:
                page.wait_for_function("document.elementFromPoint(125,320).id==='game-canvas'")
                for kind,x,y in [('touchStart',125,320),('touchMove',180,365)]:
                    touch.send('Input.dispatchTouchEvent',dict(type=kind,touchPoints=[dict(id=1,x=x,y=y)]))
                assert page.evaluate('TouchControls.heading!==null'), page.evaluate("[GameState.player?.dead,RoundWatch.active,TouchControls.steering,document.elementFromPoint(125,320)?.id]")
                touch.send('Input.dispatchTouchEvent',dict(type='touchEnd',touchPoints=[]))
            else:
                page.mouse.move(200,120)
                page.keyboard.down("Space")
                page.wait_for_function("network.txBoosts>0 && network.txAngles>1")
                page.keyboard.up("Space")
                page.keyboard.press('t')
                page.keyboard.press('t')
                assert page.evaluate("!ArenaTools.guard")
            page.wait_for_function("network.lastPong!==null")
        entry = page.evaluate("network.ws.entryTick")
        assert entry > (n-1)*500/7-2
        if size=='small':
            # The default path should run the server beyond its opening admissions.
            assert entry > 1400
            page.evaluate("window.groveWorker=network.ws.worker")
        print('touch' if phone else 'desktop',size,n,radius,page.evaluate('network.lastPong'), 'entry tick',entry)
        leave()
        if size=='small':
            # Rejoin with a fresh human seat while preserving the running bots.
            dialog()
            page.click('#private-form button[type=submit]')
            page.wait_for_function("!!GameState.player && network.lastPong!==null")
            assert page.evaluate("network.ws.worker===window.groveWorker && network.ws.bots===20 && network.rejected===0")
            assert page.evaluate("network.ws.entryTick")>entry
            assert page.is_hidden('#grove-early')
            leave()

    if not phone:
        dialog()
        page.select_option('#private-mode','food')
        assert page.is_visible('#private-advanced')
        page.click('#private-form button[type=submit]')
        page.mouse.move(440,200)
        page.wait_for_function("GameState.privateArena?.controls.txAngles>0 && GameState.food.size>0")
        assert page.evaluate("network.connectionTimingMode==='ntl' && !network.ws && GameState.privateArena.controls.angleIntervalMs===16")
        leave()
        # Cancel during pre-warm. A late worker reply must never start a round.
        dialog()
        page.evaluate("$('private-form').requestSubmit();network.leave()")
        page.wait_for_timeout(650)
        assert page.evaluate("!GameState.player && !network.ws && !$('btn-play').disabled && !GroveSocket.room")
        dialog()
        page.click('#private-close')
        page.wait_for_function('!GroveSocket.room')
        dialog()
        page.click('#private-form button[type=submit]')
        page.click('#grove-early')
        page.wait_for_function("!!GameState.player && network.lastPong!==null")
        assert page.evaluate('network.ws.bots===20 && network.ws.entryTick<30000 && network.rejected===0')
        leave()
    context.close()
    assert not errors, errors


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1",0), partial(Local,directory=GAME.parent)) as server:
        Thread(target=server.serve_forever,daemon=True).start()
        try:
            with sync_playwright() as pw:
                browser=pw.chromium.launch(channel="chrome",args=["--enable-gpu","--enable-unsafe-swiftshader"])
                for phone in [False,True]:
                    offline(browser,f"http://127.0.0.1:{server.server_port}/bezelsnake/",phone)
                browser.close()
        finally:
            server.shutdown()
    print('Passed offline reload, map sizes, private controls, transport isolation and exit checks.')
