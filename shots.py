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
    for nm,z,ce in (('sf',7.4,[-97,43.6]),('sf',9.2,[-97,43.6]),('farm',10.5,[-98.4,43.6]),('farm',11.4,[-98.4,43.6]),('farm',12.3,[-98.4,43.6]),('farm',13.3,[-98.43,43.6]),('okc',9,[-97.5,35.4])):
        g.evaluate("([z,c])=>radarTest.map.jumpTo({zoom:z,center:c})",[z,ce]);g.wait_for_timeout(5000);g.screenshot(path=f'out/{nm}{z}.png')
        say(nm,z,g.evaluate("""()=>{const m=radarTest.map,o={};for(const L of ['transportation','transportation_name','boundary']){const c={};for(const f of m.querySourceFeatures('openmaptiles',{sourceLayer:L})){const p=f.properties,k=L=='transportation'?[p.class,p.subclass,p.surface,p.expressway].join('|'):L=='boundary'?'level '+p.admin_level:[p.class,p.network,p.ref,(p.name||'').slice(0,22),Object.keys(p).filter(x=>/route/.test(x)).map(x=>x+'='+p[x])].join('|');c[k]=(c[k]||0)+1}o[L]=Object.entries(c).sort((a,b)=>b[1]-a[1]).slice(0,22)}return JSON.stringify(o)}"""))
