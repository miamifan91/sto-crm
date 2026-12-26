"""Клієнти і машини збираються із замовлень, продажу запчастин і доданих вручну карток.

Клієнт - за телефоном (без телефону за ім'ям). Машина - за VIN, без нього за держномером."""
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
CAR = ("brand", "model", "car", "year", "plate", "vin", "mileage")

# Літери, однакові на вигляд у кирилиці та латиниці: номер «АА1234ВВ» знайдеться в будь-якій розкладці.
SAME = dict(zip("авекмнорстухі", "abekmhopctyxi"))
LETTERS = str.maketrans(SAME)
LOOKALIKE = str.maketrans("".join(SAME), "".join(SAME.values()), " -()+.")


def norm(s):
    return str(s).lower().translate(LOOKALIKE)


def phone_key(s):
    """Останні 9 цифр першого номера: «+38 067…» і «067…» - той самий телефон."""
    d = re.sub(r"\D", "", re.split(r"[,;/\n]", str(s).strip())[0])
    return d[-9:] if len(d) >= 5 else ""


def client_key(r):
    p, n = phone_key(r["phone"]), norm(r["client"])
    return "p" + p if p else "n" + n if n else ""


def _brands():
    with open(os.path.join(HERE, "static", "cars.json"), encoding="utf-8") as f:
        pairs = [(a.strip().lower().translate(LETTERS), b["n"]) for b in json.load(f)["brands"]
                 for a in [b["n"]] + b["a"].split(",") if a.strip()]
    return sorted(pairs, key=lambda p: -len(p[0]))


BRANDS = _brands()


def split_car(text):
    """«Шкода Octavia A7» -> («Skoda», «Octavia A7»). Невідома марка: усе лишається в моделі."""
    text = " ".join(str(text).split())
    low = text.lower().translate(LETTERS)
    for name, brand in BRANDS:
        if low.startswith(name) and not low[len(name):len(name) + 1].isalnum() and len(low) == len(text):
            return brand, text[len(name):].strip(" -,")
    return "", text


def join_car(brand, model):
    return (brand + " " + model).strip()


def by_client(rows):
    """rows - від найновіших до найстаріших. {ключ: рядки}"""
    res = {}
    for r in rows:
        k = client_key(r)
        if k:
            res.setdefault(k, []).append(r)
    return res


def by_car(rows):
    """Список машин, кожна - перелік її рядків. Спершу ті, де є VIN, потім лише номер, потім решта."""
    groups, vins, plates, names = [], {}, {}, {}

    def put(r, g):
        if g is None:
            g = []
            groups.append(g)
        g.append(r)
        if norm(r["vin"]):
            vins.setdefault(norm(r["vin"]), g)
        if norm(r["plate"]):
            plates.setdefault(norm(r["plate"]), g)
        if client_key(r) and norm(r["car"]):
            names.setdefault((client_key(r), norm(r["car"])), g)

    rest = []
    for r in rows:
        if norm(r["vin"]):
            put(r, vins.get(norm(r["vin"])))
        else:
            rest.append(r)
    last = []
    for r in rest:
        if norm(r["plate"]):
            put(r, plates.get(norm(r["plate"])))
        else:
            last.append(r)
    for r in last:
        if norm(r["car"]) and client_key(r):
            put(r, names.get((client_key(r), norm(r["car"]))))
    for g in groups:
        g.sort(key=lambda r: r["n"])          # n - порядковий номер рядка, 0 - найновіший
    return groups


def first(rows, key):
    return next((r[key] for r in rows if r[key]), "")


def about_client(rows):
    return {"ref": rows[0]["ref"], "client": first(rows, "client"), "phone": first(rows, "phone"),
            "last": max(r["date"] for r in rows), "count": sum(1 for r in rows if r["src"] != "cards")}


def about_car(rows):
    named = next((r for r in rows if r["car"]), rows[0])
    return dict({k: first(rows, k) for k in CAR}, brand=named["brand"], model=named["model"], car=named["car"],
                ref=rows[0]["ref"], last=max(r["date"] for r in rows),
                count=sum(1 for r in rows if r["src"] != "cards"))
