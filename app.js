// =====================================================================
//  Finanztracker – App-Logik (Firebase)
// =====================================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  updateProfile, sendPasswordResetEmail, signOut,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, getFirestore,
  collection, doc, query, where, getDoc, getDocs,
  addDoc as fsAddDoc, setDoc as fsSetDoc, updateDoc as fsUpdateDoc, deleteDoc as fsDeleteDoc,
  writeBatch, serverTimestamp, arrayUnion, arrayRemove, deleteField, increment,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const CATEGORIES = {
  expense: ["Wohnen", "Lebensmittel", "Mobilität", "Versicherungen", "Abos & Verträge",
            "Freizeit", "Kleidung", "Gesundheit", "Geschenke", "Spenden", "Urlaub", "Sparen", "Sonstiges"],
  income:  ["Gehalt", "Nebeneinkommen", "Erstattung", "Geschenke", "Sparen", "Sonstiges"],
};

// ------------------------------------------------------------------
//  Hilfsfunktionen
// ------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const euro = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const fmt = (n) => euro.format(n);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const firstOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
const isoDate = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const show = (el, on = true) => el.classList.toggle("hidden", !on);
function message(el, text, isErr = false) { el.textContent = text; el.classList.toggle("err", isErr); show(el, !!text); }
function toast(text) {
  const t = $("toast");
  t.textContent = !navigator.onLine && !/offline|verbindung/i.test(text) ? `${text} (offline – wird synchronisiert)` : text;
  show(t);
  clearTimeout(toast._t); toast._t = setTimeout(() => show(t, false), 2200);
}
function parseAmount(str) {
  let s = String(str).trim().replace(/\s|€/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");   // 1.234,56 -> 1234.56
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");      // 2.850 -> 2850
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}
function inviteCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // ohne verwechselbare Zeichen
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}
function errText(e) {
  const code = e?.code || "";
  const map = {
    "auth/invalid-credential": "E-Mail oder Passwort ist falsch.",
    "auth/wrong-password": "E-Mail oder Passwort ist falsch.",
    "auth/user-not-found": "E-Mail oder Passwort ist falsch.",
    "auth/invalid-email": "Bitte eine gültige E-Mail-Adresse eingeben.",
    "auth/email-already-in-use": "Für diese E-Mail gibt es schon ein Konto.",
    "auth/weak-password": "Das Passwort muss mindestens 6 Zeichen haben.",
    "auth/too-many-requests": "Zu viele Versuche. Bitte kurz warten.",
    "auth/network-request-failed": "Keine Verbindung. Bitte Internet prüfen.",
    "permission-denied": "Keine Berechtigung für diese Aktion.",
    "unavailable": "Keine Verbindung. Bitte Internet prüfen.",
  };
  return map[code] || e?.message || String(e);
}

// ------------------------------------------------------------------
//  Firebase starten
// ------------------------------------------------------------------
const cfg = window.HB_FIREBASE_CONFIG || {};
if (!cfg.apiKey || cfg.apiKey.startsWith("DEIN-")) {
  document.body.innerHTML = `<div class="auth"><div class="card"><div class="logo">€</div>
    <h1>Fast fertig</h1><p>Bitte trage in <b>config.js</b> deine Firebase-Konfiguration ein.</p></div></div>`;
  throw new Error("Konfiguration fehlt");
}
const app = initializeApp(cfg);
const auth = getAuth(app);
auth.languageCode = "de";
// Offline-Modus: Daten werden auf dem Gerät zwischengespeichert,
// Änderungen ohne Netz landen in einer Warteschlange und werden später übertragen.
let db;
try {
  db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch {
  db = getFirestore(app); // Fallback, z. B. im privaten Modus ohne Speicher
}

// Schreibvorgänge warten online auf den Server (damit Fehler angezeigt werden),
// offline nicht: Firestore speichert sie lokal und synchronisiert später.
let offlineNoticeShown = false;
async function commit(p) {
  const queued = () => {
    p.catch((err) => toast(errText(err)));
    offlineNoticeShown = true;
    return undefined;
  };
  if (!navigator.onLine) return queued();
  let timer;
  const slow = new Promise((r) => (timer = setTimeout(() => r(slow), 5000)));
  const res = await Promise.race([p, slow]);
  clearTimeout(timer);
  return res === slow ? queued() : res;
}
const addDoc = (...a) => commit(fsAddDoc(...a));
const setDoc = (...a) => commit(fsSetDoc(...a));
const updateDoc = (...a) => commit(fsUpdateDoc(...a));
const deleteDoc = (...a) => commit(fsDeleteDoc(...a));

// Hinweisleiste, wenn keine Verbindung besteht
function updateOnline() {
  show($("offlineBar"), !navigator.onLine);
  if (navigator.onLine) offlineNoticeShown = false;
}
window.addEventListener("online", () => { updateOnline(); if (state.started) refresh(); });
window.addEventListener("offline", updateOnline);

const state = {
  user: null,
  households: [],     // [{id, name, inviteCode, createdBy, memberIds, memberNames}]
  scope: "private",   // "private" oder Haushalts-ID
  month: firstOfMonth(new Date()),
  tx: [],
  rules: [],          // Fixbeträge im aktuellen Bereich
  pending: [],        // in diesem Monat noch nicht fällige Fixbeträge
  editing: null,
  ruleEditing: null,
  ruleKind: "expense",
  view: "month",      // "month" oder "year"
  year: new Date().getFullYear(),
  customCats: [],     // eigene Kategorien im aktuellen Bereich
  goals: [],          // Sparziele im aktuellen Bereich
  goalEditing: null,
  depGoal: null,
  depDir: "in",
  yearData: null,
  ySel: null,
  kind: "expense",
  started: false,
};
const displayName = () =>
  (state.user?.displayName || state.user?.email?.split("@")[0] || "Ich").slice(0, 40);
const currentHousehold = () => state.households.find((h) => h.id === state.scope);

// ------------------------------------------------------------------
//  Anmeldung
// ------------------------------------------------------------------
let authMode = "login"; // login | signup | reset

function setAuthMode(mode) {
  authMode = mode;
  show($("nameField"), mode === "signup");
  show($("pwField"), mode !== "reset");
  $("authPw").required = mode !== "reset";
  $("authPw").autocomplete = mode === "signup" ? "new-password" : "current-password";
  $("authSubmit").textContent = { login: "Anmelden", signup: "Konto erstellen", reset: "Link zum Zurücksetzen senden" }[mode];
  $("authSub").textContent = {
    login: "Melde dich an, um deine Finanzen zu sehen.",
    signup: "Erstelle ein kostenloses Konto.",
    reset: "Wir schicken dir einen Link per E-Mail.",
  }[mode];
  $("toggleMode").textContent = mode === "login" ? "Neu hier? Konto erstellen" : "Zurück zur Anmeldung";
  show($("forgotBtn"), mode === "login");
  message($("authMsg"), "");
}
$("toggleMode").onclick = () => setAuthMode(authMode === "login" ? "signup" : "login");
$("forgotBtn").onclick = () => setAuthMode("reset");

$("authForm").onsubmit = async (e) => {
  e.preventDefault();
  const email = $("authEmail").value.trim();
  const password = $("authPw").value;
  const btn = $("authSubmit"); btn.disabled = true;
  try {
    if (authMode === "login") {
      await signInWithEmailAndPassword(auth, email, password);
    } else if (authMode === "signup") {
      const name = $("authName").value.trim();
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      if (name) await updateProfile(cred.user, { displayName: name });
      state.user = auth.currentUser;
    } else {
      await sendPasswordResetEmail(auth, email);
      message($("authMsg"), "Falls ein Konto existiert, ist eine E-Mail unterwegs (auch im Spam-Ordner nachsehen).");
    }
  } catch (err) {
    message($("authMsg"), errText(err), true);
  } finally {
    btn.disabled = false;
  }
};

onAuthStateChanged(auth, (user) => {
  if (user) {
    state.user = user;
    startApp();
  } else {
    state.user = null; state.started = false; state.households = []; state.tx = []; state.rules = []; state.pending = []; state.goals = []; state.customCats = []; state.yearData = null;
    show($("appView"), false); show($("authView"));
    setAuthMode("login");
  }
});

// ------------------------------------------------------------------
//  App
// ------------------------------------------------------------------
async function startApp() {
  if (state.started) return;
  state.started = true;
  show($("authView"), false); show($("appView"));
  updateOnline();
  try { state.scope = localStorage.getItem("hb_scope") || "private"; } catch { state.scope = "private"; }
  await loadHouseholds();
  await refresh();
}

async function loadHouseholds() {
  try {
    const snap = await getDocs(query(collection(db, "households"), where("memberIds", "array-contains", state.user.uid)));
    state.households = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => a.name.localeCompare(b.name, "de"));
  } catch (err) { toast(errText(err)); }
  if (state.scope !== "private" && !currentHousehold()) state.scope = "private";
  renderScopeSelects();
}

