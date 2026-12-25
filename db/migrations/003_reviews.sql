-- Clock-ins that don't match a rostered shift, or were never closed, are reviewed by a manager.
alter table attendance add column reviewed_by text, add column reviewed_at timestamptz, add column review_note text not null default '';
create index attendance_to_review on attendance(home_id, clock_in) where reviewed_at is null;

-- Hours worked outside the published rota, signed by a manager. Append-only, like every other signed record.
create table unplanned_work (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id),
  staff_id uuid not null references staff(id),
  attendance_id uuid not null references attendance(id),
  person_name text not null, employment text not null check (employment in ('permanent','bank')),
  unit_id uuid references units(id), unit_name text not null,
  shift_date date not null,
  start_at timestamptz not null, end_at timestamptz not null,
  break_min int not null check (break_min >= 0), paid_minutes int not null check (paid_minutes > 0),
  note text not null check (length(btrim(note)) >= 3),
  signed_by uuid not null, signed_name text not null, signed_at timestamptz not null default now(),
  check (end_at > start_at)
);
create index unplanned_home on unplanned_work(home_id, shift_date);
-- A mistake is cancelled by a second signed record; the first stays on file.
create table unplanned_voids (
  work_id uuid primary key references unplanned_work(id),
  note text not null check (length(btrim(note)) >= 3),
  voided_name text not null, voided_at timestamptz not null default now()
);
create view active_unplanned as
  select w.* from unplanned_work w where not exists (select 1 from unplanned_voids v where v.work_id = w.id);

do $$
declare t text;
begin
  foreach t in array array['unplanned_work','unplanned_voids'] loop
    execute format('create trigger %I_append_only before update or delete on %I for each row execute function refuse_change()', t, t);
    execute format('create trigger %I_no_truncate before truncate on %I for each statement execute function refuse_change()', t, t);
  end loop;
end $$;
