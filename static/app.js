"use strict";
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

const PAGE = 20;                              // карток у колонці, доки не натиснуть «Показати наступні»
let S = null, limits = {}, seq = 0;
const limitOf = (key) => limits[key] || PAGE;
const dlg = $("#dlg"), body = $("#dlgBody"), cfm = $("#cfm");
const PAY = {none: "Не оплачено", part: "Передоплата", full: "Оплачено"};
const statusName = (k) => k === "trash" ? "Кошик" : (S.statuses.find((s) => s[0] === k) || [])[1] || "";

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

async function load() {
  const n = ++seq;
  const r = await api("state?" + new URLSearchParams({q: $("#q").value, limit: limitOf("archive")}));
  if (n !== seq || drag?.active) return;
  // CRM оновили з іншого вікна: підхопити нову сторінку, якщо нічого не заповнюють
  if (S && S.version !== r.version && !dlg.open && !cfm.open) return location.reload();
  S = r;
  render();
}

/* ---------- дошка ---------- */
function card(o) {
  const w = o.data.works, p = o.data.parts, got = p.filter((x) => x.got).length;
  const active = !["closed", "archive"].includes(o.status);
  const late = active && o.promised && o.promised < today();
  const date = active ? (o.promised ? `<span class="${late ? "late" : ""}">${late ? "Прострочено з" : "Віддати"} ${dm(o.promised)}</span>` : "") : `<span>Закрито ${dm(o.closed_at)}</span>`;
  const works = w.length ? `<ul>${w.slice(0, 4).map((x) => `<li>${esc(x.name)}</li>`).join("")}${w.length > 4 ? `<li>ще ${w.length - 4}</li>` : ""}</ul>`
    : `<ul class="none"><li>${esc(o.complaint) || "Роботи ще не додано"}</li></ul>`;
  return `<div class="card movable ${late ? "old" : ""}" data-id="${o.id}" role="button" tabindex="0">
    <div class="no"><span>№ ${o.id} від ${dm(o.date_in)}</span>${date}</div>
    <span class="t">${esc(o.car)}</span>
    ${o.plate ? `<span class="plate">${esc(o.plate)}</span>` : ""}
    ${o.vin ? `<span class="vin">VIN ${esc(o.vin)}</span>` : ""}
    ${blackHits(o.phone, o.vin).some((b) => b.exact) ? `<span class="btag">Чорний список</span>` : ""}
    <span class="person">${esc(o.client) || "Клієнта не вказано"}${o.phone ? `<br>${esc(o.phone)}` : ""}</span>
    ${works}
    <div class="meta"><span>${o.master ? "Майстер: " + esc(o.master) : "Майстра не призначено"}</span>
      ${p.length ? `<span class="${got < p.length ? "wait" : ""}">Запчастини ${got}/${p.length}</span>` : ""}</div>
    <div class="meta"><span class="pay ${o.pay}">${PAY[o.pay]}${o.pay === "part" ? " " + money(o.prepaid) : ""}</span><span class="sum">${money(o.calc.total)}</span></div>
    ${o.pay !== "full" && ["ready", "closed", "archive"].includes(o.status) ? `<button type="button" class="fin" data-paid>Позначити оплаченим</button>` : ""}
  </div>`;
}

function render() {
  $("#sto").textContent = S.settings.name || "СТО";
  $("#demo").hidden = !S.demo;
  $("#ver").textContent = "Версія " + S.version;
  $("#today").textContent = new Date().toLocaleDateString("uk-UA", {weekday: "long", day: "numeric", month: "long"});
  $("#btnDebts").textContent = S.debt ? `Борги: ${money(S.debt)}` : "Борги";
  const wait = waiting().reduce((n, o) => n + missing(o).length, S.sales_wait);
  $("#btnParts").textContent = wait ? `Запчастини: ${wait}` : "Запчастини";
  const q = $("#q").value.split(/\s+/).map(norm);
  const board = $("#board"), left = board.scrollLeft;
  board.innerHTML = S.statuses.map(([key, label]) => {
    const all = key === "archive" ? S.archive : S.orders.filter((o) => o.status === key);
    const list = key === "archive" ? all : all.filter((o) => q.every((w) => o.search.includes(w)));
    if (key === "closed") list.sort((a, b) => b.closed_at.localeCompare(a.closed_at) || b.id - a.id);
    const n = key === "archive" ? S.archive_count : list.length, shown = list.slice(0, limitOf(key)), next = Math.min(PAGE, n - shown.length);
    let info = "";
    if (key.startsWith("post")) info = all.length ? (all.length > 1 ? `<span class="busy">На посту більше однієї машини</span>` : "") : "Пост вільний";
    if (key === "closed" && all.length) info = `<button class="fin" data-archive>Перенести все в архів</button>`;
    return `<section class="col ${key}" data-status="${key}"><div class="colhead"><div class="band"><span>${label}</span><span>${n}</span></div></div>
      ${info ? `<div class="colsum">${info}</div>` : ""}${shown.map(card).join("")}
      ${next > 0 ? `<button class="btn more-cards" data-more="${key}">Показати наступні ${next} ${plural(next, "позицію", "позиції", "позицій")}</button>` : ""}</section>`;
  }).join("");
  board.scrollLeft = left;
}
/* Повернення закритого наряду в роботу стирає дату закриття, тому завжди з підтвердженням */
const isDone = (status) => ["closed", "archive"].includes(status);
const mayReopen = async (id, from, to) => !isDone(from) || isDone(to) || await ask({title: `Повернути наряд № ${id} в роботу?`,
  text: `Наряд уже закрито. Якщо перенести його в «${statusName(to)}», дата закриття зітреться і він зникне зі звіту за той період. Після повторного закриття потрапить у звіт з новою датою.`, ok: "Повернути в роботу"});
