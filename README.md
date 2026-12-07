# Hangout hours

A small installable web app for the Hangout staff (Ross, Baz, Patrick) to plan the rota, log hours, work out pay and track out-of-pocket costs.

- **Live app:** https://rlmck.github.io/hangout-hours/
- **Frontend:** plain HTML/CSS/JS on GitHub Pages (this repo). No build step.
- **Backend:** Supabase free tier (Postgres + Auth), project `hangout-hours`. No Storage, no Edge Functions.
- Staff data only. No customer data. Nothing here touches SimplyBook or any other Hangout system.

## Files

| File | What it is |
| --- | --- |
| `index.html` | Layout and styles |
| `app.js` | Screens and logic. `shiftPattern()` / `PATTERNS` hold the shift hours |
| `api.js` | **All** data access. Swap this one file to move to another backend (e.g. Google Sheets) |
| `export.js` | CSV downloads, and "Export all data" (one CSV per table, shaped like Google Sheets tabs) |
| `config.js` | Supabase URL + public key (written by `setup/provision.mjs`) |
| `sw.js`, `manifest.json`, `icons/` | Makes it installable and lets it open offline |
| `setup/schema.sql` | Tables, permissions (Row Level Security). Safe to re-run |
| `setup/provision.mjs` | Creates/updates the Supabase project, users, PINs and imports the old data |
| `setup/check.mjs` | Tests the live permissions with the real PINs |
| `setup/seed.json` | The data imported from the old Apps Script version |

## How sign-in works

Each person picks their name and types a 6-digit PIN, once per phone. Under the hood that's a Supabase
email/password user: `ross@hangout.local`, `baz@hangout.local`, `patrick@hangout.local`, password = PIN.
The session stays on the phone. There is no switch-user button. Signing in on a new phone brings everything back,
because all data lives in the database.

Public sign-ups are switched off, so nobody else can create an account.

## Who can do what (enforced in the database, not just the app)

- Everyone signed in can **see** everything: hours, shifts, events, pay, payments, costs, rota.
- Each person can only add/edit/delete **their own** logs, shift notes and costs.
- **Rota, past or future:** anyone can put anyone on or off any day, and anyone can close, open or change the shift times of a day.
- **Events:** anyone can add, change or delete an event and choose who's working it. Only you can change your own hours on an event.
- **Payroll (Patrick):** only people with `payroll` ticked in `profiles` (Patrick) can record, change or delete payments,
  and mark costs reimbursed or undo that. To change who, edit the `payroll` column in Supabase → Table Editor → `profiles`.
- **Costs:** the person who logged a cost can change it while it's unpaid, and delete it while it's unpaid.

Run `node setup/check.mjs` to test this against the live database (it uses dates in 2099 and tidies up after itself).

## Change a PIN

Option A, Supabase dashboard → **SQL Editor** → run (pick your own 6 digits):

```sql
update auth.users set encrypted_password = extensions.crypt('123456', extensions.gen_salt('bf'))
where email = 'baz@hangout.local';
-- optional: sign Baz out of every phone too
delete from auth.sessions where user_id = (select id from auth.users where email = 'baz@hangout.local');
```

