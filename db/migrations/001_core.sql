-- Tenancy, sign-in, billing
create table organisations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  plan text not null default 'trial' check (plan in ('trial','single','multi')),
  billing_status text not null default 'trialing' check (billing_status in ('trialing','active','past_due','cancelled')),
  trial_ends_on date,
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  created_at timestamptz not null default now()
);
create table users (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organisations(id) on delete cascade,
  email text not null,
  name text not null,
  job_title text not null default 'Registered Manager',
  role text not null default 'manager' check (role in ('owner','manager','viewer')),
  password_hash text,
  failed_logins int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);
create unique index users_email on users (lower(email));
create table sessions (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null
);
create table password_tokens (
  token_hash text primary key,
  user_id uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz
);
create table stripe_events (id text primary key, type text not null, received_at timestamptz not null default now());

-- Module 1: home profile and dependency baseline
create table homes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organisations(id) on delete cascade,
  name text not null,
  address text not null default '',
  care_type text not null check (care_type in ('residential','nursing')),
  jurisdiction text not null check (jurisdiction in ('cqc','ci')),
  registration_no text not null default '',
  bed_count int not null check (bed_count between 1 and 300),
  records_from date not null,
  max_week_minutes int not null default 3600 check (max_week_minutes between 60 and 10080),
  check_renewal_months int not null default 36 check (check_renewal_months between 1 and 120),
  payroll_config jsonb not null,
  kiosk_token_hash text unique,
  created_at timestamptz not null default now()
);
create index homes_org on homes(org_id);
create table units (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id) on delete cascade,
  name text not null,
  beds int not null check (beds between 1 and 300),
  sort int not null default 0,
  archived boolean not null default false,
  unique (home_id, id)
);
create table shift_templates (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('early','late','night')),
  start_min int not null check (start_min between 0 and 1439),
  end_min int not null check (end_min between 0 and 1439),
  break_min int not null default 0 check (break_min between 0 and 240),
  is_standard boolean not null default false,
  archived boolean not null default false,
  unique (home_id, id)
);
create unique index one_standard_per_kind on shift_templates(home_id, kind) where is_standard and not archived;
create table staffing_rules (
  unit_id uuid not null references units(id) on delete cascade,
  kind text not null check (kind in ('early','late','night')),
  min_staff int not null default 0 check (min_staff between 0 and 60),
  min_rn int not null default 0 check (min_rn between 0 and 20),
  min_med_senior int not null default 0 check (min_med_senior between 0 and 20),
  primary key (unit_id, kind)
);

-- Module 2: staff directory and credentials
create table staff (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id) on delete cascade,
  employee_no text not null,
  first_name text not null,
  last_name text not null,
  email text not null default '',
  phone text not null default '',
  role text not null check (role in ('registered_nurse','senior_carer','care_assistant','manager','ancillary')),
  employment_type text not null default 'permanent' check (employment_type in ('permanent','bank')),
  unit_id uuid references units(id) on delete set null,
  contracted_minutes int not null default 0 check (contracted_minutes between 0 and 6000),
  rate_pence int check (rate_pence between 0 and 100000),
  start_date date not null,
  leave_date date,
  wtd_opt_out boolean not null default false,
  wtd_opt_out_date date,
  nmc_pin text, nmc_expiry date,
  sssc_number text, sssc_expiry date,
  check_type text not null check (check_type in ('DBS','PVG')),
  check_number text not null default '',
  check_date date,
  pin_hash text,
  pin_failed int not null default 0,
  pin_locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (home_id, employee_no),
  unique (home_id, id),
  check (not wtd_opt_out or wtd_opt_out_date is not null),
  check (leave_date is null or leave_date >= start_date)
);
create index staff_expiry on staff(home_id, nmc_expiry, sssc_expiry);
create table documents (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id) on delete cascade,
  staff_id uuid not null references staff(id) on delete cascade,
  kind text not null check (kind in ('nmc','sssc','check','training','wtd','other')),
  filename text not null,
  content_type text not null,
  size_bytes int not null,
  storage_key text not null unique,
  sha256 text not null,
  uploaded_by text not null,
  uploaded_at timestamptz not null default now()
);
create index documents_staff on documents(staff_id);

