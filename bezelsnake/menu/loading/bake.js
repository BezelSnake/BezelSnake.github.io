async () => {
    await beadImage.decode();
    const arena = new PrivateArena('large','bots','hex');
    const batch = Object.create(Renderer.prototype);
    const gl = document.createElement('canvas').getContext('webgl2', {alpha:true, antialias:true});
    batch.initObjects(gl, createProgram(vsObj, fsObj, gl), 8192);
    gl.enable(gl.BLEND);
    const origin = arena.radius;
    const zoom = CONFIG.DEFAULT_ZOOM * 1.25;
    function snake(mass, skin) {
        const count = arena.scoreBase.findIndex(base => (base-1)*15-5 >= mass);
        const trail = Array.from({length:count}, (_,i)=>({x:origin+25*(count-1-i), y:origin}));
        const s = arena.makeSnake(64100, '', 0, origin, origin, Math.PI, trail);
        s.beads = [skin];
        return s;
    }
    function draw(w,h,camX,camY,snakes,gaze,foodOnly=false) {
        gl.canvas.width=w; gl.canvas.height=h; gl.viewport(0,0,w,h);
        gl.clearColor(0,0,0,foodOnly?1:0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        batch.renderWyrm(camX,camY,w/zoom,h/zoom,createOrthoMatrix(0,w/zoom,h/zoom,0,-1,1),
            {preview:true,transparent:true,privateArena:arena,pixelSize:1/zoom,snakes,food:[],gaze});
        return gl.canvas.toDataURL();
    }
    const pngs=[];
    const s=snake(8000,7), step=s.wsep;
    s.segments=Array.from({length:Math.ceil(1600/step)},(_,i)=>({x:origin+i*step,y:origin}));
    s.visualHead={x:origin,y:origin,angle:Math.PI};
    for(const colour of [7,22,12,18,26,25,23,16,21,17,8,34]){
        s.beads=[colour];
        pngs.push(draw(1460,128,origin-64/zoom,origin-64/zoom,[s],Math.PI));
    }
    const small=snake(1000,1);
    small.beads=[1,1,1,1,1,1,0,0,0,0,0,0,2,2,2,2,2,2];
    const radius=small.radius, outer=(91/zoom)-radius, pitch=radius/Math.PI*.93;
    let theta=0;
    const coil=[];
    while(outer-pitch*theta>1){
        const r=outer-pitch*theta;
        coil.push({x:origin+r*Math.cos(theta),y:origin+r*Math.sin(theta)});
        theta+=small.wsep/Math.hypot(r,pitch);
    }
    small.segments=coil;
    const head=coil[0], neck=coil[1], gaze=Math.atan2(head.y-neck.y,head.x-neck.x);
    small.visualHead={...head,angle:gaze};
    pngs.push(draw(256,256,origin-128/zoom,origin-128/zoom,[small],gaze));
    // The explosion is sampled by the same body-drop algorithm as a private bot kill.
    arena.loseBot(small,clock()-2000);
    pngs.push(draw(256,256,origin-128/zoom,origin-128/zoom,[],gaze,true));
    return {pngs,diameter:2*s.radius*zoom};
}
