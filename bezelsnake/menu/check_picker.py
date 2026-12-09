"""Exercise the home form and its server picker without opening a game connection."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from time import time

from playwright.sync_api import sync_playwright


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check(browser, url, touch):
    context = browser.new_context(viewport={"width": 390 if touch else 1364, "height": 766},
                                  is_mobile=touch, has_touch=touch)
    rows = [{"id": n, "v4": f"192.0.2.1:{n}", "v6": f"[2001:db8::1]:{n}",
             "ms": None if n == 6003 else 7000 - n} for n in [2407, *range(6000, 6020)]]
    context.route("**/bezel-arenas.json", lambda r: r.fulfill(json={"updated": int(time()*1000), "rows": rows},
                  headers={"Access-Control-Allow-Origin": "*"}))
    context.route("**/bezel-route-time", lambda r: r.abort())
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url)
    page.evaluate("network.connect = address => { window.joined = address }")
    field = page.locator("#input-server")
    field.focus()
    page.wait_for_function("document.querySelectorAll('.arena-result').length===21")
    assert page.locator(".arena-id").all_text_contents() == [
        str(r["id"]) for r in sorted(rows, key=lambda r: r["ms"] if r["ms"] is not None else float("inf"))]
    assert page.evaluate("""() => {
        const list = document.querySelector('#arena-options'), menu = document.querySelector('#menu-overlay');
        const height = menu.scrollHeight, top = menu.scrollTop;
        list.scrollTop = 160;
        return list.scrollTop > 0 && menu.scrollHeight === height && menu.scrollTop === top;
    }""")
    field.press_sequentially("240")
    assert field.input_value() == "2407" and field.evaluate("e=>e.selectionStart") == 3
    field.press("Backspace")
    assert field.input_value() == "240" and page.locator(".arena-id").count() == 1
    field.fill("6")
    assert field.input_value() == "6" and page.locator(".arena-id").count() == 20
    field.press("ArrowDown")
    field.press("Enter")
    assert field.input_value() == "6019" and page.locator("#arena-picker").is_hidden()
    page.locator("#btn-play").click()
    assert page.evaluate("window.joined") == "192.0.2.1:6019"
    field.fill("240")
    addr = page.locator(".arena-v6")
    (addr.tap if touch else addr.click)()
    page.locator("#btn-play").click()
    assert page.evaluate("window.joined") == "[2001:db8::1]:2407"
    field.fill("192.0.2.52:444")
    field.press("Escape")
    page.locator("#btn-play").click()
    assert page.evaluate("window.joined") == "192.0.2.52:444"
    page.evaluate("""() => {
        GameState.player={id:123,score:1089};GameState.protocol=19;RoundStats.begin();
        network.dispatch(new DataView(Uint8Array.of(0,0,107,0,123,0,0,10).buffer));
        network.dispatch(new DataView(Uint8Array.of(0,0,107,0,124,0,0,11).buffer));
        RoundStats.finish();RoundStats.render();GameState.player=null;
    }""")
    assert page.locator("#last-round-boops").text_content() == "10"
    assert not errors, errors
    context.close()


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(root))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"])
            for touch in (False, True):
                check(browser, f"http://127.0.0.1:{server.server_port}/", touch)
            browser.close()
        server.shutdown()
    print("Home picker passed on desktop and touch.")
