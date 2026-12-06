CREATE TABLE IF NOT EXISTS evoguard_calls (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 code TEXT NOT NULL, created TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS evoguard_calls_code ON evoguard_calls(code);
CREATE TABLE IF NOT EXISTS evo_sessions (
 sid TEXT PRIMARY KEY, code TEXT NOT NULL, expires TIMESTAMPTZ NOT NULL,
 policy TEXT NOT NULL DEFAULT 'base', busy_until TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS evo_records (
 id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 sid TEXT NOT NULL REFERENCES evo_sessions(sid) ON DELETE CASCADE,
 kind TEXT NOT NULL, data JSONB NOT NULL, created TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS evo_records_session ON evo_records(sid,id);
CREATE TABLE IF NOT EXISTS evo_rates (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expires TIMESTAMPTZ NOT NULL);

CREATE OR REPLACE FUNCTION evo_login(p_sid TEXT,p_code TEXT) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(576832902);
 DELETE FROM evo_sessions WHERE expires<=NOW();
 DELETE FROM evo_rates WHERE expires<=NOW();
 IF (SELECT COUNT(*) FROM evo_sessions)>=50 THEN RETURN FALSE; END IF;
 INSERT INTO evo_sessions(sid,code,expires) VALUES(p_sid,p_code,NOW()+INTERVAL '24 hours');
 RETURN TRUE;
END $$;

CREATE OR REPLACE FUNCTION evo_reserve(p_sid TEXT,p_total INTEGER,p_own INTEGER) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE u evo_sessions; total_n BIGINT; own_n BIGINT;
BEGIN
 -- Shared with the original Python ledger: count and insert are serialized.
 PERFORM pg_advisory_xact_lock(576832901);
 IF p_total NOT BETWEEN 1 AND 40 OR p_own NOT BETWEEN 1 AND 40 THEN RETURN 'config'; END IF;
 SELECT * INTO u FROM evo_sessions WHERE sid=p_sid AND expires>NOW() FOR UPDATE;
 IF NOT FOUND THEN RETURN 'session'; END IF;
 IF u.busy_until>NOW() OR (SELECT COUNT(*) FROM evo_sessions WHERE busy_until>NOW())>=2 THEN RETURN 'busy'; END IF;
 SELECT COUNT(*),COUNT(*) FILTER(WHERE code=u.code) INTO total_n,own_n FROM evoguard_calls;
 IF total_n>=p_total THEN RETURN 'global'; END IF;
 IF own_n>=p_own THEN RETURN 'invite'; END IF;
 INSERT INTO evoguard_calls(code) VALUES(u.code);
 UPDATE evo_sessions SET busy_until=NOW()+INTERVAL '120 seconds' WHERE sid=p_sid;
 RETURN 'ok';
END $$;

CREATE OR REPLACE FUNCTION evo_add(p_sid TEXT,p_kind TEXT,p_data JSONB) RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE new_id BIGINT;
BEGIN
 PERFORM 1 FROM evo_sessions WHERE sid=p_sid AND expires>NOW() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'session expired'; END IF;
 IF (SELECT COUNT(*) FROM evo_records WHERE sid=p_sid)>=80 OR
    (SELECT COALESCE(SUM(pg_column_size(data)),0) FROM evo_records WHERE sid=p_sid)+pg_column_size(p_data)>10000000 THEN
  RAISE EXCEPTION 'session storage limit';
 END IF;
 INSERT INTO evo_records(sid,kind,data) VALUES(p_sid,p_kind,p_data) RETURNING id INTO new_id;
 RETURN new_id;
END $$;

CREATE OR REPLACE FUNCTION evo_release(p_sid TEXT,p_eval BIGINT) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE current_policy TEXT; ev JSONB;
BEGIN
 SELECT policy INTO current_policy FROM evo_sessions WHERE sid=p_sid AND expires>NOW() FOR UPDATE;
 IF NOT FOUND THEN RETURN FALSE; END IF;
 SELECT data INTO ev FROM evo_records WHERE sid=p_sid AND id=p_eval AND kind='evaluation';
 IF ev IS NULL OR ev->>'mode'<>'demo' OR ev->>'passed'<>'true' OR ev->>'baseline'<>current_policy THEN RETURN FALSE; END IF;
 UPDATE evo_sessions SET policy=ev->>'policy' WHERE sid=p_sid;
 PERFORM evo_add(p_sid,'release',jsonb_build_object('mode','demo','policy',ev->>'policy','previous',current_policy,'evaluation',p_eval,'time',NOW()));
 RETURN TRUE;
END $$;

CREATE OR REPLACE FUNCTION evo_rollback(p_sid TEXT) RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE previous TEXT;
BEGIN
 SELECT policy INTO previous FROM evo_sessions WHERE sid=p_sid AND expires>NOW() FOR UPDATE;
 IF NOT FOUND THEN RETURN FALSE; END IF;
 UPDATE evo_sessions SET policy='base' WHERE sid=p_sid;
 PERFORM evo_add(p_sid,'release',jsonb_build_object('mode','demo','policy','base','previous',previous,'evaluation',NULL,'time',NOW()));
 RETURN TRUE;
END $$;
