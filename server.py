#!/usr/bin/env python3
"""CRM для СТО - сервер. Лише стандартна бібліотека Python 3.8+.

  python server.py          робоча база (папка data), порт 8090
  python server.py --demo   вигадані дані (папка data-demo), порт 8091

Для щоденної роботи запускати run.py (або start-crm.bat): він уміє оновлювати CRM.
"""
import json
import os
import sqlite3
import sys
import threading
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # вбудований Python сам цього не робить
import calc  # noqa: E402
import parse  # noqa: E402
import people  # noqa: E402
import shortcuts  # noqa: E402
import window  # noqa: E402
import updater  # noqa: E402
from people import norm  # noqa: E402

DEMO = "--demo" in sys.argv
BASE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get("STO_DATA", os.path.join(BASE, "data-demo" if DEMO else "data"))
DB_PATH = os.path.join(DATA_DIR, "sto.db")
BACKUP_DIR = os.path.join(DATA_DIR, "backups")
STATIC = os.path.join(BASE, "static")
# Входу за паролем ще немає, тому CRM доступна лише на цьому комп'ютері.
HOST = "127.0.0.1"
PORT = int(os.environ.get("STO_PORT", "8091" if DEMO else "8090"))
BACKUP_KEEP = 60

STATUSES = [
    ("yard", "На майданчику"),
    ("parts", "Чекаємо запчастини"),
    ("post1", "Пост 1"),
    ("post2", "Пост 2"),
    ("ready", "На віддачу клієнту"),
    ("closed", "Закриті замовлення"),
    ("archive", "Архів"),
]
KEYS = [k for k, _ in STATUSES]
DONE = ("closed", "archive")
TEXT = ("brand", "model", "year", "plate", "vin", "mileage", "client", "phone", "master",
        "date_in", "promised", "complaint", "notes")
SUPPLY_TEXT = ("brand", "model", "year", "plate", "vin", "supplier", "date_in", "notes", "message")
SALE_TEXT = ("brand", "model", "year", "plate", "vin", "client", "phone", "date_in", "notes")
PAY = ("none", "part", "full")
SETTINGS = {"name": "СТО", "address": "", "phone": "",
            "masters": [{"name": "Майстер 1", "percent": 50}, {"name": "Майстер 2", "percent": 50}]}

os.makedirs(BACKUP_DIR, exist_ok=True)
if sys.stdout is None:                           # запуск без вікна: повідомлення йдуть у файл
    log_path = os.path.join(DATA_DIR, "crm.log")
    big = os.path.isfile(log_path) and os.path.getsize(log_path) > 1000000
    sys.stdout = sys.stderr = open(log_path, "w" if big else "a", encoding="utf-8", buffering=1)
os.environ.setdefault("STO_DATA", DATA_DIR)      # window.py зберігає тут вибір «вікно чи вкладка»
lock = threading.RLock()
con = sqlite3.connect(DB_PATH, check_same_thread=False)
con.row_factory = sqlite3.Row
con.execute("PRAGMA journal_mode=WAL")
con.execute("PRAGMA synchronous=FULL")
con.executescript("""
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL,
  deleted_from TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 1,
  car TEXT NOT NULL DEFAULT '', year TEXT NOT NULL DEFAULT '', plate TEXT NOT NULL DEFAULT '',
  vin TEXT NOT NULL DEFAULT '', mileage TEXT NOT NULL DEFAULT '',
  client TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
  master TEXT NOT NULL DEFAULT '',
  date_in TEXT NOT NULL DEFAULT '', promised TEXT NOT NULL DEFAULT '',
  complaint TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  pay TEXT NOT NULL DEFAULT 'none', prepaid REAL NOT NULL DEFAULT 0,
  closed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL, at TEXT NOT NULL, status_from TEXT, status_to TEXT
);
CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id=1), data TEXT NOT NULL);
-- запчастини на замовлення, без ремонту. status: open, given, trash
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL, deleted_from TEXT, rev INTEGER NOT NULL DEFAULT 1,
  brand TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', car TEXT NOT NULL DEFAULT '',
  year TEXT NOT NULL DEFAULT '', plate TEXT NOT NULL DEFAULT '', vin TEXT NOT NULL DEFAULT '',
  client TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
  date_in TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  pay TEXT NOT NULL DEFAULT 'none', prepaid REAL NOT NULL DEFAULT 0,
  given_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
-- клієнти і машини, додані вручну, без замовлення
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
  brand TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', car TEXT NOT NULL DEFAULT '',
  year TEXT NOT NULL DEFAULT '', plate TEXT NOT NULL DEFAULT '', vin TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
-- замовлення деталей у постачальника. status: open, trash; paid - скільки йому вже заплатили; message - вставлений текст
CREATE TABLE IF NOT EXISTS supplies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL, deleted_from TEXT, rev INTEGER NOT NULL DEFAULT 1,
  brand TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', car TEXT NOT NULL DEFAULT '',
  year TEXT NOT NULL DEFAULT '', plate TEXT NOT NULL DEFAULT '', vin TEXT NOT NULL DEFAULT '',
  supplier TEXT NOT NULL DEFAULT '', date_in TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, paid REAL NOT NULL DEFAULT 0, paid_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS blacklist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', vin TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL, created_at TEXT NOT NULL
);
""")
for column in {"brand", "model"} - {c["name"] for c in con.execute("PRAGMA table_info(orders)")}:
    con.execute("ALTER TABLE orders ADD COLUMN %s TEXT NOT NULL DEFAULT ''" % column)