function setScope(id) {
  state.scope = id;
  try { localStorage.setItem("hb_scope", id); } catch {}
}

function renderScopeSelects() {
  const opts = [`<option value="private">🔒 Privat</option>`]
    .concat(state.households.map((h) => `<option value="${esc(h.id)}">🏠 ${esc(h.name)}</option>`)).join("");
  $("scopeSelect").innerHTML = opts;
  $("scopeSelect").value = state.scope;
  $("txScope").innerHTML = opts;
  $("ruleScope").innerHTML = opts;
  $("goalScope").innerHTML = opts;
}

$("scopeSelect").onchange = (e) => { setScope(e.target.value); refresh(); };
function step(dir) {
  if (state.view === "year") state.year += dir;
  else state.month = new Date(state.month.getFullYear(), state.month.getMonth() + dir, 1);
  refresh();
}
$("prevMonth").onclick = () => step(-1);
$("nextMonth").onclick = () => step(1);

function setView(view) {
  state.view = view;
  if (view === "year") state.year = state.month.getFullYear();
  document.querySelectorAll("#viewSeg button").forEach((b) => b.classList.toggle("on", b.dataset.view === view));
  show($("monthView"), view === "month");
  show($("yearView"), view === "year");
  show($("addBtn"), view === "month");
  refresh();
}
document.querySelectorAll("#viewSeg button").forEach((b) => (b.onclick = () => setView(b.dataset.view)));

// ------------------------------------------------------------------
//  Fixbeträge: Hilfsfunktionen
// ------------------------------------------------------------------
const thisMonth = () => isoDate(new Date()).slice(0, 7);
const daysInMonth = (month) => { const [y, m] = month.split("-").map(Number); return new Date(y, m, 0).getDate(); };
const ruleDate = (rule, month) => `${month}-${String(Math.min(rule.dayOfMonth, daysInMonth(month))).padStart(2, "0")}`;
const ruleActive = (rule, month) =>
  rule.startMonth <= month && (!rule.endMonth || rule.endMonth >= month) && !(rule.skipMonths || []).includes(month);
// Ist der Fixbetrag in diesem Monat schon fällig (Tag erreicht)?
function ruleDue(rule, month) {
  const cur = thisMonth();
  if (month < cur) return true;
  if (month > cur) return false;
  return new Date().getDate() >= Math.min(rule.dayOfMonth, daysInMonth(month));
}
// Bucht einen Fixbetrag für einen Monat. Feste Dokument-ID verhindert Doppelbuchungen.
function bookRecurring(rule, month) {
  return setDoc(doc(db, "transactions", `${rule.id}_${month}`), {
    userId: rule.userId,
    householdId: rule.householdId ?? null,
    kind: rule.kind,
    amount: rule.amount,
    category: rule.category,
    note: rule.note ?? null,
    bookedOn: ruleDate(rule, month),
    month,
    recurringId: rule.id,
    createdAt: serverTimestamp(),
  });
}

async function loadTx(month) {
  const col = collection(db, "transactions");
  const q = state.scope === "private"
    ? query(col, where("userId", "==", state.user.uid), where("householdId", "==", null), where("month", "==", month))
    : query(col, where("householdId", "==", state.scope), where("month", "==", month));
  const snap = await getDocs(q);
  return snap.docs.map((d) => {
    const t = d.data();
    return { id: d.id, ...t, created: t.createdAt?.toMillis?.() ?? 0 };
  }).sort((a, b) => b.bookedOn.localeCompare(a.bookedOn) || b.created - a.created);
}

async function loadRules() {
  const col = collection(db, "recurring");
  const q = state.scope === "private"
    ? query(col, where("userId", "==", state.user.uid), where("householdId", "==", null))
    : query(col, where("householdId", "==", state.scope));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.kind === b.kind ? b.amount - a.amount : a.kind === "income" ? -1 : 1));
}

// Bucht fällige Fixbeträge für einen Monat und liefert die noch nicht fälligen zurück
async function ensureRecurring(month, tx, rules) {
  const pending = [], toBook = [];
  for (const r of rules) {
    if (!ruleActive(r, month) || tx.some((t) => t.recurringId === r.id)) continue;
    if (ruleDue(r, month)) toBook.push(r); else pending.push(r);
  }
  if (toBook.length) {
    await Promise.all(toBook.map((r) => bookRecurring(r, month)));
    tx = await loadTx(month);
  }
  return { tx, pending, booked: toBook.length };
}

