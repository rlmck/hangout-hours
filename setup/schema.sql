-- Hangout hours: database schema and permissions.
-- Safe to run more than once (it never deletes data).
-- Run it in Supabase: Dashboard > SQL Editor > paste > Run. setup/provision.mjs runs it for you.

create extension if not exists pgcrypto with schema extensions;

-- ---------- tables ----------
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name    text not null unique constraint profiles_name_check check (name in ('Ross','Baz','Patrick'))
);

create table if not exists public.rota (
  date       date not null,
  person     text not null constraint rota_person_check check (person in ('Ross','Baz','Patrick')),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (date, person)
);

create table if not exists public.shift_notes (
  person         text not null constraint shift_notes_person_check check (person in ('Ross','Baz','Patrick')),
  date           date not null,
  hours_override numeric null check (hours_override between 0 and 24),
  note           text not null default '' check (length(note) <= 500),
  primary key (person, date)
);

create table if not exists public.logs (
  id         uuid primary key default gen_random_uuid(),
  person     text not null constraint logs_person_check check (person in ('Ross','Baz','Patrick')),
  date       date not null,
  category   text not null check (category in ('setting','maintenance','website','board','admin','other')),
  hours      numeric null check (hours between 0 and 24),   -- null = "hours not known yet" (old imported entries)
  note       text not null default '' check (length(note) <= 500),
  created_at timestamptz not null default now()
);

create table if not exists public.expenses (
  id                uuid primary key default gen_random_uuid(),
  person            text not null constraint expenses_person_check check (person in ('Ross','Baz','Patrick')),
  date              date not null,
  amount_gbp        numeric(8,2) not null check (amount_gbp > 0),
  description       text not null check (length(description) between 1 and 300),
  status            text not null default 'unpaid' check (status in ('unpaid','reimbursed')),
  reimbursed_at     timestamptz null,
  reimbursed_method text null check (reimbursed_method in ('cash_drawer','bank','other')),
  created_at        timestamptz not null default now(),
  check ((status = 'unpaid' and reimbursed_at is null and reimbursed_method is null)
      or (status = 'reimbursed' and reimbursed_at is not null and reimbursed_method is not null))
);