/* Машини, які ще на СТО і чекають хоч на одну запчастину */
const missing = (o) => o.data.parts.filter((p) => !p.got);
const waiting = () => S.orders.filter((o) => o.status !== "closed" && missing(o).length);
const byId = (id) => S.orders.concat(S.archive).find((o) => o.id === +id);

/* Перетягування. Миша: затиснути й тягнути. Телефон: потримати палець 0,3 с, потім тягнути. */
let drag = null, muteClick = false;
const colAt = (x, y) => document.elementFromPoint(x, y)?.closest(".col");
function dragStart() {
  const r = drag.card.getBoundingClientRect();
  drag.dx = drag.x0 - r.left; drag.dy = drag.y0 - r.top;
  drag.ghost = drag.card.cloneNode(true);
  drag.ghost.classList.add("ghost");
  drag.ghost.style.width = r.width + "px";
  document.body.append(drag.ghost);
  drag.card.classList.add("dragging");
  document.body.classList.add("is-dragging");
  drag.active = true;
  drag.scroll = setInterval(() => {          // біля краю дошка прокручується сама
    const b = $("#board"), r = b.getBoundingClientRect();
    if (drag.x < r.left + 60) b.scrollLeft -= 14; else if (drag.x > r.right - 60) b.scrollLeft += 14;
  }, 16);
}
function dragMove(x, y) {
  drag.x = x; drag.y = y;
  drag.ghost.style.transform = `translate(${x - drag.dx}px, ${y - drag.dy}px) rotate(2deg)`;
  const col = colAt(x, y);
  $$(".col").forEach((c) => c.classList.toggle("drop", c === col && c.dataset.status !== drag.status));
}
function dragEnd() {
  if (!drag) return;
  clearTimeout(drag.timer); clearInterval(drag.scroll);
  drag.ghost?.remove();
  drag.card.classList.remove("dragging");
  document.body.classList.remove("is-dragging");
  $$(".col.drop").forEach((c) => c.classList.remove("drop"));
  drag = null;
}
document.addEventListener("pointerdown", (e) => {
  const c = e.target.closest(".card");
  if (!c || e.button !== 0 || drag || e.target.closest("button")) return;
  const touch = e.pointerType === "touch";
  drag = {card: c, id: c.dataset.id, status: c.closest(".col").dataset.status, pid: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, touch};
  if (touch) drag.timer = setTimeout(() => { if (drag && !drag.active) { dragStart(); dragMove(drag.x0, drag.y0); } }, 300);
});
document.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.pid) return;
  if (!drag.active) {
    const d = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0);
    if (drag.touch) { if (d > 8) dragEnd(); return; }
    if (d < 5) return;
    dragStart();
  }
  dragMove(e.clientX, e.clientY);
});
document.addEventListener("touchmove", (e) => { if (drag?.active) e.preventDefault(); }, {passive: false});
document.addEventListener("pointerup", (e) => {
  if (!drag || e.pointerId !== drag.pid) return;
  if (!drag.active) return dragEnd();
  const col = colAt(e.clientX, e.clientY), {id, status} = drag;
  dragEnd();
  muteClick = true; setTimeout(() => (muteClick = false), 0);
  const to = col?.dataset.status;
  if (to && to !== status) attempt(async () => {
    if (!await mayReopen(id, status, to)) return;
    await api(`orders/${id}/move`, "POST", {status: to}); await load();
  });
});
document.addEventListener("pointercancel", dragEnd);
document.addEventListener("click", (e) => { if (muteClick) { e.stopPropagation(); e.preventDefault(); } }, true);

$("#board").addEventListener("click", async (e) => {
  const more = e.target.closest("[data-more]")?.dataset.more;
  if (more) { limits[more] = limitOf(more) + PAGE; return more === "archive" ? attempt(load) : render(); }
  if (e.target.closest("[data-archive]")) {
    if (await ask({title: "Перенести закриті в архів?", text: "Звіт і зарплата за період не зміняться: вони рахуються за датою закриття.", ok: "Перенести"}))
      attempt(async () => { await api("archive_closed", "POST"); await load(); });
    return;
  }
  const c = e.target.closest(".card");
  if (!c) return;
  if (e.target.closest("[data-paid]")) return attempt(async () => { await api(`orders/${c.dataset.id}/paid`, "POST"); await load(); });
  openOrder(byId(c.dataset.id));
});
$("#board").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches(".card")) openOrder(byId(e.target.dataset.id)); });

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

/* ---------- замовлення-наряд ---------- */
const field = (k, label, v, extra = "", cls = "") => `<label class="f ${cls}">${label}<input name="${k}" value="${esc(v)}" autocomplete="off" ${extra}></label>`;
const AUTO = {works_sum: "Роботи, ₴", parts_sum: "Запчастини, ₴", total: "До сплати клієнтом, ₴", master_pay: "Зарплата майстра, ₴"};

/* Рядки робіт і запчастин: спільні для наряду і замовлення запчастин */
const lineInput = (l, i, k, v, cls = "n", mode = "decimal") => `<td class="${cls === "n" ? "" : cls}"><input class="${cls === "n" ? "n" : ""}" data-l="${l}" data-i="${i}" data-k="${k}" value="${esc(mode === "decimal" ? val(v) : v)}" inputmode="${mode}" autocomplete="off" aria-label="${{name: "Назва", art: "Артикул", qty: "Кількість", price: l === "parts" ? "Вартість" : "Ціна"}[k]}"></td>`;
const lineRows = (l, list) => list.map((x, i) => `<tr>${l === "parts" ? `<td><input type="checkbox" data-l="parts" data-i="${i}" data-k="got" ${x.got ? "checked" : ""} aria-label="Запчастину отримано"></td>` : ""}
      ${lineInput(l, i, "name", x.name, "name", "text")}${l === "parts" ? lineInput(l, i, "art", x.art, "", "text") : ""}${lineInput(l, i, "qty", x.qty ?? 1)}${lineInput(l, i, "price", x.price)}<td class="s" data-s="${l}${i}"></td>
      <td><button type="button" class="rm" data-rm="${l}" data-i="${i}" aria-label="Прибрати рядок">×</button></td></tr>`).join("");
