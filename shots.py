import os,re,urllib.request as U,json
os.makedirs('out',exist_ok=True);B='https://unidata-nexrad-level3.s3.amazonaws.com/';log=open('out/log.txt','w')
def get(u,h={}): 
    r=U.urlopen(U.Request(u,headers={'User-Agent':'605chaser radar test','Origin':'https://605-intercept.productorders90.workers.dev'}),timeout=40);return r.read(),r.headers
for site,day,hs in (('DMX','2024_05_21',('20',)),('DGX','2023_03_25',('00','01')),('FSD','2022_05_12',('22',)),('TLX','2026_12_25',('20',))):
    for h in hs:
        for p in ('N0S','N0G'):
            k=re.findall('<Key>(.*?)</Key>',get(f'{B}?list-type=2&prefix={site}_{p}_{day}_{h}')[0].decode());print(site,p,h,len(k),k[:4],file=log)
            if p=='N0S':
                for x in k: open('out/'+x,'wb').write(get(B+x)[0])
                S=k
            else:
                for x in k:
                    if x.replace('N0G','N0S') in S: open('out/'+x,'wb').write(get(B+x)[0])
for u in ('https://mesonet.agron.iastate.edu/geojson/sbw.geojson?ts=2024-05-21T20:41Z','https://mesonet.agron.iastate.edu/geojson/sbw.py?ts=2024-05-21T20:41Z'):
    try: d,h=get(u);print(u,h.get('access-control-allow-origin'),len(d),d[:900],file=log);open('out/sbw.json','wb').write(d);break
    except Exception as e: print(u,e,file=log)
