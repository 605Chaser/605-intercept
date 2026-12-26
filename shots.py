src=open('shots_old.py').read().split('\n');exec('\n'.join(src[:6]))
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader'])
    def new(q,wh=(402,690)):
        c=b.new_context(viewport=dict(width=wh[0],height=wh[1]),device_scale_factor=2,geolocation=dict(latitude=43.43,longitude=-96.7),permissions=['geolocation'],timezone_id='America/Chicago',service_workers='block')
        g=c.new_page();g.on('pageerror',lambda e:say('ERR',e));g.on('console',lambda m:say(m.type,m.text[:300]) if m.type in('error','warning') and 'GPU stall' not in m.text else None);g.goto(B+q);return g
    for s in('greenfield','rolling','derecho'):
        g=new(f'?storm={s}&spot=1');last=-1
        for i in range(30):
            g.wait_for_timeout(3000);n=g.evaluate('radarTest.frames.length')
            if n==last and n>5: break
            last=n
        say(s,'scans',n,'gaps',g.evaluate('radarTest.frames.map((f,i,a)=>i?Math.round((f.t-a[i-1].t)/1000):0)'),'kb',g.evaluate('radarTest.frames.reduce((a,f)=>a+(f.kb||0),0)'))
        for k,fr in enumerate((0,.35,.7,1)):
            g.evaluate("i=>{const s=document.querySelector('#slide');s.value=i;s.dispatchEvent(new Event('input'))}",round(fr*(n-1)));g.wait_for_timeout(2500)
            say(g.inner_text('#time'),g.inner_text('#spot').replace('\n',' ')[:330]);g.screenshot(path=f'out/{s}{k}.png')
        g.close()
    g=new('');g.wait_for_timeout(8000);g.click('#spotgo');g.wait_for_timeout(9000);say('LIVE',g.inner_text('#spot'));g.screenshot(path='out/live.png')
    t=g.evaluate("(async()=>{const m=await import('./radar-spot.js?r=14');const j=await(await fetch('roads.json')).json();const a=performance.now();m.buildRoads(j);return performance.now()-a})()");say('road map build ms',round(t))
