import os,time,json,threading,http.server,functools
from playwright.sync_api import sync_playwright
os.makedirs('out',exist_ok=True);log=open('out/log.txt','w')
def say(*a): print(*a);print(*a,file=log,flush=True)
H=functools.partial(http.server.SimpleHTTPRequestHandler,directory='app');threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1',8123),H).serve_forever,daemon=True).start()
B='http://127.0.0.1:8123/radar.html'
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader'])
    c=b.new_context(viewport=dict(width=402,height=690),device_scale_factor=2,geolocation=dict(latitude=43.43,longitude=-96.7),permissions=['geolocation'],timezone_id='America/Chicago',service_workers='block')
    g=c.new_page();g.on('pageerror',lambda e:say('ERR',e));g.on('console',lambda m:say(m.type,m.text[:300]) if m.type in('error','warning') and 'GPU stall' not in m.text else None);g.goto(B+'?storm=derecho')
    g.wait_for_function("window.radarTest&&radarTest.frames.length>=10",timeout=60000)
    for z,ce in ((4.5,[-97,42]),(6,[-97.2,43.5]),(6.6,[-97.2,43.5]),(7.3,[-97.2,43.5]),(8.6,[-98.4,43.6]),(10.5,[-98.4,43.6]),(12.5,[-96.75,43.5])):
        g.evaluate("([z,c])=>radarTest.map.jumpTo({zoom:z,center:c})",[z,ce]);g.wait_for_timeout(5000);g.screenshot(path=f'out/z{z}.png')
        say(z,'towns shown',g.evaluate("new Set(radarTest.map.queryRenderedFeatures().filter(f=>['towns','places'].includes(f.layer.id)).map(f=>f.properties.n||f.properties.name)).size"))
    g.evaluate("radarTest.map.jumpTo({zoom:7.6,center:[-96.9,43.7]})");g.click('#opt');g.wait_for_timeout(3000);g.screenshot(path='out/opt.png')