function scopeQuery(name) {
  const col = collection(db, name);
  return state.scope === "private"
    ? query(col, where("userId", "==", state.user.uid), where("householdId", "==", null))
    : query(col, where("householdId", "==", state.scope));
}
async function loadScoped(name) {
  const snap = await getDocs(scopeQuery(name));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function refresh() {
  if (state.view === "year") return refreshYear();
  $("monthLabel").textContent = state.month.toLocaleDateString("de-DE", { month: "long", year: "numeric" });
  const month = isoDate(state.month).slice(0, 7);
  try {
    // Mitgliederliste aktuell halten (falls inzwischen jemand beigetreten ist)
    const hh = currentHousehold();
    if (hh) {
      const fresh = await getDoc(doc(db, "households", hh.id));
      if (fresh.exists()) Object.assign(hh, fresh.data());
    }
    const [tx, rules, cats, goals] = await Promise.all([loadTx(month), loadRules(), loadScoped("categories"), loadScoped("goals")]);
    state.rules = rules;
    state.customCats = cats.sort((a, b) => a.name.localeCompare(b.name, "de"));
    state.goals = goals.sort((a, b) => a.name.localeCompare(b.name, "de"));
    // Fällige Fixbeträge automatisch buchen, noch nicht fällige als "geplant" merken
    const r = await ensureRecurring(month, tx, rules);
    state.tx = r.tx;
    state.pending = r.pending;
    if (r.booked) toast(r.booked === 1 ? "1 Fixbetrag automatisch gebucht" : `${r.booked} Fixbeträge automatisch gebucht`);
  } catch (err) {
    state.tx = state.tx || [];
    toast(errText(err));
  }
  render();
}

function render() {
  const month = isoDate(state.month).slice(0, 7);
  let inc = 0, out = 0; const byCat = {};
  for (const t of state.tx) {
    if (t.kind === "income") inc += t.amount;
    else { out += t.amount; byCat[t.category] = (byCat[t.category] || 0) + t.amount; }
  }
  const bal = inc - out;
  $("sumIn").textContent = fmt(inc);
  $("sumOut").textContent = fmt(out);
  $("sumBal").textContent = fmt(bal);
  $("sumBal").className = bal < -0.004 ? "neg" : bal > 0.004 ? "pos" : "";

  // Prognose: was bis Monatsende noch automatisch gebucht wird
  const pIn = state.pending.filter((r) => r.kind === "income").reduce((s, r) => s + r.amount, 0);
  const pOut = state.pending.filter((r) => r.kind === "expense").reduce((s, r) => s + r.amount, 0);
  show($("forecast"), state.pending.length > 0);
  if (state.pending.length) {
    const fc = bal + pIn - pOut;
    $("forecast").innerHTML = `<span>Noch geplant: ${pIn ? `<span class="pos">+${fmt(pIn)}</span> ` : ""}${pOut ? `<span class="neg">−${fmt(pOut)}</span>` : ""}</span>
      <span>Prognose: <b class="${fc < 0 ? "neg" : "pos"}">${fmt(fc)}</b></span>`;
  }

  // Fixkosten-Übersicht
  const active = state.rules.filter((r) => ruleActive(r, month) || (r.startMonth <= month && (!r.endMonth || r.endMonth >= month)));
  if (!active.length) {
    $("fixSummary").innerHTML = `<span style="color:var(--muted)">Noch keine Fixbeträge. Lege z. B. Gehalt, Miete oder Handyvertrag an – sie werden dann jeden Monat automatisch gebucht.</span>`;
  } else {
    const fIn = active.filter((r) => r.kind === "income").reduce((s, r) => s + r.amount, 0);
    const fOut = active.filter((r) => r.kind === "expense").reduce((s, r) => s + r.amount, 0);
    $("fixSummary").innerHTML = `
      <div class="summary">
        <div><small>Fixe Einnahmen</small><b class="pos">${fmt(fIn)}</b></div>
        <div><small>Fixkosten</small><b class="neg">${fmt(fOut)}</b></div>
        <div><small>Frei verfügbar</small><b class="${fIn - fOut < 0 ? "neg" : ""}">${fmt(fIn - fOut)}</b></div>
      </div>`;
  }

  renderGoals();

  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  show($("catCard"), cats.length > 0);
  const max = cats[0]?.[1] || 1;
  $("catBars").innerHTML = cats.map(([c, v]) => `
    <div class="bar-row">
      <div class="lbl"><span>${esc(c)}</span><span>${fmt(v)}</span></div>
      <div class="bar"><span style="width:${Math.max(2, (v / max) * 100)}%"></span></div>
    </div>`).join("");

  // Liste: gebuchte + geplante Einträge, nach Datum
  const hh = currentHousehold();
  const items = state.tx.map((t) => ({ ...t, planned: false }))
    .concat(state.pending.map((r) => ({
      id: r.id, planned: true, kind: r.kind, amount: r.amount, category: r.category, note: r.note,
      userId: r.userId, bookedOn: ruleDate(r, month), recurringId: r.id, created: 0,
    })))
    .sort((a, b) => b.bookedOn.localeCompare(a.bookedOn) || a.planned - b.planned || b.created - a.created);

  if (!items.length) {
    $("txList").innerHTML = `<div class="empty">Noch keine Buchungen in diesem Monat.<br>Tippe auf <b>+</b>, um loszulegen.</div>`;
    return;
  }
  let html = "", lastDay = "";
  for (const t of items) {
    if (t.bookedOn !== lastDay) {
      lastDay = t.bookedOn;
      const d = new Date(t.bookedOn + "T12:00:00");
      html += `<div class="day">${d.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" })}</div>`;
    }
    const who = hh ? (t.userId === state.user.uid ? "Ich" : (hh.memberNames?.[t.userId] || "Ehemaliges Mitglied")) : "";
    const sub = [who, t.note].filter(Boolean).map(esc).join(" · ");
    const badge = t.planned ? '<span class="badge">geplant</span>' : t.recurringId ? '<span class="badge">fix</span>' : "";
    html += `
      <button class="tx${t.planned ? " planned" : ""}" data-id="${esc(t.id)}" data-planned="${t.planned ? 1 : ""}">
        <div class="main">
          <div class="cat">${esc(t.category)}${badge}</div>
          ${sub ? `<div class="note">${sub}</div>` : ""}
        </div>
        <div class="amt ${t.kind === "income" ? "pos" : "neg"}">${t.kind === "income" ? "+" : "−"}${fmt(t.amount)}</div>
      </button>`;
  }
  $("txList").innerHTML = html;
}

$("txList").onclick = (e) => {
  const b = e.target.closest(".tx"); if (!b) return;
  if (b.dataset.planned) {
    const r = state.rules.find((x) => x.id === b.dataset.id);
    if (r) openRule(r);
    return;
  }
  const t = state.tx.find((x) => x.id === b.dataset.id);
  if (t) openTx(t);
};

// ------------------------------------------------------------------
//  Buchung anlegen / bearbeiten / löschen
// ------------------------------------------------------------------
function catsFor(kind) {
  const own = state.customCats.filter((c) => c.kind === kind).map((c) => c.name);
  const base = CATEGORIES[kind].filter((c) => c !== "Sonstiges");
  return [...new Set([...base, ...own])].sort((a, b) => a.localeCompare(b, "de")).concat("Sonstiges");
}
function fillCategories(select, kind, keep) {
  const list = catsFor(kind);
  select.innerHTML = list.map((c) => `<option>${esc(c)}</option>`).join("");
  if (keep) {
    if (!list.includes(keep)) select.insertAdjacentHTML("beforeend", `<option>${esc(keep)}</option>`);
    select.value = keep;
  }
}
function setKind(kind, keepCategory) {
  state.kind = kind;
  document.querySelectorAll("#txSeg button").forEach((b) => b.classList.toggle("on", b.dataset.kind === kind));
  fillCategories($("txCategory"), kind, keepCategory);
}
document.querySelectorAll("#txSeg button").forEach((b) => (b.onclick = () => setKind(b.dataset.kind)));

function openTx(t = null) {
  state.editing = t;
  $("txTitle").textContent = t ? "Buchung bearbeiten" : "Neue Buchung";
  setKind(t?.kind || "expense", t?.category);
  $("txAmount").value = t ? t.amount.toFixed(2).replace(".", ",") : "";
  // Neue Buchung: im angezeigten Monat (heute, falls aktueller Monat)
  const viewMonth = isoDate(state.month).slice(0, 7);
  const defaultDate = viewMonth === thisMonth() ? isoDate(new Date()) : `${viewMonth}-01`;
  $("txDate").value = t?.bookedOn || defaultDate;
  $("txNote").value = t?.note || "";
  $("txScope").value = t ? (t.householdId || "private") : state.scope;
  const fromRule = !!t?.recurringId;
  // Fremde Buchungen und automatische Buchungen bleiben in ihrem Bereich
  $("txScope").disabled = !!t && (t.userId !== state.user.uid || fromRule);
  // Automatische Buchungen bleiben in ihrem Monat
  $("txDate").min = fromRule ? `${t.month}-01` : "";
  $("txDate").max = fromRule ? `${t.month}-${daysInMonth(t.month)}` : "";
  $("txRepeat").checked = false;
  show($("repeatRow"), !t);
  const rule = fromRule && state.rules.find((r) => r.id === t.recurringId);
  message($("txRecurringInfo"), fromRule
    ? `Automatisch gebucht${rule?.note ? ` aus „${rule.note}“` : ""}. Änderungen gelten nur für diesen Monat. Den Fixbetrag selbst änderst du unter „Fixkosten & Gehalt → Verwalten“.`
    : "");
  show($("txDelete"), !!t);
  message($("txMsg"), "");
  show($("txSheet"));
  if (!t) setTimeout(() => $("txAmount").focus(), 50);
}
$("addBtn").onclick = () => { state.fromSearch = false; openTx(); };

$("txForm").onsubmit = async (e) => {
  e.preventDefault();
  const amount = parseAmount($("txAmount").value);
  if (!(amount > 0)) return message($("txMsg"), "Bitte einen gültigen Betrag eingeben.", true);
  const bookedOn = $("txDate").value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(bookedOn)) return message($("txMsg"), "Bitte ein Datum wählen.", true);
  const ed = state.editing;
  if (ed?.recurringId && bookedOn.slice(0, 7) !== ed.month)
    return message($("txMsg"), "Automatische Buchungen bleiben in ihrem Monat. Bitte ein Datum im selben Monat wählen.", true);
  const scope = $("txScope").value;
  const row = {
    kind: state.kind,
    amount,
    category: $("txCategory").value,
    bookedOn,
    month: bookedOn.slice(0, 7),
    note: $("txNote").value.trim() || null,
    householdId: scope === "private" ? null : scope,
  };
  $("txSave").disabled = true;
  try {
    if (ed) {
      await updateDoc(doc(db, "transactions", ed.id), row);
      toast("Gespeichert");
    } else if ($("txRepeat").checked) {
      // Als Fixbetrag anlegen; die Buchung für diesen Monat entsteht daraus
      const rule = {
        userId: state.user.uid, householdId: row.householdId, kind: row.kind, amount: row.amount,
        category: row.category, note: row.note, dayOfMonth: Number(bookedOn.slice(8, 10)),
        startMonth: row.month, endMonth: null, skipMonths: [], createdAt: serverTimestamp(),
      };
      const ref = doc(collection(db, "recurring"));
      await setDoc(ref, rule);
      if (ruleDue(rule, row.month)) await bookRecurring({ ...rule, id: ref.id }, row.month);
      toast("Fixbetrag angelegt – wird jeden Monat gebucht");
    } else {
      await addDoc(collection(db, "transactions"), { ...row, userId: state.user.uid, createdAt: serverTimestamp() });
      toast("Buchung hinzugefügt");
    }
    show($("txSheet"), false);
    refresh();
    afterSearchEdit();
  } catch (err) {
    message($("txMsg"), errText(err), true);
  } finally {
    $("txSave").disabled = false;
  }
};

