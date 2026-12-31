"use strict";
/* Постачання: замовлення деталей у постачальника. Спільні функції - в common.js, марки й моделі - в lists.js */
const PAGE = 20;
const MAIN_SUPPLIER = "Ваня";                 // основний постачальник: стоїть у нових замовленнях, його можна стерти
let mode = "", supplier = null, limit = PAGE, seq = 0;

async function load() {
  const n = ++seq;
  const r = await api("supplies?" + new URLSearchParams({q: $("#q").value, limit, ...(mode ? {mode} : {}), ...(supplier === null ? {} : {supplier})}));
  if (n !== seq) return;
  if (S && S.version !== r.version && !dlg.open && !cfm.open) return location.reload();
  if (supplier !== null && !r.suppliers.some((s) => s.key === supplier)) { supplier = null; S = r; return load(); }
  S = r;
  render();
}
const supplierName = (s) => s.name || (S.suppliers.length > 1 ? "Постачальника не вказано" : "Постачальник");
function payTag(c) {
  if (!c.balance && c.unknown) return ["none", "Не всі ціни вказано"];
  if (!c.balance) return ["full", c.due || c.paid ? "Оплачено" : "Усе повернено"];
  if (c.balance < 0) return ["part", "Постачальник винен " + money(-c.balance)];
  return c.paid ? ["part", "Доплатити " + money(c.balance)] : ["none", "Не оплачено"];
}

/* Рядок списку: кожне замовлення - одна машина */
function card(o) {
  const p = o.data.parts, c = o.calc, [cls, text] = payTag(c), wait = p.filter((x) => !x.got && x.back < x.qty).length, trash = o.status === "trash";
  const part = (x) => `<span class="${x.back && x.back >= x.qty ? "gone" : ""}">${esc(x.name || x.art) || "Без назви"}</span>${x.back ? `&nbsp;<span class="backtag">повернено${x.qty !== 1 ? ` ${val(x.back)} з ${val(x.qty)}` : ""}</span>` : ""}`;
  return `<div class="srow" data-id="${o.id}" ${trash ? "" : 'role="button" tabindex="0"'}>
    <div class="s-no"><b>№ П-${o.id}</b><div class="sub">${dmy(o.date_in)}</div></div>
    <div class="s-car"><b>${esc([o.car, o.year].filter(Boolean).join(", ")) || "Машину не вказано"}</b>${o.plate ? ` <span class="plate in">${esc(o.plate)}</span>` : ""}${o.vin ? `<div class="sub">VIN ${esc(o.vin)}</div>` : ""}</div>
    <div class="s-sup">${esc(o.supplier) || `<span class="sub">Не вказано</span>`}</div>
    <div class="s-parts">${p.map(part).join(", ")}${wait ? `<div class="wait">Ще не отримано: ${wait}</div>` : ""}</div>
    <div class="s-sum"><b>${money(c.due)}</b>${c.back ? `<div class="sub">повернення ${money(c.back)}</div>` : ""}</div>
    <div class="s-pay"><span class="pay ${cls}">${text}${c.closed && o.paid_at ? " " + dmy(o.paid_at) : ""}</span>${trash ? `<button type="button" class="fin" data-restore>Повернути з кошика</button>` : c.balance ? `<button type="button" class="fin" data-paid>${c.balance > 0 ? "Позначити оплаченим" : "Гроші повернули"}</button>` : c.closed && c.paid ? `<button type="button" class="fin" data-undo>Скасувати оплату</button>` : ""}</div>
  </div>`;
}