for table in ("orders", "sales"):                # no_report=1 - прибрано зі звіту і зарплати
    if "no_report" not in {c["name"] for c in con.execute("PRAGMA table_info(%s)" % table)}:
        con.execute("ALTER TABLE %s ADD COLUMN no_report INTEGER NOT NULL DEFAULT 0" % table)
# До 1.1 марка і модель були одним полем car. Воно лишається, щоб попередня версія теж працювала з цією базою.
for row in con.execute("SELECT id, brand, model, car FROM orders").fetchall():
    if people.join_car(row["brand"], row["model"]) != row["car"]:
        pair = people.split_car(row["car"])
        con.execute("UPDATE orders SET brand=?, model=?, car=? WHERE id=?", pair + (people.join_car(*pair), row["id"]))
con.commit()


class Conflict(Exception):
    pass


def now():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def haystack(r):
    return "|".join(norm(r[k]) for k in ("id", "car", "plate", "vin", "client", "phone"))


def found(r, q):
    h = haystack(r)
    return all(norm(w) in h for w in q.split())


def out(r):
    o = dict(r)
    o["data"] = json.loads(o["data"])
    o["calc"] = c = calc.calculate(o["data"])
    paid = {"none": 0, "part": o["prepaid"], "full": c["total"]}[o["pay"]]
    o["debt"] = calc.r2(max(c["total"] - paid, 0))
    o["search"] = haystack(r)
    o["kind"] = "sale" if "given_at" in o else "repair"
    return o


def get(oid, table="orders"):
    r = con.execute("SELECT * FROM %s WHERE id=?" % table, (oid,)).fetchone()
    if not r:
        raise KeyError
    return r


def log(oid, old, new):
    con.execute("INSERT INTO history (order_id, at, status_from, status_to) VALUES (?,?,?,?)", (oid, now(), old, new))


def settings():
    r = con.execute("SELECT data FROM settings WHERE id=1").fetchone()
    return dict(SETTINGS, **(json.loads(r["data"]) if r else {}))


# ---------- API ----------

def api_state(q):
    text, limit = q.get("q", ""), max(1, int(q.get("limit", 20)))
    rows = con.execute("SELECT * FROM orders WHERE status NOT IN ('archive','trash') ORDER BY position, id").fetchall()
    arch = [r for r in con.execute("SELECT * FROM orders WHERE status='archive' ORDER BY closed_at DESC, id DESC")
            if found(r, text)]
    debts = api_debts()
    sales = [out(r) for r in con.execute("SELECT * FROM sales WHERE status='open'")]
    return {"version": updater.VERSION, "statuses": STATUSES, "settings": settings(), "demo": DEMO,
            "orders": [out(r) for r in rows],
            "archive": [out(r) for r in arch[:limit]], "archive_count": len(arch),
            "debt": calc.r2(sum(o["debt"] for o in debts["orders"] + debts["sales"])),
            "sales_wait": sum(1 for o in sales for p in o["data"]["parts"] if not p["got"]),
            "blacklist": [dict(b) for b in con.execute("SELECT * FROM blacklist ORDER BY id DESC")],
            "own_cars": own_cars()}


def day(v, name):
    v = str(v or "").strip()
    if v:
        try:
            datetime.strptime(v, "%Y-%m-%d")
        except ValueError:
            raise ValueError("Невірна дата: %s" % name)
    return v


def clean(body):
    f = clean_common(body, TEXT)
    if not f["car"]:
        raise ValueError("Вкажіть марку або модель авто")
    f["promised"] = day(f["promised"], "видача")
    return f


def clean_car(body, keys):
    f = {k: str(body.get(k) or "").strip() for k in keys}
    if not f["brand"] and not f["model"] and body.get("car"):
        f["brand"], f["model"] = people.split_car(body["car"])
    f["car"] = people.join_car(f["brand"], f["model"])
    f["plate"], f["vin"] = f["plate"].upper(), f["vin"].upper().replace(" ", "")
    return f


def clean_common(body, keys):
    """Спільне для наряду і замовлення запчастин."""
    f = clean_car(body, keys)
    f["date_in"] = day(f["date_in"], "надходження") or now()[:10]
    data = calc.clean(body.get("data") or {})
    c = calc.calculate(data)
    if data["discount"] > calc.r2(c["works_sum"] + c["parts_sum"]):
        raise ValueError("Знижка більша за суму замовлення")
    f["data"] = json.dumps(data, ensure_ascii=False)
    f["pay"] = body.get("pay") or "none"
    if f["pay"] not in PAY:
        raise ValueError("Невірна оплата")
    f["prepaid"] = calc.r2(calc.num(body.get("prepaid"), "передоплата") or 0) if f["pay"] == "part" else 0
    if f["pay"] == "part" and not f["prepaid"]:
        raise ValueError("Вкажіть суму передоплати")
    return f


def move(r, status):
    """Перенести в іншу колонку. Дата закриття ставиться один раз - коли машину віддали."""
    if status not in KEYS:
        raise ValueError("Невірний статус")
    if r["status"] == "trash":
        raise ValueError("Замовлення в кошику")
    if status == r["status"]:
        return
    closed = (r["closed_at"] or now()) if status in DONE else None
    pos = con.execute("SELECT COALESCE(MAX(position),0)+1 FROM orders").fetchone()[0]
    con.execute("UPDATE orders SET status=?, closed_at=?, position=?, updated_at=?, no_report=?, rev=rev+1 WHERE id=?",
                (status, closed, pos, now(), r["no_report"] if closed else 0, r["id"]))
    log(r["id"], r["status"], status)