$("txDelete").onclick = async () => {
  const t = state.editing;
  if (!t) return;
  const msg = t.recurringId
    ? "Diese automatische Buchung für diesen Monat löschen? Der Fixbetrag läuft in den anderen Monaten weiter."
    : "Diese Buchung wirklich löschen?";
  if (!confirm(msg)) return;
  try {
    await deleteDoc(doc(db, "transactions", t.id));
    // Merken, dass dieser Monat übersprungen werden soll (sonst würde neu gebucht)
    if (t.recurringId && state.rules.some((r) => r.id === t.recurringId)) {
      await updateDoc(doc(db, "recurring", t.recurringId), { skipMonths: arrayUnion(t.month) });
    }
    show($("txSheet"), false);
    toast("Gelöscht");
    refresh();
    afterSearchEdit();
  } catch (err) { message($("txMsg"), errText(err), true); }
};

// ------------------------------------------------------------------
//  Fixbeträge verwalten
// ------------------------------------------------------------------
function scopeName(id) {
  return id === "private" || !id ? "🔒 Privat" : `🏠 ${state.households.find((h) => h.id === id)?.name || "Haushalt"}`;
}

function renderFixList() {
  $("fixScopeName").textContent = scopeName(state.scope);
  const cur = thisMonth();
  if (!state.rules.length) {
    $("fixList").innerHTML = `<div style="color:var(--muted); font-size:14px">Noch keine Fixbeträge in diesem Bereich.</div>`;
    return;
  }
  $("fixList").innerHTML = state.rules.map((r) => {
    const ended = r.endMonth && r.endMonth < cur;
    const future = r.startMonth > cur;
    const until = r.endMonth ? ` · bis ${monthLabel(r.endMonth)}` : "";
    const from = future ? ` · ab ${monthLabel(r.startMonth)}` : "";
    return `
      <button class="fix-row" data-id="${esc(r.id)}" style="${ended ? "opacity:.5" : ""}">
        <div>
          <div style="font-weight:600">${esc(r.note || r.category)}${ended ? '<span class="badge">beendet</span>' : ""}</div>
          <small>${esc(r.category)} · am ${r.dayOfMonth}.${from}${until}</small>
        </div>
        <div class="amt ${r.kind === "income" ? "pos" : "neg"}" style="font-weight:700; white-space:nowrap">${r.kind === "income" ? "+" : "−"}${fmt(r.amount)}</div>
      </button>`;
  }).join("");
}
function monthLabel(m) {
  const [y, mo] = m.split("-").map(Number);
  return new Date(y, mo - 1, 1).toLocaleDateString("de-DE", { month: "short", year: "numeric" });
}

$("manageFixBtn").onclick = () => { renderFixList(); show($("fixSheet")); };
$("fixList").onclick = (e) => {
  const b = e.target.closest(".fix-row"); if (!b) return;
  const r = state.rules.find((x) => x.id === b.dataset.id);
  if (r) openRule(r);
};
$("addRuleBtn").onclick = () => openRule();

