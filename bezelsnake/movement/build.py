"""Embed the online engine using Python 3 and Zig 0.13.0: python build.py [path-to-zig]."""
import base64
from pathlib import Path
import subprocess
import sys
import tempfile

here = Path(__file__).resolve().parent
page = here.parent / "index.html"
start = '<script id="wyrm-movement-wasm" type="application/octet-stream">'
with tempfile.TemporaryDirectory() as tmp:
    module = Path(tmp) / "movement.wasm"
    subprocess.run([sys.argv[1] if len(sys.argv) > 1 else "zig", "cc",
                    "-target", "wasm32-wasi", "-mexec-model=reactor", "-O3",
                    "-ffp-contract=off", "-Wl,--strip-all", "-o", str(module),
                    str(here / "movement.c")], check=True)
    encoded = base64.b64encode(module.read_bytes()).decode("ascii")
html = page.read_bytes()
before, marker, tail = html.partition(start.encode())
_, end, after = tail.partition(b"</script>")
if not marker or not end:
    sys.exit("Missing movement module slot in index.html")
page.write_bytes(before + marker + encoded.encode() + end + after)