Option B, from this folder, with a Supabase access token (https://supabase.com/dashboard/account/tokens, revoke it afterwards):

```
node setup/provision.mjs sbp_yourtoken --reset-pin Baz
```

This prints a new random PIN and saves it in `setup/PINS.local.txt` (never committed).

## Add a person (e.g. "Sam")

1. Supabase → **Authentication → Users → Add user → Create new user**: email `sam@hangout.local`, password = their PIN, tick "Auto confirm".
2. Supabase → **SQL Editor**, allow the new name everywhere and give them a profile:

```sql
alter table profiles    drop constraint profiles_name_check,       add constraint profiles_name_check       check (name   in ('Ross','Baz','Patrick','Sam'));
alter table rota        drop constraint rota_person_check,         add constraint rota_person_check         check (person in ('Ross','Baz','Patrick','Sam'));
alter table shift_notes drop constraint shift_notes_person_check,  add constraint shift_notes_person_check  check (person in ('Ross','Baz','Patrick','Sam'));
alter table logs        drop constraint logs_person_check,         add constraint logs_person_check         check (person in ('Ross','Baz','Patrick','Sam'));
alter table expenses    drop constraint expenses_person_check,     add constraint expenses_person_check     check (person in ('Ross','Baz','Patrick','Sam'));
alter table event_staff drop constraint event_staff_person_check,  add constraint event_staff_person_check  check (person in ('Ross','Baz','Patrick','Sam'));
alter table payments    drop constraint payments_person_check,     add constraint payments_person_check     check (person in ('Ross','Baz','Patrick','Sam'));
insert into profiles (user_id, name) select id, 'Sam' from auth.users where email = 'sam@hangout.local';
```

3. In `app.js`, add them to `PEOPLE` (short name, initial, colours), e.g.
   `Sam:{short:"Sam",ini:"S",c:"var(--sam)",bg:"var(--sam-bg)"}`, and add `--sam` / `--sam-bg` colours to the three colour blocks in `index.html`.
4. Also add the name to the `check (... in (...))` lists in `setup/schema.sql` and `STAFF` in `setup/provision.mjs` so a rebuild matches.
5. Redeploy (below).

To remove someone, take them out of `PEOPLE` in `app.js` (their history stays in the database) and delete their user in Supabase → Authentication if they should no longer sign in.

## Change the shift pattern

A shift runs from 30 minutes before opening to 30 minutes after closing. The pattern is in `app.js`:

```js
const PATTERNS = [
  {from:"2000-01-01", days:[...]},   // old hours (keeps historic totals unchanged)
  {from:"2026-11-02", days:[...]},   // Mon–Thu 15:30–22:00, Fri closed, Sat/Sun 09:30–15:00
];
```

`days` is `[Sun, Mon, Tue, Wed, Thu, Fri, Sat]`; each day is `["start","end"]` for the shift, or `null` for closed.
To change the hours from a date, **add one line** at the bottom with that date, e.g. opening on Fridays again from 1 March 2027:

```js
  {from:"2027-03-01", days:[["09:30","15:00"],["15:30","22:00"],["15:30","22:00"],["15:30","22:00"],["15:30","22:00"],["15:30","22:00"],["09:30","15:00"]]},
```

Older dates keep their old hours, so past totals never change. Each person on a rota day gets the full shift
hours unless they've set their own hours on that shift (Rota → tap the day → "Change my hours or add a note").
Closed days are greyed out in the rota and nobody can be put on them. Then redeploy.

## Change a single day (closed, open on a usually-closed day, different hours)

No code change needed. In the app, open **Rota** → tap the day, then:

- **Close the wall this day** (bank holiday, repairs): optionally add a reason. Anyone on the rota that day is taken off.
- **Fridays and other usually-closed days:** tap **Open for a shift** (it suggests the usual weekday or weekend times), or
  just tap a name and the day opens with those times and puts them on. **Choose different times** lets you set them.
- **Change the shift times:** set the shift start and end for that day (30 minutes before opening to 30 minutes after
  closing). Everyone on gets those hours.
- **Back to the usual** undoes either.

Any day can be changed, including past days (to fill in what really happened); changing a past day changes hours and pay.
Changed days have a dotted underline on the rota. They're stored in the `closures` table (`shift_start`/`shift_end`
empty = closed, filled in = open with those times), separate from the weekly pattern above.

## Events (kids' parties, socials)

Rota → tap the day → **Add an event**: title, start and end (including setting up and clearing up), and who's working it.
Events show as a pink dot on the rota and are paid at the event rate, on top of any normal shift that day.
Each person can change their own hours on an event (tap the event). Stored in `events` and `event_staff`.

## Pay

- **Paid:** shifts (rota) and events, once they've finished. **Unpaid:** everything else logged (route setting, admin,
  website, maintenance…) is sweat equity, counted in hours only.
- **The pay pot:** each person has their own pot of hours. A shift hour adds 1 hour; an event hour adds 2
  (event rate £27 ÷ shift rate £13.50). The pot is worth its hours × the shift rate (£13.50).
