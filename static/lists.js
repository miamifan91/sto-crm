"use strict";
/* Марки й моделі, клієнти, машини, чорний список, запчастини. Спільні функції ($, api, show…) - в common.js */

/* ---------- випадний список марок і моделей ---------- */
let CARS = {top: [], brands: []};
fetch("/cars.json").then((r) => r.json()).then((c) => { CARS = c; }).catch(() => {});
const abc = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b, "uk", {numeric: true, sensitivity: "base"}));
const brandOf = (name) => CARS.brands.find((b) => [b.n, ...b.a.split(",")].some((x) => x && norm(x) === norm(name)));
const canon = (name) => brandOf(name)?.n || name.trim();
const split = (s) => s ? s.split(",") : [];
function brandList() {
  const own = (S?.own_cars || []).map((c) => c[0]).filter((b) => b && !brandOf(b));
  return {top: CARS.top, all: abc(CARS.brands.map((b) => b.n).concat(own))};
}
function modelList(brand) {
  const b = brandOf(brand), own = (S?.own_cars || []).filter((c) => norm(canon(c[0])) === norm(canon(brand))).map((c) => c[1]);
  return {top: b ? split(b.top) : [], all: abc((b ? split(b.top).concat(split(b.more)) : []).concat(own))};
}
/* Спершу те, що починається з введеного, потім те, що його містить */
function match(list, text, words = (x) => [x]) {
  const q = norm(text), rank = (x) => Math.min(...words(x).map((w) => { const n = norm(w); return n.startsWith(q) ? 0 : n.includes(q) ? 1 : 9; }));
  return list.map((x) => [rank(x), x]).filter((r) => r[0] < 9).sort((a, b) => a[0] - b[0]).map((r) => r[1]);
}
function combo(input, source, picked) {
  const box = document.createElement("div"), btn = document.createElement("button"), f = input.closest(".f");
  box.className = "sugg combo"; box.hidden = true; box.id = "cb_" + input.name; box.setAttribute("role", "listbox");
  btn.type = "button"; btn.className = "arrow"; btn.tabIndex = -1; btn.setAttribute("aria-label", "Відкрити список");
  input.setAttribute("role", "combobox"); input.setAttribute("aria-expanded", "false"); input.setAttribute("aria-controls", box.id);
  f.classList.add("has-arrow"); f.append(btn, box);
  let items = [], at = -1;
  const close = () => { box.hidden = true; at = -1; input.setAttribute("aria-expanded", "false"); };
  const mark = () => {
    $$(".si", box).forEach((b, i) => { b.classList.toggle("on", i === at); b.setAttribute("aria-selected", i === at); });
    if (at >= 0) $$(".si", box)[at].scrollIntoView({block: "nearest"});
  };
  function open(text) {
    const {groups, empty} = source(text);
    items = groups.flatMap((g) => g.list);
    let n = 0;
    box.innerHTML = groups.filter((g) => g.list.length).map((g) => (g.title ? `<div class="sugg-h">${g.title}</div>` : "")
      + g.list.map((x) => `<button type="button" tabindex="-1" role="option" class="si" data-n="${n++}"><span class="si-t">${esc(x.label)}</span>${x.sub ? `<span class="si-m">${esc(x.sub)}</span>` : ""}</button>`).join("")).join("")
      || (empty ? `<div class="sugg-h">${empty}</div>` : "");
    at = -1; box.hidden = !box.innerHTML; box.scrollTop = 0;
    input.setAttribute("aria-expanded", String(!box.hidden));
  }
  const pick = (x) => { input.value = x.label; close(); picked(x); input.dispatchEvent(new Event("input", {bubbles: true})); close(); };
  input.addEventListener("click", () => { if (box.hidden) open(""); });
  input.addEventListener("input", (e) => { if (e.isTrusted) input.value.trim() ? open(input.value) : open(""); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !box.hidden) { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (box.hidden) return open("");
      if (items.length) { at = (at + (e.key === "ArrowDown" ? 1 : at < 0 ? 0 : -1) + items.length) % items.length; mark(); }
    } else if (e.key === "Enter" && !box.hidden) { e.preventDefault(); if (at >= 0) pick(items[at]); else close(); }
  });
  input.addEventListener("blur", () => setTimeout(close, 0));
  box.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse" && e.target !== box) e.preventDefault(); });   // фокус лишається в полі
  box.addEventListener("mousedown", (e) => e.preventDefault());
  box.addEventListener("click", (e) => { e.preventDefault(); const b = e.target.closest(".si"); if (b) pick(items[b.dataset.n]); });
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  btn.addEventListener("click", (e) => { e.preventDefault(); if (box.hidden) { input.focus(); open(""); } else close(); });
  return {open, close};
}
/* Поля brand і model у формі: модель залежить від марки, а модель без марки підкаже марку */
function carCombos(form) {
  const {brand, model} = form.elements, items = (list) => list.map((x) => ({label: x}));
  let last = brand.value;
  combo(brand, (text) => {
    const l = brandList();
    if (text) return {groups: [{list: items(match(l.all, text, (b) => [b, ...split(brandOf(b)?.a)]))}]};
    return {groups: [{title: "Популярні марки", list: items(l.top)}, {title: "Усі марки за алфавітом", list: items(l.all)}]};
  }, (x) => {
    if (last && canon(last) !== x.label && modelList(last).all.includes(model.value)) model.value = "";
    last = x.label;
    if (!model.value) setTimeout(() => { model.focus(); models.open(""); }, 0);
  });
  const models = combo(model, (text) => {
    if (!brand.value.trim()) {
      if (!text) return {groups: [], empty: "Спершу виберіть марку або почніть вводити модель"};
      const all = CARS.brands.flatMap((b) => modelList(b.n).all.map((m) => ({label: m, sub: b.n, brand: b.n})));
      return {groups: [{list: match(all, text, (x) => [x.label]).slice(0, 30)}]};
    }
    const l = modelList(brand.value);
    if (text) return {groups: [{list: items(match(l.all, text))}]};
    return {groups: [{title: "Популярні моделі", list: items(l.top)}, {title: l.top.length ? "Усі моделі за алфавітом" : "", list: items(l.all)}], empty: "Цієї марки немає в списку, впишіть модель"};
  }, (x) => { if (x.brand) last = brand.value = x.brand; });
  brand.addEventListener("change", () => { brand.value = canon(brand.value); last = brand.value; });
}
const carFields = (v, extra = "") => field("brand", "Марка", v.brand, extra) + field("model", "Модель", v.model, extra);

