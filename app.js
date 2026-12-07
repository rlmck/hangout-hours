import * as api from "./api.js";
import { download, exportAll } from "./export.js";

const PEOPLE = {
  Ross:{short:"Ross",ini:"R",c:"var(--ross)",bg:"var(--ross-bg)"},
  Baz:{short:"Baz",ini:"B",c:"var(--baz)",bg:"var(--baz-bg)"},
  Patrick:{short:"Pat",ini:"P",c:"var(--patrick)",bg:"var(--patrick-bg)"}
};
const STAFF = Object.keys(PEOPLE);
const CATS = [
  {id:"shift",label:"Shift",c:"var(--c-shift)"},{id:"setting",label:"Route setting / reset",c:"var(--c-setting)"},
  {id:"maintenance",label:"Maintenance",c:"var(--c-maintenance)"},{id:"website",label:"Website / SimplyBook",c:"var(--c-website)"},
  {id:"board",label:"Symmetry board",c:"var(--c-board)"},{id:"admin",label:"Management / admin",c:"var(--c-admin)"},
  {id:"other",label:"Other",c:"var(--c-other)"}
];
const TYPES = CATS.concat({id:"event",label:"Event",c:"var(--c-event)"});   // events are added from the rota, not the log form
const CAT = Object.fromEntries(TYPES.map(c=>[c.id,c]));
/* ---------- pay ----------
   Only shifts and events are paid. Everything else logged is unpaid work (sweat equity), counted in hours.
   To change a rate, add ONE line with the date it starts (older dates keep their old rate, so past pay never changes). */
const RATES = [
  {from:"2000-01-01", shift:13.50, event:27.00},
];
const rateOn = ds => { let r = RATES[0]; for (const x of RATES) if (ds>=x.from) r = x; return r; };
const isPaid = cat => cat==="shift" || cat==="event";
const METHODS = {cash_drawer:"Cash from drawer", bank:"Bank transfer", other:"Other"};
const ME_KEY = "hangout-me", CACHE = "hangout-cache2";
const DAYS=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"], DAYSL=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
const MONS=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"], MONSL=["January","February","March","April","May","June","July","August","September","October","November","December"];
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2,"0");
const iso = d => d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
const parse = s => { const [y,m,d]=s.split("-").map(Number); return new Date(y,m-1,d); };
const addDays = (s,n) => { const d=parse(s); d.setDate(d.getDate()+n); return iso(d); };
const tIso = () => iso(new Date());
const fd = s => { const d=parse(s); return DAYS[d.getDay()]+" "+d.getDate()+" "+MONS[d.getMonth()]; };   // "Fri 30 Oct"
const fmt = h => h==null ? "–" : String(Math.round(h*100)/100);
const gbp = n => { const v = Math.round((n||0)*100)/100; return (v<0?"−":"")+"£"+Math.abs(v).toLocaleString("en-GB",{minimumFractionDigits:2,maximumFractionDigits:2}); };
const esc = s => String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const sum = a => a.reduce((x,y)=>x+(y||0),0);
const uid = () => crypto.randomUUID();
const store = { get(k){ try{ return JSON.parse(localStorage.getItem(k)||"null"); }catch(e){ return null; } }, set(k,v){ try{ localStorage.setItem(k,JSON.stringify(v)); }catch(e){} }, del(k){ try{ localStorage.removeItem(k); }catch(e){} } };

/* ---------- shift pattern ----------
   A shift runs from 30 min before opening to 30 min after closing.
   To change the opening hours, add ONE line to PATTERNS with the date it starts (older dates keep their old hours).
   days = [Sun, Mon, Tue, Wed, Thu, Fri, Sat]; null = closed.
   One-off closed days (bank holidays, events…) are closed from the rota and stored in the database (state.closures). */
const PATTERNS = [
  {from:"2000-01-01", days:[["09:30","15:00"],["18:00","22:00"],["15:30","22:00"],["15:30","22:00"],["15:30","22:00"],["18:00","22:00"],["09:30","15:00"]]},
  {from:"2026-11-02", days:[["09:30","15:00"],["15:30","22:00"],["15:30","22:00"],["15:30","22:00"],["15:30","22:00"],null,["09:30","15:00"]]},
];
const mins = hm => { const [h,m]=hm.split(":").map(Number); return h*60+m; };
const closureOn = ds => (state.closures||[]).find(c=>c.date===ds);
function shiftPattern(ds){             // the weekly pattern, unless that day has been changed (closed, opened or different times)
  const c = closureOn(ds);
  if (!c) return basePattern(ds);
  if (c.start && c.end) return {closed:false,oneOff:true,reason:c.reason||"",start:c.start,end:c.end,hours:(mins(c.end)-mins(c.start))/60};
  return {closed:true,oneOff:true,reason:c.reason||"",start:null,end:null,hours:0};
}
function basePattern(ds){
  let p = PATTERNS[0]; for (const x of PATTERNS) if (ds>=x.from) p = x;
  const d = p.days[parse(ds).getDay()];
  return d ? {closed:false,start:d[0],end:d[1],hours:(mins(d[1])-mins(d[0]))/60} : {closed:true,start:null,end:null,hours:0};
}
const at = (ds,hm) => { const d=parse(ds); const [h,m]=hm.split(":").map(Number); d.setHours(h,m,0,0); return d; };
const sEnd = s => at(s.date, shiftPattern(s.date).end || "22:00");

/* ---------- state + saving ---------- */
let me = store.get(ME_KEY);   // "Ross" | "Baz" | "Patrick"
const EMPTY = {people:[], rota:[], closures:[], events:[], shifts:[], logs:[], expenses:[], payments:[]};
let state = Object.assign({}, EMPTY);
const payroll = () => !!(state.people||[]).find(p=>p.name===me && p.payroll);
const sync = t => { $("sync").textContent = (me ? me+" · " : "")+t; };
let loading = null;
function load(){
  if (loading) return loading;
  sync("Syncing…");
  loading = api.loadAll().then(d=>{ state = Object.assign({}, EMPTY, d); store.set(CACHE,state); render(); sync("Synced"); })
    .catch(e=>{ if (e && e.message==="AUTH") signedOut(); else sync("Offline – showing saved copy"); })
    .finally(()=>{ loading = null; });
  return loading;
}
let queue = Promise.resolve(), failed = false;
function save(...calls){            // optimistic: state is already changed; send calls to the server in order
  store.set(CACHE,state); render(); sync("Saving…");
  calls.forEach(fn=>{ queue = queue.then(()=>failed ? null : fn()).catch(e=>{ console.error(e); failed = true; }); });
  queue = queue.then(()=>{ if (failed){ failed = false; toast("Not saved – try again"); load(); } else sync("Synced"); });
}
function signedOut(){ store.del(ME_KEY); store.del(CACHE); me = null; showLogin("Please sign in again."); }

/* ---------- derived ---------- */
const whose = sel => sel==="all" ? STAFF : [sel];
const onDay = ds => STAFF.filter(p=>state.rota.some(r=>r.date===ds && r.person===p));
function shiftOf(person, ds){
  const n = state.shifts.find(s=>s.person===person && s.date===ds);
  const override = n && typeof n.hours==="number" ? n.hours : null;
  return {person, date:ds, override, note:n ? n.note : "", hours:override ?? shiftPattern(ds).hours};
}
const shiftsFor = ppl => state.rota.filter(r=>ppl.includes(r.person)).map(r=>shiftOf(r.person,r.date)).sort((a,b)=>a.date.localeCompare(b.date));
/* events: one entry per person working an event */
const evHours = (e, st) => st && typeof st.hours==="number" ? st.hours : (mins(e.end)-mins(e.start))/60;
const evEnd = e => at(e.date, e.end);
const evShiftsFor = ppl => (state.events||[]).flatMap(e=>e.staff.filter(x=>ppl.includes(x.person)).map(x=>
  ({person:x.person, date:e.date, id:e.id, title:e.title, hours:evHours(e,x), override:x.hours, note:x.note, end:evEnd(e)})));
const eventsOn = ds => (state.events||[]).filter(e=>e.date===ds).sort((a,b)=>a.start.localeCompare(b.start));
function derive(ppl){
  const now = new Date(), t = tIso(), shifts = shiftsFor(ppl), evs = evShiftsFor(ppl);
  const ahead = shifts.filter(s=>sEnd(s)>now), past = shifts.filter(s=>sEnd(s)<=now);
  const evAhead = evs.filter(x=>x.end>now), evPast = evs.filter(x=>x.end<=now);
  const done = past.map(s=>({person:s.person,cat:"shift",date:s.date,hours:s.hours}))
    .concat(evPast.map(x=>({person:x.person,cat:"event",date:x.date,hours:x.hours,title:x.title})))
    .concat(state.logs.filter(l=>ppl.includes(l.person) && l.date<=t).map(l=>({person:l.person,cat:l.cat,date:l.date,hours:l.hours||0})));
  const mk = t.slice(0,7), paidH = sum(done.filter(x=>isPaid(x.cat)).map(x=>x.hours));
  return {now,t,ahead,past,evAhead,evPast,done,worked:sum(done.map(x=>x.hours)),month:sum(done.filter(x=>x.date.startsWith(mk)).map(x=>x.hours)),
    booked:sum(ahead.map(s=>s.hours))+sum(evAhead.map(x=>x.hours)),paidH,sweat:sum(done.filter(x=>!isPaid(x.cat)).map(x=>x.hours))};
}
/* ---------- the pay pot ----------
   Each person has a pot of paid hours. A finished shift hour adds 1 hour to it; an event hour adds 2
   (event rate ÷ shift rate on that day). Patrick pays out whole pot hours at the shift rate on the day he pays,
   so "20 hours" is always the same money for everyone. Nobody can be paid more than is in their pot. */