const lineSums = (l, list) => list.forEach((x, i) => {
  $(`[data-s="${l}${i}"]`).textContent = money((x.qty === undefined || x.qty === "" ? 1 : fnum(x.qty)) * fnum(x.price));
});
const partsTable = (id) => `<div class="tbl"><table class="lines p"><thead><tr><th title="Отримано">Є</th><th class="name">Назва</th><th>Артикул</th><th class="n">Кількість</th><th class="n">Вартість, ₴</th><th class="n">Сума</th><th></th></tr></thead><tbody id="${id}"></tbody></table></div>`;
const vinHint = (v) => { const n = v.trim().length; $("#vinHint").textContent = n && n !== 17 ? `(${n} з 17 символів)` : ""; };

/* back - куди повернутися після збереження, якщо наряд відкрили не з дошки; showExtra - одразу розгорнути візити */
function openOrder(o, back, showExtra) {
  const isNew = !o;
  o = o || {status: "yard", date_in: today(), pay: "none", data: {works: [], parts: [], over: {}, percent: null}};
  const works = o.data.works.map((x) => ({...x})), parts = o.data.parts.map((x) => ({...x})), over = {...o.data.over};
  if (!works.length) works.push({});
  if (!parts.length) parts.push({});
  const masters = S.settings.masters.map((m) => m.name);
  if (o.master && !masters.includes(o.master)) masters.push(o.master);
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${v === (cur || "") ? "selected" : ""}>${esc(label)}</option>`;

  show(`<form class="dlg" id="form" novalidate>
    ${head(isNew ? "Нове замовлення-наряд" : `Замовлення-наряд № ${o.id}`, isNew ? "Почніть вводити держномер, VIN або клієнта: якщо машина вже була, дані підставляться" : "", back)}
    <div id="blackBox"></div>
    <div class="grid4">
      ${carFields(o)}
      ${field("plate", "Держномер", o.plate, "data-car")}
      ${field("year", "Рік випуску", o.year, 'inputmode="numeric"')}
      ${field("vin", `<span>VIN <span id="vinHint"></span></span>`, o.vin, 'data-car maxlength="20"', "span2")}
      ${field("mileage", "Пробіг, км", o.mileage, 'inputmode="numeric"')}
      <label class="f">Статус<select name="status">${S.statuses.map(([k, l]) => opt(k, l, o.status)).join("")}</select></label>
      ${field("client", "Клієнт", o.client, "data-car", "span2")}
      ${field("phone", "Телефон", o.phone, 'data-car inputmode="tel"')}
      <label class="f">Майстер<select name="master">${opt("", "Не призначено", o.master)}${masters.map((m) => opt(m, m, o.master)).join("")}</select></label>
      ${field("date_in", "Дата надходження", o.date_in, 'type="date"')}
      ${field("promised", "Обіцяли віддати", o.promised, 'type="date"')}
      <label class="f span2">Що турбує клієнта<textarea name="complaint">${esc(o.complaint)}</textarea></label>
    </div>
    <div class="sechead"><h3 class="sec">Роботи</h3><button type="button" class="btn" data-add="works">+ Додати роботу</button></div>
    <div class="tbl"><table class="lines"><thead><tr><th class="name">Назва</th><th class="n">Кількість</th><th class="n">Ціна, ₴</th><th class="n">Сума</th><th></th></tr></thead><tbody id="works"></tbody></table></div>
    <div class="sechead"><h3 class="sec">Запчастини</h3><button type="button" class="btn" data-add="parts">+ Додати запчастину</button></div>
    ${partsTable("parts")}
    <div class="totals dlg">
      <div class="grid4">
        ${Object.entries(AUTO).map(([k, l]) => `<div class="f"><span class="auto-h"><label for="a_${k}">${l}</label><button type="button" data-reset="${k}" hidden>за розрахунком</button></span><input id="a_${k}" data-auto="${k}" inputmode="decimal" autocomplete="off" class="${k === "total" ? "big" : ""}"></div>`).join("")}
        ${field("discount", "Знижка, ₴", o.data.discount ? val(o.data.discount) : "", 'inputmode="decimal"')}
        ${field("percent", "Частка майстра від робіт, %", val(o.data.percent), 'inputmode="decimal"')}
        <label class="f">Оплата<select name="pay">${Object.entries(PAY).map(([k, l]) => opt(k, l, o.pay)).join("")}</select></label>
        ${field("prepaid", "Сума передоплати, ₴", o.prepaid ? val(o.prepaid) : "", 'inputmode="decimal"')}
      </div>
      <div class="profit" id="profit"></div>
    </div>
    <label class="f">Рекомендації клієнту (друкуються в наряді)<textarea name="notes">${esc(o.notes)}</textarea></label>
    ${isNew ? "" : `<details id="extra"><summary>Інші візити цієї машини та рух замовлення</summary><div id="extraBody" class="sub">Завантаження…</div></details>`}
    <div class="err" id="err" role="alert"></div>
    <div class="foot"><div>${isNew ? "" : `<button type="button" class="btn ghost" id="del">Видалити</button>`}</div>
      <div><button type="button" class="btn" id="prn">Зберегти і надрукувати</button><button class="btn primary">Зберегти</button></div></div>
  </form>`, true);

  const form = $("#form"), el = form.elements, lists = {works, parts};
  const rows = (l) => { $("#" + l).innerHTML = lineRows(l, lists[l]); };
  function collect() {
    const d = {};
    for (const k of ["brand", "model", "year", "plate", "vin", "mileage", "client", "phone", "master", "date_in", "promised", "complaint", "notes", "status", "pay", "prepaid"]) d[k] = el[k].value;
    return {...d, rev: o.rev, data: {works, parts, over, percent: el.percent.value, discount: el.discount.value}};
  }
  let calcSeq = 0;
  async function recalc() {
    for (const l of ["works", "parts"]) lineSums(l, lists[l]);
    el.prepaid.closest(".f").hidden = el.pay.value !== "part";
    vinHint(el.vin.value);
    $("#blackBox").innerHTML = blackBox(blackHits(el.phone.value, el.vin.value));
    const s = ++calcSeq;
    try {
      const c = await api("calc", "POST", collect().data);
      if (s !== calcSeq || !form.isConnected) return;
      $("#err").textContent = "";
      for (const k in AUTO) {
        const f = $(`[data-auto="${k}"]`), manual = k in over;
        if (document.activeElement !== f || !manual) f.value = val(c[k]);
        f.classList.toggle("manual", manual);
        const b = $(`[data-reset="${k}"]`);
        b.hidden = !manual;
        b.title = "Повернути " + money(c.auto[k]);
      }
      const paid = el.pay.value === "full" ? c.total : el.pay.value === "part" ? fnum(el.prepaid.value) : 0;
      $("#profit").innerHTML = `<span>Залишок до оплати: <b>${money(Math.max(c.total - paid, 0))}</b></span><span>Заробіток СТО з робіт: <b class="${c.earn < 0 ? "neg" : ""}">${money(c.earn)}</b></span>`;
    } catch (e) { if (s === calcSeq && form.isConnected) $("#err").textContent = e.message; }
  }
  const pctOf = (name) => S.settings.masters.find((m) => m.name === name)?.percent ?? 50;
  if (isNew) el.percent.value = 50;
  rows("works"); rows("parts"); recalc();
  const start = JSON.stringify(collect());
  guard = () => JSON.stringify(collect()) !== start;

  function addRow(l) {
    lists[l].push({}); rows(l); recalc();
    $(`[data-l="${l}"][data-i="${lists[l].length - 1}"][data-k="name"]`).focus();
  }
  carCombos(form);
  knownCars(form, isNew, (c) => { el.mileage.placeholder = c.mileage ? `минулого разу ${c.mileage}` : ""; recalc(); el.mileage.focus(); });
  form.addEventListener("input", (e) => {
    const t = e.target, d = t.dataset;
    if (d.l) lists[d.l][d.i][d.k] = t.type === "checkbox" ? t.checked : t.value;
    if (d.auto) { if (t.value.trim()) over[d.auto] = t.value; else delete over[d.auto]; }
    if (t.name === "master" && t.value) el.percent.value = val(pctOf(t.value));
    recalc();
  });
  form.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.add) addRow(b.dataset.add);
    if (b.dataset.rm) { const l = b.dataset.rm; lists[l].splice(b.dataset.i, 1); if (!lists[l].length) lists[l].push({}); rows(l); recalc(); }
    if (b.dataset.reset) { delete over[b.dataset.reset]; recalc(); }
  });
  form.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.key !== "Enter" || e.target.matches("textarea,button")) return;
    e.preventDefault();                       // Enter у списку додає рядок, а не зберігає наряд
    if (e.target.dataset.l) addRow(e.target.dataset.l);
  });
  let saving = false;
  const finish = async () => { guard = null; if (!back) dlg.close(); await load(); if (back) await back(); };
  async function save(print) {
    if (saving) return;
    saving = true;
    try {
      if (!isNew && !await mayReopen(o.id, o.status, el.status.value)) { saving = false; return; }
      const r = isNew ? await api("orders", "POST", collect()) : await api("orders/" + o.id, "PUT", collect());
      await finish();
      if (print) printOrder(r);
    } catch (e) { if (form.isConnected) { $("#err").textContent = e.message; $("#err").scrollIntoView({block: "center"}); } }
    saving = false;
  }
  form.addEventListener("submit", (e) => { e.preventDefault(); save(false); });
  $("#prn").onclick = () => save(true);
  if (isNew) return;
  $("#del").onclick = async () => {
    if (await ask({title: "Видалити замовлення?", text: "Воно потрапить у кошик, звідти його можна повернути.", ok: "Видалити", danger: true}))
      attempt(async () => { await api("orders/" + o.id, "DELETE"); await finish(); });
  };
  $("#extra").addEventListener("toggle", async () => {
    if (!$("#extra").open) return;
    const r = await attempt(() => api(`orders/${o.id}/extra`));
    if (!r || !form.isConnected) return;
    $("#extraBody").innerHTML = (r.visits.length ? r.visits.map((v, i) => `<button type="button" class="vis" data-v="${i}"><b>${dmy(v.date_in)}</b>, <span class="vis-n">наряд № ${v.id}</span>${v.mileage ? `, ${esc(v.mileage)} км` : ""}, ${money(v.calc.total)}<br>${esc(v.data.works.concat(v.data.parts).map((x) => x.name).join("; "))}</button>`).join("") : `<div class="vis">Інших візитів цієї машини немає.</div>`)
      + r.history.map((h) => `<div>${dm(h.at)} ${h.at.slice(11, 16)}: ${statusName(h.status_to)}</div>`).join("");
    // старий наряд відкривається тут же, «Назад» повертає до цього наряду зі свіжими даними
    $$("[data-v]", form).forEach((b) => (b.onclick = async () => {
      if (await mayLeave()) openOrder(r.visits[b.dataset.v], async () => {
        const cur = await attempt(() => api("orders/" + o.id));
        if (cur) openOrder(cur, back, true); else dlg.close();
      });
    }));
    if (showExtra) $("#extra").scrollIntoView({block: "center"});
    showExtra = false;
  });
  if (showExtra) $("#extra").open = true;
}

/* ---------- друк: лише те, що має бачити клієнт ---------- */
/* Порожні заголовок і низ таблиці повторюються на кожній сторінці і замінюють поля аркуша.
   Самі поля нульові: лише так браузер не друкує згори дату, а знизу адресу сторінки. */
function printPage(html) {
  $("#print").innerHTML = `<table class="sheet"><thead><tr><td></td></tr></thead><tfoot><tr><td></td></tr></tfoot><tbody><tr><td>${html}</td></tr></tbody></table>`;
  window.print();
}
function printOrder(o) {
  const st = S.settings, c = o.calc, table = (title, list) => list.length ? `<h2>${title}</h2><table><thead><tr><th>№</th><th>Назва</th><th class="r">К-сть</th><th class="r">Ціна</th><th class="r">Сума</th></tr></thead><tbody>
    ${list.map((x, i) => `<tr><td>${i + 1}</td><td>${esc([x.name, x.art].filter(Boolean).join(", "))}</td><td class="r">${val(x.qty)}</td><td class="r">${money(x.price)}</td><td class="r">${money(x.qty * (x.price || 0))}</td></tr>`).join("")}</tbody></table>` : "";
  const paid = o.pay === "full" ? c.total : o.pay === "part" ? o.prepaid : 0, diff = c.works_sum + c.parts_sum - c.total;
  const row = (l, v) => v ? `<div><b>${l}:</b> ${esc(v)}</div>` : "";
  const sale = o.kind === "sale";
  printPage(`<b>${esc(st.name)}</b><div>${esc([st.address, st.phone].filter(Boolean).join(", "))}</div>
    <h1>${sale ? "Замовлення запчастин № З-" : "Замовлення-наряд № "}${o.id} від ${dmy(o.date_in)}</h1>
    <div class="two">${row("Автомобіль", [o.car, o.year].filter(Boolean).join(", "))}${row("Клієнт", o.client)}${row("Держномер", o.plate)}${row("Телефон", o.phone)}${row("VIN", o.vin)}${row("Майстер", o.master)}${row("Пробіг, км", o.mileage)}${row("Дата видачі", dmy(o.promised))}</div>
    ${o.complaint ? `<h2>Причина звернення</h2>${esc(o.complaint)}` : ""}
    ${table("Роботи", o.data.works || [])}${table("Запчастини", o.data.parts)}
    <div class="tot">${sale ? "" : `<div><span>Роботи</span><span>${money(c.works_sum)}</span></div>`}<div><span>Запчастини</span><span>${money(c.parts_sum)}</span></div>
      ${diff > 0.004 ? `<div><span>Знижка</span><span>${money(diff)}</span></div>` : ""}
      <div class="g"><span>Разом</span><span>${money(c.total)}</span></div>
      ${paid ? `<div><span>Сплачено</span><span>${money(paid)}</span></div><div><span>Залишок</span><span>${money(Math.max(c.total - paid, 0))}</span></div>` : ""}</div>
    ${o.notes ? `<h2>${sale ? "Примітки" : "Рекомендації"}</h2>${esc(o.notes)}` : ""}
    <div class="sign"><div>Виконавець</div><div>Замовник</div></div>`);
}

/* Звіт для власника: тут є зарплата і заробіток, клієнту його не дають */
function printReport(r) {
  const s = r.sum, cols = ["works_sum", "parts_sum", "discount", "total", "master_pay", "earn"];
  const cells = (c) => cols.map((k) => `<td class="r">${money(c[k])}</td>`).join("");
  printPage(`<b>${esc(S.settings.name)}</b>
    <h1>Звіт і зарплата за ${r.from === r.to ? dmy(r.from) : `${dmy(r.from)} - ${dmy(r.to)}`}</h1>
    <h2>Зарплата майстрів</h2><table><thead><tr><th>Майстер</th><th class="r">Машин</th><th class="r">Робіт на суму</th><th class="r">До виплати</th><th class="sig">Підпис</th></tr></thead><tbody>
    ${r.masters.map((m) => `<tr><td>${esc(m.name) || "Не призначено"}</td><td class="r">${m.count}</td><td class="r">${money(m.works_sum)}</td><td class="r"><b>${money(m.master_pay)}</b></td><td></td></tr>`).join("")}
    <tr class="sumrow"><td>Разом</td><td class="r">${r.orders.length}</td><td class="r">${money(s.works_sum)}</td><td class="r">${money(s.master_pay)}</td><td></td></tr></tbody></table>
    <h2>Закриті замовлення-наряди</h2><table class="rep-t"><thead><tr><th>№</th><th>Закрито</th><th>Авто</th><th>Майстер</th><th class="r">Роботи</th><th class="r">Запчас&shy;тини</th><th class="r">Знижка</th><th class="r">Разом</th><th class="r">Майстру</th><th class="r">СТО з робіт</th></tr></thead><tbody>
    ${r.orders.map((o) => `<tr><td>${o.id}</td><td>${dm(o.closed_at)}</td><td>${esc(o.car)} ${esc(o.plate)}</td><td>${esc(o.master)}</td>${cells(o.calc)}</tr>`).join("")}
    <tr class="sumrow"><td colspan="4">Разом</td>${cells(s)}</tr></tbody></table>
    ${r.sales.length ? `<h2>Запчастини без ремонту</h2><table class="rep-t"><thead><tr><th>№</th><th>Видано</th><th>Клієнт</th><th>Авто</th><th class="r">Сума</th></tr></thead><tbody>
    ${r.sales.map((o) => `<tr><td>З-${o.id}</td><td>${dm(o.given_at)}</td><td>${esc(o.client || o.phone)}</td><td>${esc(o.car)} ${esc(o.plate)}</td><td class="r">${money(o.calc.total)}</td></tr>`).join("")}
    <tr class="sumrow"><td colspan="4">Разом</td><td class="r">${money(r.sales_sum)}</td></tr></tbody></table>` : ""}
    <div class="tot">${reportTotals(r).map(([l, v]) => `<div><span>${l}</span><span>${money(v)}</span></div>`).join("")}
      <div class="g"><span>Заробіток СТО з робіт</span><span>${money(s.earn)}</span></div></div>`);
}
const reportTotals = (r) => [["Роботи", r.sum.works_sum], ["Знижки", r.sum.discount], ["Зарплата майстрів", r.sum.master_pay], ["Запчастини в ремонтах", r.sum.parts_sum], ["Запчастини без ремонту", r.sales_sum], ["Разом від клієнтів", r.sum.total + r.sales_sum]].filter(([l, v]) => v || !["Знижки", "Запчастини без ремонту"].includes(l));

/* ---------- звіт, борги, кошик, налаштування ---------- */
const skipCell = (o) => `<td class="rx"><button type="button" class="rm" data-skip="${pathOf(o)}" aria-label="Прибрати № ${numOf(o)} з розрахунку" title="Прибрати з розрахунку">×</button></td>`;
const skippedList = (r) => r.skipped.length ? `<details class="skipped" id="skipped"><summary>Виключено з розрахунку: ${r.skipped.length}</summary>
  <div class="sub">Ці позиції не входять у суми і зарплату. Самі замовлення не змінилися.</div>
  ${r.skipped.map((o) => line(o, `<b>${money(o.calc.total)}</b><button class="btn" data-unskip="${pathOf(o)}">Повернути</button>`, [o.kind === "sale" ? "Видано " + dm(o.given_at) : "Закрито " + dm(o.closed_at), o.master && "майстер " + o.master, o.calc.master_pay && "зарплата " + money(o.calc.master_pay)].filter(Boolean).join(", "))).join("")}</details>` : "";
function openReport() {
  const n = new Date(), mon = new Date(n.getFullYear(), n.getMonth(), n.getDate() - (n.getDay() + 6) % 7);
  const ranges = {week: [mon, n], prev: [new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() - 7), new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() - 1)], month: [new Date(n.getFullYear(), n.getMonth(), 1), n]};
  show(`<div class="dlg">${head("Звіт і зарплата", "Наряди, закриті за вибраний період, і видані запчастини")}
    <div class="range"><label>з <input type="date" id="from"></label><label>по <input type="date" id="to"></label>
    <button class="btn" data-r="week">Цей тиждень</button><button class="btn" data-r="prev">Минулий тиждень</button><button class="btn" data-r="month">Цей місяць</button><button class="btn primary" id="prnRep" disabled>Надрукувати</button></div><div id="rep"></div></div>`, true);
  let shown = null, runSeq = 0;               // друкується саме той звіт, який зараз на екрані
  const run = async () => {
    const n = ++runSeq;
    shown = null; $("#prnRep").disabled = true;
    try {
      const r = await api("report?" + new URLSearchParams({from: $("#from").value, to: $("#to").value})), s = r.sum;
      if (n !== runSeq || !$("#rep")) return;
      shown = r; $("#prnRep").disabled = !r.orders.length && !r.sales.length;
      const open = $("#skipped")?.open;
      $("#rep").innerHTML = !r.orders.length && !r.sales.length ? `<div class="sub">${r.skipped.length ? "Усі позиції за цей період виключено з розрахунку." : "За цей період закритих замовлень немає."}</div>${skippedList(r)}` : `<div class="dlg" style="padding:0">
        <div class="stats"><div class="st acc"><span>Заробіток СТО з робіт</span><b>${money(s.earn)}</b></div>${reportTotals(r).map(([l, v]) => `<div class="st"><span>${l}</span><b>${money(v)}</b></div>`).join("")}</div>
        <div class="tbl"><table><thead><tr><th>Майстер</th><th class="r">Машин</th><th class="r">Робіт на суму</th><th class="r">До виплати</th></tr></thead><tbody>
        ${r.masters.map((m) => `<tr><td>${esc(m.name) || "Не призначено"}</td><td class="r">${m.count}</td><td class="r">${money(m.works_sum)}</td><td class="r"><b>${money(m.master_pay)}</b></td></tr>`).join("")}</tbody></table></div>
        <div class="tbl"><table><thead><tr><th>№</th><th>Закрито</th><th>Авто</th><th>Майстер</th><th class="r">Роботи</th><th class="r">Запчастини</th><th class="r">Знижка</th><th class="r">Разом</th><th class="r">Майстру</th><th class="r">СТО з робіт</th><th></th></tr></thead><tbody>
        ${r.orders.map((o) => `<tr><td>${o.id}</td><td>${dm(o.closed_at)}</td><td>${esc(o.car)} ${esc(o.plate)}</td><td>${esc(o.master)}</td>${["works_sum", "parts_sum", "discount", "total", "master_pay", "earn"].map((k) => `<td class="r">${money(o.calc[k])}</td>`).join("")}${skipCell(o)}</tr>`).join("")}</tbody></table></div>
        ${r.sales.length ? `<div class="tbl"><table><thead><tr><th>№</th><th>Видано</th><th>Запчастини без ремонту</th><th>Авто</th><th class="r">Сума</th><th></th></tr></thead><tbody>${r.sales.map((o) => `<tr><td>З-${o.id}</td><td>${dm(o.given_at)}</td><td>${esc(o.client || o.phone)}</td><td>${esc(o.car)}</td><td class="r">${money(o.calc.total)}</td>${skipCell(o)}</tr>`).join("")}</tbody></table></div>` : ""}${skippedList(r)}</div>`;
      if (open && $("#skipped")) $("#skipped").open = true;
    } catch (e) { if (n === runSeq && $("#rep")) $("#rep").innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  };
  const set = (k) => { $("#from").value = iso(ranges[k][0]); $("#to").value = iso(ranges[k][1]); run(); };
  $$("[data-r]", body).forEach((b) => (b.onclick = () => set(b.dataset.r)));
  $("#from").onchange = $("#to").onchange = run;
  $("#prnRep").onclick = () => shown && printReport(shown);
  $("#rep").onclick = (e) => {
    const {skip, unskip} = e.target.closest("[data-skip],[data-unskip]")?.dataset || {};
    if (skip || unskip) attempt(async () => { await api(`${skip || unskip}/report`, "POST", {skip: !!skip}); await run(); });
  };
  set("week");
}
const pathOf = (o) => `${o.kind === "sale" ? "sales" : "orders"}/${o.id}`;
const numOf = (o) => (o.kind === "sale" ? "З-" : "") + o.id;
const line = (o, right, note = "") => `<div class="line"><div><b>№ ${numOf(o)} ${esc(o.car)} ${esc(o.plate)}</b><div class="sub">${esc([o.client, o.phone].filter(Boolean).join(", "))}</div>${note ? `<div class="sub">${esc(note)}</div>` : ""}</div><div class="dsum">${right}</div></div>`;
async function openDebts() {
  const r = await attempt(() => api("debts"));
  if (!r) return;
  show(`<div class="dlg">${head("Борги клієнтів", "Наряди і запчастини, за які ще не розрахувалися повністю")}
    ${r.orders.concat(r.sales).map((o) => line(o, `<b class="owe">${money(o.debt)}</b><button class="btn" data-p="${pathOf(o)}">Оплачено</button>`, (o.kind === "sale" ? "Запчастини: " + saleStatus(o).toLowerCase() : statusName(o.status)) + (o.pay === "part" ? `, передоплата ${money(o.prepaid)} з ${money(o.calc.total)}` : ""))).join("") || `<div class="sub">Боргів немає.</div>`}</div>`);
  $$("[data-p]", body).forEach((b) => (b.onclick = () => attempt(async () => { await api(`${b.dataset.p}/paid`, "POST"); await load(); await openDebts(); })));
}
async function openTrash() {
  const r = await attempt(() => api("trash"));
  if (!r) return;
  show(`<div class="dlg">${head("Кошик")}${r.orders.concat(r.sales).map((o) => line(o, `<button class="btn" data-b="${pathOf(o)}">Повернути</button>`)).join("") || `<div class="sub">Кошик порожній.</div>`}</div>`);
  $$("[data-b]", body).forEach((b) => (b.onclick = () => attempt(async () => { await api(`${b.dataset.b}/restore`, "POST"); await load(); await openTrash(); })));
}
function openSettings() {
  const s = S.settings, ms = s.masters.map((m) => ({...m}));
  show(`<form class="dlg" id="set">${head("Налаштування", "Назва, адреса і телефон друкуються в замовленні-наряді")}
    <div class="grid2">${field("name", "Назва СТО", s.name)}${field("phone", "Телефон", s.phone)}${field("address", "Адреса", s.address, "", "full")}</div>
    <div class="sechead"><h3 class="sec">Майстри</h3><button type="button" class="btn" id="addM">+ Додати майстра</button></div>
    <table class="lines"><thead><tr><th>Ім'я</th><th class="n">Частка від робіт, %</th><th></th></tr></thead><tbody id="ms"></tbody></table>
    <div id="launch"></div>
    <div class="err" id="err" role="alert"></div><div class="foot"><div>${UPD?.enabled ? `<button type="button" class="btn" id="chk">Перевірити оновлення</button>` : ""}<span class="sub" id="chkMsg" role="status"></span></div><div><button class="btn primary">Зберегти</button></div></div></form>`);
  if ($("#chk")) $("#chk").onclick = async () => {
    $("#chk").disabled = true; $("#chkMsg").textContent = "Перевіряю…";
    await checkUpdate(true);
    if (!$("#chk")) return;
    $("#chk").disabled = false;
    $("#chkMsg").textContent = !UPD || UPD.error ? "Не вдалося перевірити. Чи є інтернет?" : UPD.available ? `Є версія ${UPD.available}: кнопка оновлення вгорі сторінки` : `Версія ${UPD.version} найновіша`;
  };
  const draw = () => { $("#ms").innerHTML = ms.map((m, i) => `<tr><td><input data-i="${i}" data-k="name" value="${esc(m.name)}" aria-label="Ім'я"></td><td><input class="n" data-i="${i}" data-k="percent" value="${val(m.percent)}" inputmode="decimal" aria-label="Відсоток"></td><td><button type="button" class="rm" data-i="${i}" aria-label="Прибрати майстра">×</button></td></tr>`).join(""); };
  draw();
  drawLaunch();
  $("#addM").onclick = () => { ms.push({name: "", percent: 50}); draw(); };
  $("#ms").oninput = (e) => { ms[e.target.dataset.i][e.target.dataset.k] = e.target.value; };
  $("#ms").onclick = (e) => { const b = e.target.closest(".rm"); if (b) { ms.splice(b.dataset.i, 1); draw(); } };
  $("#set").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    try { await api("settings", "PUT", {name: f.name.value, phone: f.phone.value, address: f.address.value, masters: ms}); dlg.close(); await load(); }
    catch (err) { $("#err").textContent = err.message; }
  };
}

/* ---------- запуск без чорного вікна, зупинка ---------- */
async function drawLaunch() {
  const l = await api("launch").catch(() => null), el = $("#launch");
  if (!el) return;
  const row = (kind, text, hint) => `<label class="check"><input type="checkbox" data-kind="${kind}" ${l[kind] ? "checked" : ""}><span>${text}<span class="sub">${hint}</span></span></label>`;
  el.innerHTML = `<div class="sechead"><h3 class="sec">Запуск</h3><button type="button" class="btn" id="stop">Зупинити CRM</button></div>
    ${l?.supported ? row("desktop", "Ярлик «CRM СТО» на робочому столі", "Запускає CRM без чорного вікна")
      + row("autostart", "Запускати разом із Windows", "Без вікна і без браузера. Відкрити CRM можна ярликом") : ""}
    <div class="err" id="launchErr" role="alert"></div>`;
  $$("[data-kind]", el).forEach((c) => (c.onchange = async () => {
    c.disabled = true; $("#launchErr").textContent = "";
    try { await api("launch", "POST", {kind: c.dataset.kind, on: c.checked}); }
    catch (e) { c.checked = !c.checked; $("#launchErr").textContent = e.message; }
    c.disabled = false;
  }));
  $("#stop").onclick = async () => {
    if (!await ask({title: "Зупинити CRM?", text: "Дані збережено. Незбережені зміни в цьому вікні налаштувань пропадуть.", ok: "Зупинити"})) return;
    try { await api("stop", "POST"); } catch (e) { $("#launchErr").textContent = e.message; return; }
    document.body.innerHTML = `<main class="stopped"><h1>CRM зупинено</h1><p>Дані збережено, цю вкладку можна закрити. Щоб працювати далі, запустіть CRM знову.</p></main>`;
  };
}

/* ---------- оновлення ---------- */
let UPD = null;
async function checkUpdate(force) {
  UPD = await api("update" + (force === true ? "?force=1" : "")).catch(() => null);
  $("#btnUpd").hidden = !UPD?.available;
  if (UPD?.available) $("#btnUpd").textContent = "Оновити до " + UPD.available;
}
function openUpdate() {
  show(`<div class="dlg">${head("Оновлення " + esc(UPD.available), "Зараз працює версія " + esc(UPD.version))}
    ${UPD.notes.length ? `<ul class="notes">${UPD.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
    <div class="sub">CRM зробить копію бази і перезапуститься. Якщо нова версія не запуститься, повернеться попередня.</div>
    <div class="err" id="err" role="alert"></div>
    <div class="foot"><span></span><div><button class="btn" data-close>Пізніше</button><button class="btn primary" id="doUpd">Оновити зараз</button></div></div></div>`);
  $("#doUpd").onclick = async () => {
    const b = $("#doUpd"), old = UPD.version;
    b.disabled = true; b.textContent = "Оновлення…";
    guard = null;
    try { await api("update", "POST"); }
    catch (e) { $("#err").textContent = e.message; b.disabled = false; b.textContent = "Спробувати ще раз"; return; }
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const u = await fetch("/api/update").then((r) => r.json()).catch(() => null);
      if (u && u.version !== old) return location.reload();
      if (u?.failed.includes(UPD.available)) {
        $("#err").textContent = `Версія ${UPD.available} не запустилася. Працює попередня, дані на місці. Повідомте про це.`;
        b.hidden = true;
        return checkUpdate();
      }
    }
    $("#err").textContent = "CRM не відповідає. Запустіть CRM знову (чорне вікно, якщо воно є, спершу закрийте).";
  };
}