$("ruleDay").innerHTML = Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}.</option>`).join("");

function setRuleKind(kind, keep) {
  state.ruleKind = kind;
  document.querySelectorAll("#ruleSeg button").forEach((b) => b.classList.toggle("on", b.dataset.kind === kind));
  fillCategories($("ruleCategory"), kind, keep || (kind === "income" ? "Gehalt" : "Wohnen"));
}
document.querySelectorAll("#ruleSeg button").forEach((b) => (b.onclick = () => setRuleKind(b.dataset.kind)));

function openRule(r = null) {
  state.ruleEditing = r;
  $("ruleTitle").textContent = r ? "Fixbetrag bearbeiten" : "Neuer Fixbetrag";
  setRuleKind(r?.kind || "expense", r?.category);
  $("ruleNote").value = r?.note || "";
  $("ruleAmount").value = r ? r.amount.toFixed(2).replace(".", ",") : "";
  $("ruleDay").value = String(r?.dayOfMonth || 1);
  $("ruleScope").value = r ? (r.householdId || "private") : state.scope;
  $("ruleScope").disabled = !!r;
  $("ruleStart").value = r?.startMonth || thisMonth();
  $("ruleEnd").value = r?.endMonth || "";
  show($("ruleDelete"), !!r);
  message($("ruleMsg"), "");
  show($("ruleSheet"));
}

$("ruleForm").onsubmit = async (e) => {
  e.preventDefault();
  const amount = parseAmount($("ruleAmount").value);
  if (!(amount > 0)) return message($("ruleMsg"), "Bitte einen gültigen Betrag eingeben.", true);
  const startMonth = $("ruleStart").value;
  const endMonth = $("ruleEnd").value || null;
  if (!/^\d{4}-\d{2}$/.test(startMonth)) return message($("ruleMsg"), "Bitte „Ab Monat“ angeben (Format JJJJ-MM).", true);
  if (endMonth && (!/^\d{4}-\d{2}$/.test(endMonth) || endMonth < startMonth))
    return message($("ruleMsg"), "„Bis Monat“ muss nach „Ab Monat“ liegen.", true);
  const scope = $("ruleScope").value;
  const data = {
    kind: state.ruleKind,
    amount,
    category: $("ruleCategory").value,
    note: $("ruleNote").value.trim() || null,
    dayOfMonth: Number($("ruleDay").value),
    startMonth,
    endMonth,
  };
  $("ruleSave").disabled = true;
  try {
    const r = state.ruleEditing;
    if (r) {
      await updateDoc(doc(db, "recurring", r.id), data);
      toast("Fixbetrag gespeichert – gilt für noch nicht gebuchte Monate");
    } else {
      await addDoc(collection(db, "recurring"), {
        ...data, userId: state.user.uid, householdId: scope === "private" ? null : scope,
        skipMonths: [], createdAt: serverTimestamp(),
      });
      toast("Fixbetrag angelegt");
      // Falls in anderem Bereich angelegt: dorthin wechseln, damit man ihn sieht
      if (scope !== state.scope) { setScope(scope); $("scopeSelect").value = scope; }
    }
    show($("ruleSheet"), false);
    await refresh();
    renderFixList();
  } catch (err) {
    message($("ruleMsg"), errText(err), true);
  } finally {
    $("ruleSave").disabled = false;
  }
};

$("ruleDelete").onclick = async () => {
  const r = state.ruleEditing;
  if (!r || !confirm(`Fixbetrag „${r.note || r.category}“ löschen? Bereits gebuchte Monate bleiben erhalten, künftig wird nichts mehr automatisch gebucht.`)) return;
  try {
    await deleteDoc(doc(db, "recurring", r.id));
    show($("ruleSheet"), false);
    toast("Fixbetrag gelöscht");
    await refresh();
    renderFixList();
  } catch (err) { message($("ruleMsg"), errText(err), true); }
};

// ------------------------------------------------------------------
//  Sparziele
// ------------------------------------------------------------------
const monthsBetween = (from, to) => {
  const [y1, m1] = from.split("-").map(Number), [y2, m2] = to.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
};

function renderGoals() {
  if (!state.goals.length) {
    $("goalList").innerHTML = `<div style="color:var(--muted); font-size:14px">Noch keine Sparziele. Lege z. B. ein Ziel für den nächsten Urlaub oder einen Notgroschen an.</div>`;
    return;
  }
  const cur = thisMonth();
  $("goalList").innerHTML = state.goals.map((g) => {
    const pct = Math.min(100, (g.saved / g.target) * 100);
    const rest = Math.max(0, g.target - g.saved);
    let sub;
    if (rest <= 0) sub = "Ziel erreicht 🎉";
    else if (g.deadline) {
      const left = monthsBetween(cur, g.deadline) + 1; // inkl. aktuellem Monat
      sub = left > 0
        ? `Noch ${fmt(rest)} · bis ${monthLabel(g.deadline)} · ${fmt(rest / left)} pro Monat`
        : `Noch ${fmt(rest)} · Zieldatum ${monthLabel(g.deadline)} überschritten`;
    } else sub = `Noch ${fmt(rest)}`;
    return `
      <button class="goal" data-id="${esc(g.id)}">
        <div class="row"><b style="min-width:0">${esc(g.name)}</b><span style="white-space:nowrap">${fmt(g.saved)} <span style="color:var(--muted)">/ ${fmt(g.target)}</span></span></div>
        <div class="bar" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><span style="width:${Math.max(pct, pct > 0 ? 2 : 0)}%"></span></div>
        <small>${Math.round(pct)} % · ${sub}</small>
      </button>`;
  }).join("");
}

$("goalList").onclick = (e) => {
  const b = e.target.closest(".goal"); if (!b) return;
  const g = state.goals.find((x) => x.id === b.dataset.id);
  if (g) openDeposit(g);
};
$("addGoalBtn").onclick = () => openGoal();

function openGoal(g = null) {
  state.goalEditing = g;
  $("goalTitle").textContent = g ? "Sparziel bearbeiten" : "Neues Sparziel";
  $("goalName").value = g?.name || "";
  $("goalTarget").value = g ? g.target.toFixed(2).replace(".", ",") : "";
  $("goalSaved").value = g ? g.saved.toFixed(2).replace(".", ",") : "";
  $("goalDeadline").value = g?.deadline || "";
  $("goalScope").value = g ? (g.householdId || "private") : state.scope;
  $("goalScope").disabled = !!g;
  show($("goalDelete"), !!g);
  message($("goalMsg"), "");
  show($("goalSheet"));
}

$("goalForm").onsubmit = async (e) => {
  e.preventDefault();
  const target = parseAmount($("goalTarget").value);
  if (!(target > 0)) return message($("goalMsg"), "Bitte einen gültigen Zielbetrag eingeben.", true);
  const savedRaw = $("goalSaved").value.trim();
  const saved = savedRaw ? parseAmount(savedRaw) : 0;
  if (!(saved >= 0)) return message($("goalMsg"), "Bitte einen gültigen Betrag bei „Schon gespart“ eingeben.", true);
  const deadline = $("goalDeadline").value || null;
  if (deadline && !/^\d{4}-\d{2}$/.test(deadline)) return message($("goalMsg"), "Bitte das Datum im Format JJJJ-MM angeben.", true);
  const data = { name: $("goalName").value.trim(), target, saved, deadline };
  if (!data.name) return message($("goalMsg"), "Bitte einen Namen eingeben.", true);
  $("goalSave").disabled = true;
  try {
    if (state.goalEditing) {
      await updateDoc(doc(db, "goals", state.goalEditing.id), data);
      toast("Sparziel gespeichert");
    } else {
      const scope = $("goalScope").value;
      await addDoc(collection(db, "goals"), {
        ...data, userId: state.user.uid, householdId: scope === "private" ? null : scope, createdAt: serverTimestamp(),
      });
      toast("Sparziel angelegt");
      if (scope !== state.scope) { setScope(scope); $("scopeSelect").value = scope; }
    }
    show($("goalSheet"), false);
    show($("depositSheet"), false);
    refresh();
  } catch (err) {
    message($("goalMsg"), errText(err), true);
  } finally {
    $("goalSave").disabled = false;
  }
};

$("goalDelete").onclick = async () => {
  const g = state.goalEditing;
  if (!g || !confirm(`Sparziel „${g.name}“ löschen? Bereits gebuchte Sparbeträge bleiben in den Monaten erhalten.`)) return;
  try {
    await deleteDoc(doc(db, "goals", g.id));
    show($("goalSheet"), false);
    show($("depositSheet"), false);
    toast("Sparziel gelöscht");
    refresh();
  } catch (err) { message($("goalMsg"), errText(err), true); }
};

function setDepDir(dir) {
  state.depDir = dir;
  document.querySelectorAll("#depSeg button").forEach((b) => b.classList.toggle("on", b.dataset.dir === dir));
  $("depSave").textContent = dir === "in" ? "Einzahlen" : "Entnehmen";
  $("depBookLabel").textContent = dir === "in"
    ? "Auch als Ausgabe „Sparen“ in diesem Monat buchen"
    : "Auch als Einnahme „Sparen“ in diesem Monat buchen";
}
document.querySelectorAll("#depSeg button").forEach((b) => (b.onclick = () => setDepDir(b.dataset.dir)));

function openDeposit(g) {
  state.depGoal = g;
  $("depTitle").textContent = g.name;
  const pct = Math.min(100, (g.saved / g.target) * 100);
  $("depInfo").innerHTML = `
    <div class="row" style="display:flex; justify-content:space-between"><span>Gespart</span><b>${fmt(g.saved)}</b></div>
    <div class="row" style="display:flex; justify-content:space-between; color:var(--muted)"><span>Ziel</span><span>${fmt(g.target)}</span></div>
    <div class="bar" style="height:10px; margin-top:8px"><span style="width:${Math.max(pct, pct > 0 ? 2 : 0)}%"></span></div>`;
  setDepDir("in");
  $("depAmount").value = "";
  $("depBook").checked = true;
  message($("depMsg"), "");
  show($("depositSheet"));
}
$("goalEditBtn").onclick = () => openGoal(state.depGoal);

$("depForm").onsubmit = async (e) => {
  e.preventDefault();
  const g = state.depGoal; if (!g) return;
  const amount = parseAmount($("depAmount").value);
  if (!(amount > 0)) return message($("depMsg"), "Bitte einen gültigen Betrag eingeben.", true);
  const out = state.depDir === "out";
  if (out && amount > g.saved + 0.001) return message($("depMsg"), `Es sind nur ${fmt(g.saved)} angespart.`, true);
  $("depSave").disabled = true;
  try {
    await updateDoc(doc(db, "goals", g.id), { saved: increment(out ? -amount : amount) });
    if ($("depBook").checked) {
      const today = isoDate(new Date());
      await addDoc(collection(db, "transactions"), {
        userId: state.user.uid, householdId: g.householdId ?? null,
        kind: out ? "income" : "expense", amount, category: "Sparen",
        note: `Sparziel: ${g.name}`.slice(0, 200), bookedOn: today, month: today.slice(0, 7),
        createdAt: serverTimestamp(),
      });
    }
    show($("depositSheet"), false);
    toast(out ? "Betrag entnommen" : "Eingezahlt");
    refresh();
  } catch (err) {
    message($("depMsg"), errText(err), true);
  } finally {
    $("depSave").disabled = false;
  }
};

// ------------------------------------------------------------------
//  Eigene Kategorien
// ------------------------------------------------------------------
function renderCustomCats() {
  $("catScopeName").textContent = scopeName(state.scope);
  if (!state.customCats.length) {
    $("customCatList").innerHTML = `<div style="color:var(--muted); font-size:14px">Noch keine eigenen Kategorien.</div>`;
    return;
  }
  const group = (kind, title) => {
    const list = state.customCats.filter((c) => c.kind === kind);
    if (!list.length) return "";
    return `<div style="font-size:13px; color:var(--muted); margin:4px 0 6px">${title}</div>
      <div class="chips" style="margin-bottom:10px">${list.map((c) =>
        `<span class="chip">${esc(c.name)}<button type="button" data-id="${esc(c.id)}" aria-label="${esc(c.name)} löschen">×</button></span>`).join("")}</div>`;
  };
  $("customCatList").innerHTML = group("expense", "Ausgaben") + group("income", "Einnahmen");
}

$("catForm").onsubmit = async (e) => {
  e.preventDefault();
  const name = $("catName").value.trim();
  const kind = $("catKind").value;
  if (!name) return;
  if (catsFor(kind).some((c) => c.toLowerCase() === name.toLowerCase()))
    return message($("setMsg"), `Die Kategorie „${name}“ gibt es schon.`, true);
  try {
    await addDoc(collection(db, "categories"), {
      userId: state.user.uid, householdId: state.scope === "private" ? null : state.scope,
      kind, name, createdAt: serverTimestamp(),
    });
    $("catName").value = "";
    state.customCats = (await loadScoped("categories")).sort((a, b) => a.name.localeCompare(b.name, "de"));
    renderCustomCats();
    message($("setMsg"), "");
    toast("Kategorie hinzugefügt");
  } catch (err) { message($("setMsg"), errText(err), true); }
};

$("customCatList").onclick = async (e) => {
  const b = e.target.closest("button[data-id]"); if (!b) return;
  const c = state.customCats.find((x) => x.id === b.dataset.id); if (!c) return;
  if (!confirm(`Kategorie „${c.name}“ löschen? Bestehende Buchungen behalten ihre Kategorie.`)) return;
  try {
    await deleteDoc(doc(db, "categories", c.id));
    state.customCats = state.customCats.filter((x) => x.id !== c.id);
    renderCustomCats();
  } catch (err) { message($("setMsg"), errText(err), true); }
};

// ------------------------------------------------------------------
//  Jahresübersicht
// ------------------------------------------------------------------
async function refreshYear() {
  const y = state.year;
  $("monthLabel").textContent = String(y);
  const months = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, "0")}`);
  const cur = thisMonth();
  try {
    const rules = await loadRules();
    state.rules = rules;
    let lists = await Promise.all(months.map((m) => (m <= cur ? loadTx(m) : Promise.resolve([]))));
    // Fixbeträge vergangener Monate nachbuchen, damit die Übersicht vollständig ist
    let booked = 0;
    lists = await Promise.all(months.map(async (m, i) => {
      if (m > cur) return lists[i];
      const r = await ensureRecurring(m, lists[i], rules);
      booked += r.booked;
      return r.tx;
    }));
    if (booked) toast(`${booked} Fixbeträge nachgebucht`);
    state.yearData = months.map((m, i) => {
      let inc = 0, out = 0;
      for (const t of lists[i]) t.kind === "income" ? (inc += t.amount) : (out += t.amount);
      return { month: m, inc, out, future: m > cur, tx: lists[i] };
    });
  } catch (err) {
    toast(errText(err));
    state.yearData = months.map((m) => ({ month: m, inc: 0, out: 0, future: m > cur, tx: [] }));
  }
  state.ySel = null;
  renderYear();
}