const potW = x => rateOn(x.date)[x.cat] / rateOn(x.date).shift;                  // pot hours per hour worked (event = 2)
const payH = p => p.hours!=null ? p.hours : p.amount / rateOn(p.date).shift;      // pot hours a payment took out
const earnLines = ppl => derive(ppl).done.filter(x=>isPaid(x.cat)).map(x=>{ const r = rateOn(x.date)[x.cat]; return Object.assign({}, x, {rate:r, amount:Math.round(x.hours*r*100)/100, pot:x.hours*potW(x)}); });
const r2 = n => Math.round(n*100)/100;
function payFor(ppl){
  const lines = earnLines(ppl), pays = (state.payments||[]).filter(p=>ppl.includes(p.person));
  const earned = sum(lines.map(x=>x.amount)), paid = sum(pays.map(p=>p.amount));
  const potIn = r2(sum(lines.map(x=>x.pot))), potOut = r2(sum(pays.map(payH))), left = r2(potIn-potOut);
  const sh = lines.filter(x=>x.cat==="shift"), ev = lines.filter(x=>x.cat==="event");
  return {lines, pays, earned, paid, potIn, potOut, left, owed:r2(Math.max(0,left)*rateOn(tIso()).shift),
    shiftH:sum(sh.map(x=>x.hours)), eventH:sum(ev.map(x=>x.hours)), shiftPot:sum(sh.map(x=>x.pot)), eventPot:sum(ev.map(x=>x.pot)),
    shiftE:sum(sh.map(x=>x.amount)), eventE:sum(ev.map(x=>x.amount)), sweat:derive(ppl).sweat};
}
function whenTxt(s, now){
  const st = at(s.date, shiftPattern(s.date).start || "00:00");
  if (st<=now && now<sEnd(s)) return "On now";
  const t0 = new Date(now); t0.setHours(0,0,0,0);
  const n = Math.round((parse(s.date)-t0)/864e5);
  return n===0 ? "Today" : n===1 ? "Tomorrow" : n<14 ? "In "+n+" days" : "In "+Math.floor(n/7)+" weeks";
}
const sw = p => '<span class="sw" style="background:'+(PEOPLE[p] ? PEOPLE[p].c : "var(--closed)")+'"></span>';
const owedTo = p => sum(state.expenses.filter(e=>e.person===p && e.status==="unpaid").map(e=>e.amount));

/* ---------- who filter (Me / others / Everyone): one choice, shared by Hours and Money, remembered on this phone ---------- */
const WHO_KEY = "hangout-who";
let who = store.get(WHO_KEY);
const curWho = () => (who==="all" || STAFF.includes(who)) ? who : me;
function seg(){
  const cur = curWho(), opts = [[me,"Me"]].concat(STAFF.filter(p=>p!==me).map(p=>[p,p]), [["all","Everyone"]]);
  return '<div class="seg" role="group" aria-label="Whose">'+opts.map(([v,l])=>'<button type="button" data-seg data-v="'+v+'" aria-pressed="'+(cur===v)+'">'+esc(l)+'</button>').join("")+'</div>';
}
const payrollNames = () => (state.people||[]).filter(p=>p.payroll).map(p=>p.name);
const ownName = (p, cap) => p===me ? (cap?"You":"you") : p;

/* ---------- home ---------- */
function render(){
  if (!me) return;
  const D = derive([me]), now = D.now;
  $("todayLbl").textContent = DAYSL[now.getDay()]+" "+now.getDate()+" "+MONSL[now.getMonth()];
  const n = D.ahead[0];
  if (n){
    const d = parse(n.date), p = shiftPattern(n.date);
    $("nextWrap").innerHTML = '<button class="next" data-day="'+esc(n.date)+'" aria-label="Your next shift"><span class="k"><span>Your next shift</span><span class="when">'+whenTxt(n,now)+'</span></span>'+
      '<div class="nday">'+DAYSL[d.getDay()]+'</div><div class="date">'+d.getDate()+' '+MONSL[d.getMonth()]+'</div>'+
      '<div class="facts"><div><small>Shift</small><b class="num">'+(p.closed?"–":p.start+'–'+p.end)+'</b></div><div><small>Hours</small><b class="num">'+fmt(n.hours)+'</b></div><div><small>Pay</small><b class="num">'+gbp(n.hours*rateOn(n.date).shift)+'</b></div></div></button>';
  } else {
    $("nextWrap").innerHTML = '<button class="next" data-open="rota"><span class="k"><span>Your next shift</span></span><div class="nday">None booked</div><div class="date">Open the rota to add one</div></button>';
  }
  const lbls = ["Today","Tomorrow",DAYSL[parse(addDays(D.t,2)).getDay()]];
  $("who").innerHTML = [0,1,2].map(i=>{
    const ds = addDays(D.t,i), ppl = onDay(ds), closed = shiftPattern(ds).closed;
    const names = ppl.length ? ppl.map(p=>'<span class="pn">'+sw(p)+esc(PEOPLE[p].short)+'</span>').join("") : '<span class="pn">'+sw(null)+(closed?"Closed":"Nobody yet")+'</span>';
    const evs = eventsOn(ds);
    return '<button data-day="'+ds+'" aria-label="'+esc(lbls[i]+": "+(ppl.length?ppl.join(", "):closed?"closed":"nobody yet")+(evs.length?", event: "+evs.map(e=>e.title).join(", "):""))+'"><small>'+lbls[i]+'</small><b>'+names+'</b>'+
      (evs.length?'<span class="evtag">★ '+esc(evs[0].title)+(evs.length>1?" +"+(evs.length-1):"")+'</span>':'')+'</button>';
  }).join("");
  $("meBadge").textContent = PEOPLE[me] ? PEOPLE[me].ini : "";
  $("meBadge").style.cssText = PEOPLE[me] ? "background:"+PEOPLE[me].bg+";color:"+PEOPLE[me].c : "";
  $("meBadge").title = "Signed in as "+me;
  const P = payFor([me]), C = owedTo(me);
  $("owedLine").innerHTML = '<span><small>Your pay pot</small><b class="num">'+fmt(P.left)+' hours</b>'+
    '<small>'+gbp(P.owed)+' to pay'+(C?' · plus '+gbp(C)+' costs':'')+'</small></span><span class="chev" aria-hidden="true">›</span>';
  if ($("v-rota").classList.contains("open")) renderRota();
  if ($("v-hours").classList.contains("open")) renderHours();
  if ($("v-money").classList.contains("open")) renderMoney();
  if ($("picker").open && !pickerBusy()) renderPicker();
}