/* ---------- повідомити про проблему: лише текст, нікуди сам не надсилається ---------- */
const ERRORS = [];
const noteError = (m) => { ERRORS.push(`${new Date().toLocaleTimeString("uk-UA")} ${String(m).slice(0, 300)}`); if (ERRORS.length > 3) ERRORS.shift(); };
window.addEventListener("error", (e) => noteError(`${e.message} (${(e.filename || "").split("/").pop()}:${e.lineno})`));
window.addEventListener("unhandledrejection", (e) => noteError(e.reason?.message || e.reason));
function openBug() {
  show(`<div class="dlg">${head("Повідомити про проблему", "Опишіть, що сталося або чого бракує. Потім скопіюйте текст і надішліть у месенджері.")}
    <label class="f">Що сталося<textarea id="bug" placeholder="Що робили, що очікували, що вийшло"></textarea></label>
    <label class="f">Текст для надсилання<textarea id="bugText" readonly></textarea></label>
    <div class="sub">Дані клієнтів сюди не додаються. Скриншот можна надіслати окремо.</div>
    <div class="foot"><span></span><div><button class="btn primary" id="bugCopy">Скопіювати</button></div></div></div>`);
  const draw = () => {
    $("#bugText").value = [`CRM СТО ${S?.version || "?"}${S?.demo ? " (демо)" : ""}, ${new Date().toLocaleString("uk-UA")}`, $("#bug").value.trim(),
      `Вікно ${innerWidth}×${innerHeight}, ${(navigator.userAgent.match(/(Edg|Chrome|Firefox)\/\d+/g) || ["браузер невідомий"]).pop()}`,
      ERRORS.length ? "Помилки:\n" + ERRORS.join("\n") : ""].filter(Boolean).join("\n");
    $("#bugCopy").textContent = "Скопіювати";
  };
  $("#bug").oninput = draw;
  draw();
  $("#bugCopy").onclick = async () => {
    try { await navigator.clipboard.writeText($("#bugText").value); }
    catch (e) { $("#bugText").select(); document.execCommand("copy"); }
    $("#bugCopy").textContent = "Скопійовано";
  };
  $("#bug").focus();
}

let qTimer = null;
$("#q").addEventListener("input", () => { limits = {}; if (S) render(); clearTimeout(qTimer); qTimer = setTimeout(() => attempt(load), 200); });
$("#btnNew").onclick = () => S && openOrder(null);
$("#btnReport").onclick = openReport;
$("#btnDebts").onclick = openDebts;
$("#btnParts").onclick = () => S && openParts();
$("#btnClients").onclick = () => S && openList("client");
$("#btnCars").onclick = () => S && openList("car");
$("#btnTrash").onclick = openTrash;
$("#btnUpd").onclick = openUpdate;
$("#btnBug").onclick = openBug;
$("#btnSettings").onclick = () => S && openSettings();
load().catch((e) => { $("#offline").hidden = false; });
// зміни з іншого вікна підтягуються самі
setInterval(() => { if (!dlg.open && !cfm.open && !drag && !document.hidden) load().catch(() => {}); }, 15000);
checkUpdate();
setInterval(checkUpdate, 1800000);
