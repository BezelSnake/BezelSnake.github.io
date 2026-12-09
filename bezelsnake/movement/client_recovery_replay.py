"""Check arena graphics recovery, food-sector eviction, and normal cached return visits."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright
from replay import fixture

GAME = Path(__file__).resolve().parents[1]


def check_game(browser, low_latency):
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("localStorage.setItem('wyrm-web-settings-v1',JSON.stringify({lowLatency:" +
                         str(low_latency).lower() + "}))")
    page.goto((GAME / "index.html").as_uri())
    page.evaluate("""frames=>{
        network.ws={readyState:1,bufferedAmount:0,send(){}};
        for(const data of frames)network.dispatch(new DataView(Uint8Array.from(data).buffer));
        window.actor=GameState.player;window.socket=network.ws;
        window.loss=gl.getExtension('WEBGL_lose_context');
    }""", fixture())
    page.wait_for_function("renderer.beadReady && arenaMap.lastDraw>0")
    for _ in range(2):
        page.evaluate("loss.loseContext()")
        page.wait_for_selector("#graphics-status", state="visible")
        page.evaluate("loss.restoreContext()")
        page.wait_for_function("renderer?.beadReady && !gl.isContextLost() && $('graphics-status').hidden")
        assert page.evaluate("""()=>{
            if(actor!==GameState.player || socket!==network.ws)return false;
            drawWorld(clock());
            const values=new Uint8Array(64*64*4);
            gl.readPixels(canvas.width/2-32,canvas.height/2-32,64,64,gl.RGBA,gl.UNSIGNED_BYTE,values);
            return gl.getError()===gl.NO_ERROR && new Set(values).size>40;
        }""")
    page.evaluate("""()=>{
        // Force an incomplete low-latency target as on a memory-constrained GPU.
        const original=gl.checkFramebufferStatus;
        Graphics.lowLatencyAccepted=true;
        if(renderer.presentTarget)renderer.presentTarget.width=0;
        gl.checkFramebufferStatus=()=>gl.FRAMEBUFFER_INCOMPLETE_ATTACHMENT;
        try{
            if(!drawWorld(clock()) || Graphics.lowLatencyAccepted || GameState.player!==actor || network.ws!==socket)
                throw Error('Optional framebuffer failure interrupted play');
        }finally{gl.checkFramebufferStatus=original}
        const food=(cmd,...args)=>network.parseFood(cmd,new DataView(Uint8Array.of(0,0,0,...args).buffer));
        const check=(ok,label)=>{if(!ok)throw Error(label)};
        for(const version of [11,19]){
            GameState.protocol=version;GameState.sectorSize=256;
            if(version===19){
                food('F',0,1,3,10,10,12,3,11,12,13);food('F',3,4,3,4,7,12);
                food('f',0,1,10,10,3,12);food('c',0,1,11,12);
            }else{
                food('F',3,0,10,1,10,12,3,0,11,1,12,13,3,3,4,4,7,12);
                food('f',3,0,10,1,10,12);food('c',0,11,1,12);
            }
            check(GameState.food.size===2 && network.foodSectors.size===2,'Duplicate or eaten pellet');
            const visible=[...network.foodInView(0,256,128,128)];
            check(visible.length===1 && visible[0].x===10,'Wrong camera sector');
            food('w',0,1);food('w',0,1);
            check(GameState.food.size===1 && network.foodSectors.size===1,'Wrong sector eviction');
            network.clearWorld();check(!network.foodSectors.size,'Index survived leave');
        }
    }""")
    page.close()
    assert not errors, errors


class CachedGame(SimpleHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if path in ("/bezelsnake/", "/bezelsnake/menu/home.js"):
            version = self.server.version
            is_page = path.endswith("/")
            source = GAME / ("index.html" if is_page else "menu/home.js")
            body = source.read_bytes()
            if is_page:
                body = body.replace(b"<head>", f'<head><meta name="test-version" content="{version}">'.encode())
            else:
                body += f"\nwindow.menuTestVersion={version};".encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html" if is_page else "application/javascript")
            self.send_header("Cache-Control", "public, max-age=86400")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            super().do_GET()

    def log_message(self, *args):
        pass


def check_return_visit(browser):
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(CachedGame, directory=GAME.parent)) as server:
        server.version = 1
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{server.server_port}/bezelsnake/"
            page = browser.new_page()
            page.goto(url)
            page.wait_for_function("navigator.serviceWorker.controller && window.menuTestVersion===1")
            page.evaluate("localStorage.setItem('return-visit-check','kept')")
            server.version = 2
            page.goto("about:blank")
            page.goto(url)
            assert page.locator('meta[name="test-version"]').get_attribute("content") == "2"
            assert page.evaluate("menuTestVersion===2 && localStorage.getItem('return-visit-check')==='kept'")
            page.close()
        finally:
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader"])
        for low_latency in (False, True):
            check_game(browser, low_latency)
        check_return_visit(browser)
        browser.close()
    print("Graphics restoration, sector indexing and cached return visits passed.")