/* ---------- чорний список: впізнати під час введення ---------- */
const phoneDigits = (s) => String(s || "").trim().split(/[,;/\n]/)[0].replace(/\D/g, "").replace(/^(380|80(?=\d{9})|0)/, "");
const phoneKey = (s) => { const d = String(s || "").trim().split(/[,;/\n]/)[0].replace(/\D/g, ""); return d.length >= 5 ? d.slice(-9) : ""; };
function blackHits(phone, vin) {
  const typed = phoneDigits(phone), key = phoneKey(phone), v = norm(vin || "");
  return S.blacklist.map((b) => {
    const bp = phoneKey(b.phone), bv = norm(b.vin);
    if ((key && key === bp) || (v && v === bv)) return {...b, exact: true};
    if ((typed.length >= 5 && typed.length < 9 && bp.startsWith(typed)) || (v.length >= 6 && bv.startsWith(v))) return {...b, exact: false};
  }).filter(Boolean).sort((a, b) => b.exact - a.exact);
}
const blackBox = (hits) => hits.map((b) => `<div class="black"><b>${b.exact ? "Клієнт у чорному списку" : "Схоже на клієнта з чорного списку"}</b><div>${esc([b.name, b.phone, b.vin && "VIN " + b.vin].filter(Boolean).join(", "))}</div><div>Причина: ${esc(b.reason)}</div></div>`).join("");

/* Підказка «Уже були на СТО» для нових нарядів і замовлень */
function knownCars(form, on, after) {
  let timer = null;
  const drop = () => { clearTimeout(timer); $(".sugg.known", form)?.remove(); };
  form.addEventListener("input", (e) => {
    const t = e.target;
    if (!("car" in t.dataset)) return;
    drop();
    if (!on || !e.isTrusted) return;
    timer = setTimeout(async () => {
      const r = await api("cars?" + new URLSearchParams({q: t.value})).catch(() => null);
      if (!r?.cars.length || document.activeElement !== t) return;
      drop();
      const box = document.createElement("div");
      box.className = "sugg known";
      box.innerHTML = `<div class="sugg-h">Уже були на СТО</div>` + r.cars.map((c, i) => `<button type="button" class="si" data-c="${i}"><span class="si-t">${esc(c.car)} ${esc(c.plate)}</span><span class="si-m">${esc([c.client, c.phone].filter(Boolean).join(", "))}</span></button>`).join("");
      box.onclick = (ev) => {
        ev.preventDefault();
        const b = ev.target.closest("[data-c]");
        if (!b) return;
        const c = r.cars[b.dataset.c];
        for (const k of ["brand", "model", "year", "plate", "vin", "client", "phone"]) if (form.elements[k]) form.elements[k].value = c[k];
        drop(); after(c);
      };
      t.closest(".f").append(box);
    }, 200);
  });
  form.addEventListener("focusout", (e) => { if ("car" in e.target.dataset) setTimeout(() => { if (!document.activeElement?.closest(".sugg")) drop(); }, 200); });
}

