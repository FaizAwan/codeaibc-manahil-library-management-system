/* LibraFlow static demo engine.
   Data is stored in localStorage so the demo works without a server.
   The real Django backend (backend/) exposes the same JSON API via fetch. */

// ---------- Helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const todayStr = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
const uid = () => Date.now() + Math.floor(Math.random() * 1000);

// Plan and fine settings
const PLAN_PRICE_PKR = 6000;
const FINE_PER_DAY = 20;     // PKR per overdue day
const LOAN_DAYS = 14;        // default loan period

// ---------- Mini database (localStorage) ----------
const DB_KEY = "libraflow_demo_v1";
function seedDB() {
  return {
    session: null,
    tenants: [
      { id: 1, name: "City Library", email: "admin@citylib.pk", plan: "Standard", status: "active", expires: addDays(todayStr(), 25) },
      { id: 2, name: "Green Valley School Library", email: "info@gvs.pk", plan: "Standard", status: "expired", expires: addDays(todayStr(), -5) },
    ],
    users: [
      { id: 1, tenant_id: 1, name: "Sara Librarian", email: "librarian@citylib.pk", password: "demo123", role: "librarian" },
      { id: 2, tenant_id: 1, name: "Ali Member", email: "member@citylib.pk", password: "demo123", role: "member", member_id: 1 },
      { id: 3, tenant_id: 2, name: "Hina Librarian", email: "librarian@gvs.pk", password: "demo123", role: "librarian" },
      { id: 99, tenant_id: null, name: "Super Admin", email: "super@libraflow.pk", password: "admin123", role: "super_admin" },
    ],
    books: [
      { id: 1, tenant_id: 1, title: "Clean Code", author: "Robert C. Martin", isbn: "9780132350884", category: "Programming", copies: 3, available: 2 },
      { id: 2, tenant_id: 1, title: "The Alchemist", author: "Paulo Coelho", isbn: "9780062315007", category: "Fiction", copies: 2, available: 2 },
      { id: 3, tenant_id: 1, title: "Sapiens", author: "Yuval Noah Harari", isbn: "9780062316097", category: "History", copies: 2, available: 1 },
    ],
    members: [
      { id: 1, tenant_id: 1, name: "Ali Khan", email: "member@citylib.pk", phone: "0300-1234567", joined: addDays(todayStr(), -120) },
      { id: 2, tenant_id: 1, name: "Zara Ahmed", email: "zara@mail.pk", phone: "0321-7654321", joined: addDays(todayStr(), -60) },
    ],
    issues: [
      { id: 1, tenant_id: 1, book_id: 1, member_id: 1, issued: addDays(todayStr(), -20), due: addDays(todayStr(), -6), returned: null },
      { id: 2, tenant_id: 1, book_id: 3, member_id: 2, issued: addDays(todayStr(), -3), due: addDays(todayStr(), 11), returned: null },
    ],
    returns: [],
    fines: [],
    payments: [
      { id: 1, tenant_id: 2, amount: PLAN_PRICE_PKR, method: "bank_transfer", status: "pending", created: todayStr(), reference: "TRX-88231" },
    ],
    contacts: [],
    nextId: 100,
  };
}
function loadDB() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) { /* ignore */ }
  const db = seedDB();
  localStorage.setItem(DB_KEY, JSON.stringify(db));
  return db;
}
function saveDB(db) { localStorage.setItem(DB_KEY, JSON.stringify(db)); }
let DB = loadDB();
const nid = () => { DB.nextId += 1; return DB.nextId; };

// ---------- Fetch-style API (simulated JSON responses) ----------
// Every request returns a Promise of { ok, data|error } like fetch + JSON.
function api(action, payload = {}) {
  return new Promise((resolve) => {
    setTimeout(() => {
      try { resolve(handle(action, payload)); }
      catch (e) { resolve({ ok: false, error: e.message }); }
    }, 120);
  });
}
function currentUser() {
  if (!DB.session) return null;
  return DB.users.find((u) => u.id === DB.session.user_id) || null;
}
function currentTenant(user) {
  return user && user.tenant_id ? DB.tenants.find((t) => t.id === user.tenant_id) : null;
}
function subscriptionActive(tenant) {
  return tenant && tenant.status === "active" && tenant.expires >= todayStr();
}
function computeFine(due, returned) {
  const late = daysBetween(due, returned || todayStr());
  return late > 0 ? late * FINE_PER_DAY : 0;
}
function bookById(id) { return DB.books.find((b) => b.id === id); }
function memberById(id) { return DB.members.find((m) => m.id === id); }
function tenantScoped(list, tenantId) { return list.filter((r) => r.tenant_id === tenantId); }

