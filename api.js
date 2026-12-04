/**
 * Hangout hours – ALL data access lives here.
 * The UI only uses the functions exported below and the plain objects they return,
 * so swapping Supabase for something else (e.g. Google Sheets) means rewriting this file only.
 *
 * Shapes returned by loadAll():
 *   people:   {name, payroll}                     (payroll = can record pay and mark costs reimbursed)
 *   rota:     {date, person}
 *   closures: {date, reason, start, end}          (one-off day changes: start/end null = closed, else open with those shift times)
 *   events:   {id, date, title, start, end, note, staff:[{person, hours, note}]}   (hours = override or null)
 *   payments: {id, person, date, hours, amount, method, note}
 *   shifts:   {person, date, hours, note}          (hours = override or null)
 *   logs:     {id, person, date, cat, hours, note}
 *   expenses: {id, person, date, amount, description, status, reimbursedAt, method}
 * Dates are "YYYY-MM-DD" strings. Errors with message "AUTH" mean "not signed in".
 */
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm";
import { SUPABASE_URL, SUPABASE_KEY, EMAIL_DOMAIN } from "./config.js";

export const configured = !!(SUPABASE_URL && SUPABASE_KEY);
const db = configured ? createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: "hangout-auth" }
}) : null;

const authErr = e => e && (e.status === 401 || /JWT|not authenticated|permission denied/i.test(e.message || "") || e.code === "PGRST301");
function check({ data, error }) {
  if (error) throw authErr(error) ? new Error("AUTH") : new Error(error.message || "Request failed");
  return data;
}
const num = v => v == null ? null : Number(v);

/* ---------- auth ---------- */
export async function signIn(name, pin) {
  const { error } = await db.auth.signInWithPassword({ email: name.toLowerCase() + "@" + EMAIL_DOMAIN, password: String(pin) });
  if (error) throw new Error(/invalid/i.test(error.message) ? "AUTH" : error.message);
  return whoAmI();
}

/** Name of the signed-in person on this device, or null if nobody is signed in. Throws if offline. */
export async function whoAmI() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) return null;
  const row = check(await db.from("profiles").select("name").eq("user_id", session.user.id).maybeSingle());
  return row ? row.name : null;
}

/* ---------- read ---------- */
async function all(table, cols, order) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const rows = check(await db.from(table).select(cols).order(order).range(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

export async function loadAll() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) throw new Error("AUTH");
  const soft = (p, name) => p.catch(e => { if (e.message === "AUTH") throw e; console.warn(name + ":", e); return []; });  // table may not exist yet
  const [rota, notes, logs, exp, closures, events, staff, payments, people] = await Promise.all([
    all("rota", "date,person", "date"),
    all("shift_notes", "person,date,hours_override,note", "date"),
    all("logs", "id,person,date,category,hours,note", "date"),
    all("expenses", "id,person,date,amount_gbp,description,status,reimbursed_at,reimbursed_method", "date"),
    soft(all("closures", "date,reason,shift_start,shift_end", "date"), "closures"),
    soft(all("events", "id,date,title,start_time,end_time,note", "date"), "events"),
    soft(all("event_staff", "event_id,person,hours_override,note", "event_id"), "event_staff"),
    soft(all("payments", "id,person,paid_on,hours,amount_gbp,method,note", "paid_on"), "payments"),
    soft(all("profiles", "name,payroll", "name"), "profiles")
  ]);
  return {
    rota: rota.map(r => ({ date: r.date, person: r.person })),
    people: people.map(p => ({ name: p.name, payroll: !!p.payroll })),
    closures: closures.map(c => ({ date: c.date, reason: c.reason || "", start: c.shift_start || null, end: c.shift_end || null })),
    events: events.map(e => ({ id: e.id, date: e.date, title: e.title, start: e.start_time, end: e.end_time, note: e.note || "",
      staff: staff.filter(s => s.event_id === e.id).map(s => ({ person: s.person, hours: num(s.hours_override), note: s.note || "" })) })),
    payments: payments.map(p => ({ id: p.id, person: p.person, date: p.paid_on, hours: num(p.hours), amount: Number(p.amount_gbp), method: p.method, note: p.note || "" })),
    shifts: notes.map(s => ({ person: s.person, date: s.date, hours: num(s.hours_override), note: s.note || "" })),
    logs: logs.map(l => ({ id: l.id, person: l.person, date: l.date, cat: l.category, hours: num(l.hours), note: l.note || "" })),
    expenses: exp.map(e => ({ id: e.id, person: e.person, date: e.date, amount: Number(e.amount_gbp), description: e.description,
      status: e.status, reimbursedAt: e.reimbursed_at, method: e.reimbursed_method }))
  };
}

