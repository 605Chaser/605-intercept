import os,re,json,gzip,io,csv,time,datetime as D,urllib.request as U,concurrent.futures as C
src=open('shots_old.py').read();i=src.index("    def go(n,z,ce")
exec(src[:i]+'''    for z in (12.6,13.3,14.2):
        g.evaluate("(z)=>radarTest.map.jumpTo({zoom:z,center:[-96.69,43.435]})",z);g.wait_for_timeout(5000);g.screenshot(path=f'out/h{z}.png')
    g.click('#opt');g.wait_for_timeout(600);g.screenshot(path='out/hopt.png')
''')
def get(u,t=120):
    for k in range(4):
        try: return U.urlopen(U.Request(u,headers={'User-Agent':'605chaser safety test (605Chaser on GitHub)'}),timeout=t).read()
        except Exception as e: err=e;time.sleep(4*(k+1))
    say('FAILED',u,err);return b''
# official tornado tracks with begin and end times
base='https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/';idx=get(base).decode()
rows=[]
for y in range(2019,2026):
    m=re.findall(rf'StormEvents_details-ftp_v1.0_d{y}_c\d+\.csv\.gz',idx)
    if not m: say('no file',y);continue
    for r in csv.DictReader(io.TextIOWrapper(gzip.open(io.BytesIO(get(base+sorted(set(m))[-1]))),encoding='utf-8',errors='replace')):
        if r['EVENT_TYPE']=='Tornado' or (r['EVENT_TYPE']=='Hail' and float(r['MAGNITUDE'] or 0)>=1.75):
            rows.append([r['EVENT_TYPE'][0],r['BEGIN_DATE_TIME'],r['END_DATE_TIME'],r['CZ_TIMEZONE'],r['BEGIN_LAT'],r['BEGIN_LON'],r['END_LAT'],r['END_LON'],r['TOR_F_SCALE'] or r['MAGNITUDE'],r['TOR_LENGTH'],r['TOR_WIDTH'],r['STATE'],r['WFO']])
json.dump(rows,gzip.open('out/events.json.gz','wt'));say('events',len(rows),rows[:2])
# tornado days: the days with the most EF1+ tornadoes each year, spread out
def utc(s,tz):
    t=D.datetime.strptime(s,'%d-%b-%y %H:%M:%S');return t-D.timedelta(hours=int(re.search(r'-?\d+$',tz)[0]))
days={}
for r in rows:
    if r[0]=='T' and r[8] in('EF1','EF2','EF3','EF4','EF5'):
        d=(utc(r[1],r[3])-D.timedelta(hours=12)).date();days[d]=days.get(d,0)+1
pick=[]
for y in range(2019,2026): pick+=sorted([d for d in days if d.year==y],key=lambda d:-days[d])[:22]
say('days',len(pick))
def one(d):
    a=D.datetime(d.year,d.month,d.day,12);b=a+D.timedelta(days=1);o=[]
    for p in('TOR','SVS'):
        t=get(f'https://mesonet.agron.iastate.edu/cgi-bin/afos/retrieve.py?pil={p}&sdate={a:%Y-%m-%dT%H:%MZ}&edate={b:%Y-%m-%dT%H:%MZ}&fmt=text&limit=9999').decode('latin1');o.append(t)
    return str(d),o
res={}
with C.ThreadPoolExecutor(3) as ex:
    for d,o in ex.map(one,pick): res[d]=o
say('sample',res[str(pick[0])][0][:1500]);say({d:[len(x) for x in o] for d,o in list(res.items())[:8]})
json.dump(res,gzip.open('out/warn.json.gz','wt'))