function handle(action, p) {
  const user = currentUser();
  const tenant = currentTenant(user);

  // Public / auth actions
  if (action === "signup") {
    if (!p.library_name || !p.email || !p.password) return { ok: false, error: "All fields are required." };
    if (DB.users.some((u) => u.email === p.email)) return { ok: false, error: "Email already registered." };
    const t = { id: nid(), name: p.library_name, email: p.email, plan: "Standard", status: "pending_payment", expires: addDays(todayStr(), -1) };
    DB.tenants.push(t);
    DB.users.push({ id: nid(), tenant_id: t.id, name: p.name || p.library_name, email: p.email, password: p.password, role: "librarian" });
    saveDB(DB);
    return { ok: true, data: { message: "Account created. Please pay PKR 6,000 to activate." } };
  }
  if (action === "login") {
    const u = DB.users.find((x) => x.email === p.email && x.password === p.password);
    if (!u) return { ok: false, error: "Invalid email or password." };
    DB.session = { user_id: u.id };
    saveDB(DB);
    return { ok: true, data: { role: u.role } };
  }
  if (action === "logout") { DB.session = null; saveDB(DB); return { ok: true, data: {} }; }
  if (action === "contact") {
    if (!p.name || !p.email || !p.message) return { ok: false, error: "Please fill all fields." };
    DB.contacts.push({ id: nid(), ...p, created: todayStr() });
    saveDB(DB);
    return { ok: true, data: { message: "Thanks! We will reply soon." } };
  }
  if (action === "me") return { ok: true, data: user ? { id: user.id, name: user.name, role: user.role, tenant: tenant ? tenant.name : null, subscription_active: subscriptionActive(tenant) } : null };

  // Everything below needs a logged-in user
  if (!user) return { ok: false, error: "Please log in first." };
  if (user.role === "super_admin") return superAdminAction(action, p);

  // Block tenants with unpaid or expired subscriptions
  if (!subscriptionActive(tenant)) return { ok: false, error: "Subscription unpaid or expired. Please pay PKR 6,000 to continue." };

  const tid = user.tenant_id;
  switch (action) {
    // Dashboard
    case "dashboard": {
      const books = tenantScoped(DB.books, tid);
      const members = tenantScoped(DB.members, tid);
      const issues = tenantScoped(DB.issues, tid);
      const fines = tenantScoped(DB.fines, tid);
      const open = issues.filter((i) => !i.returned);
      const overdue = open.filter((i) => i.due < todayStr());
      return { ok: true, data: {
        totalBooks: books.reduce((s, b) => s + b.copies, 0),
        totalMembers: members.length,
        issuedNow: open.length,
        overdue: overdue.length,
        fineTotal: fines.reduce((s, f) => s + f.amount, 0),
        fineUnpaid: fines.filter((f) => !f.paid).reduce((s, f) => s + f.amount, 0),
      }};
    }
    // Books
    case "books.list": return { ok: true, data: filterList(tenantScoped(DB.books, tid), p.q, ["title", "author", "isbn", "category"]) };
    case "books.add": {
      if (!p.title || !p.author) return { ok: false, error: "Title and author are required." };
      const copies = Number(p.copies) || 1;
      const b = { id: nid(), tenant_id: tid, title: p.title, author: p.author, isbn: p.isbn || "", category: p.category || "General", copies, available: copies };
      DB.books.push(b); saveDB(DB); return { ok: true, data: b };
    }
    case "books.edit": {
      const b = DB.books.find((x) => x.id === p.id && x.tenant_id === tid);
      if (!b) return { ok: false, error: "Book not found." };
      const issuedOut = b.copies - b.available;
      const copies = Math.max(Number(p.copies) || 1, issuedOut);
      Object.assign(b, { title: p.title, author: p.author, isbn: p.isbn, category: p.category, copies, available: copies - issuedOut });
      saveDB(DB); return { ok: true, data: b };
    }
    case "books.delete": {
      const b = DB.books.find((x) => x.id === p.id && x.tenant_id === tid);
      if (!b) return { ok: false, error: "Book not found." };
      if (b.copies !== b.available) return { ok: false, error: "Cannot delete: copies are currently issued." };
      DB.books = DB.books.filter((x) => x !== b); saveDB(DB); return { ok: true, data: {} };
    }
    // Members
    case "members.list": return { ok: true, data: filterList(tenantScoped(DB.members, tid), p.q, ["name", "email", "phone"]) };
    case "members.add": {
      if (!p.name || !p.email) return { ok: false, error: "Name and email are required." };
      const m = { id: nid(), tenant_id: tid, name: p.name, email: p.email, phone: p.phone || "", joined: todayStr() };
      DB.members.push(m); saveDB(DB); return { ok: true, data: m };
    }
    case "members.edit": {
      const m = DB.members.find((x) => x.id === p.id && x.tenant_id === tid);
      if (!m) return { ok: false, error: "Member not found." };
      Object.assign(m, { name: p.name, email: p.email, phone: p.phone }); saveDB(DB); return { ok: true, data: m };
    }
    case "members.delete": {
      const open = DB.issues.some((i) => i.member_id === p.id && !i.returned);
      if (open) return { ok: false, error: "Member has books not yet returned." };
      DB.members = DB.members.filter((x) => !(x.id === p.id && x.tenant_id === tid)); saveDB(DB); return { ok: true, data: {} };
    }
    // Issues
    case "issues.list": {
      let rows = tenantScoped(DB.issues, tid).map((i) => ({
        ...i, book: bookById(i.book_id)?.title || "?", member: memberById(i.member_id)?.name || "?",
        status: i.returned ? "returned" : (i.due < todayStr() ? "overdue" : "issued"),
      }));
      return { ok: true, data: filterList(rows, p.q, ["book", "member", "status"]) };
    }
    case "issues.add": {
      const book = DB.books.find((b) => b.id === Number(p.book_id) && b.tenant_id === tid);
      const member = DB.members.find((m) => m.id === Number(p.member_id) && m.tenant_id === tid);
      if (!book || !member) return { ok: false, error: "Select a valid book and member." };
      if (book.available < 1) return { ok: false, error: "No copies available." };
      book.available -= 1;
      const rec = { id: nid(), tenant_id: tid, book_id: book.id, member_id: member.id, issued: todayStr(), due: addDays(todayStr(), Number(p.days) || LOAN_DAYS), returned: null };
      DB.issues.push(rec); saveDB(DB); return { ok: true, data: rec };
    }
    case "returns.add": {
      const iss = DB.issues.find((i) => i.id === Number(p.issue_id) && i.tenant_id === tid && !i.returned);
      if (!iss) return { ok: false, error: "Open issue not found." };
      iss.returned = todayStr();
      bookById(iss.book_id).available += 1;
      DB.returns.push({ id: nid(), tenant_id: tid, issue_id: iss.id, returned: iss.returned });
      const amount = computeFine(iss.due, iss.returned);
      if (amount > 0) DB.fines.push({ id: nid(), tenant_id: tid, issue_id: iss.id, member_id: iss.member_id, amount, paid: false, reason: "Late return" });
      saveDB(DB);
      return { ok: true, data: { fine: amount } };
    }
    case "fines.list": {
      const rows = tenantScoped(DB.fines, tid).map((f) => ({ ...f, member: memberById(f.member_id)?.name || "?" }));
      return { ok: true, data: filterList(rows, p.q, ["member", "reason"]) };
    }
    case "fines.pay": {
      const f = DB.fines.find((x) => x.id === p.id && x.tenant_id === tid);
      if (!f) return { ok: false, error: "Fine not found." };
      f.paid = true; saveDB(DB); return { ok: true, data: f };
    }
    case "fines.delete": {
      DB.fines = DB.fines.filter((x) => !(x.id === p.id && x.tenant_id === tid)); saveDB(DB); return { ok: true, data: {} };
    }
    case "report": {
      return { ok: true, data: {
        books: tenantScoped(DB.books, tid), members: tenantScoped(DB.members, tid),
        issues: tenantScoped(DB.issues, tid), fines: tenantScoped(DB.fines, tid),
      }};
    }
    // Member self-service
    case "my.issues": {
      const mid = user.member_id;
      return { ok: true, data: tenantScoped(DB.issues, tid).filter((i) => i.member_id === mid).map((i) => ({
        ...i, book: bookById(i.book_id)?.title, status: i.returned ? "returned" : (i.due < todayStr() ? "overdue" : "issued"),
      }))};
    }
    case "my.fines": {
      return { ok: true, data: tenantScoped(DB.fines, tid).filter((f) => f.member_id === user.member_id) };
    }
    case "subscription.pay": {
      const pay = { id: nid(), tenant_id: tid, amount: PLAN_PRICE_PKR, method: p.method, status: "pending", created: todayStr(), reference: p.reference || "" };
      DB.payments.push(pay); saveDB(DB); return { ok: true, data: pay };
    }
  }
  return { ok: false, error: "Unknown action: " + action };
}

