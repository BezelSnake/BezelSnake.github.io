"""Check normalized and bundled map packets, world resets and independent HUD timing."""
from pathlib import Path
from playwright.sync_api import sync_playwright

page_url = (Path(__file__).resolve().parents[1] / "index.html").as_uri()

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"])
    page = browser.new_page()
    page.goto(page_url)
    page.evaluate("""() => {
        const assert=(ok,message)=>{if(!ok)throw Error(message)};
        const cells=()=>Array.from(arenaMap.cells||[]).flatMap((v,i)=>v?[i]:[]);
        const send=(cmd,...payload)=>network.dispatch(new DataView(Uint8Array.of(0,0,cmd.charCodeAt(0),...payload).buffer));
        const expect=(...indexes)=>assert(String(cells())===String(indexes),'Map cells: '+cells());
        GameState.protocol=19;
        send('V',64);assert(network.rejected===1,'Delta needs base');
        send('u',64,129,32);expect(0,9);
        send('U',0,16,255,64);expect(128);
        send('M',0,16,255,1,64);expect(129);
        send('V',255,1,96);expect(128);
        send('L',2,0,3,64,64,32);expect(1,7,8);
        const before=network.rejected;
        send('L',2,0,3,64,64);send('V',255);send('M',2,1,64);
        assert(network.rejected===before+3,'Malformed packets rejected');expect(1,7,8);
        // A snapshot and XOR patch carried by the same game message.
        network.handleMessage(new DataView(Uint8Array.of(0,4,77,0,4,64,34,86,96).buffer));
        expect(14);assert(!network.unknown.has('V'),'Normal dispatch');
        const actor={visualHead:{x:100,y:100,angle:0}};
        const arena={centerX:100,baseRadius:100,serverRadius:100};
        const draw=t=>arenaMap.draw(t,actor,arena,[],false,()=>{});
        const pixel=(x,y)=>arenaMap.markers.getImageData(2*x,2*y,1,1).data[3];
        draw(100);const light=arenaMap.intensity[14];
        assert(light>0 && light<1 && pixel(90,90)>0,'First visible frame and head');
        actor.visualHead.x=125;draw(116);
        assert(pixel(112,90)>0 && pixel(90,90)===0,'Local marker moved between HUD ticks');
        assert(arenaMap.intensity[14]>light && arenaMap.cells[14]===1,'Remote cells fade between snapshots');
        send('V',32);draw(132);
        assert(arenaMap.intensity[14]>0 && arenaMap.cells[14]===0,'Remote cell fades out');
        network.clearWorld();assert(arenaMap.size===0 && pixel(112,90)===0,'World reset');
        const far={lastRender:null,x:150,y:150,segments:[],
            pts:[{xx:180,yy:140},{xx:160,yy:145},{xx:150,yy:150}]};
        arenaMap.draw(200,actor,arena,[far],true,()=>{});
        const pixels=arenaMap.ctx.getImageData(0,0,256,256).data;
        const visible=pixels.filter((a,i)=>i%4===3 && a>0).length;
        assert(visible>35,'Off-camera private snake has a body trace');
        arena.serverRadius=80;draw(216);
        assert(arenaMap.radius>80,'Changing rim is smoothed');
        for(let i=0;i<20;i++)draw(232+16*i);
        assert(arenaMap.radius===80,'Map settles at the new radius');
    }""")
    browser.close()
print("Minimap packet, local marker, private arena and radius checks passed.")