/* ---------- rota (anyone can add/remove anyone) ---------- */
export async function addRota(date, person) {
  check(await db.from("rota").upsert({ date, person }, { onConflict: "date,person", ignoreDuplicates: true }));
}
export async function removeRota(date, person) {
  check(await db.from("rota").delete().eq("date", date).eq("person", person));
}

/* ---------- day changes (anyone can close, open or change a day's shift times) ---------- */
/** start/end null = closed that day; "HH:MM" strings = open with those shift times. */
export async function setDay(date, { reason, start, end }) {
  const row = { reason: reason || "", shift_start: start || null, shift_end: end || null };
  const done = check(await db.from("closures").update(row).eq("date", date).select("date"));
  if (!done.length) check(await db.from("closures").insert({ date, ...row }));
}
export const closeDay = (date, reason) => setDay(date, { reason });
/** Back to the weekly pattern for that day. */
export async function reopenDay(date) {
  check(await db.from("closures").delete().eq("date", date));
}

/* ---------- own shift notes / hours override ---------- */
export async function saveShift({ person, date, hours, note }) {
  if (hours == null && !note) return deleteShift(person, date);
  check(await db.from("shift_notes").upsert({ person, date, hours_override: hours, note: note || "" }, { onConflict: "person,date" }));
}
export async function deleteShift(person, date) {
  check(await db.from("shift_notes").delete().eq("person", person).eq("date", date));
}

/* ---------- events (anyone can add/change/remove; only you can change your own hours on one) ---------- */
export async function saveEvent({ id, date, title, start, end, note }) {
  const row = { date, title, start_time: start, end_time: end, note: note || "" };
  const done = check(await db.from("events").update(row).eq("id", id).select("id"));
  if (!done.length) check(await db.from("events").insert({ id, ...row }));
}
export async function deleteEvent(id) {
  check(await db.from("events").delete().eq("id", id));
}
export async function addEventStaff(eventId, person) {
  check(await db.from("event_staff").upsert({ event_id: eventId, person }, { onConflict: "event_id,person", ignoreDuplicates: true }));
}
export async function removeEventStaff(eventId, person) {
  check(await db.from("event_staff").delete().eq("event_id", eventId).eq("person", person));
}
export async function saveEventHours({ eventId, person, hours, note }) {
  check(await db.from("event_staff").update({ hours_override: hours, note: note || "" }).eq("event_id", eventId).eq("person", person));
}

/* ---------- pay (only payroll can record, change or delete) ---------- */
export async function savePayment({ id, person, date, hours, amount, method, note }) {
  const row = { person, paid_on: date, hours, amount_gbp: amount, method, note: note || "" };
  const done = check(await db.from("payments").update(row).eq("id", id).select("id"));
  if (!done.length) check(await db.from("payments").insert({ id, ...row }));
}
export async function deletePayment(id) {
  check(await db.from("payments").delete().eq("id", id));
}

/* ---------- own logs ---------- */
export async function saveLog({ id, person, date, cat, hours, note }) {
  check(await db.from("logs").upsert({ id, person, date, category: cat, hours, note: note || "" }));
}
export async function deleteLog(id) {
  check(await db.from("logs").delete().eq("id", id));
}