function superAdminAction(action, p) {
  switch (action) {
    case "admin.tenants": return { ok: true, data: DB.tenants };
    case "admin.payments": return { ok: true, data: DB.payments.map((x) => ({ ...x, tenant: DB.tenants.find((t) => t.id === x.tenant_id)?.name })) };
    case "admin.approve": {
      const pay = DB.payments.find((x) => x.id === p.id);
      if (!pay) return { ok: false, error: "Payment not found." };
      pay.status = "approved";
      const t = DB.tenants.find((x) => x.id === pay.tenant_id);
      const base = t.expires >= todayStr() ? t.expires : todayStr();
      t.status = "active"; t.expires = addDays(base, 30);
      saveDB(DB); return { ok: true, data: t };
    }
    case "admin.toggle": {
      const t = DB.tenants.find((x) => x.id === p.id);
      if (!t) return { ok: false, error: "Tenant not found." };
      t.status = t.status === "blocked" ? "active" : "blocked";
      saveDB(DB); return { ok: true, data: t };
    }
    case "admin.plan": {
      if (!p.price) return { ok: false, error: "Enter a price." };
      return { ok: true, data: { plan: "Standard", price_pkr: Number(p.price) } };
    }
    case "admin.contacts": return { ok: true, data: DB.contacts };
  }
  return { ok: false, error: "Unknown super admin action." };
}