def api_create(body):
    f = clean(body)
    status = body.get("status") or "yard"
    if status not in KEYS:
        raise ValueError("Невірний статус")
    t = now()
    f.update(status=status, created_at=t, updated_at=t, closed_at=t if status in DONE else None,
             position=con.execute("SELECT COALESCE(MAX(position),0)+1 FROM orders").fetchone()[0])
    oid = con.execute("INSERT INTO orders (%s) VALUES (%s)" % (",".join(f), ",".join("?" * len(f))),
                      list(f.values())).lastrowid
    log(oid, None, status)
    return out(get(oid))


def api_update(oid, body):
    r = get(oid)
    if r["status"] == "trash":
        raise ValueError("Замовлення в кошику")
    if body.get("rev") != r["rev"]:
        raise Conflict("Це замовлення щойно змінили в іншому вікні. Закрийте картку і відкрийте її знову.")
    f = clean(body)
    f["updated_at"] = now()
    con.execute("UPDATE orders SET %s, rev=rev+1 WHERE id=?" % ",".join(k + "=?" for k in f), list(f.values()) + [oid])
    move(r, body.get("status") or r["status"])
    return out(get(oid))


def api_move(oid, body):
    move(get(oid), body.get("status"))
    return out(get(oid))


def api_paid(oid, body, table="orders"):
    get(oid, table)
    con.execute("UPDATE %s SET pay='full', prepaid=0, updated_at=?, rev=rev+1 WHERE id=?" % table, (now(), oid))
    return out(get(oid, table))


def api_got(oid, body, table="orders"):
    """Позначити одну запчастину отриманою або зняти позначку."""
    r = get(oid, table)
    data = json.loads(r["data"])
    i = body.get("index")
    if r["status"] == "trash" or body.get("rev") != r["rev"] or type(i) is not int or not 0 <= i < len(data["parts"]):
        raise Conflict("Це замовлення щойно змінили в іншому вікні. Список оновлено, перевірте його.")
    data["parts"][i]["got"] = bool(body.get("got"))
    con.execute("UPDATE %s SET data=?, updated_at=?, rev=rev+1 WHERE id=?" % table,
                (json.dumps(data, ensure_ascii=False), now(), oid))
    return out(get(oid, table))


def api_delete(oid, table="orders"):
    r = get(oid, table)
    if r["status"] != "trash":
        con.execute("UPDATE %s SET deleted_from=status, status='trash', updated_at=?, rev=rev+1 WHERE id=?" % table, (now(), oid))
        if table == "orders":
            log(oid, r["status"], "trash")
    return {"ok": True}


def api_restore(oid, body, table="orders"):
    r = get(oid, table)
    if r["status"] == "trash":
        con.execute("UPDATE %s SET status=deleted_from, deleted_from=NULL, updated_at=?, rev=rev+1 WHERE id=?" % table, (now(), oid))
        if table == "orders":
            log(oid, "trash", r["deleted_from"])
    return out(get(oid, table))


def api_trash():
    return {t: [out(r) for r in con.execute("SELECT * FROM %s WHERE status='trash' ORDER BY updated_at DESC" % t)]
            for t in ("orders", "sales")}


def api_debts():
    """Борг - усе, що ще не сплачено, у будь-якій колонці. Кошик не рахуємо."""
    return {t: [o for o in map(out, con.execute("SELECT * FROM %s WHERE status!='trash' AND pay!='full' ORDER BY id" % t))
                if o["debt"] > 0] for t in ("orders", "sales")}


# ---------- запчастини на замовлення, без ремонту ----------

def clean_sale(body):
    f = clean_common(dict(body, data=dict(body.get("data") or {}, works=[], over={}, percent=0)), SALE_TEXT)
    if not f["client"] and not f["phone"]:
        raise ValueError("Вкажіть ім'я або телефон клієнта")
    if not json.loads(f["data"])["parts"]:
        raise ValueError("Додайте хоча б одну запчастину")
    return f


def given(r, status):
    if status not in ("open", "given"):
        raise ValueError("Невірний статус")
    if r["status"] == "trash":
        raise ValueError("Замовлення в кошику")
    if status != r["status"]:
        con.execute("UPDATE sales SET status=?, given_at=?, updated_at=?, no_report=0, rev=rev+1 WHERE id=?",
                    (status, now() if status == "given" else None, now(), r["id"]))


def api_sale_create(body):
    f = clean_sale(body)
    f.update(status="open", created_at=now(), updated_at=now())
    oid = con.execute("INSERT INTO sales (%s) VALUES (%s)" % (",".join(f), ",".join("?" * len(f))), list(f.values())).lastrowid
    given(get(oid, "sales"), body.get("status") or "open")
    return out(get(oid, "sales"))


def api_sale_update(oid, body):
    r = get(oid, "sales")
    if r["status"] == "trash":
        raise ValueError("Замовлення в кошику")
    if body.get("rev") != r["rev"]:
        raise Conflict("Це замовлення щойно змінили в іншому вікні. Закрийте його і відкрийте знову.")
    f = clean_sale(body)
    f["updated_at"] = now()
    con.execute("UPDATE sales SET %s, rev=rev+1 WHERE id=?" % ",".join(k + "=?" for k in f), list(f.values()) + [oid])
    given(r, body.get("status") or r["status"])
    return out(get(oid, "sales"))


def api_sale_given(oid, body):
    given(get(oid, "sales"), body.get("status"))
    return out(get(oid, "sales"))