/* ---------- rota: one month at a time; ‹ › to move (past days can be changed too) ---------- */
let rotaOff = 0;
const monthNo = ds => { const d=parse(ds); return d.getFullYear()*12+d.getMonth(); };
function renderRota(){
  const t = tIso(), mm = monthNo(t)+rotaOff, y = Math.floor(mm/12), m = mm%12;
  const lead = (new Date(y,m,1).getDay()+6)%7, dim = new Date(y,m+1,0).getDate();
  let mine = 0, mineH = 0, cells = "";
  for (let i=0;i<lead;i++) cells += '<div class="cell blank"></div>';
  for (let d=1; d<=dim; d++){
    const ds = y+"-"+pad(m+1)+"-"+pad(d), p = shiftPattern(ds), ppl = onDay(ds), isMe = ppl.includes(me);
    if (isMe){ mine++; mineH += shiftOf(me,ds).hours; }
    const evs = eventsOn(ds);
    const cls = "cell"+(ds<t?" past":"")+(ds===t?" today":"")+(p.closed?" closed":"")+(p.oneOff?" changed":"");
    let style = "";
    if (ppl.length===1) style = 'background:'+PEOPLE[ppl[0]].bg+';color:'+PEOPLE[ppl[0]].c+';';
    if (isMe) style += 'box-shadow:inset 0 0 0 2px '+PEOPLE[me].c+';';
    const whoTxt = ppl.length===1 ? '<span class="p">'+esc(PEOPLE[ppl[0]].short)+'</span>'
      : ppl.length ? '<span class="ini">'+ppl.map(q=>'<span style="color:'+PEOPLE[q].c+'">'+PEOPLE[q].ini+'</span>').join("")+'</span>'
      : p.closed ? '<span class="p">Closed</span>' : '<span class="p"></span>';
    const label = fd(ds)+": "+(ppl.length ? ppl.join(", ") : p.closed ? "closed"+(p.reason?" ("+p.reason+")":"") : "nobody yet")+(isMe?" (you)":"")+
      (p.oneOff && !p.closed ? ", changed hours "+p.start+"–"+p.end : "")+(evs.length ? ", event: "+evs.map(e=>e.title).join(", ") : "");
    cells += '<button class="'+cls+'"'+(style?' style="'+style+'"':'')+' data-day="'+ds+'" aria-label="'+esc(label)+'">'+(evs.length?'<span class="evdot" aria-hidden="true"></span>':'')+'<span class="n">'+d+'</span>'+whoTxt+'</button>';
  }
  let html = '<div class="mnav"><button type="button" data-rp="-1" aria-label="Previous month">‹</button><div class="mid"><b>'+MONSL[m]+' '+y+'</b><span>You: '+mine+' shift'+(mine===1?"":"s")+', '+fmt(mineH)+'h</span></div><button type="button" data-rp="1" aria-label="Next month">›</button></div>';
  html += '<div class="cal"><div class="wk">'+["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(x=>'<div>'+x+'</div>').join("")+'</div><div class="days">'+cells+'</div></div>';
  html += '<div class="legend" style="margin-top:12px">'+STAFF.map(k=>'<span>'+sw(k)+esc(k)+'</span>').join("")+'<span><span class="sw" style="background:var(--c-event)"></span>Event</span></div>';
  if (rotaOff!==0) html += '<button type="button" class="today-link" style="margin-top:14px" data-rp="0">Back to this month</button>';
  html += '<p class="hint">Tap a day to put people on or off, change your hours, add an event, or open or close the wall.</p>';
  $("rotaBody").innerHTML = html;
}

/* ---------- hours: totals, then every entry month by month ---------- */
function historyItems(ppl){
  const D = derive(ppl);
  return D.past.map(s=>({k:"shift",id:s.date,person:s.person,date:s.date,cat:"shift",hours:s.hours,note:s.note}))
    .concat(D.evPast.map(x=>({k:"event",id:x.id,person:x.person,date:x.date,cat:"event",hours:x.hours,note:x.title+(x.note?" – "+x.note:"")})))
    .concat(state.logs.filter(l=>ppl.includes(l.person)).map(l=>({k:"log",id:l.id,person:l.person,date:l.date,cat:l.cat,hours:l.hours,note:l.note})))
    .sort((a,b)=>b.date.localeCompare(a.date) || a.person.localeCompare(b.person));
}
function renderHours(){
  const sel = curWho(), ppl = whose(sel), all = sel==="all", items = historyItems(ppl);
  let html = seg();
  if (all){
    const per = STAFF.map(p=>derive([p]));
    html += '<div class="card cmp" style="margin-top:12px"><span></span>'+STAFF.map(p=>'<span class="ch">'+sw(p)+esc(PEOPLE[p].short)+'</span>').join("")+
      [["paidH","Paid hours"],["sweat","Unpaid hours"],["booked","Booked ahead"]].map(([k,l])=>'<span class="rh">'+l+'</span>'+per.map(D=>'<b class="num">'+fmt(D[k])+'</b>').join("")).join("")+'</div>';
  } else {
    const D = derive(ppl);
    html += '<div class="stats" style="margin-top:12px"><div class="stat"><b class="num">'+fmt(D.paidH)+'</b><span>paid hours (shifts, events)</span></div><div class="stat"><b class="num">'+fmt(D.sweat)+'</b><span>unpaid hours (sweat equity)</span></div><div class="stat"><b class="num">'+fmt(D.booked)+'</b><span>booked ahead</span></div></div>';
  }
  if (!items.length) html += '<p class="hint">Nothing logged yet.</p>';
  const g = {}; items.forEach(i=>(g[i.date.slice(0,7)] ||= []).push(i));
  html += Object.keys(g).sort().reverse().map(k=>{
    const [y,m] = k.split("-").map(Number);
    return '<div class="sec">'+MONSL[m-1]+' '+y+'<span class="num">'+fmt(sum(g[k].map(i=>i.hours||0)))+'h</span></div><div class="card">'+g[k].map(i=>{
      const d = parse(i.date), c = CAT[i.cat] || CAT.other, mine = i.person===me;
      const attr = i.k==="log" ? (mine ? 'data-log="'+esc(i.id)+'"' : '') : i.k==="event" ? 'data-event="'+esc(i.id)+'"' : 'data-day="'+esc(i.date)+'"';
      const inner = '<span class="sw" style="background:'+c.c+'"></span><span class="dt">'+DAYS[d.getDay()]+' '+d.getDate()+'</span><span class="tx"><b>'+esc(c.label)+(all?' · '+esc(PEOPLE[i.person]?PEOPLE[i.person].short:i.person):'')+'</b>'+(i.note?'<span>'+esc(i.note)+'</span>':'')+'</span>'+
        (i.hours==null ? (mine?'<span class="miss">Add hours</span>':'<span class="hr">–</span>') : '<span class="hr num">'+fmt(i.hours)+'h</span>');
      return attr ? '<button class="ent" '+attr+'>'+inner+'</button>' : '<div class="ent">'+inner+'</div>';
    }).join("")+'</div>';
  }).join("");
  html += '<p class="hint">Shifts and events count once they’ve finished and are paid. Everything else is unpaid sweat equity. Tap a shift or event to change it on the rota; tap your other work to edit it.</p>';
  $("hoursBody").innerHTML = html;
}

/* ---------- money: pay and costs in one place ---------- */
function renderMoney(){
  const sel = curWho(), ppl = whose(sel), all = sel==="all", P = payFor(ppl), R = rateOn(tIso());
  const costs = state.expenses.filter(e=>ppl.includes(e.person)).sort((a,b)=>b.date.localeCompare(a.date));
  const unpaid = costs.filter(e=>e.status==="unpaid"), back = costs.filter(e=>e.status==="reimbursed");
  const C = sum(unpaid.map(e=>e.amount));
  let html = seg();
  if (all){
    html += '<div class="sec">Pay pots</div><div class="card">'+STAFF.map(p=>{ const X = payFor([p]), c = owedTo(p);
      return '<div class="ent" style="grid-template-columns:12px 1fr auto"><span class="sw" style="background:'+PEOPLE[p].c+'"></span><span class="tx"><b>'+esc(p)+'</b><span class="num">'+gbp(X.owed)+' pay'+(c?' · '+gbp(c)+' costs':'')+'</span></span><span class="hr num">'+fmt(X.left)+'h in pot</span></div>'; }).join("")+'</div>';
  } else {
    const whoTxt = ownName(sel);
    html += '<div class="big-owed"><small>'+esc(sel===me?"Your":sel+"’s")+' pay pot</small><b class="num">'+fmt(P.left)+' hours</b><span>'+gbp(P.owed)+' at '+gbp(R.shift)+' an hour</span>'+
      '<div class="mini"><div><small>Costs to pay back</small><b class="num">'+gbp(C)+'</b></div><div><small>Paid so far</small><b class="num">'+fmt(P.potOut)+'h</b></div><div><small>Owed in total</small><b class="num">'+gbp(P.owed+C)+'</b></div></div></div>';
  }
  // pay
  html += '<div class="sec">How the pot adds up<span>Event hours count double</span></div><div class="card">'+
    '<div class="mrow"><span>Shifts · '+fmt(P.shiftH)+'h</span><span class="num">+ '+fmt(P.shiftPot)+'h</span></div>'+
    '<div class="mrow"><span>Events · '+fmt(P.eventH)+'h × 2</span><span class="num">+ '+fmt(P.eventPot)+'h</span></div>'+
    '<div class="mrow"><span>Paid out</span><span class="num">− '+fmt(P.potOut)+'h</span></div>'+
    '<div class="mrow"><span><b>In the pot</b></span><span class="num"><b>'+fmt(P.left)+'h · '+gbp(P.owed)+'</b></span></div></div>';
  const pays = P.pays.slice().sort((a,b)=>b.date.localeCompare(a.date));
  html += '<div class="sec">Payments<span class="num">'+gbp(P.paid)+'</span></div><div class="card">'+(pays.length ? pays.map(x=>{
    const inner = sw(x.person)+'<span class="dt">'+fd(x.date)+'</span><span class="tx"><b>'+esc(ownName(x.person,true))+' · '+fmt(r2(payH(x)))+'h</b><span>'+esc([METHODS[x.method], x.note].filter(Boolean).join(" · "))+'</span></span>'+
      '<span><span class="hr num">'+gbp(x.amount)+'</span>'+(payroll()?'<span class="chev">Edit</span>':'')+'</span>';
    return payroll() ? '<button class="ent" data-pay="'+esc(x.id)+'">'+inner+'</button>' : '<div class="ent">'+inner+'</div>';
  }).join("") : '<div class="empty">No payments recorded yet.</div>')+'</div>';
  // costs
  const crow = e => {
    const mine = e.person===me, can = (mine && e.status==="unpaid") || payroll();
    const sub = e.status==="reimbursed" ? 'Paid back'+(e.method?' · '+METHODS[e.method]:'')+(e.reimbursedAt?' · '+fd(iso(new Date(e.reimbursedAt))):'') : '';
    const inner = sw(e.person)+'<span class="dt">'+fd(e.date).replace(/ \w+$/,"")+'</span><span class="tx"><b>'+esc(e.description)+'</b><span>'+esc([all||!mine?e.person:"", sub].filter(Boolean).join(" · "))+'</span></span><span><span class="hr num">'+gbp(e.amount)+'</span>'+(can?'<span class="chev">'+(e.status==="unpaid"?(mine?"Edit":"Pay back"):"Undo")+'</span>':'')+'</span>';
    return can ? '<button class="ent" data-cost="'+esc(e.id)+'">'+inner+'</button>' : '<div class="ent">'+inner+'</div>';
  };
  html += '<div class="sec">Costs to pay back<span class="num">'+gbp(C)+'</span></div><div class="card">'+(unpaid.length?unpaid.map(crow).join(""):'<div class="empty">Nothing to pay back.</div>')+'</div>';
  html += '<button type="button" class="addrow" style="margin-top:8px" data-costnew>+ Add a cost I paid for</button>';
  if (back.length) html += '<details class="card" style="margin-top:12px"><summary>Costs paid back · '+gbp(sum(back.map(e=>e.amount)))+'</summary>'+back.map(crow).join("")+'</details>';
  // monthly statement
  const months = {};
  P.lines.forEach(x=>{ const mo = months[x.date.slice(0,7)] ||= {e:0,h:0,p:0}; mo.e += x.amount; mo.h += x.hours; });
  P.pays.forEach(x=>{ const mo = months[x.date.slice(0,7)] ||= {e:0,h:0,p:0}; mo.p += x.amount; });
  const mk = Object.keys(months).sort().reverse();
  if (mk.length) html += '<details class="card" style="margin-top:12px"><summary>Pay month by month</summary>'+mk.map(k=>{ const [y,m] = k.split("-").map(Number), M = months[k];
    return '<div class="mrow"><span>'+MONS[m-1]+' '+y+'</span><span class="num">'+fmt(M.h)+'h · earned '+gbp(M.e)+' · paid '+gbp(M.p)+'</span></div>'; }).join("")+'</details>';
  const pr = payrollNames();
  html += '<p class="hint">Shifts fill the pot hour for hour; event hours count double. Other work is sweat equity. Payments take hours out of the pot at the shift rate. '+
    (payroll() ? "You pay hours from the pots (＋ Add → Pay hours) and mark costs paid back: tap one to change it." : pr.length ? esc(pr.join(" and "))+" records payments and pays back costs." : "")+' Downloads are under your initial on the home screen.</p>';
  $("moneyBody").innerHTML = html;
}
/* paying hours out of the pots (payroll only): everyone at once with the same hours, each one editable */
const dateIn = (id, v) => '<input type="date" id="'+id+'" value="'+esc(v||tIso())+'">';
const methodSel = v => '<select id="yMethod">'+Object.keys(METHODS).map(k=>'<option value="'+k+'"'+(k===(v||"bank")?' selected':'')+'>'+METHODS[k]+'</option>').join("")+'</select>';
const potLeft = (p, except) => r2(payFor([p]).left + (except ? payH(except) : 0));   // what's in someone's pot (plus a payment being changed)
function payRows(){            // live totals under the hours boxes
  const R = rateOn($("yDate").value||tIso()).shift; let tot = 0, bad = false;
  document.querySelectorAll("[data-yp]").forEach(i=>{
    const h = Number(i.value)||0, max = Number(i.dataset.max), out = $("yo-"+i.dataset.yp);
    tot += h*R; const over = h > max + 1e-9; bad ||= over;
    out.textContent = over ? "Only "+fmt(max)+"h in the pot" : gbp(h*R)+(h?" · "+fmt(r2(max-h))+"h left":"");
    out.style.color = over ? "#b2403a" : "";
  });
  $("yTotal").textContent = "Total "+gbp(tot);
  return !bad;
}
let payId = null;
function openPay(id){            // id = a payment to change, or null to pay hours to everyone
  if (!payroll()) return;
  const x = id ? (state.payments||[]).find(p=>p.id===id) : null; if (id && !x) return;
  payId = id;
  const R = rateOn(tIso()).shift;
  const rowFor = (p, h, max) => '<div class="mrow" style="align-items:center"><span style="flex-direction:column;align-items:flex-start;gap:2px"><b style="display:inline-flex;align-items:center;gap:8px">'+sw(p)+esc(p)+'</b><small class="num" style="color:var(--ink-2)">'+fmt(max)+'h in pot</small></span>'+
    '<span style="display:flex;flex-direction:column;align-items:flex-end;gap:4px"><input type="number" data-yp="'+p+'" data-max="'+max+'" inputmode="decimal" step="0.25" min="0" value="'+(h!=null?h:"")+'" placeholder="0" style="width:96px;text-align:right" aria-label="Hours to pay '+esc(p)+'"><small class="num" id="yo-'+p+'"></small></span></div>';
  $("paySheetBody").innerHTML = x
    ? '<h3 tabindex="-1" autofocus>Payment to '+esc(x.person)+'</h3><div class="sub">'+fmt(r2(payH(x)))+'h · '+gbp(x.amount)+' · '+fd(x.date)+'</div>'+
      '<div class="card">'+rowFor(x.person, r2(payH(x)), potLeft(x.person, x))+'</div>'+
      '<div class="row2" style="margin-top:12px"><div class="field"><label class="lbl" for="yDate">Paid on</label>'+dateIn("yDate",x.date)+'</div><div class="field"><label class="lbl" for="yMethod">How</label>'+methodSel(x.method)+'</div></div>'+
      '<div class="field"><label class="lbl" for="yNote">Note</label><input type="text" id="yNote" maxlength="300" autocomplete="off" value="'+esc(x.note||"")+'" placeholder="Optional"></div><p class="auto" id="yTotal"></p>'+
      '<div class="acts" style="margin-top:12px"><button type="button" class="danger" data-yact="delete">Delete</button><button type="button" class="primary" data-yact="save">Save changes</button></div>'+
      '<button type="button" class="shut" data-close>Cancel</button>'
    : '<h3 tabindex="-1" autofocus>Pay hours</h3><div class="sub">Takes hours out of each pot at '+gbp(R)+' an hour.</div>'+
      '<div class="field"><label class="lbl" for="yAll">Hours for everyone</label><input type="number" id="yAll" inputmode="decimal" step="0.25" min="0" placeholder="e.g. 20"></div>'+
      '<div class="card">'+STAFF.map(p=>rowFor(p, null, potLeft(p))).join("")+'</div>'+
      '<p class="auto" style="margin:8px 4px 0">Change anyone’s hours if they’re different. Leave at 0 to skip someone.</p>'+
      '<div class="row2" style="margin-top:14px"><div class="field"><label class="lbl" for="yDate">Paid on</label>'+dateIn("yDate")+'</div><div class="field"><label class="lbl" for="yMethod">How</label>'+methodSel()+'</div></div>'+
      '<div class="field"><label class="lbl" for="yNote">Note</label><input type="text" id="yNote" maxlength="300" autocomplete="off" placeholder="Optional"></div>'+
      '<p class="auto" id="yTotal" style="font-weight:700"></p>'+
      '<div class="acts" style="margin-top:12px"><button type="button" class="primary" data-yact="add">Record payment</button></div><button type="button" class="shut" data-close>Cancel</button>';
  payRows();
  $("paySheet").showModal();
}
$("paySheetBody").addEventListener("input", e=>{
  if (e.target.id==="yAll") document.querySelectorAll("[data-yp]").forEach(i=>{ i.value = e.target.value; });
  payRows();
});
$("paySheetBody").addEventListener("click", e=>{
  const b = e.target.closest("[data-yact]"); if (!b) return;
  const date = $("yDate").value, method = $("yMethod").value, note = $("yNote").value.trim().slice(0,300), R = rateOn(date||tIso()).shift;
  if (b.dataset.yact==="delete"){
    const x = (state.payments||[]).find(p=>p.id===payId); if (!x) return;
    state.payments = state.payments.filter(p=>p.id!==x.id); save(()=>api.deletePayment(x.id)); toast("Payment deleted"); $("paySheet").close(); return;
  }
  if (!date){ toast("Pick the day it was paid"); return; }
  if (!payRows()){ toast("That’s more than someone has in their pot"); return; }
  const rows = [...document.querySelectorAll("[data-yp]")].map(i=>({person:i.dataset.yp, hours:r2(Number(i.value)||0)})).filter(r=>r.hours>0);
  if (b.dataset.yact==="add"){
    if (!rows.length){ toast("Enter the hours to pay"); return; }
    const made = rows.map(r=>({id:uid(), person:r.person, date, hours:r.hours, amount:r2(r.hours*R), method, note}));
    state.payments = (state.payments||[]).concat(made);
    save(...made.map(x=>()=>api.savePayment(x)));
    toast("Paid "+made.map(x=>x.person+" "+fmt(x.hours)+"h").join(", ")); $("paySheet").close(); return;
  }
  const x = (state.payments||[]).find(p=>p.id===payId); if (!x) return;
  if (!rows.length){ toast("Hours must be more than 0, or delete it"); return; }
  Object.assign(x, {date, hours:rows[0].hours, amount:r2(rows[0].hours*R), method, note});
  save(()=>api.savePayment(x)); toast("Payment updated"); $("paySheet").close();
});
function payCsv(){
  const sel = curWho(), P = payFor(whose(sel));
  const rows = P.lines.map(x=>[x.date,x.person,x.cat==="event"?"Event"+(x.title?": "+x.title:""):"Shift",x.hours,x.rate.toFixed(2),x.amount.toFixed(2),""])
    .concat(P.pays.map(x=>[x.date,x.person,"Payment ("+METHODS[x.method]+")"+(x.note?": "+x.note:""),x.hours,"","",x.amount.toFixed(2)]))
    .sort((a,b)=>a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
  rows.push(["","","Total","","",P.earned.toFixed(2),P.paid.toFixed(2)], ["","","Left in the pot (hours)",P.left,"",P.owed.toFixed(2),""]);
  download("hangout-pay-"+fileWho(sel)+"-"+tIso()+".csv", [["Date","Person","What","Hours","Rate (GBP/h)","Earned (GBP)","Paid (GBP)"]].concat(rows));
}

/* ---------- Add (the ＋ button) and the "me" sheet (downloads) ---------- */
function openAdd(){
  const ch = (attr, dot, t, s) => '<button type="button" class="choice" '+attr+'><span class="dot" style="background:'+dot+'"></span><span><b>'+t+'</b><small>'+s+'</small></span><span class="chev" aria-hidden="true">›</span></button>';
  $("addSheetBody").innerHTML = '<h3 tabindex="-1" autofocus>Add</h3>'+
    ch('data-addk="shift"', "var(--c-shift)", "A shift or event", "Opens the rota: tap the day. Shifts and events are paid.")+
    ch('data-addk="log"', "var(--c-setting)", "Other work", "Route setting, admin, maintenance… Unpaid (sweat equity).")+
    ch('data-addk="cost"', "var(--c-board)", "A cost to claim back", "Something you paid for yourself.")+
    (payroll() ? ch('data-addk="pay"', "var(--accent)", "Pay hours", "Pay everyone hours from their pots.") : "")+
    '<button type="button" class="shut" data-close>Cancel</button>';
  $("addSheet").showModal();
}
$("addSheetBody").addEventListener("click", e=>{
  const b = e.target.closest("[data-addk]"); if (!b) return;
  const k = b.dataset.addk, run = ()=>{ if (k==="shift") goTab("rota"); else if (k==="log") openLog(); else if (k==="cost") openCost(null); else openPay(null); };
  if (history.state && history.state.sheet){ afterBack = run; $("addSheet").close(); }   // wait until Back has removed the sheet's history entry
  else { $("addSheet").close(); run(); }
});
function openMe(){
  const sel = curWho(), lbl = sel==="all" ? "everyone" : sel===me ? "you" : sel;
  $("meSheetBody").innerHTML = '<h3 tabindex="-1" autofocus>'+esc(me)+'</h3><div class="sub">Signed in on this phone'+(payroll()?' · payroll':'')+'. '+$("sync").textContent.replace(/^.*· /,"")+'</div>'+
    '<div class="sec" style="margin-top:6px">Downloads (CSV) for '+esc(lbl)+'</div><div class="card acts-list" style="margin-top:0">'+
    row('data-dl="hours"', "Hours", "Every shift, event and piece of work")+row('data-dl="pay"', "Pay statement", "Earned, paid and owed")+row('data-dl="costs"', "Costs", "Everything claimed and paid back")+'</div>'+
    '<div class="card acts-list">'+row('data-dl="all"', "Export all data", "One CSV per table, ready for a Google Sheet. Best on a computer.")+'</div>'+
    '<p class="hint">To change whose downloads these are, pick Me, a name or Everyone at the top of Hours or Money.</p>'+
    '<button type="button" class="shut" data-close>Close</button>';
  $("meSheet").showModal();
}
$("meSheetBody").addEventListener("click", e=>{
  const b = e.target.closest("[data-dl]"); if (!b) return;
  const k = b.dataset.dl;
  if (k==="hours") hoursCsv(); else if (k==="pay") payCsv(); else if (k==="costs") costCsv();
  else { toast("Preparing 9 CSV files…"); exportAll().catch(()=>toast("Export failed – are you online?")); }
});

/* ---------- navigation ---------- */
const RENDER = {rota:renderRota, hours:renderHours, money:renderMoney};
/* Each open screen is one browser history entry, so the phone's back button (or swipe) and the
   browser's Back close screens and pop-up sheets instead of leaving the app.
   history.state = {hh: number of screens open, sheet: true while a sheet is open}. */
let stack = [], pendingTab = null, afterBack = null;
const TAB_VIEWS = ["rota","hours","money"];
const OLD_HASH = {pay:"money", costs:"money", history:"hours"};   // addresses from before Dec 2026
const depth = () => (history.state && history.state.hh) || 0;
const baseUrl = () => location.pathname + location.search;
const urlNow = () => stack.length ? "#"+stack[stack.length-1] : baseUrl();
function open(v){
  if (v==="rota") rotaOff = 0;
  if (RENDER[v]) RENDER[v]();
  const el = $("v-"+v); el.classList.add("open"); el.scrollTop = 0; stack.push(v);
  const st = {hh:stack.length};
  if (history.state && history.state.sheet) history.replaceState(st, "", "#"+v);   // opened from a sheet: take the sheet's place
  else history.pushState(st, "", "#"+v);
  setTab();
}
function closeTop(){ const v = stack.pop(); if (v) $("v-"+v).classList.remove("open"); }
function back(){
  if (stack.length && depth()===stack.length) { history.back(); return; }   // popstate closes the screen
  closeTop(); history.replaceState({hh:stack.length}, "", urlNow()); setTab();
}
function openTab(v){ v==="log" ? openLog() : open(v); }
function instantOff(){ requestAnimationFrame(()=>requestAnimationFrame(()=>document.body.classList.remove("instant"))); }
function goHome(then){                 // close every screen, then optionally open a tab
  pendingTab = then || null;
  if (pendingTab) document.body.classList.add("instant");
  if (stack.length && depth()===stack.length){ history.go(-stack.length); return; }   // popstate finishes it
  while (stack.length) closeTop();
  history.replaceState({hh:0}, "", baseUrl());
  if (pendingTab){ const t = pendingTab; pendingTab = null; openTab(t); instantOff(); }
  setTab();
}
function goTab(v){
  if (v==="add"){ openAdd(); return; }
  if (v==="home"){ if (stack.length) goHome(); return; }
  if (stack.length===1 && stack[0]===v){ $("v-"+v).scrollTo({top:0,behavior:"smooth"}); return; }
  if (!stack.length){ openTab(v); return; }
  goHome(v);
}
function setTab(){
  const cur = stack[0] || "home";
  document.querySelectorAll("#tabbar [data-tab]").forEach(b=>{
    if (b.dataset.tab===cur) b.setAttribute("aria-current","page"); else b.removeAttribute("aria-current");
  });
}
window.addEventListener("popstate", e=>{
  const st = e.state || {hh:0}, want = st.hh || 0;
  if (!st.sheet) document.querySelectorAll("dialog[open]").forEach(d=>d.close());
  else if (!document.querySelector("dialog[open]")) history.replaceState({hh:want}, "", location.href);   // stale sheet entry
  if (want > stack.length){ history.replaceState({hh:stack.length}, "", urlNow()); setTab(); return; }   // Forward into a closed screen
  while (stack.length > want) closeTop();
  if (pendingTab && !stack.length){ const t = pendingTab; pendingTab = null; openTab(t); instantOff(); }
  setTab();
  if (afterBack){ const f = afterBack; afterBack = null; f(); }
});
/* Sheets (day sheet, Add, payments, costs) also get a history entry, so Back closes them first. */
document.querySelectorAll("dialog").forEach(d=>{
  const show = d.showModal.bind(d);
  d.showModal = ()=>{ show(); if (!(history.state && history.state.sheet)) history.pushState({hh:stack.length, sheet:true}, "", location.href); };
  d.addEventListener("close", ()=>{ if (history.state && history.state.sheet && !document.querySelector("dialog[open]")) history.back(); });
});
$("tabbar").addEventListener("click", e=>{ const b = e.target.closest("[data-tab]"); if (b && me) goTab(b.dataset.tab); });
function startNav(){                   // on start-up: reopen the screen in the address (e.g. #rota after a reload)
  const h = location.hash.slice(1), v = OLD_HASH[h] || h;
  stack.forEach(x=>$("v-"+x).classList.remove("open")); stack = [];
  history.replaceState({hh:0}, "", baseUrl());
  if (TAB_VIEWS.includes(v)) open(v);
  setTab();
}
document.addEventListener("keydown", e=>{ if (e.key==="Escape" && stack.length && !document.querySelector("dialog[open]")) back(); });

/* ---------- log form: other work only (unpaid). Shifts and events are changed on the rota. ---------- */
const fDate=$("fDate"), fHours=$("fHours"), fNote=$("fNote");
let edit=null, cat="website";
const LOG_CATS = CATS.filter(c=>c.id!=="shift");
$("quick").innerHTML = [0.5,1,2,3,4].map(h=>'<button type="button" data-q="'+h+'">'+h+'h</button>').join("");
const shiftHoursOn = ds => { const p = shiftPattern(ds); if (!p.closed) return p.hours; const [a,b] = defaultOpen(ds); return (mins(b)-mins(a))/60; };
function setCat(c){ cat=c; document.querySelectorAll("#fCats .chip").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.cat===c))); }
function openLog(o){
  o = o||{}; edit = o.edit||null;
  const cats = LOG_CATS.concat(o.cat && !LOG_CATS.some(c=>c.id===o.cat) && CAT[o.cat] ? [CAT[o.cat]] : []);   // old entries logged as "Shift" stay editable
  $("fCats").innerHTML = cats.map(c=>'<button type="button" class="chip" data-cat="'+c.id+'" aria-pressed="false"><span class="sw" style="background:'+c.c+'"></span>'+esc(c.label)+'</button>').join("");
  $("logTitle").textContent = o.title||"Log other work";
  fDate.value = o.date||tIso(); fNote.value = o.note||"";
  setCat(o.cat||"website");
  fHours.value = o.hours!=null ? o.hours : "";
  $("del").hidden = !edit;
  $("save").textContent = edit ? "Save changes" : "Log hours";
  open("log");
}
$("fCats").addEventListener("click",e=>{ const b=e.target.closest("[data-cat]"); if (b) setCat(b.dataset.cat); });
$("quick").addEventListener("click",e=>{ const b=e.target.closest("[data-q]"); if (b) fHours.value=b.dataset.q; });
$("minus").onclick=()=>{ fHours.value=Math.max(0,(Number(fHours.value)||0)-0.5); };
$("plus").onclick=()=>{ fHours.value=Math.min(24,(Number(fHours.value)||0)+0.5); };
$("form").addEventListener("submit",e=>{
  e.preventDefault();
  if (!fDate.value){ toast("Pick a day"); return; }
  const raw = fHours.value.trim(), h = raw==="" ? null : Number(raw);
  if (h==null){ toast("Add the hours"); fHours.focus(); return; }
  if (!isFinite(h)||h<0||h>24){ toast("Hours must be 0 to 24"); return; }
  const date = fDate.value, note = fNote.value.trim().slice(0,500);
  const id = edit ? edit.id : uid(), log = {id,person:me,date,cat,hours:h,note};
  state.logs = state.logs.filter(l=>l.id!==id).concat(log);
  save(()=>api.saveLog(log));
  back(); toast(edit?"Changes saved":"Hours logged");
});
$("del").onclick=()=>{
  if (!edit) return;
  const id = edit.id;
  state.logs = state.logs.filter(l=>l.id!==id); save(()=>api.deleteLog(id)); toast("Deleted");
  back();
};