function render() {
  $("#demo").hidden = !S.demo;
  document.title = "Постачання - CRM СТО" + (S.demo ? " (демо)" : "");       // за цим заголовком window.py знаходить відкрите вікно
  $$("#mode button").forEach((b) => {
    const k = b.dataset.m;
    b.classList.toggle("on", k === mode);
    b.textContent = {"": "В роботі", archive: "Архів", trash: "Кошик"}[k] + (S.counts[k || "work"] ? ` ${S.counts[k || "work"]}` : "");
  });
  // борги: лише постачальники, з якими є незакриті розрахунки; загальна сума - якщо таких кілька
  const debts = S.suppliers.map((s, i) => ({...s, i})).filter((s) => s.balance || s.open || s.key === supplier);
  const owes = (v, who) => v > 0 ? `Ми винні${who}` : v < 0 ? `Нам винні${who}` : `Розраховано${who}`;
  $("#supp").hidden = !S.suppliers.length || mode === "trash";
  $("#supp").innerHTML = !debts.length ? `<div class="sub">Боргів перед постачальниками немає.</div>` : debts.map((s) => `<div class="st ${supplier === s.key ? "on" : ""}"><button class="st-b" data-s="${s.i}" title="${supplier === s.key ? "Показати всіх" : "Показати лише його замовлення"}"><span>${owes(s.balance, ": ")}${esc(supplierName(s))}</span><b class="${s.balance > 0 ? "owe" : ""}">${money(Math.abs(s.balance))}</b></button>
      ${s.open ? `<button class="fin" data-settle="${s.i}">Розрахуватися за все</button>` : ""}</div>`).join("")
    + (debts.length > 1 ? `<div class="st sumall"><span>${owes(S.balance, " разом")}</span><b>${money(Math.abs(S.balance))}</b></div>` : "");
  const other = mode === "" ? "archive" : mode === "archive" ? "" : null, asked = $("#q").value.trim() || supplier !== null;
  const elsewhere = asked && other !== null && S.counts[other || "work"] ? `<button class="lnkb go" data-go="${other}">${other ? "Знайдено в архіві" : "Знайдено в роботі"}: ${S.counts[other || "work"]}</button>` : "";
  const next = Math.min(PAGE, S.count - S.list.length);
  $("#list").innerHTML = (S.list.length ? `<div class="srow s-head" aria-hidden="true"><div>Замовлення</div><div>Машина</div><div>Постачальник</div><div>Деталі</div><div class="s-sum">${mode === "archive" ? "Сума" : "До сплати"}</div><div>Оплата</div></div>` : "") + S.list.map(card).join("")
    + (next > 0 ? `<button class="btn more-cards" id="more">Показати наступні ${next} ${plural(next, "замовлення", "замовлення", "замовлень")}</button>` : "")
    + (S.list.length ? "" : `<div class="sub">${mode === "trash" ? "Кошик порожній." : asked ? "Нічого не знайдено." : mode === "archive" ? "Архів порожній. Сюди самі переходять оплачені замовлення." : S.counts.archive ? "Усі замовлення оплачено, вони в архіві." : "Замовлень ще немає. Натисніть «+ Нове замовлення» і вставте повідомлення зі списком деталей."}</div>`)
    + (mode === "archive" && S.count ? `<div class="sub asum">Усього в списку: ${S.count} на суму <b>${money(S.sum)}</b></div>` : "") + elsewhere;
}

const find = (el) => S.list.find((o) => o.id === +el.closest("[data-id]")?.dataset.id);
$("#list").addEventListener("click", (e) => {
  if (e.target.id === "more") { limit += PAGE; return attempt(load); }
  if (e.target.dataset.go !== undefined) { mode = e.target.dataset.go; limit = PAGE; return attempt(load); }
  const o = find(e.target);
  if (!o) return;
  if (e.target.closest("[data-restore]")) return attempt(async () => { await api(`supplies/${o.id}/restore`, "POST"); await load(); });
  if (e.target.closest("[data-undo]")) return attempt(async () => {
    if (!await ask({title: "Скасувати оплату?", text: `Замовлення № П-${o.id} повернеться в роботу, а ${money(o.calc.paid)} знову стануть боргом.`, ok: "Скасувати оплату", cancel: "Залишити"})) return;
    try { await api(`supplies/${o.id}/paid`, "POST", {rev: o.rev, undo: true}); } finally { await load(); }
  });
  if (e.target.closest("[data-paid]")) return attempt(async () => {
    try { await api(`supplies/${o.id}/paid`, "POST", {rev: o.rev}); } finally { await load(); }
  });
  if (o.status !== "trash") openSupply(o);
});
$("#list").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("[role=button]")) openSupply(find(e.target)); });
$("#supp").addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.settle) {
    const s = S.suppliers[b.dataset.settle], v = s.balance;
    const text = `${supplierName(s)}: ${s.open} ${plural(s.open, "замовлення", "замовлення", "замовлень")}. ` + (v > 0 ? `Ви заплатили ${money(v)}.` : v < 0 ? `Постачальник повернув ${money(-v)}.` : "Борги і повернення взаємно покриваються.") + " Усі ці замовлення стануть розрахованими.";
    if (await ask({title: "Розрахувалися за все?", text, ok: "Так, розрахувалися"}))
      attempt(async () => { try { await api("supply_settle", "POST", {supplier: s.key, balance: v}); } finally { await load(); } });
    return;
  }
  const key = b.dataset.s === "" ? null : S.suppliers[b.dataset.s].key;
  supplier = key === supplier ? null : key;                 // повторне натискання показує всіх
  limit = PAGE; attempt(load);
});