def api_parts(q):
    """Запчастини з нарядів і на замовлення, за клієнтами. Без all - лише те, що ще не отримано чи не видано."""
    text, limit = q.get("q", ""), max(1, int(q.get("limit", 30)))
    rows = [r for t in ("orders", "sales") for r in con.execute("SELECT * FROM %s WHERE status!='trash'" % t)]
    groups = {}
    for o in sorted(map(out, rows), key=lambda o: (o["date_in"], o["created_at"]), reverse=True):
        parts = o["data"]["parts"]
        if not parts:
            continue
        if not q.get("all") and (o["status"] != "open" if o["kind"] == "sale" else
                                 o["status"] in DONE or all(p["got"] for p in parts)):
            continue
        h = o["search"] + "|" + "|".join(norm(p["name"] + "|" + p["art"]) for p in parts)
        if all(norm(w) in h for w in text.split()):
            groups.setdefault(people.client_key(o) or (o["kind"], o["id"]), []).append(o)
    return {"count": len(groups), "groups": list(groups.values())[:limit]}


# ---------- постачання: рахунки з постачальником, із нарядами не пов'язані ----------

def own_cars():
    return [list(c) for c in con.execute("SELECT brand, model FROM orders UNION SELECT brand, model FROM sales"
                                         " UNION SELECT brand, model FROM cards UNION SELECT brand, model FROM supplies")]


def out_supply(r):
    o = dict(r, data=json.loads(r["data"]))
    o["calc"] = calc.calc_supply(o["data"], o["paid"])
    return o


def saved_supply(oid):
    """Після кожної зміни: розраховане замовлення отримує дату і йде в архів, інакше повертається в роботу."""
    o = out_supply(get(oid, "supplies"))
    con.execute("UPDATE supplies SET paid_at=? WHERE id=?", ((o["paid_at"] or now()) if o["calc"]["closed"] else None, oid))
    return out_supply(get(oid, "supplies"))


def clean_supply(body):
    f = clean_car(body, SUPPLY_TEXT)
    f["supplier"] = " ".join(f["supplier"].split())
    f["date_in"] = day(f["date_in"], "замовлення") or now()[:10]
    data = calc.clean_supply(body.get("data") or {}, now()[:10])
    if not data["parts"]:
        raise ValueError("Додайте хоча б одну деталь")
    if not (f["car"] or f["plate"] or f["vin"]):
        raise ValueError("Вкажіть машину: марку, модель, держномер або VIN")
    f["data"] = json.dumps(data, ensure_ascii=False)
    f["paid"] = calc.r2(calc.num(body.get("paid"), "сплачено") or 0)
    return f


def api_supplies(q):
    """Замовлення і борги за постачальниками. Борг рахуємо за всіма, а не лише за знайденими."""
    text, limit = q.get("q", ""), max(1, int(q.get("limit", 20)))
    mode = q.get("mode") if q.get("mode") in ("archive", "trash") else "work"
    rows = [out_supply(r) for r in con.execute("SELECT * FROM supplies ORDER BY date_in DESC, id DESC")]
    alive_rows = [o for o in rows if o["status"] != "trash"]
    names = {}
    for o in alive_rows:
        s = names.setdefault(norm(o["supplier"]), {"key": norm(o["supplier"]), "name": o["supplier"], "count": 0, "open": 0, "balance": 0})
        s["count"] += 1
        s["open"] += bool(o["calc"]["balance"])
        s["balance"] = round(s["balance"] + o["calc"]["balance"], 2)
    res = {"work": [], "archive": [], "trash": []}
    for o in rows:
        if "supplier" in q and norm(o["supplier"]) != q["supplier"]:
            continue
        h = "|".join(norm(x) for x in [o["id"], o["car"], o["plate"], o["vin"], o["supplier"]]
                     + [p["name"] + "|" + p["art"] for p in o["data"]["parts"]])
        if all(norm(w) in h for w in text.split()):
            res["trash" if o["status"] == "trash" else "archive" if o["calc"]["closed"] else "work"].append(o)
    res["archive"].sort(key=lambda o: o["paid_at"] or "", reverse=True)
    found_rows = res[mode]
    return {"version": updater.VERSION, "settings": settings(), "demo": DEMO, "own_cars": own_cars(), "blacklist": [],
            "counts": {k: len(v) for k, v in res.items()}, "sum": calc.r2(sum(o["calc"]["due"] for o in found_rows)),
            "count": len(found_rows), "list": found_rows[:limit], "balance": round(sum(s["balance"] for s in names.values()), 2),
            "suppliers": sorted(names.values(), key=lambda s: (not s["name"], s["name"].lower()))}


def api_supply_create(body):
    f = clean_supply(body)
    f.update(status="open", created_at=now(), updated_at=now())
    oid = con.execute("INSERT INTO supplies (%s) VALUES (%s)" % (",".join(f), ",".join("?" * len(f))), list(f.values())).lastrowid
    return saved_supply(oid)


def api_supply_update(oid, body):
    r = get(oid, "supplies")
    if r["status"] == "trash":
        raise ValueError("Замовлення в кошику")
    if body.get("rev") != r["rev"]:
        raise Conflict("Це замовлення щойно змінили в іншому вікні. Закрийте його і відкрийте знову.")
    f = clean_supply(body)
    f["updated_at"] = now()
    con.execute("UPDATE supplies SET %s, rev=rev+1 WHERE id=?" % ",".join(k + "=?" for k in f), list(f.values()) + [oid])
    return saved_supply(oid)


def settle(r):
    due = out_supply(r)["calc"]["due"]
    con.execute("UPDATE supplies SET paid=?, updated_at=?, rev=rev+1 WHERE id=?", (due, now(), r["id"]))
    return saved_supply(r["id"])


