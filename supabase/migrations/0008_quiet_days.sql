-- 0008_quiet_days.sql — quiet hours theo ngày trong tuần
-- child_controls.quiet_days smallint[] — 0=CN … 6=T7, NULL = mọi ngày.
-- is_quiet_blocked update: check cả day-of-week (timezone của con) trước khi
-- so khung giờ (giữ nguyên semantics qua đêm của 0002).

alter table child_controls
  add column if not exists quiet_days smallint[] default null;

create or replace function is_quiet_blocked(p_uid uuid default auth.uid())
returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce((
    select quiet_hours_enabled
       and (quiet_days is null
            or (extract(isodow from (now() at time zone quiet_timezone))::int % 7)
               = any(quiet_days))
       and case when quiet_from <= quiet_to
                then (now() at time zone quiet_timezone)::time
                     between quiet_from and quiet_to
                else (now() at time zone quiet_timezone)::time >= quiet_from
                  or (now() at time zone quiet_timezone)::time <= quiet_to
           end
    from child_controls where child_id = p_uid), false);
end
$$;
