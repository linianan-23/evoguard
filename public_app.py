"""Invite-only WSGI adapter. Run one Gunicorn worker, multiple threads, behind HTTPS."""
import base64, hashlib, hmac, json, os, secrets, sqlite3, threading, time
from contextvars import ContextVar
from http.cookies import SimpleCookie
from pathlib import Path
from urllib.parse import urlsplit
import server as core
from quota import PostgresQuota, QuotaExceeded, QuotaUnavailable, code_id

DATA=Path(os.environ.get('DATA_DIR','./private-data')).resolve()
DATA.mkdir(parents=True,exist_ok=True)
SECRET=os.environ.get('SESSION_SECRET','')
if len(SECRET)<32: raise RuntimeError('SESSION_SECRET must contain at least 32 random characters')
CODES=[c.strip() for c in os.environ.get('INVITE_CODES','').split(',') if c.strip()]
if not CODES or any(len(c)<16 for c in CODES): raise RuntimeError('Configure random INVITE_CODES, each at least 16 characters')
HOSTS=set(filter(None,os.environ.get('ALLOWED_HOSTS',os.environ.get('RENDER_EXTERNAL_HOSTNAME','')).split(',')))
if not HOSTS: raise RuntimeError('ALLOWED_HOSTS is required')
SECURE=os.environ.get('ALLOW_HTTP_TEST','0')!='1'
LIMIT=int(os.environ.get('TOTAL_CALL_LIMIT','40')); PER_CODE=int(os.environ.get('INVITE_CALL_LIMIT','3'))
if not 1<=LIMIT<=40 or not 1<=PER_CODE<=40:raise RuntimeError('Initial release caps must be between 1 and 40 calls')
DATABASE_URL=os.environ.get('DATABASE_URL','')
if SECURE and not DATABASE_URL:raise RuntimeError('Public deployment requires DATABASE_URL; local counters are test-only')
DURABLE=PostgresQuota(DATABASE_URL,LIMIT,PER_CODE) if DATABASE_URL else None
if DURABLE:DURABLE.initialize()
TTL=86400
who=ContextVar('visitor',default=None)
SLOTS=threading.BoundedSemaphore(2)

def mac(text):return hmac.new(SECRET.encode(),text.encode(),hashlib.sha256).hexdigest()
def ledger():
 c=sqlite3.connect(DATA/'limits.sqlite3',timeout=15);c.row_factory=sqlite3.Row;return c
with ledger() as c:
 c.executescript('CREATE TABLE IF NOT EXISTS reservations (id INTEGER PRIMARY KEY, code TEXT, created REAL); CREATE TABLE IF NOT EXISTS attempts (bucket TEXT, created REAL); CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, code TEXT, expires REAL);')

def rate(bucket,limit,window=60):
 with ledger() as c:
  c.execute('BEGIN IMMEDIATE');c.execute('DELETE FROM attempts WHERE created<?',(time.time()-3600,))
  n=c.execute('SELECT COUNT(*) FROM attempts WHERE bucket=? AND created>?',(bucket,time.time()-window)).fetchone()[0]
  if n>=limit:raise Problem(429,'请求太频繁，请稍后重试。')
  c.execute('INSERT INTO attempts VALUES (?,?)',(bucket,time.time()))

class Problem(Exception):
 def __init__(self,status,message):self.status=status;self.message=message

def cookie_session(env):
 try:
  cookie=SimpleCookie();cookie.load(env.get('HTTP_COOKIE',''));value=cookie['evo_session'].value
  sid,sig=value.split('.')
  if len(sid)!=48 or not hmac.compare_digest(sig,mac('session:'+sid)):return None
  with ledger() as c:r=c.execute('SELECT * FROM sessions WHERE sid=? AND expires>?',(sid,time.time())).fetchone()
  if r and any(hmac.compare_digest(r['code'],code_id(v)) for v in CODES):return dict(r)
 except (KeyError,ValueError):pass
 return None