def api_supply_paid(oid, body):
    """Розрахувалися за замовлення: доплатили або забрали гроші за повернене."""
    r = get(oid, "supplies")
    if r["status"] == "trash" or body.get("rev") != r["rev"]:
        raise Conflict("Це замовлення щойно змінили в іншому вікні. Перевірте суму ще раз.")
    if body.get("undo") is True:                 # оплату позначили помилково
        con.execute("UPDATE supplies SET paid=0, updated_at=?, rev=rev+1 WHERE id=?", (now(), oid))
        return saved_supply(oid)
    return settle(r)


def api_supply_settle(body):
    """Розрахувалися з постачальником за все. balance - сума, яку бачили на екрані."""
    rows = [r for r in con.execute("SELECT * FROM supplies WHERE status!='trash'").fetchall()
            if norm(r["supplier"]) == body.get("supplier")]
    if round(sum(out_supply(r)["calc"]["balance"] for r in rows), 2) != body.get("balance"):
        raise Conflict("Сума щойно змінилася. Перевірте її і повторіть.")
    for r in rows:
        if out_supply(r)["calc"]["balance"]:
            settle(r)
    return {"ok": True}


def api_supply_restore(oid):
    if get(oid, "supplies")["status"] == "trash":
        con.execute("UPDATE supplies SET status=deleted_from, deleted_from=NULL, updated_at=?, rev=rev+1 WHERE id=?", (now(), oid))
    return out_supply(get(oid, "supplies"))


def api_supply_parse(body):
    """Розібрати повідомлення. Порожні поля машини доповнюються з бази CRM за VIN або держномером."""
    res = parse.parse(str(body.get("text") or "")[:20000])
    vin, plate = norm(res["vin"] or body.get("vin") or ""), norm(res["plate"] or body.get("plate") or "")
    res["known"] = {}
    for g in people.by_car(alive(sources())) if vin or plate else []:
        if any(vin and norm(r["vin"]) == vin or plate and norm(r["plate"]) == plate and not (vin and norm(r["vin"])) for r in g):
            c = people.about_car(g)
            res["known"] = {k: c[k] for k in ("brand", "model", "year", "plate", "vin")}
            break
    return res


# ---------- клієнти, машини, чорний список ----------

def sources():
    """Усі рядки, де є клієнт або машина, від найновіших. ref («orders-5») незмінний, за ним і шукаємо."""
    rows = []
    for t in ("orders", "sales", "cards"):
        for r in con.execute("SELECT * FROM " + t):
            d = {k: r[k] if k in r.keys() else "" for k in people.CAR + ("client", "phone")}
            d.update(src=t, id=r["id"], ref="%s-%d" % (t, r["id"]), at=r["created_at"],
                     date=r["date_in"] if t != "cards" else "", trash=t != "cards" and r["status"] == "trash")
            rows.append(d)
    rows.sort(key=lambda d: (d["date"] or d["at"][:10], d["at"]), reverse=True)
    for n, d in enumerate(rows):
        d["n"] = n
    return rows


def alive(rows):
    return [r for r in rows if not r["trash"]]


def group(kind, ref):
    """Група рядків одного клієнта чи однієї машини разом із кошиком."""
    rows = sources()
    groups = list(people.by_client(rows).values()) if kind == "client" else people.by_car(rows)
    for g in groups:
        if any(r["ref"] == ref for r in g) and alive(g):
            return g, groups
    raise KeyError


def listing(kind, q):
    text, limit = q.get("q", ""), max(1, int(q.get("limit", 50)))
    rows = alive(sources())
    res = []
    for g in (people.by_client(rows).values() if kind == "client" else people.by_car(rows)):
        h = "|".join({norm(r[k]) for r in g for k in ("client", "phone", "car", "vin", "plate") if r[k]})
        if all(norm(w) in h for w in text.split()):
            res.append(g)
    res.sort(key=lambda g: (max(r["date"] for r in g), g[0]["at"]), reverse=True)
    return {"count": len(res), "list": [whole(kind, g) for g in res[:limit]]}


def whole(kind, g):
    if kind == "client":
        return dict(people.about_client(g), cars=[people.about_car(c) for c in people.by_car(g)])
    return dict(people.about_car(g), owners=[people.about_client(c) for c in people.by_client(g).values()])


def api_group(kind, q):
    g, _ = group(kind, q.get("ref"))
    g = alive(g)
    res = whole(kind, g)
    for t in ("orders", "sales"):
        res[t] = [out(get(r["id"], t)) for r in g if r["src"] == t]
    res["debt"] = calc.r2(sum(o["debt"] for o in res["orders"] + res["sales"]))
    return res


def api_group_update(kind, body):
    """Виправити дані клієнта чи машини одразу в усіх їхніх замовленнях."""
    g, groups = group(kind, body.get("ref"))
    if kind == "client":
        f = {k: str(body.get(k) or "").strip() for k in ("client", "phone")}
        key = people.client_key(f)
        if not key:
            raise ValueError("Вкажіть ім'я або телефон")
        other = next((x for x in groups if x is not g and alive(x) and people.client_key(x[0]) == key), None)
    else:
        f = clean_car(body, ("brand", "model", "year", "plate", "vin"))
        if not f["car"]:
            raise ValueError("Вкажіть марку або модель авто")
        vin, plate = norm(f["vin"]), norm(f["plate"])
        other = next((x for x in groups if x is not g and alive(x) and any(
            (vin and norm(r["vin"]) == vin) or (plate and norm(r["plate"]) == plate and not (vin and norm(r["vin"])))
            for r in x)), None)
    if other and not body.get("merge"):
        name = people.first(other, "client") or people.first(other, "phone") if kind == "client" else people.first(other, "car")
        return {"exists": name}
    # запис у чорному списку переходить на новий телефон або VIN, інакше попередження зникло б
    column, key = ("phone", people.phone_key) if kind == "client" else ("vin", norm)
    old = {key(r[column]) for r in g} - {""}
    for b in con.execute("SELECT * FROM blacklist").fetchall() if key(f[column]) else []:
        if key(b[column]) in old:
            con.execute("UPDATE blacklist SET %s=? WHERE id=?" % column, (f[column], b["id"]))
    for r in g:
        con.execute("UPDATE %s SET %s, updated_at=?%s WHERE id=?" % (
            r["src"], ",".join(k + "=?" for k in f), "" if r["src"] == "cards" else ", rev=rev+1"),
            list(f.values()) + [now(), r["id"]])
    return api_group(kind, {"ref": body["ref"]})