/* ---------- own costs ---------- */
export async function saveExpense({ id, person, date, amount, description }) {
  check(await db.from("expenses").upsert({ id, person, date, amount_gbp: amount, description }));
}
export async function deleteExpense(id) {
  check(await db.from("expenses").delete().eq("id", id));
}
/** method: 'cash_drawer' | 'bank' | 'other' to mark reimbursed, or null to undo. */
export async function setReimbursed(id, method) {
  check(await db.from("expenses").update(method
    ? { status: "reimbursed", reimbursed_at: new Date().toISOString(), reimbursed_method: method }
    : { status: "unpaid", reimbursed_at: null, reimbursed_method: null }).eq("id", id));
}

/* ---------- export: every table as rows shaped like Google Sheets tabs ---------- */
export async function exportTables() {
  const [people, rota, notes, logs, exp, closures, events, staff, payments] = await Promise.all([
    all("profiles", "user_id,name,payroll", "name"),
    all("rota", "date,person,created_by,created_at", "date"),
    all("shift_notes", "person,date,hours_override,note", "date"),
    all("logs", "id,person,date,category,hours,note,created_at", "date"),
    all("expenses", "id,person,date,amount_gbp,description,status,reimbursed_at,reimbursed_method,created_at", "date"),
    all("closures", "date,reason,shift_start,shift_end,created_by,created_at", "date").catch(() => []),
    all("events", "id,date,title,start_time,end_time,note,created_by,created_at", "date").catch(() => []),
    all("event_staff", "event_id,person,hours_override,note,created_at", "event_id").catch(() => []),
    all("payments", "id,person,paid_on,hours,amount_gbp,method,note,created_by,created_at", "paid_on").catch(() => [])
  ]);
  const nameOf = Object.fromEntries(people.map(p => [p.user_id, p.name]));
  return {
    People: [["Name", "Email", "Payroll"], ...people.map(p => [p.name, p.name.toLowerCase() + "@" + EMAIL_DOMAIN, p.payroll ? "yes" : ""])],
    Rota: [["Date", "Who", "Added by", "Added at"], ...rota.map(r => [r.date, r.person, nameOf[r.created_by] || "", r.created_at])],
    "Day changes": [["Date", "Status", "Shift start", "Shift end", "Reason", "Changed by", "Changed at"],
      ...closures.map(c => [c.date, c.shift_start ? "Open" : "Closed", c.shift_start, c.shift_end, c.reason, nameOf[c.created_by] || "", c.created_at])],
    Events: [["ID", "Date", "Title", "Start", "End", "Note", "Added by", "Added at"],
      ...events.map(e => [e.id, e.date, e.title, e.start_time, e.end_time, e.note, nameOf[e.created_by] || "", e.created_at])],
    "Event staff": [["Event ID", "Person", "Hours override", "Note", "Added at"],
      ...staff.map(s => [s.event_id, s.person, s.hours_override, s.note, s.created_at])],
    Payments: [["ID", "Person", "Paid on", "Hours", "Amount (GBP)", "Method", "Note", "Recorded by", "Recorded at"],
      ...payments.map(p => [p.id, p.person, p.paid_on, p.hours, p.amount_gbp, p.method, p.note, nameOf[p.created_by] || "", p.created_at])],
    Logs: [["ID", "Person", "Date", "Type", "Hours", "Note", "Logged at"], ...logs.map(l => [l.id, l.person, l.date, l.category, l.hours, l.note, l.created_at])],
    Shifts: [["Person", "Date", "Hours override", "Note"], ...notes.map(s => [s.person, s.date, s.hours_override, s.note])],
    Expenses: [["ID", "Person", "Date", "Amount (GBP)", "Description", "Status", "Reimbursed at", "Reimbursed method", "Logged at"],
      ...exp.map(e => [e.id, e.person, e.date, e.amount_gbp, e.description, e.status, e.reimbursed_at, e.reimbursed_method, e.created_at])]
  };
}