def budget():
 if DURABLE:
  try:n,own=DURABLE.counts((who.get() or {}).get('code',''))
  except QuotaUnavailable as exc:raise Problem(503,str(exc))
 else:
  with ledger() as c:
   n=c.execute('SELECT COUNT(*) FROM reservations').fetchone()[0]
   own=c.execute('SELECT COUNT(*) FROM reservations WHERE code=?',((who.get() or {}).get('code',''),)).fetchone()[0]
 return dict(limit=LIMIT*.5,reserved=n*.5,remaining=max(0,(LIMIT-n)*.5),calls=n,invite_remaining=max(0,PER_CODE-own),note='每次请求预占0.50元，失败也计数；非实际账单。')

def reserve(model):
 user=who.get()
 if not user:raise Problem(401,'请先输入邀请码。')
 if model!='doubao-seed-2-0-lite-260428':raise Problem(503,'当前模型不在本次预算配置范围内。')
 if DURABLE:
  try:DURABLE.reserve(user['code'])
  except QuotaExceeded as exc:raise Problem(429,str(exc))
  except QuotaUnavailable as exc:raise Problem(503,str(exc))
  return
 with ledger() as c:
  c.execute('BEGIN IMMEDIATE')
  total=c.execute('SELECT COUNT(*) FROM reservations').fetchone()[0]
  own=c.execute('SELECT COUNT(*) FROM reservations WHERE code=?',(user['code'],)).fetchone()[0]
  if total>=LIMIT:raise Problem(429,'全站试用额度已用完，已停止模型调用。')
  if own>=PER_CODE:raise Problem(429,'这个邀请码的试用次数已用完。')
  c.execute('INSERT INTO reservations(code,created) VALUES (?,?)',(user['code'],time.time()))
core.reserve_call=reserve
core.budget=budget

STATIC={'/':'index.html','/index.html':'index.html','/app.js':'app.js','/style.css':'style.css','/public-auth.js':'public-auth.js','/fonts/DouyinSansBold.ttf':'fonts/DouyinSansBold.ttf','/fonts/OFL.txt':'fonts/OFL.txt','/images/mona-lisa.jpg':'images/mona-lisa.jpg'}
MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.ttf':'font/ttf','.txt':'text/plain; charset=utf-8','.jpg':'image/jpeg'}

def state(user):
 cfg=core.config()
 return dict(public=True,authenticated=bool(user),token=mac('csrf:'+user['sid']) if user else '',configured=bool(cfg['ARK_API_KEY'] and cfg['ARK_MODEL']),model=cfg['ARK_MODEL'],policies=core.POLICIES,samples=core.SAMPLES,active={m:core.active(m) if user else 'base' for m in ['demo','live']},budget=budget(),**{plural:core.records(kind) if user else [] for plural,kind in [('runs','run'),('feedback','feedback'),('evaluations','evaluation'),('releases','release'),('materials','material'),('searches','search')]})

def login(data,env):
 rate('login-global',40);rate('login:'+mac(env.get('REMOTE_ADDR','unknown')),8)
 code=data.get('code','')
 if not isinstance(code,str) or not any(hmac.compare_digest(code,c) for c in CODES):raise Problem(401,'邀请码无效。')
 sid=secrets.token_hex(24);expiry=time.time()+TTL;codehash=code_id(code)
 with ledger() as c:
  c.execute('BEGIN IMMEDIATE')
  expired=[r[0] for r in c.execute('SELECT sid FROM sessions WHERE expires<=?',(time.time(),))]
  c.execute('DELETE FROM sessions WHERE expires<=?',(time.time(),))
  if c.execute('SELECT COUNT(*) FROM sessions').fetchone()[0]>=50:raise Problem(503,'试用会话已满，请稍后再试。')
  c.execute('INSERT INTO sessions VALUES (?,?,?)',(sid,codehash,expiry))
 for old in expired:
  (DATA/(old+'.sqlite3')).unlink(missing_ok=True)
 return {'sid':sid,'code':codehash,'expires':expiry},'evo_session='+sid+'.'+mac('session:'+sid)+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400'+('; Secure' if SECURE else '')

