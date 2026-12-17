-- Isolated test deliveries. Does not read or write appointment_reminders, customers or clinic_balance.
begin;
create table if not exists public.reminder_test_jobs (
  id uuid primary key default gen_random_uuid(),
  version integer not null default 1 check (version > 0),
  status text not null default 'pending' check (status in ('pending','processing','accepted','failed','unknown','canceled')),
  confirmation_nonce uuid not null unique,
  recipient_guard text not null check (recipient_guard ~ '^[0-9a-f]{64}$'),
  tracking_id text not null unique default ('test' || replace(gen_random_uuid()::text,'-','')),
  created_at timestamptz not null,
  scheduled_at timestamptz not null,
  expires_at timestamptz not null,
  attempted_at timestamptz,
  claimed_until timestamptz,
  sent_at timestamptz,
  msg_id text,
  error_message text,
  check (scheduled_at = created_at + interval '15 minutes'),
  check (expires_at = scheduled_at + interval '10 minutes'),
  check ((status = 'processing') = (claimed_until is not null)),
  check ((status = 'accepted') = (sent_at is not null and msg_id is not null))
);
-- Supports rerunning over an earlier development-only draft of this migration.
alter table public.reminder_test_jobs add column if not exists attempted_at timestamptz;
update public.reminder_test_jobs
set attempted_at=coalesce(sent_at,claimed_until-interval '2 minutes',scheduled_at)
where attempted_at is null and (status in ('processing','accepted','sent','unknown') or (status='failed' and version>=3));
create index if not exists reminder_test_attempted_idx
  on public.reminder_test_jobs (attempted_at) where attempted_at is not null;
create unique index if not exists reminder_test_one_active_idx
  on public.reminder_test_jobs ((true)) where status in ('pending','processing','unknown');
create index if not exists reminder_test_recent_idx on public.reminder_test_jobs(created_at desc);

alter table public.reminder_test_jobs enable row level security;
revoke all on public.reminder_test_jobs from public, anon, authenticated;
grant select, insert, update on public.reminder_test_jobs to service_role;

create or replace function public.sweep_reminder_test()
returns void language sql set search_path = '' as $$
  update public.reminder_test_jobs
  set status='failed', version=version+1, error_message='Quá giờ gửi thử. Không gửi tin.'
  where status='pending' and expires_at <= clock_timestamp();
  update public.reminder_test_jobs
  set status='unknown', version=version+1, claimed_until=null,
      error_message='Không xác nhận được kết quả test. Không tự gửi lại.'
  where status='processing' and claimed_until <= clock_timestamp();
$$;

create or replace function public.schedule_reminder_test(p_recipient_guard text,p_confirmation_nonce uuid)
returns setof public.reminder_test_jobs language plpgsql set search_path = '' as $$
declare t timestamptz := clock_timestamp();
begin
  perform pg_advisory_xact_lock(681359,15);
  perform public.sweep_reminder_test();
  if exists(select 1 from public.reminder_test_jobs where attempted_at is not null or status in ('pending','processing','unknown')) then
    return;
  end if;
  return query insert into public.reminder_test_jobs (recipient_guard,confirmation_nonce,created_at,scheduled_at,expires_at)
    values (p_recipient_guard,p_confirmation_nonce,t,t+interval '15 minutes',t+interval '25 minutes') returning *;
end;
$$;

create or replace function public.cancel_reminder_test(p_id uuid,p_version integer)
returns setof public.reminder_test_jobs language sql set search_path = '' as $$
  update public.reminder_test_jobs set status='canceled', version=version+1
  where id=p_id and version=p_version and status='pending' and scheduled_at > clock_timestamp()
  returning *;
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
          where status='pending' and scheduled_at <= clock_timestamp() and expires_at > clock_timestamp()
          order by scheduled_at limit 1 for update skip locked) due
    where r.id=due.id and r.status='pending' returning r.*;
end;
$$;

create or replace function public.finish_reminder_test(
  p_id uuid,p_version integer,p_status text,p_msg_id text,p_error text
)
returns boolean language plpgsql set search_path = '' as $$
declare finished uuid;
begin
  if p_status is null or p_status not in ('accepted','failed','unknown')
    or (p_status='accepted' and coalesce(length(p_msg_id),0)=0)
    or (p_status<>'accepted' and p_msg_id is not null) then
    raise exception 'Invalid test dispatch outcome';
  end if;
  update public.reminder_test_jobs set status=p_status, version=version+1, claimed_until=null,
    sent_at=case when p_status='accepted' then clock_timestamp() end,
    msg_id=p_msg_id, error_message=left(p_error,200)
  where id=p_id and version=p_version and status='processing' and attempted_at is not null and claimed_until>clock_timestamp()
  returning id into finished;
  return finished is not null;
end;
$$;

revoke all on function public.sweep_reminder_test() from public, anon, authenticated;
revoke all on function public.schedule_reminder_test(text,uuid) from public, anon, authenticated;
revoke all on function public.cancel_reminder_test(uuid,integer) from public, anon, authenticated;
revoke all on function public.claim_reminder_test() from public, anon, authenticated;
revoke all on function public.finish_reminder_test(uuid,integer,text,text,text) from public, anon, authenticated;
grant execute on function public.sweep_reminder_test() to service_role;
grant execute on function public.schedule_reminder_test(text,uuid) to service_role;
grant execute on function public.cancel_reminder_test(uuid,integer) to service_role;
grant execute on function public.claim_reminder_test() to service_role;
grant execute on function public.finish_reminder_test(uuid,integer,text,text,text) to service_role;
commit;