function filterList(list, q, fields) {
  if (!q) return list;
  const s = q.toLowerCase();
  return list.filter((r) => fields.some((f) => String(r[f] ?? "").toLowerCase().includes(s)));
}

// ---------- Shared UI helpers ----------
function toast(msg, type = "success") {
  const el = document.createElement("div");
  el.className = type === "error" ? "error" : "success";
  el.style.cssText = "position:fixed;bottom:1rem;right:1rem;background:#fff;border:1px solid #e5e7eb;padding:.7rem 1rem;border-radius:10px;box-shadow:0 4px 12px rgba(0,0,0,.1);z-index:99";
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}
function openModal(title, html, onSubmit) {
  let bg = $("#modalBg");
  if (!bg) {
    bg = document.createElement("div");
    bg.id = "modalBg"; bg.className = "modal-bg";
    bg.innerHTML = '<div class="modal"><h3 id="modalTitle"></h3><div id="modalBody"></div></div>';
    document.body.appendChild(bg);
    bg.addEventListener("click", (e) => { if (e.target === bg) closeModal(); });
  }
  $("#modalTitle").textContent = title;
  $("#modalBody").innerHTML = html;
  bg.classList.add("open");
  const form = $("#modalBody form");
  if (form) form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const ok = await onSubmit(data);
    if (ok) closeModal();
  });
  const cancel = $("#modalBody .cancel");
  if (cancel) cancel.onclick = closeModal;
}
function closeModal() { const bg = $("#modalBg"); if (bg) bg.classList.remove("open"); }
function fieldInput(name, label, value = "", type = "text", extra = "") {
  return `<div class="field"><label for="f_${name}">${label}</label><input id="f_${name}" name="${name}" type="${type}" value="${escapeHtml(value)}" ${extra}></div>`;
}
function badge(status) {
  const map = { issued: "badge-ok", returned: "badge-ok", overdue: "badge-bad", paid: "badge-ok", approved: "badge-ok", active: "badge-ok", pending: "badge-warn", pending_payment: "badge-warn", expired: "badge-bad", blocked: "badge-bad" };
  return `<span class="badge ${map[status] || "badge-warn"}">${escapeHtml(status)}</span>`;
}

// ---------- Mobile nav toggle (public site) ----------
document.addEventListener("click", (e) => {
  if (e.target.id === "navToggle") $("#mainNav")?.classList.toggle("open");
});

// Expose helpers for page scripts in pages/*.html
window.LF = { api, $, $$, escapeHtml, toast, openModal, closeModal, fieldInput, badge, todayStr, addDays, computeFine, FINE_PER_DAY, LOAN_DAYS, PLAN_PRICE_PKR, DB: () => DB, reload: () => { DB = loadDB(); } };