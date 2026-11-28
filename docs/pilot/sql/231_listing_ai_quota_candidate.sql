-- Candidate only. Apply with owner approval, then verify role grants.
begin;
create schema if not exists wetudy_ai_private;
revoke all on schema wetudy_ai_private from public, anon, authenticated;
create table wetudy_ai_private.daily_usage (
  day date not null,
  actor uuid not null,
  attempts integer not null check (attempts between 1 and 100),
  primary key(day,actor)
);
alter table wetudy_ai_private.daily_usage enable row level security;
revoke all on wetudy_ai_private.daily_usage from public, anon, authenticated, service_role;
create function public.claim_listing_ai_slot_v1(p_user_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_day date := (statement_timestamp() at time zone 'UTC')::date;
  v_user_count integer;
  v_total bigint;
begin
  if p_user_id is null or not exists(select 1 from auth.users where id=p_user_id) then return false; end if;
  -- Serialize both channels and all callers. Count attempts, including provider failures.
  perform pg_catalog.pg_advisory_xact_lock(218231,1);
  select coalesce(sum(attempts),0) into v_total from wetudy_ai_private.daily_usage where day=v_day;
  select attempts into v_user_count from wetudy_ai_private.daily_usage where day=v_day and actor=p_user_id;
  if v_total >= 30 or coalesce(v_user_count,0)>=3 then return false; end if;
  insert into wetudy_ai_private.daily_usage(day,actor,attempts) values(v_day,p_user_id,1)
  on conflict(day,actor) do update set attempts=wetudy_ai_private.daily_usage.attempts+1;
  delete from wetudy_ai_private.daily_usage where day < v_day-30;
  return true;
end;
$$;
revoke all on function public.claim_listing_ai_slot_v1(uuid) from public, anon, authenticated;
grant execute on function public.claim_listing_ai_slot_v1(uuid) to service_role;
commit;
-- Rollback, only after disabling all consumers: drop function public.claim_listing_ai_slot_v1(uuid);
-- drop table wetudy_ai_private.daily_usage; drop schema wetudy_ai_private;
