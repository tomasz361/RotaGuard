-- Evidence tables. Everything here is append-only: a trigger refuses UPDATE and DELETE.

-- Module 7: overrides
create table overrides (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id),
  week_start date not null,
  fingerprint text not null,
  rule text not null,
  severity text not null check (severity in ('red','amber')),
  finding text not null,
  staff_id uuid,
  reason_code text not null,
  mitigation text not null check (length(btrim(mitigation)) >= 10),
  mitigation_due date not null,
  signed_by uuid not null,
  signed_name text not null check (length(btrim(signed_name)) >= 2),
  signed_title text not null,
  signed_at timestamptz not null default now(),
  unique (home_id, week_start, fingerprint)
);
create table override_closures (
  override_id uuid primary key references overrides(id),
  note text not null check (length(btrim(note)) >= 3),
  closed_name text not null,
  closed_at timestamptz not null default now()
);

-- Point-in-time snapshot, written in one transaction on publish
create table publications (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id),
  week_start date not null,
  version int not null,
  published_by uuid not null,
  published_name text not null,
  published_at timestamptz not null,
  home jsonb not null,
  sha256 text not null,
  unique (home_id, week_start, version)
);
create table snap_shifts (
  publication_id uuid not null references publications(id),
  shift_id uuid not null,
  shift_date date not null,
  kind text not null,
  unit_id uuid not null, unit_name text not null,
  template_name text not null,
  start_at timestamptz not null, end_at timestamptz not null,
  break_min int not null, paid_minutes int not null,
  staff_id uuid, person_name text not null, employee_no text, person_role text not null,
  employment text not null check (employment in ('permanent','bank','agency')),
  agency_name text, agency_pin text,
  primary key (publication_id, shift_id)
);
create index snap_shifts_shift on snap_shifts(shift_id);
create index snap_shifts_date on snap_shifts(shift_date);
create table snap_credentials (
  publication_id uuid not null references publications(id),
  staff_id uuid not null,
  name text not null, employee_no text not null, role text not null, employment_type text not null,
  contracted_minutes int not null, wtd_opt_out boolean not null, wtd_opt_out_date date,
  nmc_pin text, nmc_expiry date, sssc_number text, sssc_expiry date,
  check_type text not null, check_date date,
  supervision_on date, supervision_due date, appraisal_on date, appraisal_due date,
  week_minutes int not null, average_minutes int not null, reference_weeks numeric not null,
  primary key (publication_id, staff_id)
);
create table snap_training (
  publication_id uuid not null references publications(id),
  staff_id uuid not null,
  course_code text not null, course_name text not null,
  completed_on date, expires_on date,
  primary key (publication_id, staff_id, course_code)
);
create table snap_coverage (
  publication_id uuid not null references publications(id),
  unit_id uuid not null, unit_name text not null, shift_date date not null, kind text not null,
  required int not null, assigned int not null, required_minutes int not null, assigned_minutes int not null,
  min_rn int not null, rn int not null, min_med_senior int not null, med_senior int not null,
  primary key (publication_id, unit_id, shift_date, kind)
);
create table snap_findings (
  publication_id uuid not null references publications(id),
  fingerprint text not null,
  rule text not null, severity text not null, message text not null, reference text not null, shift_date date not null,
  override_id uuid references overrides(id),
  primary key (publication_id, fingerprint)
);

-- Module 13: clock events
create table attendance (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id),
  staff_id uuid not null references staff(id),
  shift_id uuid,
  clock_in timestamptz not null,
  clock_out timestamptz,
  source text not null default 'kiosk' check (source in ('kiosk','mobile')),
  needs_review boolean not null default false,
  check (clock_out is null or clock_out >= clock_in)
);
create unique index one_open_clock_in on attendance(staff_id) where clock_out is null and not needs_review;
create unique index one_clock_per_shift on attendance(staff_id, shift_id) where shift_id is not null;
create index attendance_home on attendance(home_id, clock_in desc);

-- Module 8: sign-off. A correction is a new revision; the first signature stays on record.
create table signoffs (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id),
  shift_id uuid not null,
  publication_id uuid not null references publications(id),
  shift_date date not null,
  revision int not null,
  outcome text not null check (outcome in ('worked','sickness','no_show','cancelled')),
  actual_start timestamptz, actual_end timestamptz,
  break_min int not null default 0, paid_minutes int not null check (paid_minutes >= 0),
  cover_type text not null default 'none' check (cover_type in ('none','bank','agency')),
  cover_staff_id uuid, cover_name text, cover_agency text, cover_minutes int not null default 0 check (cover_minutes >= 0),
  note text not null default '',
  signed_by uuid not null, signed_name text not null, signed_at timestamptz not null default now(),
  unique (shift_id, revision),
  check (outcome <> 'worked' or (actual_start is not null and actual_end is not null and actual_end > actual_start)),
  check (cover_type = 'none' or cover_minutes > 0)
);
create index signoffs_home on signoffs(home_id, shift_date);
create view latest_signoffs as
  select distinct on (shift_id) * from signoffs order by shift_id, revision desc;
create view latest_publications as
  select distinct on (home_id, week_start) * from publications order by home_id, week_start, version desc;

-- Module 14: closed pay periods
create table pay_periods (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id),
  from_date date not null, to_date date not null,
  lines jsonb not null, config jsonb not null,
  closed_name text not null, closed_at timestamptz not null default now(),
  check (to_date >= from_date),
  unique (home_id, from_date)
);

-- Module 10: generated packs
create table audit_packs (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id),
  from_week date not null, to_week date not null,
  content json not null, sha256 text not null,
  generated_name text not null, generated_at timestamptz not null, build_ms int not null
);
-- Module 11: the written summary sits beside the pack and never alters it
create table audit_summaries (
  pack_id uuid primary key references audit_packs(id),
  body text not null, source text not null check (source in ('claude','template')),
  model text, input_tokens int, output_tokens int, note text not null default '',
  created_at timestamptz not null default now()
);
create table email_log (
  id bigint generated always as identity primary key,
  home_id uuid, recipient text not null, subject text not null, body text not null,
  status text not null check (status in ('sent','logged','failed')), dedupe_key text unique,
  created_at timestamptz not null default now()
);

create function refuse_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only evidence and cannot be changed', tg_table_name using errcode = 'P0001';
end $$;
do $$
declare t text;
begin
  foreach t in array array['overrides','override_closures','publications','snap_shifts','snap_credentials','snap_training',
    'snap_coverage','snap_findings','signoffs','pay_periods','audit_packs','audit_summaries'] loop
    execute format('create trigger %I_append_only before update or delete on %I for each row execute function refuse_change()', t, t);
    execute format('create trigger %I_no_truncate before truncate on %I for each statement execute function refuse_change()', t, t);
  end loop;
end $$;