const shortMonth = (m) => new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1, 1).toLocaleDateString("de-DE", { month: "short" });
const longMonth = (m) => new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1, 1).toLocaleDateString("de-DE", { month: "long" });

function renderYear() {
  const data = state.yearData || [];
  const inc = data.reduce((s, d) => s + d.inc, 0);
  const out = data.reduce((s, d) => s + d.out, 0);
  const bal = inc - out;
  $("ySumIn").textContent = fmt(inc);
  $("ySumOut").textContent = fmt(out);
  $("ySumBal").textContent = fmt(bal);
  $("ySumBal").className = bal < -0.004 ? "neg" : bal > 0.004 ? "pos" : "";
  const active = data.filter((d) => d.inc || d.out).length;
  $("yAvg").textContent = active ? fmt(bal / active) : "–";
  $("yAvg").className = bal < -0.004 ? "neg" : "";

  renderYearChart(data);
  renderReadout();

  // Kategorien des Jahres
  const byCat = {};
  for (const d of data) for (const t of d.tx) if (t.kind === "expense") byCat[t.category] = (byCat[t.category] || 0) + t.amount;
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  show($("yCatCard"), cats.length > 0);
  const max = cats[0]?.[1] || 1;
  $("yCatBars").innerHTML = cats.map(([c, v]) => `
    <div class="bar-row">
      <div class="lbl"><span>${esc(c)}</span><span>${fmt(v)} <span style="color:var(--muted)">(${Math.round((v / out) * 100)} %)</span></span></div>
      <div class="bar"><span style="width:${Math.max(2, (v / max) * 100)}%"></span></div>
    </div>`).join("");

  // Tabelle (auch für Screenreader / ohne Diagramm lesbar)
  $("yTable").innerHTML = `<tr><th>Monat</th><th>Einnahmen</th><th>Ausgaben</th><th>Saldo</th></tr>` +
    data.map((d) => {
      const b = d.inc - d.out;
      if (d.future && !d.inc && !d.out)
        return `<tr class="future"><td>${longMonth(d.month)}</td><td>–</td><td>–</td><td>–</td></tr>`;
      return `<tr class="click" data-month="${d.month}"><td>${longMonth(d.month)}</td>
        <td>${fmt(d.inc)}</td><td>${fmt(d.out)}</td>
        <td class="${b < -0.004 ? "neg" : b > 0.004 ? "pos" : ""}"><b>${fmt(b)}</b></td></tr>`;
    }).join("");
}

function niceMax(v) {
  if (v <= 0) return 100;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const f of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (f * p >= v) return f * p;
  return 10 * p;
}
const tickLabel = (v, max) => (max >= 10000 ? `${(v / 1000).toLocaleString("de-DE")} Tsd.` : v.toLocaleString("de-DE"));