def api_group_delete(kind, body):
    """Прибрати додане вручну. Клієнт чи машина із замовленнями лишаються."""
    g, _ = group(kind, body.get("ref"))
    if any(r["src"] != "cards" for r in g):
        raise ValueError("Є замовлення, тому видалити не можна")
    for r in g:
        if r["car"] if kind == "client" else r["client"] or r["phone"]:
            keys = ("client", "phone") if kind == "client" else ("brand", "model", "car", "year", "plate", "vin")
            con.execute("UPDATE cards SET %s WHERE id=?" % ",".join(k + "=''" for k in keys), (r["id"],))
        else:
            con.execute("DELETE FROM cards WHERE id=?", (r["id"],))
    return {"ok": True}


def api_card_create(body):
    f = clean_car(body, ("brand", "model", "year", "plate", "vin", "client", "phone"))
    key = people.client_key(f)
    if not key and not f["car"]:
        raise ValueError("Вкажіть ім'я або телефон" if body.get("kind") == "client" else "Вкажіть марку або модель авто")
    if (f["plate"] or f["vin"]) and not f["car"]:
        raise ValueError("Вкажіть марку або модель авто")
    if body.get("kind") == "car" and not (f["vin"] or f["plate"] or key):
        raise ValueError("Вкажіть VIN, держномер або власника")
    rows = alive(sources())
    new = dict(f, src="cards", id=0, ref="new", date="", at="", n=len(rows), mileage="")
    mine = people.by_client(rows).get(key, [])
    same = next((c for c in people.by_car(rows + [new]) if new in c), [])
    if (not key or mine) and (not f["car"] or any(r in mine or not key for r in same if r is not new)):
        raise ValueError("Такий клієнт уже є в базі" if not f["car"] else "Така машина вже є в базі")
    f["created_at"] = f["updated_at"] = now()
    cid = con.execute("INSERT INTO cards (%s) VALUES (%s)" % (",".join(f), ",".join("?" * len(f))), list(f.values())).lastrowid
    return {"ref": "cards-%d" % cid}


def api_black_save(body):
    f = {k: str(body.get(k) or "").strip() for k in ("name", "phone", "vin", "reason")}
    f["vin"] = f["vin"].upper().replace(" ", "")
    if not people.phone_key(f["phone"]) and not f["vin"]:
        raise ValueError("Вкажіть телефон або VIN: за ними CRM впізнає клієнта")
    if not f["reason"]:
        raise ValueError("Вкажіть причину")
    if body.get("id"):
        get(body["id"], "blacklist")
        con.execute("UPDATE blacklist SET name=?, phone=?, vin=?, reason=? WHERE id=?", list(f.values()) + [body["id"]])
    else:
        con.execute("INSERT INTO blacklist (name, phone, vin, reason, created_at) VALUES (?,?,?,?,?)", list(f.values()) + [now()])
    return {"ok": True}


def api_black_delete(bid):
    get(bid, "blacklist")
    con.execute("DELETE FROM blacklist WHERE id=?", (bid,))
    return {"ok": True}


def same_car(a, b):
    return any(norm(a[k]) and norm(a[k]) == norm(b[k]) for k in ("vin", "plate"))


def api_extra(oid):
    """Рух замовлення по колонках і попередні візити цієї машини."""
    r = get(oid)
    hist = con.execute("SELECT at, status_from, status_to FROM history WHERE order_id=? ORDER BY id", (oid,))
    rows = con.execute("SELECT * FROM orders WHERE status!='trash' AND id!=? ORDER BY date_in DESC, id DESC", (oid,))
    return {"history": [dict(h) for h in hist], "visits": [out(x) for x in rows if same_car(r, x)]}


def api_cars(q):
    """Машини, які вже були на СТО: щоб не вводити дані вдруге."""
    text, res = q.get("q", "").strip(), []
    if len(text) < 2:
        return {"cars": []}
    for g in people.by_car(alive(sources())):
        if found(dict(people.about_car(g), id="", client=g[0]["client"], phone=g[0]["phone"]), text):
            res.append(dict(people.about_car(g), client=g[0]["client"], phone=g[0]["phone"], n=g[0]["n"]))
    return {"cars": sorted(res, key=lambda c: c["n"])[:6]}