/* ---------- клієнти і машини ---------- */
const KIND = {
  client: {path: "clients", one: "client", title: "Клієнти", find: "Ім'я, телефон, машина або VIN", add: "+ Додати клієнта", none: "Клієнтів не знайдено."},
  car: {path: "vehicles", one: "vehicle", title: "Машини", find: "Марка, модель, VIN, держномер, клієнт або телефон", add: "+ Додати машину", none: "Машин не знайдено."}};
const orderWord = (n) => `${n} ${plural(n, "замовлення", "замовлення", "замовлень")}`;
const carLine = (c) => `<div><b>${esc(c.car)}</b>${c.plate ? ` <span class="plate in">${esc(c.plate)}</span>` : ""}${c.vin ? `<div class="sub">VIN ${esc(c.vin)}</div>` : ""}</div>`;
const lastLine = (x) => `<div class="when">${x.last ? `<b>${dmy(x.last)}</b>` : ""}<div class="sub">${x.count ? orderWord(x.count) : "Без замовлень"}</div></div>`;

async function openList(kind, q = "", limit = 50) {
  const k = KIND[kind];
  const again = () => openList(kind, $("#lq")?.value ?? q, limit);
  show(`<div class="dlg">${head(k.title, `<span id="lcount"></span>`)}
    <div class="lbar"><label class="search"><input id="lq" type="search" value="${esc(q)}" placeholder="${k.find}" aria-label="${k.find}"></label>
      ${kind === "client" ? `<button class="btn" id="toBlack">Чорний список${S.blacklist.length ? ": " + S.blacklist.length : ""}</button>` : ""}<button class="btn primary" id="ladd">${k.add}</button></div>
    <div id="lrows" class="plist"></div></div>`, true);
  let n = 0;
  const box = $("#lrows"), inp = $("#lq");
  const draw = async () => {
    const s = ++n, text = inp.value;
    let r;
    try { r = await api(`${k.path}?` + new URLSearchParams({q: text, limit})); }
    catch (e) { if (box.isConnected) box.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
    if (s !== n || !box.isConnected) return;
    q = text;
    $("#lcount").textContent = `${text.trim() ? "Знайдено" : "Усього"}: ${r.count}`;
    box.innerHTML = r.list.map((x) => kind === "client"
      ? `<button class="lrow" data-ref="${x.ref}"><div><b>${esc(x.client) || "Без імені"}</b><div class="sub">${esc(x.phone) || "Без телефону"}</div>${blackHits(x.phone, "").some((b) => b.exact) || x.cars.some((c) => blackHits("", c.vin).some((b) => b.exact)) ? `<span class="btag">Чорний список</span>` : ""}</div><div class="lcars">${x.cars.map(carLine).join("")}</div>${lastLine(x)}</button>`
      : `<button class="lrow" data-ref="${x.ref}">${carLine(x)}<div>${x.owners.map((o) => `<div>${esc(o.client) || "Без імені"}<div class="sub">${esc(o.phone)}</div></div>`).join("") || `<span class="sub">Власника не вказано</span>`}</div>${lastLine(x)}</button>`).join("")
      + (r.count > r.list.length ? `<button class="more" id="lmore">Показати ще</button>` : "") || `<div class="sub">${k.none}</div>`;
  };
  let t = null;
  inp.oninput = () => { clearTimeout(t); limit = 50; t = setTimeout(draw, 200); };
  box.onclick = (e) => {
    if (e.target.id === "lmore") { limit += 50; return draw(); }
    const b = e.target.closest("[data-ref]");
    if (b) openGroup(kind, b.dataset.ref, () => openList(kind, q, limit));
  };
  $("#ladd").onclick = () => editGroup(kind, null, again);
  if ($("#toBlack")) $("#toBlack").onclick = () => openBlack(() => openList("client", q, limit));
  await draw();
  inp.focus();
}

/* Сторінка клієнта або машини. back - куди веде «Назад» */
async function openGroup(kind, ref, back) {
  const r = await attempt(() => api(`${KIND[kind].one}?` + new URLSearchParams({ref})));
  if (!r) return back?.();
  const self = () => openGroup(kind, ref, back), client = kind === "client";
  const hits = [...new Map((client ? [[r.phone, ""], ...r.cars.map((c) => ["", c.vin])] : [["", r.vin], ...r.owners.map((o) => [o.phone, ""])])
    .flatMap(([p, v]) => blackHits(p, v)).filter((b) => b.exact).map((b) => [b.id, b])).values()];
  const list = r.orders.map((o) => ({o, at: o.date_in, t: `Наряд № ${o.id}`, st: statusName(o.status), what: o.data.works.concat(o.data.parts)}))
    .concat(r.sales.map((o) => ({o, at: o.date_in, t: `Запчастини № З-${o.id}`, st: saleStatus(o), what: o.data.parts}))).sort((a, b) => b.at.localeCompare(a.at) || b.o.id - a.o.id);
  show(`<div class="dlg">${head(esc(client ? r.client || "Без імені" : r.car), esc(client ? r.phone || "Телефон не вказано" : [r.year && r.year + " р.", r.mileage && "пробіг " + r.mileage + " км"].filter(Boolean).join(", ")), back)}
    ${blackBox(hits)}
    ${client ? "" : `<div class="facts"><div><span class="sub">Держномер</span><b>${esc(r.plate) || "Не вказано"}</b></div><div><span class="sub">VIN</span><b>${esc(r.vin) || "Не вказано"}</b></div></div>`}
    <div class="lbar"><button class="btn" id="gedit">Змінити дані</button>
      ${client ? `<button class="btn" id="gcar">+ Додати машину</button>${hits.length ? "" : `<button class="btn" id="gblack">У чорний список</button>`}` : ""}
      ${r.count ? "" : `<button class="btn ghost" id="gdel">Видалити</button>`}</div>
    <div class="sechead"><h3 class="sec">${client ? "Машини" : "Власники"}</h3></div>
    <div class="plist">${client ? r.cars.map((c) => `<button class="lrow two" data-car="${c.ref}">${carLine(c)}${lastLine(c)}</button>`).join("") || `<div class="sub">Машин ще немає.</div>`
      : r.owners.map((o) => `<button class="lrow two" data-client="${o.ref}"><div><b>${esc(o.client) || "Без імені"}</b><div class="sub">${esc(o.phone)}</div></div>${lastLine(o)}</button>`).join("") || `<div class="sub">Власника не вказано.</div>`}</div>
    <div class="sechead"><h3 class="sec">Історія замовлень</h3>${r.debt ? `<span class="owe">Борг: ${money(r.debt)}</span>` : ""}</div>
    <div class="plist">${list.map((x, i) => `<button class="lrow" data-n="${i}"><div><b>${x.t}</b><div class="sub">${dmy(x.at)}, ${x.st}</div></div><div>${client ? `<div>${esc(x.o.car) || "Без машини"}</div>` : `<div>${esc(x.o.client || x.o.phone)}</div>`}<div class="sub">${esc(x.what.map((w) => w.name).filter(Boolean).join("; "))}</div></div><div class="when"><b>${money(x.o.calc.total)}</b><div class="sub ${x.o.debt ? "owe" : ""}">${x.o.debt ? "Борг " + money(x.o.debt) : PAY[x.o.pay]}</div></div></button>`).join("") || `<div class="sub">Замовлень ще немає.</div>`}</div></div>`, true);
  $$("[data-n]", body).forEach((b) => (b.onclick = () => { const {o} = list[b.dataset.n]; (o.kind === "sale" ? openSale : openOrder)(o, self); }));
  $$("[data-car]", body).forEach((b) => (b.onclick = () => openGroup("car", b.dataset.car, self)));
  $$("[data-client]", body).forEach((b) => (b.onclick = () => openGroup("client", b.dataset.client, self)));
  $("#gedit").onclick = () => editGroup(kind, r, self);
  if ($("#gcar")) $("#gcar").onclick = () => editGroup("car", null, self, r);
  if ($("#gblack")) $("#gblack").onclick = () => editBlack({name: r.client, phone: r.phone, vin: r.cars[0]?.vin || ""}, self);
  if ($("#gdel")) $("#gdel").onclick = async () => {
    if (await ask({title: client ? "Видалити клієнта?" : "Видалити машину?", text: "Замовлень немає, тому видалення остаточне.", ok: "Видалити", danger: true}))
      attempt(async () => { await api(KIND[kind].one, "DELETE", {ref}); back ? back() : dlg.close(); });
  };
}

/* Змінити дані (r) або додати нові (r = null). owner - клієнт, якому додають машину */
function editGroup(kind, r, back, owner) {
  const client = kind === "client", v = r || {};
  show(`<form class="dlg" id="gform" novalidate>${head(r ? "Змінити дані" : client ? "Новий клієнт" : "Нова машина", r && r.count ? "Дані зміняться і в усіх замовленнях" + (client ? " клієнта" : " цієї машини") : owner ? esc(owner.client || owner.phone) : "", back)}
    <div class="grid2">
    ${client || (!r && !owner) ? field("client", client ? "Ім'я" : "Власник", v.client) + field("phone", "Телефон", v.phone, 'inputmode="tel"') : ""}
    ${client && r ? "" : carFields(v) + field("vin", "VIN", v.vin, 'maxlength="20"') + field("plate", "Держномер", v.plate) + field("year", "Рік випуску", v.year, 'inputmode="numeric"')}
    </div><div id="gwarn"></div><div class="err" id="err" role="alert"></div>
    <div class="foot"><span></span><div><button class="btn primary">Зберегти</button></div></div></form>`);
  const form = $("#gform"), el = form.elements;
  if (el.brand) carCombos(form);
  const collect = () => Object.fromEntries([...el].filter((x) => x.name).map((x) => [x.name, x.value]));
  const start = JSON.stringify(collect());
  guard = () => JSON.stringify(collect()) !== start;
  form.oninput = () => { $("#gwarn").innerHTML = blackBox(blackHits(el.phone?.value, el.vin?.value)); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const d = {...(owner ? {client: owner.client, phone: owner.phone} : {}), ...collect(), kind};
    try {
      if (r) {
        const res = await api(KIND[kind].one, "PUT", {...d, ref: r.ref});
        if (res.exists) {
          if (!await ask({title: client ? "Такий телефон уже є" : "Така машина вже є", text: `У базі вже є «${res.exists}». Якщо зберегти, обидва записи та їхня історія об'єднаються. Роз'єднати їх потім не можна.`, ok: "Об'єднати"})) return;
          await api(KIND[kind].one, "PUT", {...d, ref: r.ref, merge: true});
        }
      } else await api("cards", "POST", d);
      guard = null;
      await load();
      back();
    } catch (err) { $("#err").textContent = err.message; }
  };
  (el.client || el.brand).focus();
}

/* ---------- чорний список ---------- */
function openBlack(back) {
  show(`<div class="dlg">${head("Чорний список", "CRM попередить, якщо в замовленні ввести телефон або VIN звідси", back)}
    <div class="lbar"><button class="btn primary" id="badd">+ Додати в чорний список</button></div>
    <div class="plist">${S.blacklist.map((b) => `<div class="line"><div><b>${esc(b.name) || "Без імені"}</b><div class="sub">${esc([b.phone, b.vin && "VIN " + b.vin].filter(Boolean).join(", "))}</div><div>${esc(b.reason)}</div><div class="sub">Додано ${dmy(b.created_at)}</div></div><div class="dsum"><button class="btn" data-e="${b.id}">Змінити</button><button class="btn ghost" data-d="${b.id}">Прибрати</button></div></div>`).join("") || `<div class="sub">Список порожній.</div>`}</div></div>`);
  const self = () => openBlack(back), find = (id) => S.blacklist.find((b) => b.id === +id);
  $("#badd").onclick = () => editBlack({}, self);
  $$("[data-e]", body).forEach((b) => (b.onclick = () => editBlack(find(b.dataset.e), self)));
  $$("[data-d]", body).forEach((b) => (b.onclick = async () => {
    if (await ask({title: "Прибрати з чорного списку?", text: find(b.dataset.d).name || find(b.dataset.d).phone, ok: "Прибрати"}))
      attempt(async () => { await api("blacklist/" + b.dataset.d, "DELETE"); await load(); self(); });
  }));
}
function editBlack(b, back) {
  show(`<form class="dlg" id="bform" novalidate>${head(b.id ? "Змінити запис" : "Додати в чорний список", "Потрібен телефон або VIN: за ними CRM впізнає клієнта", back)}
    <div class="grid2">${field("name", "Ім'я", b.name)}${field("phone", "Телефон", b.phone, 'inputmode="tel"')}${field("vin", "VIN машини", b.vin, 'maxlength="20"', "full")}
    <label class="f full">Причина<textarea name="reason">${esc(b.reason)}</textarea></label></div>
    <div class="err" id="err" role="alert"></div><div class="foot"><span></span><div><button class="btn primary">Зберегти</button></div></div></form>`);
  const el = $("#bform").elements, collect = () => Object.fromEntries(["name", "phone", "vin", "reason"].map((k) => [k, el[k].value]));
  const start = JSON.stringify(collect());
  guard = () => JSON.stringify(collect()) !== start;
  $("#bform").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("blacklist", "POST", {...collect(), id: b.id}); guard = null; await load(); back(); }
    catch (err) { $("#err").textContent = err.message; }
  };
  (b.phone || b.name ? el.reason : el.name).focus();
}