/* ---------- одне замовлення ---------- */
const cell = (i, k, v, cls = "", text) => `<td class="${cls}"><input class="${text ? "" : "n"}" data-i="${i}" data-k="${k}" value="${esc(text ? v : val(v))}" inputmode="${text ? "text" : "decimal"}" autocomplete="off" aria-label="${{name: "Назва", art: "Артикул", qty: "Кількість", price: "Ціна"}[k]}"></td>`;
const CARF = ["brand", "model", "year", "plate", "vin"];

function openSupply(o) {
  const isNew = !o;
  o = o || {date_in: today(), supplier: supplier !== null ? S.suppliers.find((s) => s.key === supplier)?.name : MAIN_SUPPLIER, paid: 0, message: "", data: {parts: []}};
  const parts = o.data.parts.map((x) => ({...x}));
  let message = o.message;
  if (!parts.length) parts.push({});
  show(`<form class="dlg" id="form" novalidate>
    ${head(isNew ? "Нове замовлення деталей" : `Замовлення деталей № П-${o.id}`, isNew ? "Вставте повідомлення зі списком: CRM сама розкладе його на машину і деталі" : "")}
    <details class="paste" id="paste" ${isNew ? "open" : ""}><summary>Вставити повідомлення зі списком деталей</summary>
      <textarea id="msg" aria-label="Повідомлення" placeholder="VIN: …&#10;Volkswagen Jetta 2012&#10;Бампер, 7500&#10;Захист арок 3500x2 = 7000"></textarea>
      <div><button type="button" class="btn" id="parse">Розібрати</button></div></details>
    <div id="found" role="status"></div>
    <div class="grid4">
      ${carFields(o)}${field("year", "Рік випуску", o.year, 'inputmode="numeric"')}${field("plate", "Держномер", o.plate, "data-car")}
      ${field("vin", `<span>VIN <span id="vinHint"></span></span>`, o.vin, 'data-car maxlength="20"', "span2")}
      ${field("supplier", "Постачальник", o.supplier)}${field("date_in", "Дата замовлення", o.date_in, 'type="date"')}
    </div>
    <div class="sechead"><h3 class="sec">Деталі</h3><button type="button" class="btn" id="addP">+ Додати деталь</button></div>
    <div class="tbl"><table class="lines p sup"><thead><tr><th title="Отримано">Є</th><th class="name">Назва</th><th>Артикул</th><th class="n">Кількість</th><th class="n">Ціна, ₴</th><th class="n">Сума</th><th></th><th></th></tr></thead><tbody id="parts"></tbody></table></div>
    <div class="totals dlg"><div class="grid4">
      <div class="f"><span>Усі деталі</span><b class="bigsum" id="t_total"></b></div>
      <div class="f"><span>Повернення</span><b class="bigsum" id="t_back"></b></div>
      <div class="f"><span>До сплати постачальнику</span><b class="bigsum" id="t_due"></b></div>
      <div class="f"><span class="auto-h"><label for="paid">Сплачено, ₴</label><button type="button" id="payAll" hidden>розрахувалися</button></span><input id="paid" name="paid" value="${o.paid ? val(o.paid) : ""}" inputmode="decimal" autocomplete="off"></div></div>
      <div class="profit" id="rest"></div></div>
    <label class="f">Примітки (друкуються)<textarea name="notes">${esc(o.notes)}</textarea></label>
    <details id="orig" hidden><summary>Текст повідомлення</summary><pre class="orig"></pre></details>
    <div class="err" id="err" role="alert"></div>
    <div class="foot"><div>${isNew ? "" : `<button type="button" class="btn ghost" id="del">Видалити</button>`}</div>
      <div><button type="button" class="btn" id="prn">Зберегти і надрукувати</button><button class="btn primary">Зберегти</button></div></div></form>`, true);
  const form = $("#form"), el = form.elements;
  const qtyOf = (x) => x.qty === undefined || x.qty === "" ? 1 : fnum(x.qty);
  const collect = () => ({...Object.fromEntries([...CARF, "supplier", "date_in", "notes", "paid"].map((k) => [k, el[k].value])),
    message, rev: o.rev, data: {parts: parts.map(({check, ...x}) => x)}});
  const rows = () => {
    $("#parts").innerHTML = parts.map((x, i) => `<tr class="${x.check ? "chk" : ""}" data-row="${i}">
      <td><input type="checkbox" data-i="${i}" data-k="got" ${x.got ? "checked" : ""} aria-label="Деталь отримано"></td>
      ${cell(i, "name", x.name, "name", true)}${cell(i, "art", x.art, "", true)}${cell(i, "qty", x.qty ?? 1)}${cell(i, "price", x.price)}<td class="s" data-sum="${i}"></td>
      <td><button type="button" class="fin bk" data-back-on="${i}" ${x.back ? "disabled" : ""}>Повернення</button></td>
      <td><button type="button" class="rm" data-rm="${i}" aria-label="Прибрати рядок">×</button></td></tr>
      ${x.back ? `<tr class="rnote"><td></td><td colspan="7"><span>Повернено <input class="n" data-i="${i}" data-k="back" value="${esc(val(x.back))}" inputmode="decimal" autocomplete="off" aria-label="Скільки повернено"> з <span data-of="${i}"></span>, ${dmy(x.back_at)}</span> <button type="button" class="lnkb" data-back-off="${i}">Скасувати повернення</button></td></tr>` : ""}
      ${x.check ? `<tr class="rnote warn" data-chk="${i}"><td></td><td colspan="7">${esc(x.check)}</td></tr>` : ""}`).join("");
  };
  let n = 0;
  async function recalc() {
    parts.forEach((x, i) => {
      const all = qtyOf(x) * fnum(x.price), kept = (qtyOf(x) - fnum(x.back)) * fnum(x.price);
      $(`[data-sum="${i}"]`).innerHTML = x.back && kept !== all ? `<s>${money(all)}</s> ${money(kept)}` : money(all);
      if (x.back) $(`[data-of="${i}"]`).textContent = val(qtyOf(x));
      $(`[data-row="${i}"]`).classList.toggle("back", !!x.back && fnum(x.back) >= qtyOf(x));
    });
    vinHint(el.vin.value);
    $("#orig").hidden = !message; $(".orig").textContent = message;
    const s = ++n;
    try {
      const c = await api("supply_calc", "POST", {parts, paid: el.paid.value});
      if (s !== n || !form.isConnected) return;
      $("#err").textContent = "";
      $("#t_total").textContent = money(c.total); $("#t_back").textContent = c.back ? "- " + money(c.back) : money(0); $("#t_due").textContent = money(c.due);
      $("#payAll").hidden = !c.balance; $("#payAll").dataset.due = c.due;
      $("#rest").innerHTML = c.balance < 0 ? `<span>Постачальник винен нам: <b>${money(-c.balance)}</b></span>` : `<span>Залишок до сплати: <b class="${c.balance ? "neg" : ""}">${money(c.balance)}</b></span>`;
    } catch (e) { if (s === n && form.isConnected) $("#err").textContent = e.message; }
  }
  const add = () => { parts.push({}); rows(); recalc(); $(`[data-i="${parts.length - 1}"][data-k="name"]`, form).focus(); };

  /* Повідомлення додає рядки до списку. Уже заповнені поля машини не змінюються */
  async function parse() {
    const text = $("#msg").value.trim();
    if (!text) return;
    if (message.includes(text) && !await ask({title: "Це повідомлення вже додано", text: "Якщо додати ще раз, деталі повторяться.", ok: "Додати ще раз"})) return;
    const r = await attempt(() => api("supply_parse", "POST", {text, vin: el.vin.value, plate: el.plate.value}));
    if (!r || !form.isConnected) return;
    const notes = [];
    if (r.vin && el.vin.value && norm(r.vin) !== norm(el.vin.value)) notes.push(["bad", `У повідомленні інший VIN: ${r.vin}. Перевірте, чи це та сама машина`]);
    const got = r.brand ? r : {...r, brand: r.known.brand, model: r.known.model}, was = !!(el.brand.value || el.model.value);
    for (const k of CARF) if (!el[k].value && !(was && (k === "brand" || k === "model"))) el[k].value = got[k] || r.known[k] || "";
    if (r.known.brand) notes.push(["", "Машина вже є в CRM, порожні поля заповнено з бази"]);
    while (parts.length && !["name", "art", "price"].some((k) => parts[parts.length - 1][k])) parts.pop();
    parts.push(...r.parts);
    if (!parts.length) parts.push({});
    message = [message, text].filter(Boolean).join("\n\n");
    $("#msg").value = ""; $("#paste").open = false;
    const check = r.parts.filter((p) => p.check).length;
    if (check) notes.push(["bad", `Перевірте позначені рядки: ${check}`]);
    for (const t of r.totals) if (!t.ok) notes.push(["bad", `У повідомленні «Разом» ${money(t.said)}, а за списком виходить ${money(t.counted + t.extra)}${t.extra ? ` (з них ${money(t.extra)} не для постачальника)` : ""}. Різниця ${money(Math.abs(t.said - t.counted - t.extra))}`]);
    if (r.totals.length && r.totals.every((t) => t.ok)) notes.push(["ok", "Сума збігається з повідомленням"]);
    for (const i of r.ignored) notes.push(["", `Не додано: «${i.text}» (${i.why})`]);
    $("#found").innerHTML = `<div class="found"><b>${r.parts.length ? `Додано ${r.parts.length} ${plural(r.parts.length, "деталь", "деталі", "деталей")}` : "Деталей не знайдено"}</b>${notes.map(([c, t]) => `<div class="${c}">${esc(t)}</div>`).join("")}</div>`;
    rows(); recalc();
  }
  $("#parse").onclick = parse;
  $("#msg").addEventListener("paste", () => setTimeout(parse, 0));

  carCombos(form);
  combo(el.supplier, (text) => {
    const list = [MAIN_SUPPLIER, ...S.suppliers.map((s) => s.name).filter((x) => x && norm(x) !== norm(MAIN_SUPPLIER))];
    return {groups: [{list: (text ? match(list, text) : list).map((x) => ({label: x}))}]};
  }, () => {});
  knownCars(form, isNew, recalc);
  form.addEventListener("input", (e) => {
    const t = e.target, {i, k} = t.dataset;
    if (t.id === "msg") return;
    if (k) {
      const x = parts[i];
      x[k] = t.type === "checkbox" ? t.checked : t.value;
      if (x.check && ["name", "qty", "price"].includes(k)) { delete x.check; $(`[data-chk="${i}"]`)?.remove(); $(`[data-row="${i}"]`).classList.remove("chk"); }
    }
    recalc();
  });
  form.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const {rm, backOn, backOff} = b.dataset;
    if (rm) { parts.splice(rm, 1); if (!parts.length) parts.push({}); }
    else if (backOn) Object.assign(parts[backOn], {back: qtyOf(parts[backOn]), back_at: today()});
    else if (backOff) Object.assign(parts[backOff], {back: 0, back_at: ""});
    else if (b.id === "payAll") el.paid.value = val(+b.dataset.due) === "0" ? "" : val(+b.dataset.due);
    else return;
    rows(); recalc();
  });
  form.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.key !== "Enter" || e.target.matches("textarea,button,summary")) return;
    e.preventDefault();
    if (e.target.dataset.k) add();
  });
  $("#addP").onclick = add;
  let saving = false;
  async function save(print) {
    if (saving) return;
    if ($("#msg").value.trim()) { $("#err").textContent = "Повідомлення ще не розібрано: натисніть «Розібрати» або очистьте поле"; return; }
    saving = true;
    try {
      const r = isNew ? await api("supplies", "POST", collect()) : await api("supplies/" + o.id, "PUT", collect());
      guard = null; dlg.close(); await load();
      if (print) printSupply(r);
    } catch (e) { if (form.isConnected) { $("#err").textContent = e.message; $("#err").scrollIntoView({block: "center"}); } }
    saving = false;
  }
  form.addEventListener("submit", (e) => { e.preventDefault(); save(false); });
  $("#prn").onclick = () => save(true);
  if (!isNew) $("#del").onclick = async () => {
    if (await ask({title: "Видалити замовлення?", text: "Воно потрапить у кошик і не враховуватиметься в боргу. Звідти його можна повернути.", ok: "Видалити", danger: true}))
      attempt(async () => { await api("supplies/" + o.id, "DELETE"); guard = null; dlg.close(); await load(); });
  };
  rows(); recalc();
  const state = () => JSON.stringify(collect()) + $("#msg").value, start = state();
  guard = () => state() !== start;
  if (isNew) $("#msg").focus();
}

