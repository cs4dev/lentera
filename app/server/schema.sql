create table if not exists runs (
  id int generated always as identity primary key,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);
create table if not exists settings (key text primary key, value jsonb not null);
create table if not exists usage (day date, key text, count int not null, primary key (day, key));
create table if not exists handbook (
  page int primary key,
  title text not null,
  body text not null,
  search tsvector generated always as
    (setweight(to_tsvector('english', title), 'A') || to_tsvector('english', body)) stored
);
create index if not exists handbook_search on handbook using gin (search);
create table if not exists reservations (
  id text primary key, room text not null, party int not null check (party > 0),
  arrive date not null, depart date not null check (depart > arrive)
);
create table if not exists profiles (id text primary key, name text not null, phone text not null, notes text not null);
-- pool keeps the concurrency test's places apart from guest places.
create table if not exists inventory (
  pool text not null, sku text not null, date date not null,
  capacity int not null, held int not null default 0,
  primary key (pool, sku, date),
  constraint never_overbooked check (held >= 0 and held <= capacity)
);
create table if not exists messages (
  id text primary key,
  number int not null,
  run_id int not null references runs,
  pool text not null default 'guest',
  stay_id text not null references reservations,
  visitor text,
  subject text not null,
  body text not null,
  created_at timestamptz not null default now(),
  status text not null default 'open' check (status in
    ('open', 'promise', 'handover', 'approved', 'answered', 'booked', 'declined', 'expired', 'closed')),
  draft jsonb, original jsonb, source text, version int not null default 0,
  opened int[] not null default '{}',
  authorised jsonb not null default '[]',
  decision text,
  steps jsonb not null default '[]', -- how the AI wrote the current draft
  drafting jsonb, failed boolean not null default false,
  locked_by text, locked_at timestamptz,
  waiting_since timestamptz, manager_note text,
  decided_at timestamptz, expires_at timestamptz
);
-- What the guest ticked, added in v1.1. Safe to repeat, and it keeps existing rows.
alter table messages add column if not exists ticks text[] not null default '{}';
create table if not exists holds (
  id int generated always as identity primary key,
  message_id text not null references messages on delete cascade,
  pool text not null, sku text not null, date date not null,
  qty int not null check (qty > 0), price int not null,
  status text not null default 'held' check (status in ('held', 'booked', 'released'))
);
-- Replaying an approval can never hold the same line twice.
create unique index if not exists one_active_hold on holds (message_id, sku, date) where status <> 'released';
-- Holds no guest text. Kept across resets; run_id says which run an event belongs to.
create table if not exists events (
  id int generated always as identity primary key,
  run_id int not null references runs,
  at timestamptz not null default now(),
  type text not null,
  message int,
  data jsonb not null default '{}'
);
create index if not exists events_run on events (run_id, id);
