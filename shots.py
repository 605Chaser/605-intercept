src=open('shots_old.py').read().split('\n');exec('\n'.join(src[:6]))
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader'])
    def new(q,wh=(402,690)):
        c=b.new_context(viewport=dict(width=wh[0],height=wh[1]),device_scale_factor=2,geolocation=dict(latitude=43.43,longitude=-96.7),permissions=['geolocation'],timezone_id='America/Chicago',service_workers='block')
        g=c.new_page();g.on('pageerror',lambda e:say('ERR',e));g.on('console',lambda m:say(m.type,m.text[:300]) if m.type in('error','warning') and 'GPU stall' not in m.text else None);g.goto(B+q);return g
    for name,la,lo in(('lenox',40.93,-94.56),('creston',41.06,-94.36)):
        g=new('?storm=greenfield&spot=1');last=-1
        for i in range(30):
            g.wait_for_timeout(3000);n=g.evaluate('radarTest.frames.length')
            if n==last and n>5: break
            last=n
        g.evaluate("i=>{const s=document.querySelector('#slide');s.value=i;s.dispatchEvent(new Event('input'))}",15);g.wait_for_timeout(800)
        g.click('#place');g.wait_for_timeout(1500);g.screenshot(path=f'out/{name}-place.png')
        xy=g.evaluate("([a,b])=>{const p=radarTest.map.project([b,a]),r=document.querySelector('.map').getBoundingClientRect();return [p.x+r.x,p.y+r.y]}",[la,lo]);say(name,xy);g.mouse.click(*xy)
        for k in range(n):
            g.evaluate("i=>{const s=document.querySelector('#slide');s.value=i;s.dispatchEvent(new Event('input'))}",k);g.wait_for_timeout(500);t=g.inner_text('#spot').replace('\n',' ');say(g.inner_text('#time'),g.get_attribute('#spot','data-k'),t[:t.index('Test only')])
            if k in(8,13,18,22): g.wait_for_timeout(1500);g.screenshot(path=f'out/{name}{k}.png')
        g.close()