function renderYearChart(data) {
  const W = 340, H = 190, L = 44, R = 4, T = 8, B = 22;
  const pw = W - L - R, ph = H - T - B;
  const max = niceMax(Math.max(...data.map((d) => Math.max(d.inc, d.out)), 0));
  const y = (v) => T + ph - (v / max) * ph;
  const slot = pw / 12;
  const bw = Math.min(12, (slot - 6) / 2); // zwei Säulen je Monat, max. 24px gesamt
  const bar = (x, v, color, dim) => {
    if (v <= 0) return "";
    const h = Math.max(1, (v / max) * ph), top = T + ph - h, r = Math.min(4, h, bw / 2);
    return `<path d="M${x},${T + ph} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${T + ph} Z" fill="${color}" opacity="${dim ? 0.3 : 1}"/>`;
  };
  let g = "";
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i, yy = y(v);
    g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="var(--grid)" stroke-width="1"/>`;
    g += `<text x="${L - 6}" y="${yy + 3.5}" text-anchor="end" font-size="10" fill="var(--ink2)">${tickLabel(v, max)}</text>`;
  }
  data.forEach((d, i) => {
    const cx = L + slot * i + slot / 2;
    const dim = state.ySel !== null && state.ySel !== i;
    g += bar(cx - bw - 1, d.inc, "var(--c-in)", dim);
    g += bar(cx + 1, d.out, "var(--c-out)", dim);
    g += `<text x="${cx}" y="${H - 6}" text-anchor="middle" font-size="10" fill="${state.ySel === i ? "var(--ink)" : "var(--ink2)"}" font-weight="${state.ySel === i ? 700 : 400}">${shortMonth(d.month).replace(".", "").slice(0, 3)}</text>`;
    g += `<rect class="hit" data-i="${i}" x="${L + slot * i}" y="${T}" width="${slot}" height="${ph + B}" fill="transparent"/>`;
  });
  $("yChart").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Einnahmen und Ausgaben pro Monat ${state.year}">${g}</svg>`;
}

function renderReadout() {
  const data = state.yearData || [];
  if (state.ySel === null) {
    $("yReadout").innerHTML = "Tippe auf einen Monat für Details.";
    return;
  }
  const d = data[state.ySel];
  const b = d.inc - d.out;
  $("yReadout").innerHTML = `<b>${longMonth(d.month)}</b>: Einnahmen <b>${fmt(d.inc)}</b> · Ausgaben <b>${fmt(d.out)}</b> · Saldo <b class="${b < 0 ? "neg" : "pos"}">${fmt(b)}</b>`;
}

function selectYearMonth(i) {
  state.ySel = state.ySel === i ? null : i;
  renderYearChart(state.yearData);
  renderReadout();
}
$("yChart").addEventListener("click", (e) => {
  const r = e.target.closest(".hit"); if (r) selectYearMonth(Number(r.dataset.i));
});
$("yChart").addEventListener("pointerover", (e) => {
  if (e.pointerType !== "mouse") return;
  const r = e.target.closest(".hit"); if (!r) return;
  const i = Number(r.dataset.i);
  if (state.ySel !== i) { state.ySel = i; renderYearChart(state.yearData); renderReadout(); }
});
$("yChart").addEventListener("pointerleave", (e) => {
  if (e.pointerType !== "mouse") return;
  state.ySel = null; renderYearChart(state.yearData); renderReadout();
});
$("yTable").onclick = (e) => {
  const tr = e.target.closest("tr[data-month]"); if (!tr) return;
  const [yy, mm] = tr.dataset.month.split("-").map(Number);
  state.month = new Date(yy, mm - 1, 1);
  setView("month");
};

