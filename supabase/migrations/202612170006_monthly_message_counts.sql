-- Read-only summary RPC. Do not expose per-recipient records or the retired test queue.
begin;
create index if not exists messages_monthly_ack_msg_idx on public.messages(msg_id,created_at,id)
  where status='sent' and msg_id is not null;
create index if not exists reminder_monthly_ack_msg_idx on public.appointment_reminders(msg_id,sent_at,id)
  where status in ('accepted','delivered') and msg_id is not null;
create or replace function public.monthly_message_counts(p_start timestamptz,p_end timestamptz)
returns table(template_id text,kind text,count bigint)
language sql stable set search_path='' as $$
  with month_window as (
    select p_start as lo,p_end as hi
    where p_end>p_start
      and (p_start at time zone 'Asia/Ho_Chi_Minh')=date_trunc('month',p_start at time zone 'Asia/Ho_Chi_Minh')
      and (p_end at time zone 'Asia/Ho_Chi_Minh')=(p_start at time zone 'Asia/Ho_Chi_Minh')+interval '1 month'
  ), accepted as (
    select case when n.template_id ~ '^[0-9]{1,16}$' then n.template_id else 'unknown' end as tid
    from month_window w join public.messages n on n.created_at>=w.lo and n.created_at<w.hi
    where n.status='sent' and nullif(btrim(n.msg_id),'') is not null and n.tracking_id !~ '^test[0-9a-f]{32}$'
      and not exists (
        select 1 from public.appointment_reminders r where r.msg_id=n.msg_id and r.status in ('accepted','delivered') and r.sent_at is not null
      )
      and not exists (
        select 1 from public.messages x where x.msg_id=n.msg_id and x.status='sent' and x.tracking_id !~ '^test[0-9a-f]{32}$'
          and (x.created_at,x.id)<(n.created_at,n.id)
      )
    union all
    select '681359'
    from month_window w join public.appointment_reminders r on r.sent_at>=w.lo and r.sent_at<w.hi
    where r.status in ('accepted','delivered') and nullif(btrim(r.msg_id),'') is not null
      and not exists (
        select 1 from public.appointment_reminders x where x.msg_id=r.msg_id and x.status in ('accepted','delivered')
          and (x.sent_at,x.id)<(r.sent_at,r.id)
      )
  )
  select tid,case when tid='681359' then 'reminder' else 'message' end,count(*)
  from accepted group by tid order by tid
$$;
revoke all on function public.monthly_message_counts(timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.monthly_message_counts(timestamptz,timestamptz) to service_role;
commit;