/* ---------- day sheet: who's on, events, and changing that day's hours ---------- */
let pickDay = null, mode = null, evOpen = null, evDraft = null;   // mode: null | "close" | "hours" | "mine" | "event"
const pickerBusy = () => !!mode;        // a form is open in the sheet: don't redraw it under the person's fingers
function openPicker(ds, evId){ pickDay = ds; mode = evId ? "event" : null; evOpen = evId || null; evDraft = null; renderPicker(); if (!$("picker").open) $("picker").showModal(); }
const timeIn = (id, v) => '<input type="time" id="'+id+'" step="900" value="'+esc(v||"")+'">';
const evCard = e => '<button type="button" class="ev" data-evopen="'+esc(e.id)+'"><b>'+esc(e.title)+'</b><span>'+e.start+'–'+e.end+' · '+fmt(evHours(e))+'h at '+gbp(rateOn(e.date).event)+'/h · '+
  esc(e.staff.length ? e.staff.map(x=>x.person+(typeof x.hours==="number"?" ("+fmt(x.hours)+"h)":"")).join(", ") : "Nobody on yet")+(e.note?' · '+esc(e.note):'')+'</span></button>';
function evForm(e){
  const isNew = !e; e = e || {title:"",start:"",end:"",note:"",staff:[]};
  if (!evDraft) evDraft = new Set(e.staff.map(x=>x.person));
  const mine = e.staff.find(x=>x.person===me);
  return '<form class="card payform" id="evForm" novalidate><div class="field"><label class="lbl" for="evTitle">What is it?</label><input type="text" id="evTitle" maxlength="100" autocomplete="off" placeholder="e.g. Kids’ party, Christmas social" value="'+esc(e.title)+'"></div>'+
    '<div class="row2"><div class="field"><label class="lbl" for="evStart">Start (incl. setting up)</label>'+timeIn("evStart",e.start)+'</div><div class="field"><label class="lbl" for="evEnd">End (incl. clearing up)</label>'+timeIn("evEnd",e.end)+'</div></div>'+
    '<div class="field"><span class="lbl">Who’s working it</span><div class="pick">'+STAFF.map(q=>'<button type="button" data-evwho="'+q+'" aria-pressed="'+evDraft.has(q)+'">'+sw(q)+esc(q)+(evDraft.has(q)?'<span class="tick" aria-hidden="true">✓</span>':'')+'</button>').join("")+'</div></div>'+
    (mine ? '<div class="field"><label class="lbl" for="evMine">Your hours on it (leave blank for the full event)</label><input type="number" id="evMine" inputmode="decimal" step="0.25" min="0" max="24" value="'+(typeof mine.hours==="number"?mine.hours:"")+'"></div>' : '')+
    '<div class="field"><label class="lbl" for="evNote">Note</label><input type="text" id="evNote" maxlength="500" autocomplete="off" placeholder="Optional" value="'+esc(e.note)+'"></div>'+
    '<p class="hint" style="margin:0 4px 12px">Paid at '+gbp(rateOn(pickDay).event)+' an hour, on top of any normal shift that day.</p>'+
    '<div class="acts">'+(isNew?'<button type="button" class="danger" data-evcancel>Cancel</button>':'<button type="button" class="danger" data-evdel>Delete</button>')+'<button type="submit" class="primary">'+(isNew?"Add event":"Save event")+'</button></div>'+
    (isNew?'':'<button type="button" class="textlink" data-evcancel>Cancel</button>')+'</form>';
}
function defaultOpen(ds){              // times to suggest when opening a usually-closed day: the same kind of day (weekday/weekend) from the pattern
  let p = PATTERNS[0]; for (const x of PATTERNS) if (ds>=x.from) p = x;
  const dow = parse(ds).getDay(), same = dow===0||dow===6 ? [6,0] : [4,3,2,1,5];
  for (const i of same) if (p.days[i]) return p.days[i];
  return ["15:30","22:00"];
}
function openDayWith(ds, start, end, reason){   // make a closed day open (state + server call)
  state.closures = (state.closures||[]).filter(c=>c.date!==ds).concat({date:ds,reason:reason||"",start,end});
  return ()=>api.setDay(ds,{reason:reason||"",start,end});
}
const row = (attr, label, sub, danger) => '<button type="button" class="arow'+(danger?' warn':'')+'" '+attr+'><span><b>'+label+'</b>'+(sub?'<small>'+sub+'</small>':'')+'</span><span class="chev" aria-hidden="true">›</span></button>';
function renderPicker(){
  const ds = pickDay, p = shiftPattern(ds), base = basePattern(ds), ppl = onDay(ds), evs = eventsOn(ds), [dS,dE] = defaultOpen(ds);
  $("pickTitle").textContent = DAYSL[parse(ds).getDay()]+" "+parse(ds).getDate()+" "+MONSL[parse(ds).getMonth()]+" "+parse(ds).getFullYear();
  $("pickSub").innerHTML = p.closed ? '<span class="pill closed">Closed</span>'+esc(p.reason || (p.oneOff ? "This day only" : "Usually closed on "+DAYSL[parse(ds).getDay()]+"s"))
    : '<span class="pill">Shift '+p.start+'–'+p.end+'</span>'+fmt(p.hours)+'h each'+(p.oneOff?' · changed for this day'+(p.reason?' ('+esc(p.reason)+')':''):'');
  $("pickTop").innerHTML = p.closed && mode!=="hours" ? '<div class="callout"><b>Want to open '+(p.oneOff?"this day":"this "+DAYSL[parse(ds).getDay()])+'?</b>'+
      '<span>Open it for a shift and then put people on. You can change the times.</span>'+
      '<button type="button" class="primary" data-openday>Open for a shift, '+dS+'–'+dE+'</button>'+
      '<button type="button" class="textlink" data-hoursform>Choose different times</button></div>' : "";
  const hrs = q => { const s = shiftOf(q,ds); return s.override!=null ? " · "+fmt(s.hours)+"h" : ""; };
  $("pickLbl").textContent = p.closed ? "Who’s on (tap a name to open the day and put them on)" : "Who’s on (tap to put on or take off)";
  $("pickBtns").innerHTML = STAFF.map(q=>{ const on = ppl.includes(q);
    return '<button type="button" data-who="'+q+'" aria-pressed="'+on+'">'+sw(q)+esc(q)+esc(on?hrs(q):"")+(on?'<span class="tick" aria-hidden="true">✓</span>':'')+'</button>'; }).join("");
  let more = "";
  if (mode==="close"){
    more += '<form class="card payform" id="closeForm" novalidate><div class="field"><label class="lbl" for="closeReason">Why is it closed? (optional)</label>'+
      '<input type="text" id="closeReason" maxlength="200" autocomplete="off" placeholder="e.g. Bank holiday, repairs"></div>'+
      (ppl.length ? '<p class="hint" style="margin:0 4px 12px">This takes '+esc(ppl.join(" and "))+' off the rota for this day.</p>' : '')+
      '<div class="acts"><button type="button" class="danger" data-formcancel>Cancel</button><button type="submit" class="primary">Close this day</button></div></form>';
  } else if (mode==="mine"){
    const s = shiftOf(me, ds);
    more += '<form class="card payform" id="mineForm" novalidate><div class="field"><label class="lbl" for="mHours">Your hours on this shift</label>'+
      '<div class="step"><button type="button" data-mstep="-0.5" aria-label="Half an hour less">−</button><input type="number" id="mHours" inputmode="decimal" step="0.25" min="0" max="24" value="'+s.hours+'"><button type="button" data-mstep="0.5" aria-label="Half an hour more">+</button></div>'+
      '<p class="auto">The shift is '+fmt(p.hours)+'h ('+p.start+'–'+p.end+'). Change it if you started late or stayed on.</p></div>'+
      '<div class="field"><label class="lbl" for="mNote">Note</label><input type="text" id="mNote" maxlength="500" autocomplete="off" placeholder="Optional" value="'+esc(s.note||"")+'"></div>'+
      '<div class="acts"><button type="button" class="danger" data-formcancel>Cancel</button><button type="submit" class="primary">Save my hours</button></div></form>';
  } else if (mode==="hours"){
    const st = p.closed ? dS : p.start, en = p.closed ? dE : p.end;
    more += '<form class="card payform" id="hoursForm" novalidate><div class="row2"><div class="field"><label class="lbl" for="hStart">Shift starts</label>'+timeIn("hStart",st)+'</div><div class="field"><label class="lbl" for="hEnd">Shift ends</label>'+timeIn("hEnd",en)+'</div></div>'+
      '<div class="field"><label class="lbl" for="hReason">Why? (optional)</label><input type="text" id="hReason" maxlength="200" autocomplete="off" placeholder="e.g. Open for half term" value="'+esc(p.reason||"")+'"></div>'+
      '<p class="hint" style="margin:0 4px 12px">A shift runs from 30 minutes before opening to 30 minutes after closing. Everyone on gets these hours unless they’ve changed their own.</p>'+
      '<div class="acts"><button type="button" class="danger" data-formcancel>Cancel</button><button type="submit" class="primary">'+(p.closed?"Open this day":"Save times")+'</button></div></form>';
  } else {
    let acts = "";
    if (ppl.includes(me) && !p.closed) acts += row("data-mine", "Change my hours or add a note", "Your hours: "+fmt(shiftOf(me,ds).hours)+"h"+(shiftOf(me,ds).note?" · "+esc(shiftOf(me,ds).note):""));
    if (!p.closed) acts += row("data-hoursform", "Change the shift times", "Just for this day");
    if (p.oneOff) acts += row("data-reopen", "Back to the usual", base.closed ? "Closed" : "Shift "+base.start+"–"+base.end);
    if (!p.closed) acts += row("data-closeday", "Close the wall this day", "Bank holiday, repairs…", true);
    if (acts) more += '<div class="card acts-list">'+acts+'</div>';
  }
  more += '<div class="sec">Events<span>Paid at '+gbp(rateOn(ds).event)+'/h</span></div>';
  if (evs.length) more += '<div class="evs">'+evs.map(e=>mode==="event" && evOpen===e.id ? evForm(e) : evCard(e)).join("")+'</div>';
  if (mode==="event" && evOpen==="new") more += evForm(null);
  else if (mode!=="event") more += '<button type="button" class="addrow" data-evnew>+ Add an event (party, social…)</button>';
  $("pickMore").innerHTML = more;
  $("pickHint").textContent = ds<tIso() ? "This day has passed. Changes here change hours and pay for everyone on it." : "Changes show for everyone straight away.";
}
$("pickBtns").addEventListener("click",e=>{
  const b = e.target.closest("[data-who]"); if (!b||!pickDay) return;
  const ds = pickDay, who = b.dataset.who, calls = [];
  if (shiftPattern(ds).closed){                 // closed: open it with the usual times, then put them on
    const [st,en] = defaultOpen(ds); calls.push(openDayWith(ds, st, en, closureOn(ds) ? closureOn(ds).reason : ""));
    state.rota.push({date:ds,person:who}); calls.push(()=>api.addRota(ds,who));
    mode = null; save(...calls); toast(fd(ds)+" opened "+st+"–"+en+", "+(who===me?"you’re":who+" is")+" on"); return;
  }
  if (onDay(ds).includes(who)){
    state.rota = state.rota.filter(r=>!(r.date===ds && r.person===who));
    calls.push(()=>api.removeRota(ds,who));
    if (who===me && state.shifts.some(s=>s.person===me && s.date===ds)){ state.shifts = state.shifts.filter(s=>!(s.person===me && s.date===ds)); calls.push(()=>api.deleteShift(me,ds)); }
    save(...calls); toast((who===me?"You’re":who+" is")+" off "+fd(ds));
  } else {
    state.rota.push({date:ds,person:who}); save(()=>api.addRota(ds,who)); toast((who===me?"You’re":who+" is")+" on "+fd(ds));
  }
});

