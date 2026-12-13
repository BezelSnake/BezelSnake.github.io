"""Run the appearance and death tests without a game server or team credentials."""
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]


def serve(route):
    url = urlsplit(route.request.url)
    path = (ROOT / (url.path.lstrip("/") or "index.html")).resolve()
    if url.hostname == "arena.test" and ROOT in path.parents and path.is_file():
        route.fulfill(path=path)
    else:
        route.abort()


def check(page):
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.route("**/*", serve)
    page.goto("https://arena.test/")
    page.wait_for_function("!!OnlineMotion.api")
    assert page.evaluate("Settings.watchSeconds") == 5
    page.click('[data-quick="skin"]')
    page.fill("#studio-code", "abc123")
    page.click('button[data-tab="tags"]')
    assert page.locator("#tags-grid [data-id]").count() == 164
    assert page.locator("#tags-grid .locked-group button").count() == 76
    page.locator("#tags-grid .locked-group button").first.click()
    assert page.is_visible("#look-tip")
    page.click("#look-tip button")
    page.click("#tag-source [data-art-import]")
    assert page.is_visible("#art-import")
    # Import a blank in-memory fixture. No third-party assets are needed.
    page.evaluate("""async()=>{
        const sheet=document.createElement('canvas');sheet.width=sheet.height=2048;
        const png=await new Promise(resolve=>sheet.toBlob(resolve));
        const transfer=new DataTransfer();
        transfer.items.add(new File([png],'wyrm_tags.png',{type:'image/png'}));
        const field=document.querySelector('#art-files');
        field.files=transfer.files;field.dispatchEvent(new Event('change'));
    }""")
    page.wait_for_function("document.querySelector('#art-status').textContent.includes('saved')")
    page.reload()
    page.wait_for_function("document.querySelector('#tag-source-note').textContent.includes('164 local')")
    page.click('[data-quick="tags"]')
    page.click("#tag-source [data-art-import]")
    page.click("#art-delete")
    page.wait_for_function("document.querySelector('#art-status').textContent.includes('restored')")
    page.click("#art-done")
    # Verify the public and free tag wire headers independently from the reader.
    assert page.evaluate("""() => {
        const skin=ArenaSkin.block();
        for(const b of document.querySelectorAll('#tags-grid [data-id]')){
            b.click();
            const id=Number(b.dataset.id), free=id<60;
            for(const preset of [true,false]){
                const block=Wardrobe.encodeTag(preset?[]:ArenaSkin.block(),0);
                const prefix=[free?254:255,free?18:38,preset?0:255,0,0,0,free?id:id-200,0];
                if(prefix.some((x,i)=>block[i]!==x))return false;
                if(!preset&&skin.slice(8).some((x,i)=>block[i+8]!==x))return false;
                const v=new DataView(Uint8Array.from(block).buffer);
                if(Wardrobe.decodeTag(v,0,block.length).id!==id)return false;
            }
        }
        return true;
    }""")
    page.click('button[data-tab="cosmetics"]')
    assert page.locator("#cosmetics-grid .locked-group button").count() == 15
    assert page.evaluate("""() => {
        const slots=document.querySelectorAll('#cosmetics-grid [data-id]');
        for(const b of slots){
            b.click();
            const id=Number(b.dataset.id), packet=network.buildSpawnPacket('A');
            if(packet[28]!==id||packet[32]||packet[33]||packet[34])return false;
            const bytes=Uint8Array.from(Wardrobe.encodeTag(ArenaSkin.block(),0,true));
            const view=new DataView(bytes.buffer);
            if(Wardrobe.decodeTag(view,0,bytes.length,true).backup!==id)return false;
            if(Wardrobe.decodeTag(view,0,bytes.length,false).backup!==255)return false;
        }
        return slots.length;
    }""") == 32
    page.click("#studio-done")
    page.click("#btn-settings")
    page.click("#marker-picker summary")
    page.fill("#marker-search", "741")
    page.click("#map-id-741")
    assert page.locator("#marker-grid button:visible").count() == 1
    page.reload()
    page.wait_for_function("!!OnlineMotion.api")
    assert page.evaluate("[ArenaSkin.encode(),Wardrobe.tagId,Wardrobe.cosmetic,Settings.markerId]") == [
        "abc123", 303, 7, 741
    ]
    # The service and credentials are synthetic. No team requests leave the page.
    assert page.evaluate("""async()=>{
        const server='192.0.2.5:444';
        let query;
        const c=createTeamClient({
            readPresence:()=>({nickname:'Test',server,markerId:Settings.markerId,
                cosmetic:Wardrobe.cosmetic,tagId:Wardrobe.tagId,x:40,y:20}),
            fetcher:async u=>{
                query=Object.fromEntries(new URL(u).searchParams);
                return new Response(JSON.stringify([query,
                    {...query,nick:'ABCDEFGHOther',sid:'123',di:'0',tg:'200',cs:'8',valx:'110',valy:'100'},
                    {...query,nick:'IJKLMNOPElse',srv:'192.0.2.6:444',valx:'66',valy:'77'}]));
            },randomBytes:n=>new Uint8Array(n)
        });
        await c.connect({teamId:'example-team-name',authKey:'example-credential'});
        const view=c.snapshot();c.leave();
        const ctx=document.createElement('canvas').getContext('2d');
        network.selectedTarget=server;TeamArena.draw(ctx,view,1);network.selectedTarget='';
        const ink=(x,y)=>ctx.getImageData(x,y,1,1).data[3];
        const peer=view.members[1];
        return [query.di,query.tg,query.cs,peer.markerId,peer.tagId,peer.cosmetic,
            ink(110,100)>0,ink(40,20),ink(66,77)];
    }""") == ["741", "303", "7", 0, 200, 8, True, 0, 0]
    for seconds in [0, 1, 10]:
        page.evaluate("""seconds=>{
            Settings.watchSeconds=seconds;
            new FoodArena('large','hex').start();
            GameState.player.x=GameState.player.xx=0;
            GameState.player.y=GameState.player.yy=0;
        }""", seconds)
        if seconds:
            page.wait_for_selector("#watch-skip")
            assert page.evaluate("GameState.player.dead && GameState.food.size>0")
            if seconds == 10:
                page.click("#watch-skip")
        page.wait_for_function("!GameState.player", timeout=4500)
        assert page.evaluate("!RoundWatch.active && !GameState.privateArena && !gl.getError()")
    assert not errors, errors


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"])
        check(browser.new_page(service_workers="block", viewport={"width": 1152, "height": 720}))
        browser.close()
    print("Appearance, team icons and after-death checks passed.")
