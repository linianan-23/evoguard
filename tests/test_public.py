import io,json,os,sys,tempfile,unittest
from pathlib import Path
from unittest.mock import patch
TEMP=tempfile.TemporaryDirectory()
os.environ['DATABASE_URL']=''
os.environ.update(DATA_DIR=TEMP.name,SESSION_SECRET='test-secret-'+'x'*40,INVITE_CODES='test-invite-code-123456789',ALLOWED_HOSTS='localhost:9999',ALLOW_HTTP_TEST='1')
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import public_app as app

class PublicTests(unittest.TestCase):
 def request(self,path,body=None,cookie='',token='',origin='http://localhost:9999'):
  raw=json.dumps(body).encode() if body is not None else b''
  env={'HTTP_HOST':'localhost:9999','PATH_INFO':path,'REQUEST_METHOD':'POST' if body is not None else 'GET','HTTP_ORIGIN':origin,'HTTP_COOKIE':cookie,'HTTP_X_EVOGUARD_TOKEN':token,'REMOTE_ADDR':'127.0.0.1','CONTENT_LENGTH':str(len(raw)),'wsgi.input':io.BytesIO(raw)}
  result={}
  def start(status,headers):result.update(status=int(status.split()[0]),headers=dict(headers))
  data=b''.join(app.application(env,start));result['data']=json.loads(data) if 'json' in result['headers']['Content-Type'] else data
  return result
 def login(self):
  r=self.request('/api/login',{'code':'test-invite-code-123456789'});self.assertEqual(r['status'],200)
  cookie=r['headers']['Set-Cookie'].split(';')[0];state=self.request('/api/state',cookie=cookie)['data'];return cookie,state['token']
 def test_01_anonymous_is_empty_and_blocked(self):
  r=self.request('/api/state');self.assertEqual(r['data']['runs'],[]);self.assertFalse(r['data']['authenticated'])
  self.assertEqual(self.request('/api/review',{'text':'hello'})['status'],401)
  self.assertEqual(self.request('/.env')['status'],404)
 def test_02_session_isolation_and_cross_session_material(self):
  a,ta=self.login();b,tb=self.login()
  run=self.request('/api/review',{'text':'科普','mode':'demo'},a,ta)['data']
  self.assertEqual(len(self.request('/api/state',cookie=a)['data']['runs']),1)
  self.assertEqual(self.request('/api/state',cookie=b)['data']['runs'],[])
  self.assertEqual(self.request('/api/material',{'run_id':run['id'],'title':'test','text':'source'},b,tb)['status'],400)
  self.assertEqual(self.request('/api/review',{'text':'科普'},a,ta,origin='https://attacker.example')['status'],403)
  self.assertEqual(self.request('/api/evaluate',{'mode':'live','policy':'balanced'},a,ta)['status'],403)
  self.assertEqual(self.request('/api/logout',{},a,ta)['status'],200)
  self.assertFalse(self.request('/api/state',cookie=a)['data']['authenticated'])
 def test_03_invite_budget_is_shared_and_persistent(self):
  c,t=self.login();user=app.cookie_session({'HTTP_COOKIE':c});token=app.who.set(user)
  try:
   for _ in range(3):app.reserve('doubao-seed-2-0-lite-260428')
   with self.assertRaises(app.Problem):app.reserve('doubao-seed-2-0-lite-260428')
   self.assertEqual(app.budget()['calls'],3)
   c2,t2=self.login();other=app.cookie_session({'HTTP_COOKIE':c2});app.who.set(other)
   with self.assertRaises(app.Problem):app.reserve('doubao-seed-2-0-lite-260428')
  finally:app.who.reset(token)
 def test_04_model_result_can_complete_with_authenticated_context(self):
  c,t=self.login()
  fake=app.core.demo_review('科普','base')
  with patch.object(app.core,'live_review',return_value=fake):
   r=self.request('/api/review',{'mode':'live','text':'科普'},c,t)
  self.assertEqual(r['status'],200)
  self.assertEqual(r['data']['mode'],'live')
 def test_05_database_failure_blocks_real_call(self):
  c,t=self.login()
  from quota import QuotaUnavailable
  user=app.cookie_session({'HTTP_COOKIE':c});token=app.who.set(user)
  try:
   with patch.object(app,'DURABLE') as durable:
    durable.reserve.side_effect=QuotaUnavailable('offline')
    with self.assertRaises(app.Problem) as raised:app.reserve('doubao-seed-2-0-lite-260428')
    self.assertEqual(raised.exception.status,503)
  finally:app.who.reset(token)
if __name__=='__main__':unittest.main()