$("picker").addEventListener("click",e=>{
  if (!pickDay) return;
  const ds = pickDay, t = e.target;
  if (t.closest("[data-openday]")){
    const [st,en] = defaultOpen(ds); mode = null;
    save(openDayWith(ds, st, en, closureOn(ds) ? closureOn(ds).reason : "")); toast(fd(ds)+" is open, "+st+"–"+en+". Now put people on."); return;
  }
  if (t.closest("[data-closeday]")){ mode = "close"; renderPicker(); $("closeReason").focus(); return; }
  if (t.closest("[data-mine]")){ mode = "mine"; renderPicker(); $("mHours").focus(); return; }
  const ms = t.closest("[data-mstep]"); if (ms){ const i = $("mHours"); i.value = Math.min(24, Math.max(0, (Number(i.value)||0) + Number(ms.dataset.mstep))); return; }
  if (t.closest("[data-hoursform]")){ mode = "hours"; renderPicker(); $("hStart").focus(); return; }
  if (t.closest("[data-formcancel]") || t.closest("[data-evcancel]")){ mode = null; evOpen = null; evDraft = null; renderPicker(); return; }
  if (t.closest("[data-evnew]")){ mode = "event"; evOpen = "new"; evDraft = null; renderPicker(); $("evTitle").focus(); return; }
  const eo = t.closest("[data-evopen]"); if (eo){ mode = "event"; evOpen = eo.dataset.evopen; evDraft = null; renderPicker(); return; }
  const ew = t.closest("[data-evwho]");
  if (ew){ const q = ew.dataset.evwho; evDraft.has(q) ? evDraft.delete(q) : evDraft.add(q);
    ew.setAttribute("aria-pressed", String(evDraft.has(q))); ew.innerHTML = sw(q)+esc(q)+(evDraft.has(q)?'<span class="tick" aria-hidden="true">✓</span>':''); return; }
  if (t.closest("[data-evdel]")){
    const id = evOpen; state.events = state.events.filter(x=>x.id!==id);
    mode = null; evOpen = null; evDraft = null; save(()=>api.deleteEvent(id)); toast("Event deleted"); return;
  }
  if (t.closest("[data-reopen]")){
    if (!closureOn(ds)) return;
    state.closures = state.closures.filter(c=>c.date!==ds); save(()=>api.reopenDay(ds)); toast(fd(ds)+" is back to its usual hours");
  }
});
$("pickMore").addEventListener("submit",e=>{
  e.preventDefault();
  const ds = pickDay; if (!ds) return;
  if (e.target.id==="closeForm"){
    if (shiftPattern(ds).closed) return;
    const reason = $("closeReason").value.trim().slice(0,200), ppl = onDay(ds), calls = [];
    ppl.forEach(q=>calls.push(()=>api.removeRota(ds,q)));
    state.rota = state.rota.filter(r=>r.date!==ds);
    if (state.shifts.some(s=>s.person===me && s.date===ds)){ state.shifts = state.shifts.filter(s=>!(s.person===me && s.date===ds)); calls.push(()=>api.deleteShift(me,ds)); }
    state.closures = (state.closures||[]).filter(c=>c.date!==ds).concat({date:ds,reason,start:null,end:null});
    calls.push(()=>api.setDay(ds,{reason}));
    mode = null; save(...calls); toast(fd(ds)+" closed");
  } else if (e.target.id==="mineForm"){
    const raw = $("mHours").value.trim(), h = raw==="" ? null : Number(raw), note = $("mNote").value.trim().slice(0,500);
    if (h!=null && (!isFinite(h) || h<0 || h>24)){ toast("Hours must be 0 to 24"); return; }
    const override = (h==null || h===shiftPattern(ds).hours) ? null : h;
    state.shifts = state.shifts.filter(s=>!(s.person===me && s.date===ds));
    if (override!=null || note) state.shifts.push({person:me,date:ds,hours:override,note});
    mode = null; save(()=>api.saveShift({person:me,date:ds,hours:override,note})); toast("Your hours for "+fd(ds)+": "+fmt(h==null?shiftPattern(ds).hours:h)+"h");
  } else if (e.target.id==="hoursForm"){
    const start = $("hStart").value, end = $("hEnd").value, reason = $("hReason").value.trim().slice(0,200);
    if (!/^\d\d:\d\d$/.test(start) || !/^\d\d:\d\d$/.test(end) || start>=end){ toast("The shift has to end after it starts"); return; }
    state.closures = (state.closures||[]).filter(c=>c.date!==ds).concat({date:ds,reason,start,end});
    mode = null; save(()=>api.setDay(ds,{reason,start,end})); toast(fd(ds)+": shift "+start+"–"+end);
  } else if (e.target.id==="evForm"){
    const title = $("evTitle").value.trim().slice(0,100), start = $("evStart").value, end = $("evEnd").value, note = $("evNote").value.trim().slice(0,500);
    if (!title){ toast("Say what the event is"); $("evTitle").focus(); return; }
    if (!/^\d\d:\d\d$/.test(start) || !/^\d\d:\d\d$/.test(end) || start>=end){ toast("The event has to end after it starts"); return; }
    const rawMine = $("evMine") ? $("evMine").value.trim() : "", myH = rawMine==="" ? null : Number(rawMine);
    if (myH!=null && (!isFinite(myH) || myH<0 || myH>24)){ toast("Hours must be 0 to 24"); return; }
    let ev = state.events.find(x=>x.id===evOpen);
    const isNew = !ev, calls = [];
    if (isNew){ ev = {id:uid(), date:ds, title, start, end, note, staff:[]}; state.events.push(ev); }
    else Object.assign(ev, {title, start, end, note});
    calls.push(()=>api.saveEvent(ev));
    const id = ev.id, had = new Set(ev.staff.map(x=>x.person));
    STAFF.forEach(q=>{
      if (evDraft.has(q) && !had.has(q)){ ev.staff.push({person:q,hours:null,note:""}); calls.push(()=>api.addEventStaff(id,q)); }
      if (!evDraft.has(q) && had.has(q)){ ev.staff = ev.staff.filter(x=>x.person!==q); calls.push(()=>api.removeEventStaff(id,q)); }
    });
    const mine = ev.staff.find(x=>x.person===me);
    if (mine && $("evMine") && myH!==mine.hours){ mine.hours = myH; calls.push(()=>api.saveEventHours({eventId:id, person:me, hours:myH, note:mine.note})); }
    mode = null; evOpen = null; evDraft = null; save(...calls); toast(isNew ? "Event added" : "Event saved");
  }
});

