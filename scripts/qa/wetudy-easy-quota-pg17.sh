#!/usr/bin/env bash
set -euo pipefail
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres PGPASSWORD=wetudy_synthetic_pg17 PGCONNECT_TIMEOUT=5
unset PGDATABASE PGSERVICE PGSERVICEFILE PGOPTIONS
db=wetudy_easy_quota_synthetic
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
createdb "$db"
q(){ psql -XqAt -v ON_ERROR_STOP=1 -d "$db" "$@"; }
q <<'SQL'
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
INSERT INTO auth.users SELECT md5('ai-qa-'||i)::uuid FROM generate_series(1,50) i;
SQL
q -f docs/pilot/sql/231_listing_ai_quota_candidate.sql
q <<'SQL'
DO $$ BEGIN
 IF has_function_privilege('anon','public.claim_listing_ai_slot_v1(uuid)','EXECUTE')
 OR has_function_privilege('authenticated','public.claim_listing_ai_slot_v1(uuid)','EXECUTE')
 OR NOT has_function_privilege('service_role','public.claim_listing_ai_slot_v1(uuid)','EXECUTE')
 OR has_table_privilege('service_role','wetudy_ai_private.daily_usage','UPDATE')
 OR has_schema_privilege('authenticated','wetudy_ai_private','USAGE')
 THEN RAISE EXCEPTION 'incorrect ACL'; END IF;
END $$;
SET ROLE service_role;
DO $$ BEGIN
 IF public.claim_listing_ai_slot_v1(NULL) OR public.claim_listing_ai_slot_v1(md5('unknown')::uuid)
 THEN RAISE EXCEPTION 'unknown actor accepted'; END IF;
END $$;
SQL
pids=()
for i in $(seq 1 20); do
 q -c "SET ROLE service_role; SELECT public.claim_listing_ai_slot_v1(md5('ai-qa-1')::uuid)" >"$tmp/user-$i" &
 pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
test "$(grep -l '^t$' "$tmp"/user-* | wc -l)" -eq 3
pids=()
for i in $(seq 2 50); do
 q -c "SET ROLE service_role; SELECT public.claim_listing_ai_slot_v1(md5('ai-qa-'||$i)::uuid)" >"$tmp/global-$i" &
 pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
test "$(grep -l '^t$' "$tmp"/global-* | wc -l)" -eq 27
test "$(q -c 'select sum(attempts) from wetudy_ai_private.daily_usage')" -eq 30
test "$(q -c "SET ROLE service_role; SELECT public.claim_listing_ai_slot_v1(md5('ai-qa-1')::uuid)")" = f
echo 'PASS: 20 same-user requests grant 3; 49 additional actors grant 27; shared cap 30; role restrictions'