-- Module 3: training and supervision
create table courses (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id) on delete cascade,
  code text not null,
  name text not null,
  validity_months int not null check (validity_months between 1 and 120),
  severity text not null default 'amber' check (severity in ('red','amber')),
  roles text[] not null,
  sort int not null default 0,
  archived boolean not null default false,
  unique (home_id, code)
);
create table training_records (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references staff(id) on delete cascade,
  course_id uuid not null references courses(id) on delete cascade,
  completed_on date not null,
  expires_on date not null,
  provider text not null default '',
  recorded_by text not null default '',
  recorded_at timestamptz not null default now(),
  unique (staff_id, course_id, completed_on),
  check (expires_on >= completed_on)
);
create index training_latest on training_records(staff_id, course_id, expires_on desc);
create table supervisions (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references staff(id) on delete cascade,
  kind text not null check (kind in ('supervision','appraisal')),
  held_on date not null,
  next_due date not null,
  supervisor text not null,
  notes text not null default '',
  recorded_at timestamptz not null default now(),
  check (next_due > held_on)
);
create index supervisions_latest on supervisions(staff_id, kind, held_on desc);
create table staff_leave (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references staff(id) on delete cascade,
  kind text not null check (kind in ('annual','sick','unpaid','other')),
  from_date date not null,
  to_date date not null,
  minutes int not null default 0 check (minutes >= 0),
  status text not null default 'pending' check (status in ('pending','approved','declined')),
  decided_by text, decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (to_date >= from_date)
);
create index leave_staff on staff_leave(staff_id, from_date);

-- Module 12: acuity. Rows are dated and never edited, so past weeks keep the need that applied then.
create table acuity_assessments (
  id bigint generated always as identity primary key,
  unit_id uuid not null references units(id) on delete cascade,
  effective_from date not null,
  low int not null check (low >= 0), medium int not null check (medium >= 0),
  high int not null check (high >= 0), one_to_one int not null check (one_to_one >= 0),
  recorded_by text not null,
  recorded_at timestamptz not null default now()
);
create index acuity_latest on acuity_assessments(unit_id, effective_from desc, id desc);
create table acuity_rates (
  id bigint generated always as identity primary key,
  home_id uuid not null references homes(id) on delete cascade,
  effective_from date not null,
  rates jsonb not null,
  recorded_by text not null,
  recorded_at timestamptz not null default now()
);
create index rates_latest on acuity_rates(home_id, effective_from desc, id desc);

-- Module 4: rota
create table rota_weeks (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references homes(id) on delete cascade,
  week_start date not null check (extract(isodow from week_start) = 1),
  dirty boolean not null default false,
  unique (home_id, week_start),
  unique (home_id, id)
);
create table shifts (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null,
  week_id uuid not null,
  unit_id uuid not null,
  template_id uuid not null,
  shift_date date not null,
  kind text not null check (kind in ('early','late','night')),
  start_min int not null, end_min int not null, break_min int not null,
  staff_id uuid,
  agency_name text, agency_worker text, agency_role text, agency_pin text, agency_med_competent boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (home_id, week_id) references rota_weeks(home_id, id) on delete cascade,
  foreign key (home_id, unit_id) references units(home_id, id),
  foreign key (home_id, template_id) references shift_templates(home_id, id),
  foreign key (home_id, staff_id) references staff(home_id, id),
  check ((staff_id is null) <> (agency_name is null)),
  check (agency_name is null or (agency_worker is not null and agency_role is not null))
);
create index shifts_home_date on shifts(home_id, shift_date);
create unique index shifts_no_exact_duplicate on shifts(staff_id, shift_date, template_id) where staff_id is not null;
