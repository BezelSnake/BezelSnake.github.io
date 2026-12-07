"""Exercise Rain controls against a local WebSocket fixture. No bots or provider requests."""
from pathlib import Path
from playwright.sync_api import sync_playwright

from replay import fixture

PAGE = (Path(__file__).resolve().parents[1] / "index.html").as_uri()
SERVER = "wss://snakeyrain.com:8421/"


def play(page):
    page.evaluate("""frames=>{
        network.selectedTarget='test.example:444';
        network.spawnPacket=network.buildSpawnPacket('Replay');
        for(const a of frames) network.dispatch(new DataView(Uint8Array.from(a).buffer));
        OnlineFrames.stop();
    }""", fixture())


def check(browser):
    page = browser.new_page(viewport={"width": 1024, "height": 700})
    page.add_init_script("requestAnimationFrame=()=>1")
    errors, packets, peers = [], [], []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def serve(peer):
        peers.append(peer)

        def receive(data):
            packets.append(bytes(data))
            if data[0] == ord("a"):
                peer.send(b"l\x01\x0c\x00")
        peer.on_message(receive)

    page.route_web_socket(SERVER, serve)
    page.goto(PAGE)
    page.click("#btn-settings")
    assert page.is_visible("#desktop-experiment") and not page.is_checked("#responsive-face")
    assert not page.is_checked("#setting-low-latency") and not page.is_checked("#rain-enabled")
    page.check("#rain-enabled")
    page.locator("#rainSettle").fill("400")
    page.locator("#rainOpacity").fill("70")
    page.locator("#rain-mode-color").fill("#81bdf5")
    page.click("#btn-home")
    play(page)
    page.evaluate("network.serverProfile={kind:'official'};RainHUD.enter()")
    assert "public arenas" in page.locator("#rain-message").inner_text()
    assert page.is_visible("#rain-bar")
    assert page.locator("#rain-bar").evaluate("e=>getComputedStyle(e).opacity") == "0.7"
    assert not peers
    page.click("#rain-count")
    page.wait_for_function("$('rain-login').textContent==='Log out'", polling=20)
    page.wait_for_timeout(50)
    assert len(peers) == 1
    assert [chr(p[0]) for p in packets] == list("aBTcSr")
    assert packets[1] == b"B\x0c\x00"
    assert packets[-1] == b"r\x0ctest.example\x03444"
    assert page.locator("#rain-count").get_attribute("data-pending") == "true"
    assert page.locator("#rain-count").inner_text().endswith("0")
    page.locator("#rain-count").click()
    assert len([p for p in packets if p[:1]==b"r"]) == 1
    page.wait_for_timeout(1050)
    page.locator("#rain-count").click()
    page.wait_for_timeout(50)
    assert len([p for p in packets if p[:1]==b"r"]) == 2
    peers[0].send(b"w\x01")
    peers[0].send(b"i\x07\x00")
    page.wait_for_function("$('rain-count').textContent.endsWith('7')",polling=20)
    # Eight fast taps preview Tornado. Only the final settled command reaches the wire.
    page.evaluate("()=>{for(let i=0;i<8;i++)$('rain-mode').click()}")
    assert page.locator("#rain-mode").inner_text() == "Tornado"
    page.wait_for_timeout(200)
    assert not any(p[:1] == b"d" for p in packets)
    page.wait_for_timeout(310)
    assert [p for p in packets if p[:1] == b"d"] == [b"d\x09"]
    assert any(p[:1] == b"o" and len(p)==5 for p in packets)
    peers[0].send(b"g\x09")
    page.click("#rain-boost")
    peers[0].send(b"b\x01")
    page.wait_for_function("$('rain-boost').textContent==='Boost'",polling=20)
    page.click("#rain-boost")
    peers[0].send(b"b\x00")
    assert [p for p in packets if p[:1]==b"b"] == [b"b\x01",b"b\x00"]
    page.click("#rain-count")
    peers[0].send(b"w\x00")
    peers[0].send(b"i\x00\x00")
    page.wait_for_function("$('rain-count').textContent.endsWith('0')",polling=20)
    page.locator("#rain-count").click()
    page.wait_for_timeout(50)
    peers[0].send(b"d\x0cArena banned")
    page.wait_for_function("$('rain-message').textContent==='Arena banned'",polling=20)
    page.locator("#rain-count").click()
    assert len([p for p in packets if p[:1]==b"r"]) == 3
    page.click("#rain-mode")
    page.evaluate("RainHUD.leave()")
    page.wait_for_timeout(520)
    assert len([p for p in packets if p[:1]==b"d"])==1
    assert packets[-1][:1]==b"r" and page.is_hidden("#rain-bar")
    page.reload()
    page.click("#btn-settings")
    assert page.is_checked("#rain-enabled") and page.input_value("#rain-mode-color")=="#81bdf5"
    page.click("#btn-reset-settings")
    assert not page.is_checked("#rain-enabled") and page.is_hidden("#rain-options")
    assert not errors,errors
    page.close()


def mobile_layout(browser):
    page=browser.new_page(viewport={"width":320,"height":640},is_mobile=True,has_touch=True)
    page.add_init_script("requestAnimationFrame=()=>1")
    page.goto(PAGE)
    page.click("#btn-settings")
    assert page.is_hidden("#desktop-experiment") and page.is_checked("#setting-low-latency")
    page.uncheck("#setting-low-latency")
    page.reload()
    page.click("#btn-settings")
    assert not page.is_checked("#setting-low-latency")
    page.check("#rain-enabled")
    page.check('[name="touch-mode"][value="button"]')
    page.check('[name="boost-side"][value="left"]')
    page.click("#btn-home")
    play(page)
    bar=page.locator("#rain-bar").bounding_box()
    zoom=page.locator("#mobile-zoom").bounding_box()
    boost=page.locator("#touch-boost").bounding_box()
    full=page.locator("#fullscreen").bounding_box()
    assert bar["y"]+bar["height"]<=zoom["y"] and boost["x"]<10
    page.evaluate("()=>{for(let i=0;i<6;i++)$('rain-mode').click()}")
    last=page.locator("#rain-login").bounding_box()
    assert bar["x"]>=0 and last["x"]+last["width"]<=full["x"]
    page.close()


if __name__=="__main__":
    with sync_playwright() as p:
        browser=p.chromium.launch(channel="chrome",args=["--enable-unsafe-swiftshader"])
        check(browser)
        mobile_layout(browser)
        browser.close()
    print("Rain control and mobile layout replays passed.")