/* ---------- costs ---------- */
function readAmount(s){ const n = Number(String(s).replace(/[£,\s]/g,"")); return isFinite(n) && n>0 && n<1e6 ? Math.round(n*100)/100 : null; }
let costId = null;
const costFields = x => '<div class="row2"><div class="field"><label class="lbl" for="eDate">Day</label><input type="date" id="eDate" value="'+esc(x.date)+'"></div>'+
  '<div class="field"><label class="lbl" for="eAmt">Amount</label><div class="money"><span>£</span><input type="text" id="eAmt" inputmode="decimal" autocomplete="off" placeholder="0.00" value="'+(x.amount!=null?esc(x.amount.toFixed(2)):"")+'"></div></div></div>'+
  '<div class="field"><label class="lbl" for="eDesc">What was it?</label><input type="text" id="eDesc" maxlength="300" autocomplete="off" placeholder="e.g. Chalk, screws, printer paper" value="'+esc(x.description||"")+'"></div>';
function openCost(id){              // id = a cost to change or pay back, or null to add a new one
  const B = $("costSheetBody");
  if (!id){
    costId = null;
    B.innerHTML = '<h3 tabindex="-1" autofocus>A cost to claim back</h3><div class="sub">Something you paid for yourself. '+esc(payrollNames().join(" and ")||"Payroll")+' pays it back.</div>'+costFields({date:tIso()})+
      '<div class="acts"><button type="button" class="primary" data-cact="add">Add cost</button></div><button type="button" class="shut" data-close>Cancel</button>';
    $("costSheet").showModal(); return;
  }
  const x = state.expenses.find(e=>e.id===id); if (!x) return;
  const mine = x.person===me, pay = payroll();
  if (!(mine && x.status==="unpaid") && !pay) return;
  costId = id;
  const methods = '<div class="sec">Mark paid back – how was '+(mine?"it":esc(x.person))+' paid back?</div><div class="methods">'+Object.keys(METHODS).map(k=>'<button type="button" data-cact="paid" data-m="'+k+'">'+METHODS[k]+'</button>').join("")+'</div>';
  if (x.status==="unpaid" && !mine){
    B.innerHTML = '<h3 tabindex="-1" autofocus>'+esc(x.description)+'</h3><div class="sub">'+esc(x.person)+' · '+gbp(x.amount)+' · '+fd(x.date)+'</div>'+methods+
      '<button type="button" class="shut" data-close>Cancel</button>';
  } else if (x.status==="unpaid"){
    B.innerHTML = '<h3 tabindex="-1" autofocus>Your cost</h3><div class="sub">Not paid back yet. You can change it or delete it'+(pay?", or mark it paid back":"")+'.</div>'+costFields(x)+
      '<div class="acts"><button type="button" class="danger" data-cact="delete">Delete</button><button type="button" class="primary" data-cact="save">Save changes</button></div>'+
      (pay ? methods : '')+
      '<button type="button" class="shut" data-close>Cancel</button>';
  } else {
    B.innerHTML = '<h3 tabindex="-1" autofocus>'+esc(x.description)+'</h3><div class="sub">'+esc(x.person)+' · '+gbp(x.amount)+' · '+fd(x.date)+'</div>'+
      '<div class="card"><div class="mrow"><span>Reimbursed</span><span>'+(x.reimbursedAt?fd(iso(new Date(x.reimbursedAt))):"")+'</span></div><div class="mrow"><span>How</span><span>'+esc(METHODS[x.method]||"")+'</span></div></div>'+
      '<div class="acts" style="margin-top:16px"><button type="button" class="primary" data-cact="undo">Undo – mark as unpaid</button></div>'+
      '<button type="button" class="shut" data-close>Close</button>';
  }
  $("costSheet").showModal();
}
$("costSheetBody").addEventListener("click",e=>{
  const b = e.target.closest("[data-cact]"); if (!b) return;
  const act = b.dataset.cact;
  if (act==="add"){
    const amount = readAmount($("eAmt").value), description = $("eDesc").value.trim().slice(0,300), date = $("eDate").value;
    if (!date || amount==null || !description){ toast(!date?"Pick a day":amount==null?"Enter an amount, e.g. 12.50":"Say what it was"); return; }
    const n = {id:uid(),person:me,date,amount,description,status:"unpaid",reimbursedAt:null,method:null};
    state.expenses.push(n); save(()=>api.saveExpense(n)); toast("Cost added – "+gbp(amount)); $("costSheet").close(); return;
  }
  const x = state.expenses.find(z=>z.id===costId); if (!x) return;
  if (act==="save"){
    const amount = readAmount($("eAmt").value), description = $("eDesc").value.trim().slice(0,300), date = $("eDate").value;
    if (!date || amount==null || !description){ toast(!date?"Pick a day":amount==null?"Enter an amount, e.g. 12.50":"Say what it was"); return; }
    Object.assign(x,{date,amount,description}); save(()=>api.saveExpense(x)); toast("Changes saved");
  } else if (act==="delete"){
    state.expenses = state.expenses.filter(z=>z.id!==x.id); save(()=>api.deleteExpense(x.id)); toast("Cost deleted");
  } else if (act==="paid"){
    const m = b.dataset.m; Object.assign(x,{status:"reimbursed",method:m,reimbursedAt:new Date().toISOString()});
    save(()=>api.setReimbursed(x.id,m)); toast("Marked paid back – "+METHODS[m].toLowerCase());
  } else if (act==="undo"){
    Object.assign(x,{status:"unpaid",method:null,reimbursedAt:null}); save(()=>api.setReimbursed(x.id,null)); toast("Marked as unpaid");
  }
  $("costSheet").close();
});

