-- Add the authenticated, explicitly selected real visit-date lane to the isolated test queue.
-- Keep all attempted_at values: upgrading never reopens the one genuine attempt.
begin;

alter table public.reminder_test_jobs add column if not exists visit_date date;

-- Queued legacy jobs were approved against a different content source and must not run.
update public.reminder_test_jobs
set status='canceled', version=version+1, error_message='Bản gửi thử cũ đã dừng. Chưa gửi tin.'
where status='pending' and visit_date is null;

drop function if exists public.schedule_reminder_test(text,uuid);
create or replace function public.schedule_reminder_test(p_recipient_guard text,p_confirmation_nonce uuid,p_visit_date date)
returns setof public.reminder_test_jobs language plpgsql set search_path = '' as $$
declare t timestamptz := clock_timestamp();
begin
  if p_visit_date is null or p_visit_date < date '2000-01-01' or p_visit_date >= date '2100-01-01' then
    raise exception 'Invalid test visit date' using errcode='22007';
  end if;
  perform pg_advisory_xact_lock(681359,15);
  perform public.sweep_reminder_test();
  if exists(select 1 from public.reminder_test_jobs where attempted_at is not null or status in ('pending','processing','unknown')) then
    return;
  end if;
  return query insert into public.reminder_test_jobs (recipient_guard,confirmation_nonce,visit_date,created_at,scheduled_at,expires_at)
    values (p_recipient_guard,p_confirmation_nonce,p_visit_date,t,t+interval '15 minutes',t+interval '25 minutes') returning *;
end;
$$;

create or replace function public.claim_reminder_test()
returns setof public.reminder_test_jobs language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(681359,15);
  perform public.sweep_reminder_test();
  if exists(select 1 from public.reminder_test_jobs where attempted_at is not null) then
    return;
  end if;
  return query
    update public.reminder_test_jobs r
    set status='processing', version=r.version+1, attempted_at=clock_timestamp(), claimed_until=clock_timestamp()+interval '2 minutes'
    from (select id from public.reminder_test_jobs
          where status='pending' and visit_date is not null and scheduled_at <= clock_timestamp() and expires_at > clock_timestamp()
          order by scheduled_at limit 1 for update skip locked) due
    where r.id=due.id and r.status='pending' returning r.*;
end;
$$;

revoke all on function public.schedule_reminder_test(text,uuid,date) from public, anon, authenticated;
revoke all on function public.claim_reminder_test() from public, anon, authenticated;
grant execute on function public.schedule_reminder_test(text,uuid,date) to service_role;
grant execute on function public.claim_reminder_test() to service_role;
commit;