/* ---------- запчастини: з нарядів і на замовлення ---------- */
const saleStatus = (o) => o.status === "given" ? "Видано " + dm(o.given_at) : o.data.parts.every((p) => p.got) ? "Можна видавати" : "Очікуємо";
async function openParts(all = false, q = "", limit = 30) {
  show(`<div class="dlg">${head("Запчастини", `<span id="partsSub"></span>`)}
    <div class="lbar"><label class="search"><input id="pq" type="search" value="${esc(q)}" placeholder="Клієнт, телефон, машина, VIN або деталь" aria-label="Пошук запчастин"></label>
      <div class="seg"><button data-all="" class="${all ? "" : "on"}">В роботі</button><button data-all="1" class="${all ? "on" : ""}">Усі</button></div>
      <button class="btn primary" id="newSale">+ Замовлення запчастин</button></div>
    <div id="partsList" class="plist"></div></div>`, true);
  const box = $("#partsList"), inp = $("#pq"), again = () => openParts(all, q, limit);
  let groups = [], count = 0, n = 0, busy = false;
  // позначені рядки лишаються на екрані, доки список не відкрили знову: помилкову позначку можна зняти
  const draw = () => {
    const left = groups.flat().reduce((s, o) => s + (["closed", "archive", "given"].includes(o.status) ? 0 : missing(o).length), 0);
    $("#partsSub").textContent = left ? `Ще не отримано: ${left}. Позначте деталь, коли вона приїхала` : "Усі запчастини в списку отримано";
    box.innerHTML = groups.map((g) => `<section class="pgroup"><div class="pg-h"><b>${esc(g[0].client) || "Клієнта не вказано"}</b><span class="sub">${esc(g[0].phone)}</span></div>
      ${g.map((o) => { const sale = o.kind === "sale", key = `${sale ? "sales" : "orders"}/${o.id}`; return `<div class="pcar"><div class="pc-h"><div><b>${esc(o.car) || "Машину не вказано"}</b> ${o.plate ? `<span class="plate in">${esc(o.plate)}</span>` : ""}${o.vin ? `<div class="sub">VIN ${esc(o.vin)}</div>` : ""}</div>
        <button class="ptag ${sale ? "sale" : ""}" data-open="${key}">${sale ? `Замовлення № З-${o.id}` : `Ремонт, наряд № ${o.id}`}</button></div>
        ${o.data.parts.map((p, i) => `<label class="prow ${p.got ? "got" : ""}"><input type="checkbox" data-o="${key}" data-i="${i}" ${p.got ? "checked" : ""}><span class="pn">${esc(p.name) || "Без назви"}${p.art ? `<span class="sub">${esc(p.art)}</span>` : ""}</span><span>${val(p.qty)} шт</span><span class="pp">${money(p.qty * (p.price || 0))}</span></label>`).join("")}
        <div class="pfoot"><span class="sub">${dmy(o.date_in)}, ${esc(sale ? saleStatus(o) : statusName(o.status))}${sale ? `, ${PAY[o.pay].toLowerCase()}${o.debt ? `, <span class="owe">борг ${money(o.debt)}</span>` : ""}` : ""}</span>
        ${sale ? `<button class="fin" data-given="${o.id}" data-st="${o.status === "given" ? "open" : "given"}">${o.status === "given" ? "Повернути в роботу" : "Видано клієнту"}</button>` : ""}</div></div>`; }).join("")}</section>`).join("")
      + (count > groups.length ? `<button class="more" id="pmore">Показати ще</button>` : "") || `<div class="sub">${q.trim() ? "Нічого не знайдено." : all ? "Запчастин ще немає." : "Усі запчастини отримано і видано."}</div>`;
  };
  const fetchList = async () => {
    const s = ++n, text = inp.value;
    const r = await attempt(() => api("parts?" + new URLSearchParams({q: text, limit, ...(all ? {all: 1} : {})})));
    if (!r || s !== n || !box.isConnected) return;
    q = text; groups = r.groups; count = r.count; draw();
  };
  const put = (o) => { groups = groups.map((g) => g.map((x) => (x.kind === o.kind && x.id === o.id ? o : x))); };
  const find = (key) => groups.flat().find((o) => `${o.kind === "sale" ? "sales" : "orders"}/${o.id}` === key);
  let t = null;
  inp.oninput = () => { clearTimeout(t); limit = 30; t = setTimeout(fetchList, 200); };
  $$("[data-all]", body).forEach((b) => (b.onclick = () => openParts(!!b.dataset.all, inp.value)));
  $("#newSale").onclick = () => openSale(null, again);
  box.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b || busy) return;
    if (b.id === "pmore") { limit += 30; return fetchList(); }
    if (b.dataset.open) { const o = find(b.dataset.open); return (o.kind === "sale" ? openSale : openOrder)(o, again); }
    if (b.dataset.given) {
      const o = find("sales/" + b.dataset.given), left = missing(o).length;
      if (b.dataset.st === "given" && left && !await ask({title: "Видати замовлення?", text: `Ще не отримано запчастин: ${left}.`, ok: "Видати"})) return;
      busy = true;
      await attempt(async () => { put(await api(`sales/${o.id}/given`, "POST", {status: b.dataset.st})); await load(); if (box.isConnected) draw(); });
      busy = false;
    }
  };
  box.onchange = async (e) => {
    const {o: key, i} = e.target.dataset, o = find(key);
    if (busy || !o) return draw();
    busy = true;
    try {
      put(await api(`${key}/got`, "POST", {index: +i, got: e.target.checked, rev: o.rev}));
      await load();
      if (box.isConnected) { draw(); $(`[data-o="${key}"][data-i="${i}"]`, box)?.focus(); }
    } catch (err) {
      await ask({title: "Не вдалося", text: err.message, ok: "Зрозуміло", only: true});
      await load().catch(() => {});
      if (box.isConnected) fetchList();
    }
    busy = false;
  };
  await fetchList();
}