/* ---------- CSV ---------- */
const fileWho = sel => sel==="all" ? "everyone" : sel.toLowerCase();
function hoursCsv(){
  const rows = historyItems(whose(curWho())).reverse().map(i=>[i.date,i.person,(CAT[i.cat]||CAT.other).label,i.hours,i.note]);
  download("hangout-hours-"+fileWho(curWho())+"-"+tIso()+".csv", [["Date","Person","Type","Hours","Note"]].concat(rows));
}
function costCsv(){
  const rows = state.expenses.filter(e=>whose(curWho()).includes(e.person)).sort((a,b)=>a.date.localeCompare(b.date))
    .map(e=>[e.date,e.person,e.amount.toFixed(2),e.description,e.status==="reimbursed"?"Reimbursed":"Unpaid",e.reimbursedAt?iso(new Date(e.reimbursedAt)):"",e.method?METHODS[e.method]:""]);
  download("hangout-costs-"+fileWho(curWho())+"-"+tIso()+".csv", [["Date","Person","Amount (GBP)","Description","Status","Reimbursed on","Method"]].concat(rows));
}

/* ---------- clicks ---------- */
document.addEventListener("click",e=>{
  if (!me) return;
  const cl = e.target.closest("[data-close]"); if (cl){ cl.closest("dialog").close(); return; }
  const o = e.target.closest("[data-open]"); if (o){ o.dataset.open==="log" ? openLog() : open(o.dataset.open); return; }
  if (e.target.closest("[data-back]")){ back(); return; }
  const sg = e.target.closest("[data-seg]");
  if (sg){ const v = sg.dataset.v;
    who = v; store.set(WHO_KEY, v); if (RENDER[stack[stack.length-1]]) RENDER[stack[stack.length-1]](); return; }
  const rp = e.target.closest("[data-rp]"); if (rp){ const d = Number(rp.dataset.rp); rotaOff = d ? rotaOff+d : 0; renderRota(); return; }
  if (e.target.closest("#meBadge")){ openMe(); return; }
  if (e.target.closest("[data-costnew]")){ openCost(null); return; }
  const py = e.target.closest("[data-pay]"); if (py){ openPay(py.dataset.pay); return; }
  const ev = e.target.closest("[data-event]"); if (ev){ const x = (state.events||[]).find(z=>z.id===ev.dataset.event); if (x) openPicker(x.date, x.id); return; }
  const dy = e.target.closest("[data-day]"); if (dy){ openPicker(dy.dataset.day); return; }
  const lb = e.target.closest("[data-log]"); if (lb){ const l=state.logs.find(x=>x.id===lb.dataset.log && x.person===me); if (l) openLog({title:"Edit other work",edit:{id:l.id},cat:l.cat,date:l.date,hours:l.hours,note:l.note}); return; }
  const cb = e.target.closest("[data-cost]"); if (cb){ openCost(cb.dataset.cost); return; }
});
document.querySelectorAll("dialog").forEach(d=>d.addEventListener("click",e=>{ if (e.target===d) d.close(); }));

