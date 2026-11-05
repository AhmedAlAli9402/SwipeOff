-- Close the schema drift that CreateSession has been papering over at runtime.
--
-- decision_session.max_battles is written and read by the session queries but
-- never existed in initdb/001_schema.sql. Until now it came into being only when
-- a query failed, the error string was matched against `column "max_battles"`,
-- and an ALTER TABLE was issued from inside the request that failed. A freshly
-- initialised database was therefore broken until the first request repaired it.
--
-- timer_seconds is included defensively: the same runtime fallback existed for
-- it, so a database old enough to predate the column would otherwise be missed.

alter table decision_session add column if not exists timer_seconds int not null default 30;
alter table decision_session add column if not exists max_battles int not null default 0;