/* ---------- замовлення запчастин без ремонту ---------- */
function openSale(o, back) {
  const isNew = !o;
  o = o || {status: "open", date_in: today(), pay: "none", data: {parts: []}};
  const parts = o.data.parts.map((x) => ({...x}));
  if (!parts.length) parts.push({});
  const opt = (v, label, cur) => `<option value="${v}" ${v === cur ? "selected" : ""}>${label}</option>`;
  show(`<form class="dlg" id="form" novalidate>
    ${head(isNew ? "Нове замовлення запчастин" : `Замовлення запчастин № З-${o.id}`, isNew ? "Для клієнтів, яким потрібні лише деталі, без ремонту" : saleStatus(o), back)}
    <div id="blackBox"></div>
    <div class="grid4">
      ${field("client", "Клієнт", o.client, "data-car", "span2")}${field("phone", "Телефон", o.phone, 'data-car inputmode="tel"')}
      ${field("date_in", "Дата замовлення", o.date_in, 'type="date"')}
      ${carFields(o)}${field("year", "Рік випуску", o.year, 'inputmode="numeric"')}${field("plate", "Держномер", o.plate, "data-car")}
      ${field("vin", `<span>VIN <span id="vinHint"></span></span>`, o.vin, 'data-car maxlength="20"', "span2")}
      <label class="f span2">Стан<select name="status">${opt("open", "В роботі", o.status)}${opt("given", "Видано клієнту", o.status)}</select></label>
    </div>
    <div class="sechead"><h3 class="sec">Запчастини</h3><button type="button" class="btn" id="addP">+ Додати запчастину</button></div>
    ${partsTable("parts")}
    <div class="totals dlg"><div class="grid4">
      ${field("discount", "Знижка, ₴", o.data.discount ? val(o.data.discount) : "", 'inputmode="decimal"')}
      <div class="f"><span>До сплати клієнтом</span><b class="bigsum" id="total"></b></div>
      <label class="f">Оплата<select name="pay">${Object.entries(PAY).map(([k, l]) => opt(k, l, o.pay)).join("")}</select></label>
      ${field("prepaid", "Сума передоплати, ₴", o.prepaid ? val(o.prepaid) : "", 'inputmode="decimal"')}</div>
      <div class="profit" id="rest"></div></div>
    <label class="f">Примітки (друкуються)<textarea name="notes">${esc(o.notes)}</textarea></label>
    <div class="err" id="err" role="alert"></div>
    <div class="foot"><div>${isNew ? "" : `<button type="button" class="btn ghost" id="del">Видалити</button>`}</div>
      <div><button type="button" class="btn" id="prn">Зберегти і надрукувати</button><button class="btn primary">Зберегти</button></div></div></form>`, true);
  const form = $("#form"), el = form.elements;
  const collect = () => ({...Object.fromEntries(["client", "phone", "date_in", "brand", "model", "year", "plate", "vin", "status", "pay", "prepaid", "notes"].map((k) => [k, el[k].value])), rev: o.rev, data: {parts, discount: el.discount.value}});
  const rows = () => { $("#parts").innerHTML = lineRows("parts", parts); };
  let seq = 0;
  async function recalc() {
    lineSums("parts", parts);
    el.prepaid.closest(".f").hidden = el.pay.value !== "part";
    vinHint(el.vin.value);
    $("#blackBox").innerHTML = blackBox(blackHits(el.phone.value, el.vin.value));
    const s = ++seq;
    try {
      const c = await api("calc", "POST", {parts, percent: 0, discount: el.discount.value});
      if (s !== seq || !form.isConnected) return;
      const paid = el.pay.value === "full" ? c.total : el.pay.value === "part" ? fnum(el.prepaid.value) : 0;
      $("#err").textContent = ""; $("#total").textContent = money(c.total);
      $("#rest").innerHTML = `<span>Залишок до оплати: <b>${money(Math.max(c.total - paid, 0))}</b></span>`;
    } catch (e) { if (s === seq && form.isConnected) $("#err").textContent = e.message; }
  }
  const add = () => { parts.push({}); rows(); recalc(); $(`[data-i="${parts.length - 1}"][data-k="name"]`, form).focus(); };
  carCombos(form);
  knownCars(form, isNew, () => { recalc(); $(`[data-i="0"][data-k="name"]`, form).focus(); });
  form.addEventListener("input", (e) => {
    const t = e.target, d = t.dataset;
    if (d.l) parts[d.i][d.k] = t.type === "checkbox" ? t.checked : t.value;
    recalc();
  });
  form.addEventListener("click", (e) => {
    const b = e.target.closest("[data-rm]");
    if (b) { parts.splice(b.dataset.i, 1); if (!parts.length) parts.push({}); rows(); recalc(); }
  });
  form.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.key !== "Enter" || e.target.matches("textarea,button")) return;
    e.preventDefault();
    if (e.target.dataset.l) add();
  });
  $("#addP").onclick = add;
  let saving = false;
  const finish = async () => { guard = null; await load(); back ? await back() : dlg.close(); };
  async function save(print) {
    if (saving) return;
    saving = true;
    try {
      const r = isNew ? await api("sales", "POST", collect()) : await api("sales/" + o.id, "PUT", collect());
      await finish();
      if (print) printOrder(r);
    } catch (e) { if (form.isConnected) { $("#err").textContent = e.message; $("#err").scrollIntoView({block: "center"}); } }
    saving = false;
  }
  form.addEventListener("submit", (e) => { e.preventDefault(); save(false); });
  $("#prn").onclick = () => save(true);
  if (!isNew) $("#del").onclick = async () => {
    if (await ask({title: "Видалити замовлення?", text: "Воно потрапить у кошик, звідти його можна повернути.", ok: "Видалити", danger: true}))
      attempt(async () => { await api("sales/" + o.id, "DELETE"); await finish(); });
  };
  rows(); recalc();
  const start = JSON.stringify(collect());
  guard = () => JSON.stringify(collect()) !== start;
  if (isNew) el.client.focus();
}