let tt; function toast(t){ const el=$("toast"); el.textContent=t; el.classList.add("show"); clearTimeout(tt); tt=setTimeout(()=>el.classList.remove("show"),2200); }

/* ---------- sign in (once per device; no switching) ---------- */
let pickName = null;
function showLogin(msg){
  $("login").hidden = false; $("home").hidden = true;
  stack.forEach(v=>$("v-"+v).classList.remove("open")); stack = [];
  $("loginMsg").textContent = msg || "";
  $("names").innerHTML = STAFF.map(n=>'<button type="button" data-name="'+n+'" aria-pressed="false">'+sw(n)+n+'</button>').join("");
  $("pinWrap").hidden = true; pickName = null;
}
$("names").addEventListener("click",e=>{
  const b = e.target.closest("[data-name]"); if (!b) return;
  pickName = b.dataset.name;
  document.querySelectorAll("#names button").forEach(x=>x.setAttribute("aria-pressed",String(x===b)));
  $("pinWrap").hidden = false; $("pin").value = ""; $("pin").focus();
  $("go").textContent = "I’m "+pickName;
});
$("loginForm").addEventListener("submit",e=>{
  e.preventDefault();
  const pin = $("pin").value.trim(); if (!pickName || !pin) return;
  $("go").disabled = true; $("loginMsg").textContent = "Checking…";
  api.signIn(pickName, pin).then(name=>{
    if (!name) throw new Error("No profile");
    me = name; store.set(ME_KEY, me);
    $("login").hidden = true; $("home").hidden = false; render(); startNav(); load();
  }).catch(err=>{
    $("loginMsg").textContent = err && err.message==="AUTH" ? "That PIN doesn’t match. Ask Ross if you’ve forgotten it." : "Couldn’t connect. Try again.";
  }).finally(()=>{ $("go").disabled = false; });
});

/* ---------- start ---------- */
async function boot(){
  if (!api.configured){ showLogin(); $("loginForm").hidden = true; $("loginMsg").textContent = "The app isn’t connected to its database yet."; return; }
  if (!me){
    const name = await api.whoAmI().catch(()=>null);
    if (name){ me = name; store.set(ME_KEY, me); }
  }
  if (me){
    const c = store.get(CACHE); if (c) state = Object.assign({}, EMPTY, c);
    $("home").hidden = false; render(); startNav(); load();
  } else showLogin();
}
boot();
setInterval(()=>{ if (me) render(); }, 60000);
document.addEventListener("visibilitychange",()=>{ if (me && document.visibilityState==="visible") load(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(()=>{});