function printSupply(o) {
  const c = o.calc, row = (l, v) => v ? `<div><b>${l}:</b> ${esc(v)}</div>` : "";
  const table = (title, list, qty, extra) => list.length ? `<h2>${title}</h2><table><thead><tr><th>№</th><th>Назва</th>${extra ? "<th>Дата</th>" : ""}<th class="r">К-сть</th><th class="r">Ціна</th><th class="r">Сума</th></tr></thead><tbody>
    ${list.map((x, i) => `<tr><td>${i + 1}</td><td>${esc([x.name, x.art].filter(Boolean).join(", "))}</td>${extra ? `<td>${dmy(x.back_at)}</td>` : ""}<td class="r">${val(x[qty])}</td><td class="r">${money(x.price)}</td><td class="r">${money(x[qty] * (x.price || 0))}</td></tr>`).join("")}</tbody></table>` : "";
  printPage(`<b>${esc(S.settings.name)}</b><div>${esc([S.settings.address, S.settings.phone].filter(Boolean).join(", "))}</div>
    <h1>Замовлення деталей № П-${o.id} від ${dmy(o.date_in)}</h1>
    <div class="two">${row("Автомобіль", [o.car, o.year].filter(Boolean).join(", "))}${row("Постачальник", o.supplier)}${row("Держномер", o.plate)}${row("VIN", o.vin)}</div>
    ${table("Деталі", o.data.parts, "qty")}${table("Повернення", o.data.parts.filter((x) => x.back), "back", true)}
    <div class="tot"><div><span>Усі деталі</span><span>${money(c.total)}</span></div>${c.back ? `<div><span>Повернення</span><span>- ${money(c.back)}</span></div>` : ""}
      <div class="g"><span>До сплати</span><span>${money(c.due)}</span></div>
      ${c.paid ? `<div><span>Сплачено</span><span>${money(c.paid)}</span></div><div><span>${c.balance < 0 ? "Повернути СТО" : "Залишок"}</span><span>${money(Math.abs(c.balance))}</span></div>` : ""}</div>
    ${o.notes ? `<h2>Примітки</h2>${esc(o.notes)}` : ""}
    <div class="sign"><div>Постачальник</div><div>Отримав</div></div>`);
}

tabLink($("#toCrm"), "sto-crm");
window.name = "sto-supply";
let qTimer = null;
$("#q").addEventListener("input", () => { limit = PAGE; clearTimeout(qTimer); qTimer = setTimeout(() => attempt(load), 200); });
$("#mode").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { mode = b.dataset.m; limit = PAGE; attempt(load); } });
$("#btnNew").onclick = () => S && openSupply(null);
load().catch(() => { $("#offline").hidden = false; });
setInterval(() => { if (!dlg.open && !cfm.open && !document.hidden) load().catch(() => {}); }, 15000);
