-- Additive: exact-date 09:00 Vietnam lane. Existing 20:00/15-minute test APIs stay untouched.
begin;

create table if not exists public.morning_reminder_dispatch_control (
  id integer primary key check (id=1),
  paused_slot timestamptz,
  pause_reason text check (pause_reason in ('provider_quota','provider_rate_limit','provider_balance','provider_blocked','provider_unverified')),
  recent_claims timestamptz[] not null default '{}'::timestamptz[],
  check (cardinality(recent_claims) <= 5)
);
insert into public.morning_reminder_dispatch_control (id) values (1) on conflict (id) do nothing;
alter table public.morning_reminder_dispatch_control enable row level security;
revoke all on public.morning_reminder_dispatch_control from public, anon, authenticated;
grant select, update on public.morning_reminder_dispatch_control to service_role;

-- Closing a lost lease is separate from claim eligibility, including after 09:30.
create or replace function public.sweep_morning_reminder_leases(p_send_at timestamptz)
returns void language plpgsql set search_path = '' as $$
declare
  at_time timestamptz := clock_timestamp();
  local_day date := (at_time at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  if p_send_at is distinct from ((local_day + time '09:00') at time zone 'Asia/Ho_Chi_Minh') then return; end if;
  update public.appointment_reminders r
  set status='unknown', claimed_until=null, version=r.version+1,
      updated_at=at_time, error_message='Chưa rõ Zalo đã nhận tin. Đối chiếu trước khi gửi lại.'
  where r.status='processing' and r.claimed_until<=at_time and r.send_at<=p_send_at
    and (r.send_at at time zone 'Asia/Ho_Chi_Minh')::time=time '09:00';
end;
$$;

create or replace function public.claim_morning_reminder(p_send_at timestamptz,p_deadline timestamptz)
returns setof public.appointment_reminders
language plpgsql set search_path = '' as $$
declare
  at_time timestamptz;
  local_day date;
  pause_slot timestamptz;
  recent timestamptz[];
  next_id uuid;
begin
  -- Every invocation, including a pause, serializes on the same singleton.
  select c.paused_slot,c.recent_claims into strict pause_slot,recent
    from public.morning_reminder_dispatch_control c where c.id=1 for update;
  at_time := clock_timestamp();
  local_day := (at_time at time zone 'Asia/Ho_Chi_Minh')::date;
  if p_send_at is distinct from ((local_day + time '09:00') at time zone 'Asia/Ho_Chi_Minh')
    or p_deadline is null or p_deadline <= p_send_at or p_deadline > p_send_at + interval '30 minutes'
    or at_time < p_send_at or at_time >= p_deadline then
    return;
  end if;

  -- Lost/expired sends are never requeued; do not change any pending legacy row.
  update public.appointment_reminders r
    set status='unknown', claimed_until=null, version=r.version+1,
        updated_at=at_time, error_message='Chưa rõ Zalo đã nhận tin. Đối chiếu trước khi gửi lại.'
    where r.send_at=p_send_at and r.status='processing' and r.claimed_until <= at_time;

  if pause_slot = p_send_at or exists (
    select 1 from public.appointment_reminders r where r.status='processing' and r.claimed_until>at_time
  ) then
    return;
  end if;

  -- A rolling window, not wall-minute buckets: no double burst over a minute boundary.
  select coalesce(array_agg(stamp order by stamp), '{}'::timestamptz[]) into recent
    from unnest(recent) as win(stamp) where stamp > at_time - interval '60 seconds';
  if cardinality(recent) >= 5 then return; end if;

  select r.id into next_id
    from public.appointment_reminders r
    where r.status='pending' and r.send_at=p_send_at and r.visit_date>local_day
    order by r.id
    limit 1 for update skip locked;
  if next_id is null then return; end if;
  -- Row selection/maintenance may have consumed the last part of the window.
  at_time := clock_timestamp();
  if at_time >= p_deadline then return; end if;

  update public.morning_reminder_dispatch_control c
     set recent_claims=array_append(recent,at_time) where c.id=1;
  return query
    update public.appointment_reminders r
    set status='processing', claimed_until=at_time+interval '2 minutes',
        version=r.version+1, updated_at=at_time
    where r.id=next_id and r.status='pending' returning r.*;
end;
$$;

drop function if exists public.pause_morning_reminders(timestamptz);
create or replace function public.pause_morning_reminders(p_send_at timestamptz,p_reason text default 'provider_unverified')
returns void language plpgsql set search_path = '' as $$
declare
  at_time timestamptz := clock_timestamp();
  local_day date := (at_time at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  if p_reason is null or p_reason not in ('provider_quota','provider_rate_limit','provider_balance','provider_blocked','provider_unverified') then
    raise exception 'Invalid morning reminder pause reason' using errcode='22023';
  end if;
  if p_send_at is distinct from ((local_day + time '09:00') at time zone 'Asia/Ho_Chi_Minh')
    or at_time < p_send_at then return; end if;
  update public.morning_reminder_dispatch_control
  set paused_slot=p_send_at,
      pause_reason=case when paused_slot=p_send_at then coalesce(pause_reason,p_reason) else p_reason end
  where id=1;
end;
$$;

-- Finish and quota pause share one transaction and row-lock order with claiming.
create or replace function public.finish_morning_reminder(
  p_send_at timestamptz,p_id uuid,p_version integer,p_status text,p_msg_id text,p_error text,p_fee bigint,p_pause_reason text
)
returns boolean language plpgsql set search_path = '' as $$
declare
  at_time timestamptz;
  local_day date;
  finished boolean;
begin
  if p_pause_reason is not null and p_pause_reason not in ('provider_quota','provider_rate_limit','provider_balance','provider_blocked','provider_unverified') then
    raise exception 'Invalid morning reminder pause reason' using errcode='22023';
  end if;
  perform 1 from public.morning_reminder_dispatch_control where id=1 for update;
  at_time := clock_timestamp();
  local_day := (at_time at time zone 'Asia/Ho_Chi_Minh')::date;
  if p_send_at is distinct from ((local_day + time '09:00') at time zone 'Asia/Ho_Chi_Minh')
    or not exists (
      select 1 from public.appointment_reminders r
      where r.id=p_id and r.send_at=p_send_at and r.status='processing'
        and r.version=p_version and r.claimed_until>at_time
    ) then return false; end if;
  finished := public.finish_appointment_reminder(p_id,p_version,p_status,p_msg_id,p_error,p_fee);
  if finished and p_pause_reason is not null then
    update public.morning_reminder_dispatch_control
    set paused_slot=p_send_at, pause_reason=p_pause_reason where id=1;
  end if;
  return finished;
end;
$$;

drop function if exists public.morning_reminder_counts(timestamptz);
create function public.morning_reminder_counts(p_send_at timestamptz)
returns table (due_remaining bigint,old_pending bigint,legacy_pending bigint,paused boolean,pause_reason text)
language sql stable set search_path = '' as $$
  select
    (select count(*) from public.appointment_reminders r where r.status='pending' and r.send_at=p_send_at),
    (select count(*) from public.appointment_reminders r where r.status='pending' and r.send_at<p_send_at),
    (select count(*) from public.appointment_reminders r where r.status='pending'
      and (r.send_at at time zone 'Asia/Ho_Chi_Minh')::time=time '20:00'),
    coalesce(c.paused_slot=p_send_at,false),
    case when c.paused_slot=p_send_at then c.pause_reason end
  from public.morning_reminder_dispatch_control c where c.id=1
$$;

revoke all on function public.sweep_morning_reminder_leases(timestamptz) from public, anon, authenticated;
revoke all on function public.claim_morning_reminder(timestamptz,timestamptz) from public, anon, authenticated;
revoke all on function public.pause_morning_reminders(timestamptz,text) from public, anon, authenticated;
revoke all on function public.morning_reminder_counts(timestamptz) from public, anon, authenticated;
revoke all on function public.finish_morning_reminder(timestamptz,uuid,integer,text,text,text,bigint,text) from public, anon, authenticated;
grant execute on function public.sweep_morning_reminder_leases(timestamptz) to service_role;
grant execute on function public.claim_morning_reminder(timestamptz,timestamptz) to service_role;
grant execute on function public.pause_morning_reminders(timestamptz,text) to service_role;
grant execute on function public.morning_reminder_counts(timestamptz) to service_role;
grant execute on function public.finish_morning_reminder(timestamptz,uuid,integer,text,text,text,bigint,text) to service_role;
commit;
