import os,time,json,threading,http.server,functools
from playwright.sync_api import sync_playwright
os.makedirs('out',exist_ok=True);log=open('out/log.txt','w')
def say(*a): print(*a);print(*a,file=log,flush=True)
H=functools.partial(http.server.SimpleHTTPRequestHandler,directory='app');threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1',8123),H).serve_forever,daemon=True).start()
B='http://127.0.0.1:8123/radar.html'
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader'])
    c=b.new_context(viewport=dict(width=402,height=720),device_scale_factor=2,geolocation=dict(latitude=43.43,longitude=-96.7),permissions=['geolocation'],timezone_id='America/Chicago',service_workers='block')
    g=c.new_page();g.on('pageerror',lambda e:say('ERR',e));g.on('console',lambda m:say(m.type,m.text[:300]) if m.type in('error','warning') and 'GPU stall' not in m.text else None);g.goto(B+'')
    g.wait_for_function("window.radarTest&&radarTest.frames.length>=10",timeout=60000)
    def go(n,z=None,ce=None,w=5000):
        if z: g.evaluate("([z,c])=>radarTest.map.jumpTo({zoom:z,center:c})",[z,ce])
        g.wait_for_timeout(w);g.screenshot(path=f'out/{n}.png')
    def info(): return g.evaluate("({m:radarTest.motion,w:radarTest.warnings.length,b:document.getElementById('banner').innerText,note:document.getElementById('note').textContent,p:radarTest.panes.map(p=>[p.prod,p.frames.length,p.frame&&p.frame.key,p.tag.textContent])})")
    def ready(n=1,k=8):
        try: g.wait_for_function("([n,k])=>radarTest.panes.length==n&&radarTest.panes.every(p=>p.frames.length>=k)",arg=[n,k],timeout=60000)
        except Exception as e: say('not ready',info())
    for nm,z,ce in (('sd',6.2,[-98.3,43.9]),('sd',7.1,[-98.3,43.9]),('sd',8.2,[-98.3,43.9]),('sd',9.6,[-98.3,43.75]),('sd',11.2,[-98.43,43.6])):
        g.evaluate("([z,c])=>radarTest.map.jumpTo({zoom:z,center:c})",[z,ce]);g.wait_for_timeout(5000);g.screenshot(path=f'out/{nm}{z}.png')
        say(nm,z,'signs and names shown',g.evaluate("(()=>{const c={};for(const f of radarTest.map.queryRenderedFeatures()){if(['shield','us-far','exit','road-name','county','county-far'].includes(f.layer.id))c[f.layer.id]=(c[f.layer.id]||0)+1}return c})()"))
    g.goto(B+'?storm=greenfield');g.wait_for_function('window.radarTest&&radarTest.frames.length>=9',timeout=60000);g.evaluate('radarTest.map.jumpTo({zoom:8.4,center:[-94.3,41.4]})');g.wait_for_timeout(6000);g.screenshot(path='out/storm.png')
