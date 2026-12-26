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
    def go(n,z,ce,w=5000): g.evaluate("([z,c])=>radarTest.map.jumpTo({zoom:z,center:c})",[z,ce]);g.wait_for_timeout(w);g.screenshot(path=f'out/{n}.png')
    go('d66',6.6,[-97.2,43.5]);go('d86',8.6,[-96.9,43.6])
    g.click('#opt');g.select_option('#base','sat');g.wait_for_timeout(1000);g.screenshot(path='out/opt.png');g.click('#opt')
    go('s76',7.6,[-96.9,43.7],8000);g.click('[data-p=N0G]');g.wait_for_timeout(8000);g.screenshot(path='out/svel.png')
    g.click('[data-p=N0B]');g.click('#opt');g.select_option('#when','');g.click('#opt');g.wait_for_function("radarTest.frames.length>=5",timeout=60000);go('live',9.6,[-96.25,43.72],6000)
    g.click('#opt');g.select_option('#base','dark');g.click('#opt');go('lived',9.6,[-96.25,43.72])