def api_report(q):
    """Видане за період: роботи, запчастини, зарплата майстрів, заробіток СТО з робіт."""
    a, b = day(q.get("from"), "з"), day(q.get("to"), "по")
    if not a or not b or a > b:
        raise ValueError("Перевірте дати періоду")
    rows = con.execute("SELECT * FROM orders WHERE status IN ('closed','archive') AND substr(closed_at,1,10) BETWEEN ? AND ?"
                       " ORDER BY closed_at, id", (a, b))
    orders = [out(r) for r in rows]
    sales = [out(r) for r in con.execute("SELECT * FROM sales WHERE status='given' AND substr(given_at,1,10) BETWEEN ? AND ?"
                                         " ORDER BY given_at, id", (a, b))]
    skipped = [o for o in orders + sales if o["no_report"]]
    orders, sales = ([o for o in x if not o["no_report"]] for x in (orders, sales))
    masters = {}
    for o in orders:
        m = masters.setdefault(o["master"], {"name": o["master"], "count": 0, "works_sum": 0, "master_pay": 0})
        m["count"] += 1
        for k in ("works_sum", "master_pay"):
            m[k] = calc.r2(m[k] + o["calc"][k])
    return {"from": a, "to": b, "orders": orders, "masters": sorted(masters.values(), key=lambda m: m["name"]),
            "skipped": skipped, "sales": sales, "sales_sum": calc.r2(sum(o["calc"]["total"] for o in sales)),
            "sum": {k: round(sum(o["calc"][k] for o in orders), 2)
                    for k in ("total", "works_sum", "parts_sum", "discount", "master_pay", "earn")}}


def api_no_report(oid, body, table="orders"):
    """Прибрати зі звіту або повернути. Саме замовлення не змінюється, тому rev лишається."""
    get(oid, table)
    con.execute("UPDATE %s SET no_report=? WHERE id=?" % table, (int(body.get("skip") is True), oid))
    return out(get(oid, table))


def api_settings(body):
    masters = []
    for m in body.get("masters") or []:
        name = str(m.get("name") or "").strip()
        if name:
            p = calc.num(m.get("percent"), "відсоток майстра")
            if p is not None and p > 100:
                raise ValueError("Відсоток майстра не може бути більшим за 100")
            masters.append({"name": name, "percent": calc.DEFAULT_PERCENT if p is None else p})
    s = {k: str(body.get(k) or "").strip() for k in ("name", "address", "phone")}
    s["masters"] = masters
    con.execute("INSERT OR REPLACE INTO settings (id, data) VALUES (1, ?)", (json.dumps(s, ensure_ascii=False),))
    return settings()


def api_archive_closed(body):
    rows = con.execute("SELECT * FROM orders WHERE status='closed'").fetchall()
    for r in rows:
        move(r, "archive")
    return {"count": len(rows)}


def route(method, path, q, body):
    p = path.strip("/").split("/")[1:]
    if len(p) == 1:
        fn = {("GET", "state"): lambda: api_state(q), ("GET", "trash"): api_trash, ("GET", "debts"): api_debts,
              ("GET", "cars"): lambda: api_cars(q), ("GET", "report"): lambda: api_report(q),
              ("POST", "orders"): lambda: api_create(body), ("PUT", "settings"): lambda: api_settings(body),
              ("POST", "archive_closed"): lambda: api_archive_closed(body),
              ("GET", "supplies"): lambda: api_supplies(q), ("POST", "supplies"): lambda: api_supply_create(body),
              ("POST", "supply_parse"): lambda: api_supply_parse(body), ("POST", "supply_settle"): lambda: api_supply_settle(body),
              ("POST", "supply_calc"): lambda: calc.calc_supply(calc.clean_supply(body, now()[:10]),
                                                                calc.r2(calc.num(body.get("paid"), "сплачено") or 0)),
              ("POST", "sales"): lambda: api_sale_create(body), ("GET", "parts"): lambda: api_parts(q),
              ("GET", "clients"): lambda: listing("client", q), ("GET", "vehicles"): lambda: listing("car", q),
              ("GET", "client"): lambda: api_group("client", q), ("GET", "vehicle"): lambda: api_group("car", q),
              ("PUT", "client"): lambda: api_group_update("client", body),
              ("PUT", "vehicle"): lambda: api_group_update("car", body),
              ("DELETE", "client"): lambda: api_group_delete("client", body),
              ("DELETE", "vehicle"): lambda: api_group_delete("car", body),
              ("POST", "cards"): lambda: api_card_create(body), ("POST", "blacklist"): lambda: api_black_save(body),
              ("POST", "calc"): lambda: calc.calculate(calc.clean(body))}.get((method, p[0]))
        if fn:
            return fn()
    if len(p) == 2 and p[0] == "blacklist" and p[1].isdigit() and method == "DELETE":
        return api_black_delete(int(p[1]))
    if len(p) >= 2 and p[0] == "supplies" and p[1].isdigit():
        oid = int(p[1])
        if len(p) == 2 and method == "PUT":
            return api_supply_update(oid, body)
        if len(p) == 2 and method == "DELETE":
            return api_delete(oid, "supplies")
        if len(p) == 3 and method == "POST" and p[2] == "paid":
            return api_supply_paid(oid, body)
        if len(p) == 3 and method == "POST" and p[2] == "restore":
            return api_supply_restore(oid)
    if len(p) >= 2 and p[0] == "sales" and p[1].isdigit():
        oid = int(p[1])
        if len(p) == 2 and method == "PUT":
            return api_sale_update(oid, body)
        if len(p) == 2 and method == "DELETE":
            return api_delete(oid, "sales")
        if len(p) == 3 and method == "POST" and p[2] in ("paid", "got", "restore", "given", "report"):
            return {"paid": lambda: api_paid(oid, body, "sales"), "got": lambda: api_got(oid, body, "sales"),
                    "report": lambda: api_no_report(oid, body, "sales"),
                    "restore": lambda: api_restore(oid, body, "sales"), "given": lambda: api_sale_given(oid, body)}[p[2]]()
    if len(p) >= 2 and p[0] == "orders" and p[1].isdigit():
        oid = int(p[1])
        if len(p) == 2 and method == "GET":
            return out(get(oid))
        if len(p) == 2 and method == "PUT":
            return api_update(oid, body)
        if len(p) == 2 and method == "DELETE":
            return api_delete(oid)
        if len(p) == 3 and method == "GET" and p[2] == "extra":
            return api_extra(oid)
        if len(p) == 3 and method == "POST" and p[2] in ("move", "paid", "got", "restore", "report"):
            return {"move": api_move, "paid": api_paid, "got": api_got, "restore": api_restore,
                    "report": api_no_report}[p[2]](oid, body)
    raise KeyError


