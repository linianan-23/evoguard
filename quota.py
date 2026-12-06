"""Durable model-call ledger. No images, API keys or plaintext invitations stored."""
import hashlib

MODEL = 'doubao-seed-2-0-lite-260428'

class QuotaExceeded(Exception):
 pass

class QuotaUnavailable(Exception):
 pass

class PostgresQuota:
 def __init__(self, url, total, per_code):
  self.url, self.total, self.per_code = url, total, per_code

 def connect(self):
  import psycopg
  return psycopg.connect(self.url, connect_timeout=10, sslmode='require')

 def initialize(self):
  with self.connect() as c:
   c.execute('CREATE TABLE IF NOT EXISTS evoguard_calls (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, code TEXT NOT NULL, created TIMESTAMPTZ NOT NULL DEFAULT NOW())')
   c.execute('CREATE INDEX IF NOT EXISTS evoguard_calls_code ON evoguard_calls(code)')

 def counts(self, code):
  try:
   with self.connect() as c:
    return c.execute('SELECT COUNT(*), COUNT(*) FILTER (WHERE code = %s) FROM evoguard_calls', (code,)).fetchone()
  except Exception as exc:
   raise QuotaUnavailable('额度数据库暂时不可用，真实审核已暂停。') from exc

 def reserve(self, code):
  try:
   with self.connect() as c:
    # Transaction lock makes the check + insert atomic across threads/restarts.
    c.execute('SELECT pg_advisory_xact_lock(576832901)')
    total, own = c.execute('SELECT COUNT(*), COUNT(*) FILTER (WHERE code = %s) FROM evoguard_calls', (code,)).fetchone()
    if total >= self.total: raise QuotaExceeded('全站试用额度已用完，已停止模型调用。')
    if own >= self.per_code: raise QuotaExceeded('这个邀请码的试用次数已用完。')
    c.execute('INSERT INTO evoguard_calls(code) VALUES (%s)', (code,))
  except QuotaExceeded:
   raise
  except Exception as exc:
   # Never fall back to an empty local counter, or retry a model call here.
   raise QuotaUnavailable('无法确认剩余额度，真实审核已暂停，请稍后重试。') from exc

def code_id(code):
 # Stable across session-secret rotations; invitation codes must have high entropy.
 return hashlib.sha256(('evoguard-invite:'+code).encode()).hexdigest()
