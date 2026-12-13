"""Build a socket-free target from our pinned, patched Grove tree. Run in grove-web."""
from pathlib import Path
import shutil, subprocess, sys

here=Path(__file__).resolve().parent

base=Path("../grove-sim")
dest=Path("engine")
assert subprocess.check_output(["git","-C",str(base),"diff","HEAD","--","src"]) == Path("../bezel-grove/grove-bots.patch").read_bytes(), "Grove patch mismatch"
client=dest/"src/client"
assert subprocess.check_output(["git","-C",str(base),"rev-parse","HEAD"],text=True).strip()=="5dc153c3b31f6a75c10015c382f47c36679d0a78"
shutil.copytree(base/"src",dest/"src",dirs_exist_ok=True)
shutil.copytree(base/"crates/slither-protocol",dest/"crates/slither-protocol",dirs_exist_ok=True)
shutil.copyfile(base/"Cargo.lock",dest/"Cargo.lock")
shutil.copyfile("../bezel-grove/arena.json",client/"arena.json")
def write(f,s):
    f.write_bytes(s.encode("utf8"))
def change(f,a,b):
    s=f.read_text(encoding="utf8")
    assert s.count(a)==1,a
    write(f,s.replace(a,b))
write(dest/"Cargo.toml",'''[package]
name="slither-sim"
version="0.14.0"
edition="2024"
autobins=false
license="MIT"
[lib]
crate-type=["cdylib"]
[features]
default=["networking","bot"]
networking=[]
bot=[]
[dependencies]
serde={version="1",features=["derive"]}
serde_json={version="1",features=["float_roundtrip"]}
serde_path_to_error="0.1"
slither-protocol={path="crates/slither-protocol"}
[profile.release]
lto="fat"
codegen-units=1
strip="symbols"
panic="abort"
opt-level=3
''')
mod=client/"mod.rs"
for line in ["pub mod network;","pub mod transport;","pub use network::{NetworkBackend, NetworkConfig};"]:
    change(mod,line,"")
change(mod,"BotConfig, BotControl, Host, HostConfig, PlayerConfig, RunningHost","BotConfig, HostConfig, PlayerConfig")
# Keep the same simulation, command dispatch, roster, wire encoder and forager seats.
# Drop the TCP, TLS, WebSocket upgrade, OS threading, sleeping and socket management.
src=client/"server.rs"
lines=src.read_text(encoding="utf8").splitlines()
def lines_of(start,end):
    return "\n".join(lines[start-1:end])+"\n"
assert lines[1220]=="struct Simulation {" and lines[2524]=="struct Bots {"
orig="".join(lines_of(a,b) for a,b in [(1,49),(65,507),(615,714),(1220,1248),(1273,1287),(1399,1771),(2524,2579),(2613,2948)])
orig=orig.replace("self.shared.clock.wall(Instant::now())","self.shared.clock.wall.get()")
setup=lines_of(788,805)
adapter=(here/"browser.rs").read_text(encoding="utf8").replace("// @host_setup",setup)
write(src,orig+adapter)
change(client/"grove.rs",'std::env::var("BEZEL_GROVE_BOTS").as_deref() == Ok("1")','true')
# Both the Small-only replay and full private build use the offline roster.
# Keep placement geometry, wall and path tests, collisions and AI in Grove.
grove=client/"grove.rs"
write(grove,grove.read_text(encoding="utf8")+"\n"+(here/"roster.rs").read_text(encoding="utf8"))
change(grove,"fn coil(count: usize, mut angle: f64, sign: f64)",
             "fn coil(count: usize, mut angle: f64, sign: f64, padding: f64)")
change(grove,"physics::scale(count) + 55.0;","physics::scale(count) + padding;")
change(grove,"= coil(n, 1.5, sign);","= coil(n, 1.5, sign, 55.0);")
change(grove,"else { 1.0 });","else { 1.0 }, padding);")
change(grove,"for _ in 0..32 {","for _ in 0..trials {")
# Host player slots precede all the reserved bot seats.
profile="private_spawn(bot, world.snakes().len() - (slot - bot), &mut random)"
if sys.argv[1:]==["--reference"]:
    change(grove,"let mut count = segments(bot, &mut random);",
           "let (mut count, padding, trials) = "+profile+";")
    current=src.read_text(encoding="utf8")
    start=current.index("        if size!=0 {")
    end=current.index("        let simulation = config.world_config()?",start)
    write(src,current[:start]+'        assert_eq!(size,0);\n'+current[end:])
    raise SystemExit(0)
# A special spawn floor only for the offline dome. Never apply the normal
# fallback to a smaller body there: let the host retry safe admission.
change(grove,"    let mut count = segments(bot, &mut random);",'''    let dome = world.radius() == DOME_RADIUS;
    let (mut count, padding, trials) = if dome {
        (dome_mass(bot,life).segments, 55.0, 32)
    } else {
        '''+profile+'''
    };''')
change(client/"grove.rs","        count /= 2;","        if !dome { count /= 2; }")
write(client/"grove.rs",(client/"grove.rs").read_text(encoding="utf8")+(here/"dome.rs").read_text(encoding="utf8"))
change(client/"simulation/remote.rs","        let pose = grove_pose.map_or_else",'''        let dome = slot >= b.player_latency.slots && b.world.radius()==crate::client::grove::DOME_RADIUS;
        if dome && grove_pose.is_none() { return Err("Waiting for safe Battledome spawn".into()); }
        let pose = grove_pose.map_or_else''')
change(client/"simulation/remote.rs","        if appearance.owner {",'''        if dome {
            let m=crate::client::grove::dome_mass(slot-b.player_latency.slots,b.slots[slot].life);
            b.world.set_dome_join_mass(slot,m.fam);
        }
        if appearance.owner {''')
with (dest/"src/simulator.rs").open("a",encoding="utf8",newline="\n") as file:
    file.write("""
impl Simulator {
    pub(crate) fn set_dome_join_mass(&mut self, slot:usize, fam:f64) {
        let s=&mut self.snakes[slot];
        s.fam=fam;
        Self::update_mass(s);
    }
}
""")

# Optional test-only export. Exercise the actual Grove mass conversion for
# every sample rather than maintaining a second table of fam values.
if sys.argv[1:]==["--validate-dome"]:
    with (client/"grove.rs").open("a",encoding="utf8",newline="\n") as file:
        file.write("""
#[unsafe(no_mangle)]
pub extern "C" fn starting_score(bot:usize, life:u32) -> u32 {
    let mass=dome_mass(bot,life as u64);
    physics::score(mass.segments,mass.fam) as u32
}
""")
    change(dest/"src/simulator.rs","        s.fam=fam;\n        Self::update_mass(s);",
           """        s.fam=fam;
        Self::update_mass(s);
        assert!(matches!(s.score as u32,1000|2000|3000|4000|6200));""")