- **Paying** (Patrick only): **＋ Add → Pay hours**. Type the hours once ("Hours for everyone", e.g. 20) and change anyone
  who's different, or set 0 to skip them. Each payment takes those hours out of that person's pot at the shift rate,
  so "20 hours" is always the same money for everyone. Nobody can be paid more hours than are in their pot.
  Tap a payment on Money to change or delete it. Stored in `payments` (hours and amount).
- The **Money** screen shows, per person: hours in the pot (and what that's worth), how the pot adds up, every payment,
  costs to pay back and a month-by-month statement. Old payments with no hours count as amount ÷ shift rate on that day.

To change a rate, add **one line** to `RATES` in `app.js` with the date it starts. Older dates keep their old rate,
so past pay never changes:

```js
const RATES = [
  {from:"2000-01-01", shift:13.50, event:27.00},
  {from:"2027-04-01", shift:14.00, event:28.00},   // e.g. a rise from 1 April 2027
];
```

## Getting around

Each thing has one place. The bottom bar has five buttons:

- **Home:** your next shift (with its pay), who's on today and the next two days, and what you're owed (pay plus costs).
  Tap your initial (top right) for downloads.
- **Rota:** one month at a time, ‹ › to move. Tap a day for its **day sheet**, the only place shifts and events are changed:
  who's on, your own hours or a note on your shift, the shift times, opening or closing the wall, and events.
- **＋ Add:** a shift or event (opens the rota), other work (unpaid, e.g. route setting, admin), a cost to claim back,
  or a payment (Patrick only).
- **Hours:** paid hours, unpaid hours (sweat equity) and hours booked ahead, then every entry month by month.
  Tap a shift or event to open its day on the rota; tap your own other work to change or delete it.
- **Money:** owed now, pay, payments, costs to pay back (tap one to change it, or for Patrick to mark it paid back),
  costs already paid back and pay month by month.

The **Me / Baz / Patrick / Everyone** choice at the top of Hours and Money is shared and remembered on the phone.
The phone's back button or swipe, and the browser's Back button, close the current screen or pop-up sheet
rather than leaving the app. Each screen has its own address (`#rota`, `#hours`, `#money`), so a reload stays on it;
old addresses (`#pay`, `#costs`, `#history`) still work. This lives in the "navigation" section of `app.js`.

## Export to CSV / move to Google Sheets

- Tap your initial on the home screen: **Hours**, **Pay statement** and **Costs** CSVs, for whoever is picked in the
  Me / Baz / Patrick / Everyone choice on Hours and Money.
- **Export all data** (same place) saves nine files: `Hangout - People.csv`, `Rota`, `Day changes`, `Events`, `Event staff`,
  `Payments`, `Logs`, `Shifts` and `Expenses` (one per table, same columns as Google Sheets tabs). Best done on a computer.
- To move to a Google Sheet: make a sheet called "Hangout", then **File → Import → Upload** each CSV with
  "Insert new sheet(s)". To make the app use it, rewrite `api.js` only (same function names and return shapes); the UI doesn't change.
- Supabase also has a table editor with "Export to CSV" for each table, and the schema is flat and plain.

## Redeploy

Any change pushed to the `main` branch goes live on GitHub Pages in a minute or two:

```
git add -A
git commit -m "Describe the change"
git push
```

If you changed `app.js`, `index.html` or other files, phones pick up the new version next time the app is opened
online (the service worker fetches fresh files first). If something seems stuck, bump `CACHE` in `sw.js`
(e.g. `hangout-hours-v2`) and push again.

## Rebuild from scratch / reverse it

- **Rebuild:** `node setup/provision.mjs sbp_yourtoken` creates the project (London region) if missing, applies
  `schema.sql`, switches off sign-ups, creates the three users with random PINs, imports `seed.json` into empty
  tables and writes `config.js`. Then commit and push. Re-running it never deletes data.
- **Reverse:** everything is free tier. Export the CSVs first, then delete the Supabase project (Settings → General)
  and the GitHub repo. The old Apps Script version is untouched.

## Running costs and limits

Supabase free tier pauses a project after about a week with no activity; opening the app regularly keeps it awake.
If it's paused, restore it from the Supabase dashboard (data is kept). GitHub Pages is free for public repos.
The repo is public: it contains no PINs or secrets (the key in `config.js` is the public one; the database's
permissions protect the data).
