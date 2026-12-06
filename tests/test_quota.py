import os,unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from quota import PostgresQuota, QuotaUnavailable, QuotaExceeded, code_id

class FailureTests(unittest.TestCase):
 def test_database_failure_never_grants_a_call(self):
  q=PostgresQuota('unused',40,3)
  with patch.object(q,'connect',side_effect=OSError('offline')):
   with self.assertRaises(QuotaUnavailable):q.reserve(code_id('example-code'))
   with self.assertRaises(QuotaUnavailable):q.counts(code_id('example-code'))
 def test_hash_does_not_depend_on_session_secret(self):
  before=code_id('example-code')
  with patch.dict(os.environ,SESSION_SECRET='rotated'):
   self.assertEqual(before,code_id('example-code'))

@unittest.skipUnless(os.environ.get('TEST_POSTGRES_URL'),'requires isolated PostgreSQL test database')
class PostgresTests(unittest.TestCase):
 def make(self,total=4,per_code=3):
  class LocalTestQuota(PostgresQuota):
   def connect(self):
    import psycopg
    return psycopg.connect(self.url,connect_timeout=5)
  return LocalTestQuota(os.environ['TEST_POSTGRES_URL'],total,per_code)
 def setUp(self):
  self.q=self.make();self.q.initialize()
  with self.q.connect() as c:c.execute('TRUNCATE evoguard_calls')
 def test_concurrent_invite_limit_and_new_process_object(self):
  def attempt(_):
   try:self.make().reserve('a');return 1
   except QuotaExceeded:return 0
  with ThreadPoolExecutor(max_workers=8) as pool:
   self.assertEqual(sum(pool.map(attempt,range(12))),3)
  fresh=self.make();self.assertEqual(fresh.counts('a'),(3,3))
  with self.assertRaises(QuotaExceeded):fresh.reserve('a')
  fresh.reserve('b')
  with self.assertRaises(QuotaExceeded):fresh.reserve('c')
  self.assertEqual(fresh.counts('b'),(4,1))
 def test_global_limit_across_distinct_codes(self):
  def attempt(i):
   try:self.make(total=4,per_code=10).reserve(str(i));return 1
   except QuotaExceeded:return 0
  with ThreadPoolExecutor(max_workers=8) as pool:
   self.assertEqual(sum(pool.map(attempt,range(12))),4)
  self.assertEqual(self.q.counts('none'),(4,0))