-- Extra closed days (bank holidays, events, repairs), on top of the weekly pattern in app.js.
create table if not exists public.closures (
  date       date primary key,
  reason     text not null default '' check (length(reason) <= 200),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------- who am I? (the profile name of the signed-in user, or null) ----------
create or replace function public.my_name() returns text
language sql stable security definer set search_path = public
as $$ select name from public.profiles where user_id = auth.uid() $$;
revoke all on function public.my_name() from public, anon;
grant execute on function public.my_name() to authenticated;

-- ---------- grants: nothing for anonymous visitors ----------
revoke all on all tables in schema public from anon, authenticated;
grant select                         on public.profiles    to authenticated;
grant select, insert, delete         on public.rota        to authenticated;
grant select, insert, delete         on public.closures    to authenticated;
grant select, insert, update, delete on public.shift_notes to authenticated;
grant select, insert, update, delete on public.logs        to authenticated;
grant select, insert, update, delete on public.expenses    to authenticated;

-- ---------- row level security ----------
alter table public.profiles    enable row level security;
alter table public.rota        enable row level security;
alter table public.closures    enable row level security;
alter table public.shift_notes enable row level security;
alter table public.logs        enable row level security;
alter table public.expenses    enable row level security;

-- Everyone with a profile can read everything.
drop policy if exists "staff read" on public.profiles;
create policy "staff read" on public.profiles    for select to authenticated using (public.my_name() is not null);
drop policy if exists "staff read" on public.rota;
create policy "staff read" on public.rota        for select to authenticated using (public.my_name() is not null);
drop policy if exists "staff read" on public.closures;
create policy "staff read" on public.closures    for select to authenticated using (public.my_name() is not null);
drop policy if exists "staff read" on public.shift_notes;
create policy "staff read" on public.shift_notes for select to authenticated using (public.my_name() is not null);
drop policy if exists "staff read" on public.logs;
create policy "staff read" on public.logs        for select to authenticated using (public.my_name() is not null);
drop policy if exists "staff read" on public.expenses;
create policy "staff read" on public.expenses    for select to authenticated using (public.my_name() is not null);

-- Rota is shared planning: anyone can add or remove anyone.
drop policy if exists "staff add" on public.rota;
create policy "staff add" on public.rota for insert to authenticated
  with check (public.my_name() is not null and created_by is not distinct from auth.uid());
drop policy if exists "staff remove" on public.rota;
create policy "staff remove" on public.rota for delete to authenticated using (public.my_name() is not null);

-- Closed days are shared too: anyone can close or reopen a day.
drop policy if exists "staff add" on public.closures;
create policy "staff add" on public.closures for insert to authenticated
  with check (public.my_name() is not null and created_by is not distinct from auth.uid());
drop policy if exists "staff remove" on public.closures;
create policy "staff remove" on public.closures for delete to authenticated using (public.my_name() is not null);

-- Shift notes, logs and costs: only your own.
drop policy if exists "own insert" on public.shift_notes;
create policy "own insert" on public.shift_notes for insert to authenticated with check (person = public.my_name());
drop policy if exists "own update" on public.shift_notes;
create policy "own update" on public.shift_notes for update to authenticated using (person = public.my_name()) with check (person = public.my_name());
drop policy if exists "own delete" on public.shift_notes;
create policy "own delete" on public.shift_notes for delete to authenticated using (person = public.my_name());

drop policy if exists "own insert" on public.logs;
create policy "own insert" on public.logs for insert to authenticated with check (person = public.my_name());
drop policy if exists "own update" on public.logs;
create policy "own update" on public.logs for update to authenticated using (person = public.my_name()) with check (person = public.my_name());
drop policy if exists "own delete" on public.logs;
create policy "own delete" on public.logs for delete to authenticated using (person = public.my_name());

-- Costs: the person who logged it can change it while unpaid; only payroll (Patrick) can mark it reimbursed or undo that
-- (see expenses_guard below). A new cost always starts unpaid; it can only be deleted by its owner while unpaid.
drop policy if exists "own insert" on public.expenses;
create policy "own insert" on public.expenses for insert to authenticated with check (person = public.my_name() and status = 'unpaid');
drop policy if exists "own update" on public.expenses;
drop policy if exists "own delete" on public.expenses;
create policy "own delete" on public.expenses for delete to authenticated using (person = public.my_name() and status = 'unpaid');

-- =====================================================================
-- Pay, events and day changes (added December 2026). Safe to re-run.
-- =====================================================================

-- Who records pay and marks costs reimbursed (Patrick). Change it in the Table Editor (profiles.payroll).
alter table public.profiles add column if not exists payroll boolean not null default false;
update public.profiles set payroll = true where name = 'Patrick' and not exists (select 1 from public.profiles where payroll);

create or replace function public.is_payroll() returns boolean
language sql stable security definer set search_path = public
as $$ select coalesce((select payroll from public.profiles where user_id = auth.uid()), false) $$;
revoke all on function public.is_payroll() from public, anon;
grant execute on function public.is_payroll() to authenticated;

-- Day changes: the closures table now holds any one-off change to the weekly pattern.
--   shift_start/shift_end empty = closed that day; filled in = open with those shift times (e.g. a Friday).
alter table public.closures add column if not exists shift_start text null;
alter table public.closures add column if not exists shift_end   text null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'closures_times_check') then
    alter table public.closures add constraint closures_times_check check (
      (shift_start is null and shift_end is null)
      or (shift_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and shift_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and shift_start < shift_end));
  end if;
end $$;
grant update (reason, shift_start, shift_end) on public.closures to authenticated;
drop policy if exists "staff edit" on public.closures;
create policy "staff edit" on public.closures for update to authenticated
  using (public.my_name() is not null) with check (public.my_name() is not null);

