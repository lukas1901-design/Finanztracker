// =====================================================================
//  Finanztracker – App-Logik (Firebase)
// =====================================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  updateProfile, sendPasswordResetEmail, signOut,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  getFirestore, collection, doc, query, where, getDoc, getDocs, addDoc, setDoc, updateDoc, deleteDoc,
  writeBatch, serverTimestamp, arrayUnion, arrayRemove, deleteField,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const CATEGORIES = {
  expense: ["Wohnen", "Lebensmittel", "Mobilität", "Versicherungen", "Abos & Verträge",
            "Freizeit", "Kleidung", "Gesundheit", "Geschenke", "Spenden", "Urlaub", "Sonstiges"],
  income:  ["Gehalt", "Nebeneinkommen", "Erstattung", "Geschenke", "Sonstiges"],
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
  const t = $("toast"); t.textContent = text; show(t);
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
const db = getFirestore(app);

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
    state.user = null; state.started = false; state.households = []; state.tx = []; state.rules = []; state.pending = [];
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
}

$("scopeSelect").onchange = (e) => { setScope(e.target.value); refresh(); };
$("prevMonth").onclick = () => { state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1); refresh(); };
$("nextMonth").onclick = () => { state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1); refresh(); };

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

async function refresh() {
  $("monthLabel").textContent = state.month.toLocaleDateString("de-DE", { month: "long", year: "numeric" });
  const month = isoDate(state.month).slice(0, 7);
  try {
    // Mitgliederliste aktuell halten (falls inzwischen jemand beigetreten ist)
    const hh = currentHousehold();
    if (hh) {
      const fresh = await getDoc(doc(db, "households", hh.id));
      if (fresh.exists()) Object.assign(hh, fresh.data());
    }
    const [tx, rules] = await Promise.all([loadTx(month), loadRules()]);
    state.tx = tx;
    state.rules = rules;

    // Fällige Fixbeträge automatisch buchen, noch nicht fällige als "geplant" merken
    state.pending = [];
    const toBook = [];
    for (const r of rules) {
      if (!ruleActive(r, month) || tx.some((t) => t.recurringId === r.id)) continue;
      if (ruleDue(r, month)) toBook.push(r); else state.pending.push(r);
    }
    if (toBook.length) {
      await Promise.all(toBook.map((r) => bookRecurring(r, month)));
      state.tx = await loadTx(month);
      toast(toBook.length === 1 ? "1 Fixbetrag automatisch gebucht" : `${toBook.length} Fixbeträge automatisch gebucht`);
    }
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
function fillCategories(select, kind, keep) {
  select.innerHTML = CATEGORIES[kind].map((c) => `<option>${esc(c)}</option>`).join("");
  if (keep) {
    if (!CATEGORIES[kind].includes(keep)) select.insertAdjacentHTML("beforeend", `<option>${esc(keep)}</option>`);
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
$("addBtn").onclick = () => openTx();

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
      const ref = await addDoc(collection(db, "recurring"), rule);
      if (ruleDue(rule, row.month)) await bookRecurring({ ...rule, id: ref.id }, row.month);
      toast("Fixbetrag angelegt – wird jeden Monat gebucht");
    } else {
      await addDoc(collection(db, "transactions"), { ...row, userId: state.user.uid, createdAt: serverTimestamp() });
      toast("Buchung hinzugefügt");
    }
    show($("txSheet"), false);
    refresh();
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
//  Einstellungen / Haushalte
// ------------------------------------------------------------------
$("settingsBtn").onclick = () => {
  renderHouseholds();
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
  // 1. alle Buchungen des Haushalts löschen (in Paketen)
  const snap = await getDocs(query(collection(db, "transactions"), where("householdId", "==", h.id)));
  for (let i = 0; i < snap.docs.length; i += 100) {
    const b = writeBatch(db);
    snap.docs.slice(i, i + 100).forEach((d) => b.delete(d.ref));
    await b.commit();
  }
  // 2. Fixbeträge des Haushalts löschen
  const rs = await getDocs(query(collection(db, "recurring"), where("householdId", "==", h.id)));
  for (let i = 0; i < rs.docs.length; i += 100) {
    const b = writeBatch(db);
    rs.docs.slice(i, i + 100).forEach((d) => b.delete(d.ref));
    await b.commit();
  }
  // 3. Einladung und Haushalt löschen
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
