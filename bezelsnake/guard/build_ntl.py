"""Build the private decision engine from an installed NTL 9.79 main-mt.js."""
import hashlib
from pathlib import Path
import sys

source = Path(sys.argv[1]).read_bytes()
if hashlib.sha256(source).hexdigest() != "337cc80fcdc7d643c4ed59fbd0a48c3338afcdce3a4d34281591e8ffdc88c2d9":
    sys.exit("Expected the pinned NTL 9.79 source.")
source = source.decode()
start = source.index("canvas={jK:function")
bot_start = source.index("},bot={", start) + 2
end = source.index(';jQuery("#login").append("")', bot_start)
helpers = source[start:bot_start]


def math_method(name):
    start = helpers.index(name + ":function(")
    body = helpers.index("{", start)
    depth = 1
    for pos in range(body + 1, len(helpers)):
        depth += (helpers[pos] == "{") - (helpers[pos] == "}")
        if depth == 0:
            return helpers[start:pos+1]
    raise ValueError(name)


used = ["circle", "hY", "q$", "D3", "F3", "SY", "f$", "i6", "c$"]
canvas = "const canvas={tY:{x:0,y:0,ang:0}," + ",".join(map(math_method, used)) + "};\n"
engine = "// NTL MOD 9.79 by [NTL] Nothing To Lose. Server decision routines.\n"
engine += canvas + "const " + source[bot_start:end] + ";\n"
Path(__file__).with_name("ntl-engine.js").write_text(engine, encoding="utf-8")