// ------------------------------------------------------------------
//  Darstellung (hell / dunkel / automatisch)
// ------------------------------------------------------------------
const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
function themePref() { try { return localStorage.getItem("hb_theme") || "auto"; } catch { return "auto"; } }
function applyTheme() {
  const pref = themePref();
  const dark = pref === "dark" || (pref === "auto" && darkQuery.matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#000000" : "#111111");
  document.querySelectorAll("#themeSeg button").forEach((b) => b.classList.toggle("on", b.dataset.theme === pref));
}
darkQuery.addEventListener?.("change", applyTheme);
document.querySelectorAll("#themeSeg button").forEach((b) => (b.onclick = () => {
  try { localStorage.setItem("hb_theme", b.dataset.theme); } catch {}
  applyTheme();
}));
applyTheme();

// ------------------------------------------------------------------
//  Suche & Filter
// ------------------------------------------------------------------
const search = { range: null, scope: null, data: [] };

function rangeMonths(range) {
  const cur = state.month;
  if (range === "month") return [isoDate(cur).slice(0, 7)];
  const y = state.view === "year" ? state.year : cur.getFullYear();
  if (range === "year") return Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, "0")}`);
  const now = new Date();
  return Array.from({ length: 12 }, (_, i) => isoDate(new Date(now.getFullYear(), now.getMonth() - i, 1)).slice(0, 7));
}

async function loadSearchData() {
  const range = $("searchRange").value;
  if (search.range === range && search.scope === state.scope && search.data) return;
  $("searchSum").textContent = "Lade …";
  $("searchResults").innerHTML = "";
  try {
    let list;
    if (range === "all") list = await loadScoped("transactions");
    else {
      const cur = thisMonth();
      const rules = state.rules.length ? state.rules : await loadRules();
      list = (await Promise.all(rangeMonths(range).map(async (m) => {
        const tx = await loadTx(m);
        return m <= cur ? (await ensureRecurring(m, tx, rules)).tx : tx;
      }))).flat();
    }
    search.data = list.sort((a, b) => b.bookedOn.localeCompare(a.bookedOn));
    search.range = range; search.scope = state.scope;
  } catch (err) {
    search.data = []; toast(errText(err));
  }
}

function fillSearchCats() {
  const kind = $("searchKind").value;
  const cats = kind ? catsFor(kind) : [...new Set([...catsFor("expense"), ...catsFor("income")])].sort((a, b) => a.localeCompare(b, "de"));
  const prev = $("searchCat").value;
  $("searchCat").innerHTML = `<option value="">Alle Kategorien</option>` + cats.map((c) => `<option>${esc(c)}</option>`).join("");
  if (cats.includes(prev)) $("searchCat").value = prev;
}

function renderSearch() {
  const q = $("searchText").value.trim().toLowerCase();
  const kind = $("searchKind").value;
  const cat = $("searchCat").value;
  const qNum = parseAmount(q);
  const hh = currentHousehold();
  const hits = search.data.filter((t) => {
    if (kind && t.kind !== kind) return false;
    if (cat && t.category !== cat) return false;
    if (!q) return true;
    const who = hh ? (hh.memberNames?.[t.userId] || "") : "";
    const text = `${t.note || ""} ${t.category} ${who}`.toLowerCase();
    return text.includes(q) || (qNum > 0 && Math.abs(t.amount - qNum) < 0.005);
  });
  const inc = hits.filter((t) => t.kind === "income").reduce((s, t) => s + t.amount, 0);
  const out = hits.filter((t) => t.kind === "expense").reduce((s, t) => s + t.amount, 0);
  $("searchSum").innerHTML = hits.length
    ? `<span>${hits.length} Treffer</span><span>${inc ? `<b class="pos">+${fmt(inc)}</b> ` : ""}${out ? `<b class="neg">−${fmt(out)}</b>` : ""}</span>`
    : `<span>Keine Treffer</span>`;
  const shown = hits.slice(0, 200);
  $("searchResults").innerHTML = shown.map((t) => {
    const d = new Date(t.bookedOn + "T12:00:00").toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" });
    const who = hh ? (t.userId === state.user.uid ? "Ich" : (hh.memberNames?.[t.userId] || "")) : "";
    const sub = [who, t.note].filter(Boolean).map(esc).join(" · ");
    return `
      <button class="tx" data-id="${esc(t.id)}">
        <div class="main">
          <div class="date">${d}</div>
          <div class="cat">${esc(t.category)}${t.recurringId ? '<span class="badge">fix</span>' : ""}</div>
          ${sub ? `<div class="note">${sub}</div>` : ""}
        </div>
        <div class="amt ${t.kind === "income" ? "pos" : "neg"}">${t.kind === "income" ? "+" : "−"}${fmt(t.amount)}</div>
      </button>`;
  }).join("") + (hits.length > shown.length ? `<div class="empty">… und ${hits.length - shown.length} weitere. Bitte Suche eingrenzen.</div>` : "");
}

async function runSearch() { await loadSearchData(); renderSearch(); }
function afterSearchEdit() {
  if (!state.fromSearch) return;
  state.fromSearch = false;
  if ($("searchSheet").classList.contains("hidden")) return;
  search.range = null;
  runSearch();
}

$("searchBtn").onclick = async () => {
  search.range = null; // beim Öffnen frisch laden
  fillSearchCats();
  show($("searchSheet"));
  setTimeout(() => $("searchText").focus(), 50);
  await runSearch();
};
let searchTimer;
$("searchText").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderSearch, 150); });
$("searchRange").onchange = runSearch;
$("searchKind").onchange = () => { fillSearchCats(); renderSearch(); };
$("searchCat").onchange = renderSearch;
$("searchResults").onclick = (e) => {
  const b = e.target.closest(".tx"); if (!b) return;
  const t = search.data.find((x) => x.id === b.dataset.id);
  if (t) { state.fromSearch = true; openTx(t); }
};

// ------------------------------------------------------------------
//  Einstellungen / Haushalte
// ------------------------------------------------------------------
$("settingsBtn").onclick = () => {
  renderHouseholds();
  renderCustomCats();
  $("accountInfo").innerHTML = `Angemeldet als <b>${esc(displayName())}</b><br><span style="color:var(--muted)">${esc(state.user.email)}</span>`;
  message($("setMsg"), "");
  show($("setSheet"));
};

function renderHouseholds() {
  if (!state.households.length) {
    $("hhList").innerHTML = `<div style="color:var(--muted); font-size:14px">Du bist noch in keinem Haushalt. Erstelle einen oder tritt mit einem Einladungscode bei.</div>`;
    return;
  }
  $("hhList").innerHTML = state.households.map((h) => {
    const owner = h.createdBy === state.user.uid;
    const names = Object.values(h.memberNames || {}).map(esc).join(", ");
    return `
      <div class="hh">
        <div style="font-weight:600">${esc(h.name)}${owner ? ' <span style="color:var(--muted); font-weight:400">(von dir erstellt)</span>' : ""}</div>
        <div style="font-size:13px; color:var(--muted); margin-top:2px">Mitglieder: ${names}</div>
        <div style="font-size:13px; color:var(--muted); margin-top:6px">Einladungscode</div>
        <div class="code">${esc(h.inviteCode)}</div>
        <div class="hh-actions">
          <button class="link" data-act="share" data-id="${esc(h.id)}">Code teilen</button>
          ${owner
            ? `<button class="link" style="color:var(--neg)" data-act="delete" data-id="${esc(h.id)}">Haushalt löschen</button>`
            : `<button class="link" style="color:var(--neg)" data-act="leave" data-id="${esc(h.id)}">Austreten</button>`}
        </div>
      </div>`;
  }).join("");
}

async function deleteHousehold(h) {
  // 1. alle Daten des Haushalts löschen (in Paketen)
  for (const name of ["transactions", "recurring", "categories", "goals"]) {
    const snap = await getDocs(query(collection(db, name), where("householdId", "==", h.id)));
    for (let i = 0; i < snap.docs.length; i += 100) {
      const b = writeBatch(db);
      snap.docs.slice(i, i + 100).forEach((d) => b.delete(d.ref));
      await b.commit();
    }
  }
  // 2. Einladung und Haushalt löschen
  const b = writeBatch(db);
  b.delete(doc(db, "invites", h.inviteCode));
  b.delete(doc(db, "households", h.id));
  await b.commit();
}

$("hhList").onclick = async (e) => {
  const btn = e.target.closest("button[data-act]"); if (!btn) return;
  const h = state.households.find((x) => x.id === btn.dataset.id); if (!h) return;
  try {
    if (btn.dataset.act === "share") {
      const text = `Tritt meinem Haushalt „${h.name}“ im Finanztracker bei: ${location.origin + location.pathname}\nEinladungscode: ${h.inviteCode}`;
      try {
        if (navigator.share) await navigator.share({ text });
        else { await navigator.clipboard.writeText(text); toast("In die Zwischenablage kopiert"); }
      } catch {}
      return;
    }
    if (btn.dataset.act === "leave") {
      if (!confirm(`Aus „${h.name}“ austreten? Deine Buchungen dort bleiben für die anderen sichtbar.`)) return;
      await updateDoc(doc(db, "households", h.id), {
        memberIds: arrayRemove(state.user.uid),
        [`memberNames.${state.user.uid}`]: deleteField(),
      });
    }
    if (btn.dataset.act === "delete") {
      if (!confirm(`„${h.name}“ endgültig löschen? Alle gemeinsamen Buchungen dieses Haushalts werden für alle Mitglieder gelöscht. Das lässt sich nicht rückgängig machen.`)) return;
      await deleteHousehold(h);
    }
    await loadHouseholds(); renderHouseholds(); refresh();
    toast("Erledigt");
  } catch (err) { message($("setMsg"), errText(err), true); }
};

$("createHhForm").onsubmit = async (e) => {
  e.preventDefault();
  const name = $("newHhName").value.trim(); if (!name) return;
  try {
    const code = inviteCode();
    const ref = doc(collection(db, "households"));
    const b = writeBatch(db);
    b.set(ref, {
      name, inviteCode: code, createdBy: state.user.uid,
      memberIds: [state.user.uid], memberNames: { [state.user.uid]: displayName() },
      createdAt: serverTimestamp(),
    });
    b.set(doc(db, "invites", code), { householdId: ref.id });
    await b.commit();
    $("newHhName").value = "";
    setScope(ref.id);
    await loadHouseholds(); renderHouseholds(); refresh();
    message($("setMsg"), `Haushalt „${name}“ erstellt. Teile den Einladungscode ${code} mit den anderen.`);
  } catch (err) { message($("setMsg"), errText(err), true); }
};

$("joinHhForm").onsubmit = async (e) => {
  e.preventDefault();
  const code = $("joinCode").value.trim().toUpperCase().replace(/\s/g, "");
  if (!code) return;
  try {
    const inv = await getDoc(doc(db, "invites", code));
    if (!inv.exists()) return message($("setMsg"), "Einladungscode ungültig.", true);
    const hid = inv.data().householdId;
    if (state.households.some((h) => h.id === hid)) return message($("setMsg"), "Du bist bereits Mitglied in diesem Haushalt.", true);
    await updateDoc(doc(db, "households", hid), {
      memberIds: arrayUnion(state.user.uid),
      [`memberNames.${state.user.uid}`]: displayName(),
      joinCode: code,
    });
    $("joinCode").value = "";
    setScope(hid);
    await loadHouseholds(); renderHouseholds(); refresh();
    message($("setMsg"), `Du bist jetzt Mitglied in „${currentHousehold()?.name || "Haushalt"}“.`);
  } catch (err) {
    message($("setMsg"), err?.code === "permission-denied" ? "Einladungscode ungültig." : errText(err), true);
  }
};

$("logoutBtn").onclick = async () => {
  show($("setSheet"), false);
  await signOut(auth);
};

$("exportBtn").onclick = () => {
  const hh = currentHousehold();
  const rows = [["Datum", "Art", "Kategorie", "Betrag", "Notiz", "Gebucht von"]];
  for (const t of [...state.tx].reverse()) {
    rows.push([
      t.bookedOn,
      t.kind === "income" ? "Einnahme" : "Ausgabe",
      t.category,
      (t.kind === "income" ? t.amount : -t.amount).toFixed(2).replace(".", ","),
      t.note || "",
      t.userId === state.user.uid ? displayName() : (hh?.memberNames?.[t.userId] || ""),
    ]);
  }
  const csv = "﻿" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `finanztracker_${hh ? hh.name : "privat"}_${isoDate(state.month).slice(0, 7)}.csv`.replace(/[^\w.\-äöüÄÖÜß]/g, "_");
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

// Sheets schließen (X-Knopf oder Tippen auf den Hintergrund)
document.querySelectorAll(".sheet-bg").forEach((bg) => {
  bg.addEventListener("click", (e) => {
    if (e.target === bg || e.target.closest("[data-close]")) show(bg, false);
  });
});

// Installierbar machen (Offline-Hülle)
if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
