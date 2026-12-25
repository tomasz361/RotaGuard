-- Uploaded certificates, used only when Cloudflare R2 is not configured. Hosts such as Vercel have no lasting disk.
create table stored_files (
  key text primary key,
  body bytea not null,
  created_at timestamptz not null default now()
);