-- Events (kids' parties, socials…). Paid at the event rate in app.js (RATES).
create table if not exists public.events (
  id          uuid primary key default gen_random_uuid(),
  date        date not null,
  title       text not null check (length(title) between 1 and 100),
  start_time  text not null check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time    text not null check (end_time   ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  note        text not null default '' check (length(note) <= 500),
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  check (start_time < end_time)
);
create table if not exists public.event_staff (
  event_id       uuid not null references public.events(id) on delete cascade,
  person         text not null constraint event_staff_person_check check (person in ('Ross','Baz','Patrick')),
  hours_override numeric null check (hours_override between 0 and 24),
  note           text not null default '' check (length(note) <= 500),
  created_at     timestamptz not null default now(),
  primary key (event_id, person)
);

-- Pay: each payment made to someone. Balance owed = pay earned (shifts + events) minus these.
create table if not exists public.payments (
  id          uuid primary key default gen_random_uuid(),
  person      text not null constraint payments_person_check check (person in ('Ross','Baz','Patrick')),
  paid_on     date not null,
  hours       numeric(7,2) null check (hours > 0 and hours <= 2000),
  amount_gbp  numeric(9,2) not null check (amount_gbp > 0),
  method      text not null check (method in ('cash_drawer','bank','other')),
  note        text not null default '' check (length(note) <= 300),
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);

grant select, insert, delete on public.events to authenticated;
grant update (date, title, start_time, end_time, note) on public.events to authenticated;
grant select, insert, delete on public.event_staff to authenticated;
grant update (hours_override, note) on public.event_staff to authenticated;
grant select, insert, update, delete on public.payments to authenticated;
alter table public.events      enable row level security;
alter table public.event_staff enable row level security;
alter table public.payments    enable row level security;

drop policy if exists "staff read" on public.events;
create policy "staff read" on public.events      for select to authenticated using (public.my_name() is not null);
drop policy if exists "staff read" on public.event_staff;
create policy "staff read" on public.event_staff for select to authenticated using (public.my_name() is not null);
drop policy if exists "staff read" on public.payments;
create policy "staff read" on public.payments    for select to authenticated using (public.my_name() is not null);

-- Events are shared planning, like the rota: anyone can add, change or remove an event and who's working it.
drop policy if exists "staff add" on public.events;
create policy "staff add" on public.events for insert to authenticated
  with check (public.my_name() is not null and created_by is not distinct from auth.uid());
drop policy if exists "staff edit" on public.events;
create policy "staff edit" on public.events for update to authenticated
  using (public.my_name() is not null) with check (public.my_name() is not null);
drop policy if exists "staff remove" on public.events;
create policy "staff remove" on public.events for delete to authenticated using (public.my_name() is not null);
drop policy if exists "staff add" on public.event_staff;
create policy "staff add" on public.event_staff for insert to authenticated
  with check (public.my_name() is not null and hours_override is null and note = '');
drop policy if exists "staff remove" on public.event_staff;
create policy "staff remove" on public.event_staff for delete to authenticated using (public.my_name() is not null);
-- …but only you can change your own hours or note on an event.
drop policy if exists "own update" on public.event_staff;
create policy "own update" on public.event_staff for update to authenticated
  using (person = public.my_name()) with check (person = public.my_name());

-- Payments: everyone can see them; only payroll (Patrick) can record, change or delete them.
drop policy if exists "payroll insert" on public.payments;
create policy "payroll insert" on public.payments for insert to authenticated
  with check (public.is_payroll() and created_by is not distinct from auth.uid());
drop policy if exists "payroll update" on public.payments;
create policy "payroll update" on public.payments for update to authenticated
  using (public.is_payroll()) with check (public.is_payroll());
drop policy if exists "payroll delete" on public.payments;
create policy "payroll delete" on public.payments for delete to authenticated using (public.is_payroll());

-- Costs: only payroll (Patrick) can mark a cost reimbursed or undo that.
-- The person who logged a cost can still change it while it's unpaid, and delete it while unpaid.
drop policy if exists "own update" on public.expenses;
drop policy if exists "own or payroll update" on public.expenses;
create policy "own or payroll update" on public.expenses for update to authenticated
  using (person = public.my_name() or public.is_payroll())
  with check (person = public.my_name() or public.is_payroll());

create or replace function public.expenses_guard() returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  paid_changed boolean := (new.status, new.reimbursed_at, new.reimbursed_method) is distinct from (old.status, old.reimbursed_at, old.reimbursed_method);
  body_changed boolean := (new.person, new.date, new.amount_gbp, new.description) is distinct from (old.person, old.date, old.amount_gbp, old.description);
begin
  if auth.uid() is null then return new; end if;            -- dashboard / SQL editor
  if paid_changed and not public.is_payroll() then
    raise exception 'Only payroll can mark costs reimbursed' using errcode = '42501';
  end if;
  if body_changed and (old.person is distinct from public.my_name() or old.status <> 'unpaid' or new.person is distinct from old.person) then
    raise exception 'Only the person who logged a cost can change it, and only while unpaid' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists expenses_guard on public.expenses;
create trigger expenses_guard before update on public.expenses for each row execute function public.expenses_guard();
