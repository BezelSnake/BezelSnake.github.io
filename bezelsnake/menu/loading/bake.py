"""Rebuild the startup sprites with the private-arena renderer (Playwright, Chrome, Pillow)."""
from base64 import b64decode
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from threading import Thread
from PIL import Image
from playwright.sync_api import sync_playwright

here = Path(__file__).resolve().parent
root = here.parents[1]
with ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(root))) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader","--use-angle=swiftshader"])
        page = browser.new_page()
        page.route("https://**", lambda route: route.abort())
        page.add_init_script("window.requestAnimationFrame=()=>1")
        page.goto(f"http://127.0.0.1:{server.server_port}/")
        result = page.evaluate((here/"bake.js").read_text())
        browser.close()
    server.shutdown()
images = [Image.open(BytesIO(b64decode(s.split(",",1)[1]))).convert("RGBA") for s in result["pngs"]]
sheet = Image.new("RGBA", (images[0].width, images[0].height * 12))
for i, image in enumerate(images[:12]):
    sheet.paste(image, (0, image.height*i))
# Thirteen beads make one lighting cycle. Tile that middle section at runtime.
period = round(13 * 6/14.5 * result["diameter"]/2)
sheet.crop((0,0,201,sheet.height)).save(here/"heads.webp", quality=90, method=6)
sheet.crop((200,0,200+period,sheet.height)).save(here/"bodies.webp", quality=90, method=6)
images[-2].save(here/"coil.webp", lossless=True)
# The arena renders additive pellets onto black. Recover coverage for composition
# over the menu as the background recedes.
spill = images[-1].convert("RGBA")
def glow(pixel):
    r,g,b,_ = pixel
    a = max(r,g,b)
    return (round(r*255/a),round(g*255/a),round(b*255/a),a) if a else (0,0,0,0)
spill.putdata([glow(pixel) for pixel in spill.getdata()])
spill.save(here/"spill.webp", quality=92)
print("Rendered diameter", result["diameter"])
