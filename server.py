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
import shortcuts  # noqa: E402
import updater  # noqa: E402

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
TEXT = ("car", "year", "plate", "vin", "mileage", "client", "phone", "master",
        "date_in", "promised", "complaint", "notes")
PAY = ("none", "part", "full")
SETTINGS = {"name": "СТО", "address": "", "phone": "",
            "masters": [{"name": "Майстер 1", "percent": 50}, {"name": "Майстер 2", "percent": 50}]}

os.makedirs(BACKUP_DIR, exist_ok=True)
if sys.stdout is None:                           # запуск без вікна: повідомлення йдуть у файл
    log_path = os.path.join(DATA_DIR, "crm.log")
    big = os.path.isfile(log_path) and os.path.getsize(log_path) > 1000000
    sys.stdout = sys.stderr = open(log_path, "w" if big else "a", encoding="utf-8", buffering=1)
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
""")
con.commit()


class Conflict(Exception):
    pass


def now():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


# Літери, однакові на вигляд у кирилиці та латиниці: номер «АА1234ВВ» знайдеться в будь-якій розкладці.
LOOKALIKE = str.maketrans("авекмнорстухі", "abekmhopctyxi", " -()+.")


def norm(s):
    return str(s).lower().translate(LOOKALIKE)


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
    return o


def get(oid):
    r = con.execute("SELECT * FROM orders WHERE id=?", (oid,)).fetchone()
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
    return {"version": updater.VERSION, "statuses": STATUSES, "settings": settings(), "demo": DEMO,
            "orders": [out(r) for r in rows],
            "archive": [out(r) for r in arch[:limit]], "archive_count": len(arch),
            "debt": calc.r2(sum(o["debt"] for o in api_debts()["orders"]))}


def day(v, name):
    v = str(v or "").strip()
    if v:
        try:
            datetime.strptime(v, "%Y-%m-%d")
        except ValueError:
            raise ValueError("Невірна дата: %s" % name)
    return v


def clean(body):
    f = {k: str(body.get(k) or "").strip() for k in TEXT}
    if not f["car"]:
        raise ValueError("Вкажіть марку і модель авто")
    f["plate"], f["vin"] = f["plate"].upper(), f["vin"].upper().replace(" ", "")
    f["date_in"] = day(f["date_in"], "надходження") or now()[:10]
    f["promised"] = day(f["promised"], "видача")
    f["data"] = json.dumps(calc.clean(body.get("data") or {}), ensure_ascii=False)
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
    con.execute("UPDATE orders SET status=?, closed_at=?, position=?, updated_at=?, rev=rev+1 WHERE id=?",
                (status, closed, pos, now(), r["id"]))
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


def api_paid(oid, body):
    get(oid)
    con.execute("UPDATE orders SET pay='full', prepaid=0, updated_at=?, rev=rev+1 WHERE id=?", (now(), oid))
    return out(get(oid))


def api_got(oid, body):
    """Позначити одну запчастину наряду отриманою або зняти позначку."""
    r = get(oid)
    data = json.loads(r["data"])
    i = body.get("index")
    if r["status"] == "trash" or body.get("rev") != r["rev"] or type(i) is not int or not 0 <= i < len(data["parts"]):
        raise Conflict("Це замовлення щойно змінили в іншому вікні. Список оновлено, перевірте його.")
    data["parts"][i]["got"] = bool(body.get("got"))
    con.execute("UPDATE orders SET data=?, updated_at=?, rev=rev+1 WHERE id=?",
                (json.dumps(data, ensure_ascii=False), now(), oid))
    return out(get(oid))


def api_delete(oid):
    r = get(oid)
    if r["status"] != "trash":
        con.execute("UPDATE orders SET deleted_from=status, status='trash', updated_at=?, rev=rev+1 WHERE id=?", (now(), oid))
        log(oid, r["status"], "trash")
    return {"ok": True}


def api_restore(oid, body):
    r = get(oid)
    if r["status"] == "trash":
        con.execute("UPDATE orders SET status=deleted_from, deleted_from=NULL, updated_at=?, rev=rev+1 WHERE id=?", (now(), oid))
        log(oid, "trash", r["deleted_from"])
    return out(get(oid))


def api_trash():
    return {"orders": [out(r) for r in con.execute("SELECT * FROM orders WHERE status='trash' ORDER BY updated_at DESC")]}


def api_debts():
    """Борг - усе, що ще не сплачено, у будь-якій колонці. Кошик не рахуємо."""
    rows = con.execute("SELECT * FROM orders WHERE status!='trash' AND pay!='full' ORDER BY id")
    return {"orders": [o for o in map(out, rows) if o["debt"] > 0]}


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
    for r in con.execute("SELECT * FROM orders WHERE status!='trash' ORDER BY id DESC"):
        if found(r, text) and not any(same_car(r, c) for c in res):
            res.append({k: r[k] for k in ("car", "year", "plate", "vin", "mileage", "client", "phone")})
            if len(res) == 6:
                break
    return {"cars": res}


def api_report(q):
    """Видані машини за період: виручка, запчастини, зарплата майстрів, прибуток."""
    a, b = day(q.get("from"), "з"), day(q.get("to"), "по")
    if not a or not b or a > b:
        raise ValueError("Перевірте дати періоду")
    rows = con.execute("SELECT * FROM orders WHERE status IN ('closed','archive') AND substr(closed_at,1,10) BETWEEN ? AND ?"
                       " ORDER BY closed_at, id", (a, b))
    orders = [out(r) for r in rows]
    keys = ("total", "works_sum", "parts_sum", "parts_buy", "master_pay", "profit")
    masters = {}
    for o in orders:
        m = masters.setdefault(o["master"], {"name": o["master"], "count": 0, "works_sum": 0, "master_pay": 0})
        m["count"] += 1
        for k in ("works_sum", "master_pay"):
            m[k] = calc.r2(m[k] + o["calc"][k])
    return {"from": a, "to": b, "orders": orders, "masters": sorted(masters.values(), key=lambda m: m["name"]),
            "sum": {k: calc.r2(sum(o["calc"][k] for o in orders)) if k != "profit"
                    else round(sum(o["calc"][k] for o in orders), 2) for k in keys}}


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
              ("POST", "calc"): lambda: calc.calculate(calc.clean(body))}.get((method, p[0]))
        if fn:
            return fn()
    if len(p) >= 2 and p[0] == "orders" and p[1].isdigit():
        oid = int(p[1])
        if len(p) == 2 and method == "PUT":
            return api_update(oid, body)
        if len(p) == 2 and method == "DELETE":
            return api_delete(oid)
        if len(p) == 3 and method == "GET" and p[2] == "extra":
            return api_extra(oid)
        if len(p) == 3 and method == "POST" and p[2] in ("move", "paid", "got", "restore"):
            return {"move": api_move, "paid": api_paid, "got": api_got, "restore": api_restore}[p[2]](oid, body)
    raise KeyError


# ---------- HTTP ----------

FILES = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "application/javascript"),
         "/style.css": ("style.css", "text/css"), "/favicon.svg": ("favicon.svg", "image/svg+xml")}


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
