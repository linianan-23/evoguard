import os,unittest
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

@unittest.skipUnless(os.environ.get('TEST_POSTGRES_URL'),'requires isolated PostgreSQL test database')
class CloudflareDatabaseTests(unittest.TestCase):
 def connect(self):
  import psycopg
  return psycopg.connect(os.environ['TEST_POSTGRES_URL'])
 def setUp(self):
  with self.connect() as c:
   c.execute(Path('cloudflare/schema.sql').read_text())
   c.execute('TRUNCATE evo_records,evo_sessions,evoguard_calls,evo_rates CASCADE')
   for i in range(12):c.execute('SELECT evo_login(%s,%s)',(str(i),'shared'))
 def reserve(self,sid,total=40,own=3):
  with self.connect() as c:return c.execute('SELECT evo_reserve(%s,%s,%s)',(str(sid),total,own)).fetchone()[0]
 def test_global_concurrency_and_persistent_invite_limit(self):
  with ThreadPoolExecutor(max_workers=10) as pool:
   values=list(pool.map(self.reserve,range(12)))
  self.assertEqual(values.count('ok'),2)
  with self.connect() as c:c.execute('UPDATE evo_sessions SET busy_until=NULL')
  self.assertEqual(self.reserve(2),'ok')
  self.assertEqual(self.reserve(3),'invite')
  with self.connect() as c:
   c.execute("DELETE FROM evo_sessions WHERE sid='2'")
   c.execute("SELECT evo_login('new','shared')")
  self.assertEqual(self.reserve('new'),'invite')
 def test_session_isolation_cleanup_and_policy_gate(self):
  with self.connect() as c:
   rid=c.execute("SELECT evo_add('0','run','{}')").fetchone()[0]
   self.assertEqual(c.execute("SELECT COUNT(*) FROM evo_records WHERE sid='1' AND id=%s",(rid,)).fetchone()[0],0)
   ev=c.execute("SELECT evo_add('0','evaluation',%s::jsonb)",('{"mode":"demo","passed":true,"baseline":"base","policy":"balanced"}',)).fetchone()[0]
   self.assertFalse(c.execute("SELECT evo_release('1',%s)",(ev,)).fetchone()[0])
   self.assertTrue(c.execute("SELECT evo_release('0',%s)",(ev,)).fetchone()[0])
   self.assertFalse(c.execute("SELECT evo_release('0',%s)",(ev,)).fetchone()[0])
   self.assertTrue(c.execute("SELECT evo_rollback('0')").fetchone()[0])
   c.execute("DELETE FROM evo_sessions WHERE sid='0'")
   self.assertEqual(c.execute("SELECT COUNT(*) FROM evo_records WHERE sid='0'").fetchone()[0],0)
 def test_total_limit_distinct_invites(self):
  with self.connect() as c:c.execute("UPDATE evo_sessions SET code=sid")
  for i in range(4):
   self.assertEqual(self.reserve(i,total=4),'ok')
   with self.connect() as c:c.execute('UPDATE evo_sessions SET busy_until=NULL')
  self.assertEqual(self.reserve(5,total=4),'global')