def application(env,start_response):
 dbtoken=core.REQUEST_DB.set(None);utoken=who.set(None);headers=[]
 try:
  host=env.get('HTTP_HOST','')
  if host not in HOSTS:raise Problem(403,'访问域名不被允许。')
  path=env.get('PATH_INFO','/');method=env.get('REQUEST_METHOD','GET')
  if method=='GET' and path in STATIC:
   f=core.ROOT/'static'/STATIC[path];payload=f.read_bytes();ctype=MIME[f.suffix];status=200
  elif method=='GET' and path=='/healthz':payload={'ok':True};ctype='application/json';status=200
  else:
   user=cookie_session(env);who.set(user)
   if user:
    core.REQUEST_DB.set(DATA/(user['sid']+'.sqlite3'));core.init_db()
   if method=='GET' and path=='/api/state':payload=state(user);status=200
   elif method=='POST':
    origin=env.get('HTTP_ORIGIN','');scheme='https' if SECURE else 'http'
    if origin!=scheme+'://'+host:raise Problem(403,'请求来源不匹配，请从本站重新打开。')
    length=int(env.get('CONTENT_LENGTH','0'))
    limit=4096 if path=='/api/login' else 12_000_000
    if not 0<length<=limit:raise Problem(413,'内容过大：公网试用每组图片总计不超过8 MB。')
    if path!='/api/login':
     if not user:raise Problem(401,'请先输入邀请码。')
     if not hmac.compare_digest(env.get('HTTP_X_EVOGUARD_TOKEN',''),mac('csrf:'+user['sid'])):raise Problem(403,'会话已过期，请刷新页面。')
     rate('request:'+user['code'],12)
    data=json.loads(env['wsgi.input'].read(length))
    if not isinstance(data,dict):raise Problem(400,'请求格式错误。')
    if path=='/api/login':
     user,cookie=login(data,env);headers.append(('Set-Cookie',cookie));payload={'ok':True}
    elif path=='/api/logout':
     with ledger() as c:c.execute('DELETE FROM sessions WHERE sid=?',(user['sid'],))
     (DATA/(user['sid']+'.sqlite3')).unlink(missing_ok=True);headers.append(('Set-Cookie','evo_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict'+('; Secure' if SECURE else '')));payload={'ok':True}
    elif path in ['/api/evaluate','/api/release','/api/rollback'] and data.get('mode')=='live':raise Problem(403,'公开试用不开放真实策略批量评测和发布；可切换离线模式体验。')
    elif path in ['/api/review','/api/material','/api/feedback','/api/search','/api/evaluate','/api/release','/api/rollback']:
     if sum(p.stat().st_size for p in DATA.glob('*.sqlite3'))>500_000_000:raise Problem(503,'试用存储空间已满，暂停接收新内容。')
     if core.REQUEST_DB.get().stat().st_size>20_000_000:raise Problem(429,'本会话存储额度已满，请导出记录后退出清空。')
     if path=='/api/review':
      images=data.get('images',[])
      if not isinstance(images,list):raise Problem(400,'图片格式错误。')
      if sum(len(str(i.get('data',''))) for i in images if isinstance(i,dict))+len(str(data.get('image','')))>11_200_000:raise Problem(413,'公网试用每组图片总计不超过8 MB。')
     if not SLOTS.acquire(blocking=False):raise Problem(429,'当前审核繁忙，请稍后重试。')
     try:payload=core.dispatch(path,data)
     finally:SLOTS.release()
    else:raise Problem(404,'接口不存在。')
    status=200
   else:raise Problem(404,'页面不存在。')
   ctype='application/json; charset=utf-8'
 except Problem as e:status=e.status;payload={'error':e.message};ctype='application/json; charset=utf-8'
 except (ValueError,TypeError,KeyError) as e:status=400;payload={'error':str(e)[:250]};ctype='application/json; charset=utf-8'
 except Exception:status=500;payload={'error':'服务暂时不可用，请稍后重试。'};ctype='application/json; charset=utf-8'
 finally:core.REQUEST_DB.reset(dbtoken);who.reset(utoken)
 raw=payload if isinstance(payload,bytes) else json.dumps(payload,ensure_ascii=False).encode()
 headers += [('Content-Type',ctype),('Content-Length',str(len(raw))),('Cache-Control','no-store'),('X-Content-Type-Options','nosniff'),('Referrer-Policy','same-origin'),('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'")]
 start_response(str(status)+' '+{200:'OK',400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',413:'Content Too Large',429:'Too Many Requests',500:'Internal Server Error',503:'Service Unavailable'}.get(status,'Error'),headers)
 return [raw]
