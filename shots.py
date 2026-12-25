import os,time,json
from playwright.sync_api import sync_playwright
os.makedirs('out',exist_ok=True);log=open('out/log.txt','w')
def say(*a): print(*a);print(*a,file=log,flush=True)
B='https://605-intercept.productorders90.workers.dev/radar'
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader'])
    def page(u,loc=(43.43,-96.7)):
        c=b.new_context(viewport=dict(width=393,height=852),device_scale_factor=2,geolocation=dict(latitude=loc[0],longitude=loc[1]),permissions=['geolocation'],timezone_id='America/Chicago',service_workers='block')
        g=c.new_page();g.on('pageerror',lambda e:say('ERR',e));g.on('console',lambda m:say(m.type,m.text[:200]) if m.type=='error' else None);g.goto(u);return g
    def info(g): return g.evaluate("({n:radarTest.frames.length,f:radarTest.frames.map(f=>[f.key,Math.round((f.posted-f.t)/1000),f.kb]),t:document.querySelector('header').innerText,b:document.getElementById('banner').innerText,note:document.getElementById('note').innerText,layers:radarTest.map.getStyle().layers.length})")
    for st in ('greenfield','rolling','derecho'):
        for v in ('N0B','N0G','N0C'):
            g=page(f'{B}?storm={st}&p={v}')
            try: g.wait_for_function("window.radarTest&&radarTest.frames.length>=8",timeout=45000)
            except Exception as e: say('slow',st,v)
            g.wait_for_timeout(4000);say(st,v,json.dumps(info(g)));g.screenshot(path=f'out/{st}-{v}.png')
            if st=='greenfield' and v!='N0C':
                g.evaluate("radarTest.map.jumpTo({zoom:11})");g.wait_for_timeout(4000);g.screenshot(path=f'out/{st}-{v}-close.png')
            g.context.close()
    g=page(B);t=time.time();g.wait_for_function("window.radarTest&&radarTest.frames.length>=1",timeout=45000);say('live first picture',round(time.time()-t,1),'s');g.wait_for_timeout(9000);say('live',json.dumps(info(g)));g.screenshot(path='out/live.png')
