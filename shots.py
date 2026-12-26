import os,time,json,threading,http.server,functools
from playwright.sync_api import sync_playwright
os.makedirs('out',exist_ok=True);log=open('out/log.txt','w')
def say(*a): print(*a);print(*a,file=log,flush=True)
H=functools.partial(http.server.SimpleHTTPRequestHandler,directory='app');threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1',8123),H).serve_forever,daemon=True).start()
B='http://127.0.0.1:8123/radar.html'
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader'])
    c=b.new_context(viewport=dict(width=402,height=720),device_scale_factor=2,geolocation=dict(latitude=43.43,longitude=-96.7),permissions=['geolocation'],timezone_id='America/Chicago',service_workers='block')
    g=c.new_page();g.on('pageerror',lambda e:say('ERR',e));g.on('console',lambda m:say(m.type,m.text[:300]) if m.type in('error','warning') and 'GPU stall' not in m.text else None);g.goto(B+'?storm=derecho')
    g.wait_for_function("window.radarTest&&radarTest.frames.length>=10",timeout=60000)
    def go(n,z=None,ce=None,w=5000):
        if z: g.evaluate("([z,c])=>radarTest.map.jumpTo({zoom:z,center:c})",[z,ce])
        g.wait_for_timeout(w);g.screenshot(path=f'out/{n}.png')
    def info(): return g.evaluate("({m:radarTest.motion,w:radarTest.warnings.length,b:document.getElementById('banner').innerText,note:document.getElementById('note').textContent,p:radarTest.panes.map(p=>[p.prod,p.frames.length,p.frame&&p.frame.key,p.tag.textContent])})")
    def ready(n=1,k=8):
        try: g.wait_for_function("([n,k])=>radarTest.panes.length==n&&radarTest.panes.every(p=>p.frames.length>=k)",arg=[n,k],timeout=60000)
        except Exception as e: say('not ready',info())
    say('derecho',info())
    g.click('#opt');g.select_option('#when','greenfield');g.click('#opt');ready();g.click('#two');ready(2);go('g2',10.2,[-94.46,41.3]);say('greenfield',info())
    # drawn colour must agree with the storm-relative value at each point
    say('srv check',g.evaluate("""async()=>{const p=radarTest.panes[1],f=p.frame,m=radarTest.motion,map=p.map,gl=map.painter.context.gl;let n=0,ok=0,flip=0;
      await new Promise(r=>{map.once('render',()=>{const W=gl.drawingBufferWidth,H=gl.drawingBufferHeight,b=new Uint8Array(W*H*4);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,b);const k=W/map.getContainer().clientWidth;
        for(let x=10;x<390;x+=4)for(let y=10;y<H/k-10;y+=4){const l=map.unproject([x,y]),v=radarTest.read(f.d,l.lat,l.lng);if(!v||v.value==null)continue;const g0=v.value*1.943844,s=g0-m.kt*Math.cos((v.az-m.from-180)*Math.PI/180);if(Math.abs(s)<14)continue;const i=((H-1-Math.round(y*k))*W+Math.round(x*k))*4,R=b[i],G=b[i+1],B=b[i+2];if(Math.abs(R-G)<40)continue;n++;if((s>0)===(R>G))ok++;if((s>0)!==(g0>0))flip++}r()});map.triggerRepaint()});return {points:n,agree:ok,'changed direction from plain velocity':flip}}"""))
    g.click('#play');g.wait_for_timeout(3000);g.click('#play');say('loop',info()['p'])
    g.click('#opt');g.select_option('#when','rolling');g.click('#opt');ready(2,6);go('r2',10,[-90.88,32.9]);say('rolling',info())
    g.click('#opt');g.select_option('#when','own');g.fill('#own','2024-04-26T16:20');g.dispatch_event('#own','change');g.select_option('#site','OAX');go('own',w=1500);g.click('#opt');ready(2);go('oax',9.4,[-96.2,41.35]);say('Omaha Apr 26 2024',info())
    g.click('#two');g.wait_for_timeout(1500);g.click('[data-p=SRV]');go('one',w=3000);say('one',info())
    g.click('#opt');g.select_option('#when','');g.click('#opt');ready(1,5);go('live',w=4000);say('live',info())
    g.set_viewport_size(dict(width=850,height=390));g.click('#two');ready(2,5);go('land',w=3000)