# ---------- HTTP ----------

FILES = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "application/javascript"),
         "/common.js": ("common.js", "application/javascript"), "/supply": ("supply.html", "text/html"),
         "/supply.js": ("supply.js", "application/javascript"),
         "/lists.js": ("lists.js", "application/javascript"), "/cars.json": ("cars.json", "application/json"),
         "/style.css": ("style.css", "text/css"), "/favicon.svg": ("favicon.svg", "image/svg+xml"),
         "/supply.svg": ("supply.svg", "image/svg+xml")}


class Handler(BaseHTTPRequestHandler):
    server_version = "StoCRM"

    def log_message(self, fmt, *args):
        pass

    def reply(self, code, data, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def reply_json(self, code, obj):
        self.reply(code, json.dumps(obj, ensure_ascii=False).encode(), "application/json")

    def handle_any(self):
        u = urlparse(self.path)
        # чужа сторінка в браузері не повинна діставатися до бази
        if self.headers.get("Host", "").rsplit(":", 1)[0] not in ("localhost", "127.0.0.1"):
            return self.reply_json(403, {"error": "Доступ лише з цього комп'ютера"})
        if self.command == "GET" and u.path in FILES:
            name, ctype = FILES[u.path]
            with open(os.path.join(STATIC, name), "rb") as f:
                return self.reply(200, f.read(), ctype)
        if not u.path.startswith("/api/"):
            return self.reply_json(404, {"error": "Не знайдено"})
        if self.command != "GET" and self.headers.get("Content-Type") != "application/json":
            return self.reply_json(415, {"error": "Очікується JSON"})
        try:
            size = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(size)) if size else {}
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            if u.path == "/api/update":              # мережа може бути повільною, базу не блокуємо
                if self.command == "GET":
                    return self.reply_json(200, updater.check(force="force=1" in u.query))
                self.reply_json(200, updater.install(lambda: backup("before_%s.db" % updater.VERSION)))
                threading.Timer(0.5, leave, (updater.RESTART,)).start()
                return
            if u.path == "/api/launch":              # ярлики для запуску без чорного вікна
                if self.command == "POST":
                    shortcuts.change(body.get("kind"), body.get("on") is True, DEMO)
                return self.reply_json(200, shortcuts.state(DEMO))
            if u.path == "/api/focus" and self.command == "POST":     # показати вже відкрите вікно CRM
                page = body.get("page")
                ok = page in window.TITLES and window.focus(window.title_of(page, DEMO))
                return self.reply_json(200, {"ok": ok})
            if u.path == "/api/stop" and self.command == "POST":
                self.reply_json(200, {"ok": True})
                threading.Timer(0.5, leave, (0,)).start()
                return
            with lock:
                try:
                    res = route(self.command, u.path, q, body)
                    con.commit()
                except BaseException:
                    con.rollback()
                    raise
            self.reply_json(200, res)
        except Conflict as e:
            self.reply_json(409, {"error": str(e)})
        except ValueError as e:
            self.reply_json(400, {"error": str(e)})
        except KeyError:
            self.reply_json(404, {"error": "Не знайдено"})
        except Exception as e:  # noqa
            print("error:", repr(e), flush=True)
            self.reply_json(500, {"error": "Помилка сервера: %s" % e})

    do_GET = do_POST = do_PUT = do_DELETE = handle_any


class Server(ThreadingHTTPServer):
    # у Windows інакше дві копії CRM сіли б на один порт і одну базу
    allow_reuse_address = os.name != "nt"


def leave(code):
    """Закрити базу і вийти. З кодом RESTART run.py запустить нову версію."""
    lock.acquire()
    con.close()
    os._exit(code)


def backup(name=None):
    """Одна копія на день; остання версія дня замінює попередню. З name - окрема копія перед оновленням."""
    dst = os.path.join(BACKUP_DIR, name or "sto_%s.db" % now()[:10])
    tmp = sqlite3.connect(dst + ".tmp")
    with lock:
        con.backup(tmp)
    tmp.close()
    os.replace(dst + ".tmp", dst)
    for f in sorted(f for f in os.listdir(BACKUP_DIR) if f.startswith("sto_") and f.endswith(".db"))[:-BACKUP_KEEP]:
        os.remove(os.path.join(BACKUP_DIR, f))


def backup_loop():
    while True:
        try:
            backup()
        except Exception as e:  # noqa
            print("backup error:", e, flush=True)
        time.sleep(3600)


if __name__ == "__main__":
    url = "http://localhost:%d" % PORT
    try:
        srv = Server((HOST, PORT), Handler)
    except OSError:
        print("Порт %d зайнятий: можливо, CRM уже запущена. %s" % (PORT, url))
        sys.exit(3)
    try:
        shortcuts.refresh()
    except OSError as e:
        print("launcher:", e, flush=True)
    if DEMO:
        import demo
        with lock:
            demo.seed(sys.modules[__name__])
    threading.Thread(target=backup_loop, daemon=True).start()
    print("CRM СТО: %s   база: %s" % (url, DB_PATH), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
