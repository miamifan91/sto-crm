"""Розрахунки замовлення-наряду. Уся арифметика CRM живе тут."""
import math

DEFAULT_PERCENT = 50     # частка майстра від вартості робіт, %
OVERRIDES = ("works_sum", "parts_sum", "total", "master_pay")   # підсумки, які можна змінити вручну


def num(v, name="число"):
    """Число з поля форми: приймає кому, пробіли; порожнє -> None."""
    s = str("" if v is None else v).replace("\u00a0", "").replace(" ", "").replace(",", ".")
    if not s:
        return None
    try:
        x = float(s)
    except ValueError:
        raise ValueError("Невірне значення «%s» (%s)" % (v, name))
    if not math.isfinite(x) or x < 0 or x > 1e9:
        raise ValueError("Невірне значення «%s» (%s)" % (v, name))
    return x


def r2(v):
    return math.floor(v * 100 + 0.5 + 1e-7) / 100


def clean(data):
    """Привести роботи, запчастини і ручні підсумки до чистого вигляду. Порожні рядки зникають."""
    works, parts = [], []
    for w in data.get("works") or []:
        name = str(w.get("name") or "").strip()
        price = num(w.get("price"), "ціна роботи")
        if name or price:
            qty = num(w.get("qty"), "кількість")
            works.append({"name": name, "qty": 1 if qty is None else qty, "price": price})
    for p in data.get("parts") or []:
        name = str(p.get("name") or "").strip()
        art = str(p.get("art") or "").strip()
        buy, price = num(p.get("buy"), "закупівля"), num(p.get("price"), "вартість запчастини")
        if name or art or price:
            qty = num(p.get("qty"), "кількість")
            parts.append({"name": name, "art": art, "qty": 1 if qty is None else qty,
                          # закупівлю більше не показуємо: зберігаємо введену раніше, і ключ потрібен версіям до 1.1
                          "buy": buy, "price": price, "got": bool(p.get("got"))})
    percent = num(data.get("percent"), "відсоток майстра")
    if percent is None:
        percent = DEFAULT_PERCENT
    if percent > 100:
        raise ValueError("Відсоток майстра не може бути більшим за 100")
    src = data.get("over") or {}
    over = {k: num(src.get(k), "підсумок") for k in OVERRIDES}
    return {"works": works, "parts": parts, "percent": percent,
            "discount": num(data.get("discount"), "знижка") or 0,
            "over": {k: v for k, v in over.items() if v is not None}}


def calculate(d):
    """d - результат clean(). Ручне значення замінює розрахункове, далі рахуємо вже від нього."""
    over = d["over"]
    auto, eff = {}, {}

    def put(key, value):
        auto[key] = r2(value)
        eff[key] = r2(over.get(key, value))

    put("works_sum", sum(w["qty"] * (w["price"] or 0) for w in d["works"]))
    put("parts_sum", sum(p["qty"] * (p["price"] or 0) for p in d["parts"]))
    put("total", max(eff["works_sum"] + eff["parts_sum"] - d.get("discount", 0), 0))
    put("master_pay", eff["works_sum"] * d["percent"] / 100)
    # заробіток СТО з робіт: знижка (і ручна зміна підсумку) зменшує його, запчастини не рахуються
    return dict(eff, auto=auto, discount=r2(max(eff["works_sum"] + eff["parts_sum"] - eff["total"], 0)),
                earn=round(eff["total"] - eff["parts_sum"] - eff["master_pay"], 2))


def clean_supply(data, today):
    """Деталі від постачальника. back - скільки повернули, back_at - коли."""
    parts = []
    for p in data.get("parts") or []:
        name, art = (str(p.get(k) or "").strip() for k in ("name", "art"))
        price = num(p.get("price"), "ціна деталі")
        if not (name or art or price):
            continue
        qty, back = num(p.get("qty"), "кількість"), num(p.get("back"), "повернення") or 0
        qty = 1 if qty is None else qty
        if back > qty:
            raise ValueError("«%s»: повернено більше, ніж замовлено" % (name or art or "Без назви"))
        parts.append({"name": name, "art": art, "qty": qty, "price": price, "got": bool(p.get("got")),
                      "back": back, "back_at": str(p.get("back_at") or today)[:10] if back else ""})
    return {"parts": parts}


def calc_supply(d, paid):
    """balance > 0 - СТО винне постачальнику, < 0 - постачальник винен СТО (повернули вже оплачене)."""
    total = r2(sum(r2(p["qty"] * (p["price"] or 0)) for p in d["parts"]))
    due = r2(sum(r2((p["qty"] - p["back"]) * (p["price"] or 0)) for p in d["parts"]))
    balance = round(due - paid, 2)
    # деталь без ціни: сума ще невідома, тому таке замовлення не закрите
    unknown = any(p["price"] is None and p["back"] < p["qty"] for p in d["parts"])
    return {"total": total, "back": round(total - due, 2), "due": due, "paid": paid, "balance": balance,
            "unknown": unknown, "closed": not balance and not unknown}
