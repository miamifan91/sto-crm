"use strict";
/* Спільне для CRM (app.js) і постачання (supply.js): запити, вікна, поля, друк */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const money = (v) => (v || 0).toLocaleString("uk-UA", {maximumFractionDigits: 2}) + " ₴";
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = () => iso(new Date());
const dm = (s) => s ? `${s.slice(8, 10)}.${s.slice(5, 7)}` : "";
const dmy = (s) => s ? `${dm(s)}.${s.slice(0, 4)}` : "";
const val = (v) => v == null ? "" : String(v).replace(".", ",");
const plural = (n, a, b, c) => n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? b : c;
const cars = (n) => `${n} ${plural(n, "машина", "машини", "машин")}`;
// та сама нормалізація, що norm() у server.py: «АА1234ВВ» знаходиться кирилицею і латиницею
const LOOK = Object.fromEntries([..."авекмнорстухі"].map((c, i) => [c, "abekmhopctyxi"[i]]));
const norm = (s) => String(s).toLowerCase().replace(/[ \-()+.]/g, "").replace(/[а-яіїєґ]/g, (c) => LOOK[c] || c);

let S = null;                                 // останній стан із сервера

const dlg = $("#dlg"), body = $("#dlgBody"), cfm = $("#cfm");
const PAY = {none: "Не оплачено", part: "Передоплата", full: "Оплачено"};

async function api(path, method = "GET", data) {
  let r;
  try {
    r = await fetch("/api/" + path, {method, headers: method === "GET" ? {} : {"Content-Type": "application/json"},
      body: method === "GET" ? undefined : JSON.stringify(data || {})});
  } catch (e) { $("#offline").hidden = false; throw new Error("Немає зв'язку з CRM. Дані не збережено."); }
  $("#offline").hidden = true;
  const j = await r.json();
  if (r.status >= 500) noteError(`${method} ${path.split("?")[0]}: ${j.error}`);
  if (!r.ok) throw new Error(j.error || "Помилка");
  return j;
}
const attempt = async (fn) => { try { return await fn(); } catch (e) { await ask({title: "Не вдалося", text: e.message, ok: "Зрозуміло", only: true}); } };

/* CRM і постачання - дві окремі вкладки. Якщо потрібна вже відкрита, переходимо в неї
   без перезавантаження, щоб не пропало незбережене. */
function tabLink(a, name) {
  a.addEventListener("click", async (e) => {
    if (e.ctrlKey || e.shiftKey || e.metaKey) return;
    // в окремому вікні CRM (без вкладок) постачання теж відкривається вікном
    const app = !matchMedia("(display-mode: browser)").matches;
    if (app) {                                 // вікно могли відкрити ярликом: сторінка його не бачить, а сервер знайде
      e.preventDefault();
      const r = await api("focus", "POST", {page: new URL(a.href).pathname}).catch(() => null);
      if (r?.ok) return;
    }
    const w = window.open("", name, app ? `popup,width=${Math.min(screen.availWidth - 80, 1500)},height=${screen.availHeight - 100}` : "");
    if (!w && app) { location.href = a.href; return; }
    if (!w) return;                            // браузер заблокував вкладку: спрацює звичайне посилання
    e.preventDefault();
    let blank = true;
    try { blank = w.location.pathname !== new URL(a.href).pathname; } catch (err) { /* там чужа сторінка */ }
    if (blank) w.location = a.href;
    w.focus();
  });
}

/* ---------- вікна ---------- */
let guard = null;
function show(html, wide) {
  guard = null;
  body.innerHTML = html;
  dlg.classList.toggle("wide", !!wide);
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}
const mayLeave = async () => !guard?.() || await ask({title: "Закрити без збереження?", text: "Незбережені зміни буде втрачено.", ok: "Закрити", cancel: "Повернутися", danger: true});
async function closeDlg() { if (await mayLeave()) dlg.close(); }
let downOut = false;
dlg.addEventListener("pointerdown", (e) => { downOut = e.target === dlg; });
dlg.addEventListener("click", async (e) => {
  if (e.target.closest("[data-back]")) { const b = goBack; if (await mayLeave()) b?.(); return; }
  if ((e.target === dlg && downOut) || e.target.closest("[data-close]")) closeDlg();
});
dlg.addEventListener("cancel", (e) => { e.preventDefault(); closeDlg(); });

function ask({title, text, ok, cancel = "Скасувати", danger, only}) {
  return new Promise((res) => {
    cfm.innerHTML = `<div class="dlg"><h3 class="cfm-h">${esc(title)}</h3><div class="sub">${esc(text)}</div><div class="foot"><span></span><div>
      ${only ? "" : `<button class="btn" data-a="0">${esc(cancel)}</button>`}<button class="btn ${danger ? "danger" : "primary"}" data-a="1">${esc(ok)}</button></div></div></div>`;
    const done = (v) => { cfm.close(); res(v); };
    cfm.onclick = (e) => { const b = e.target.closest("[data-a]"); if (b) done(b.dataset.a === "1"); };
    cfm.oncancel = (e) => { e.preventDefault(); done(false); };
    if (!cfm.open) cfm.showModal();
  });
}
const fnum = (v) => +String(v ?? "").replace(/[\s\u00a0]/g, "").replace(",", ".") || 0;
/* back - функція, що відкриє попередню сторінку: з'являється кнопка «Назад» */
let goBack = null;
const head = (title, sub = "", back = null) => { goBack = back; return `<div class="dhead">${back ? `<button type="button" class="x" data-back aria-label="Назад" title="Назад">←</button>` : ""}<div class="dh-t"><h2>${title}</h2><div class="sub">${sub}</div></div><button type="button" class="x" data-close aria-label="Закрити">×</button></div>`; };

const field = (k, label, v, extra = "", cls = "") => `<label class="f ${cls}">${label}<input name="${k}" value="${esc(v)}" autocomplete="off" ${extra}></label>`;

const vinHint = (v) => { const n = v.trim().length; $("#vinHint").textContent = n && n !== 17 ? `(${n} з 17 символів)` : ""; };

/* Порожні заголовок і низ таблиці повторюються на кожній сторінці і замінюють поля аркуша.
   Самі поля нульові: лише так браузер не друкує згори дату, а знизу адресу сторінки. */
function printPage(html) {
  $("#print").innerHTML = `<table class="sheet"><thead><tr><td></td></tr></thead><tfoot><tr><td></td></tr></tfoot><tbody><tr><td>${html}</td></tr></tbody></table>`;
  window.print();
}

const ERRORS = [];
const noteError = (m) => { ERRORS.push(`${new Date().toLocaleTimeString("uk-UA")} ${String(m).slice(0, 300)}`); if (ERRORS.length > 3) ERRORS.shift(); };
window.addEventListener("error", (e) => noteError(`${e.message} (${(e.filename || "").split("/").pop()}:${e.lineno})`));
window.addEventListener("unhandledrejection", (e) => noteError(e.reason?.message || e.reason));
