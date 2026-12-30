"""Розбір повідомлення постачальника на машину і список деталей.

Нічого не губиться мовчки: рядок стає або полем машини, або деталлю (check - що перевірити),
або потрапляє в ignored з поясненням, або звіряється як «Итого»."""
import json
import os
import re
import unicodedata

import people
from calc import r2

NUM = r"\d{1,3}(?:[ .,]\d{3})+(?!\d)(?:[.,]\d{1,2}(?!\d))?|\d+(?:[.,]\d{1,2}(?!\d))?"
CUR = r"(?:грн|гривень|гривен|гривні|гр|uah|₴)(?![^\W\d_])\.?"
PRICE = r"(?P<%s>" + NUM + r")\s*(?P<%sk>(?:к|k|тис|тыс)(?![^\W\d_])\.?)?\s*(?:" + CUR + r")?"
PCS = r"(?:штуки|штук|шт|pcs)(?![^\W\d_])\.?"
END = r"\s*[.,;)]*\s*$"
SEP = " \t,;:-–—=."

TOTAL = re.compile(r"^(?:итого|итог|всего|всього|усього|разом|загалом|сумма|сума|до сплати|к оплате|total)(?![^\W\d_])", re.I)
WORK = re.compile(r"^(?:работ[аы]|робот[аи])(?![^\W\d_])", re.I)
MINUS = re.compile(r"^(?:скидка|знижка|предоплата|передоплата|аванс|оплачено|сплачено)(?![^\W\d_])", re.I)
REFUSED = re.compile(r"(?<![^\W\d_])(?:не\s+(?:заказ|замовл|бер[её]м|беремо|нужн|нужен|треба|потріб|надо)|отмена|відміна|скасован)", re.I)
SHOP = re.compile(r"(?<![^\W\d_])(?:магазин|склад[ауі]?(?![^\W\d_])|доставк)", re.I)
# «С магазина нашего 300»: деталь зі свого складу СТО, постачальнику за неї не платять
OWN = re.compile(r"(?<![^\W\d_])(?:(?:наш|сво)[а-яіїє]*\s+(?:магазин|склад)|(?:магазин|склад)[а-яіїє]*\s+(?:наш|сво))", re.I)
FOR_ALL = re.compile(r"[\s,(–—-]+(?:за\s+)?(?:все|всё|всі|усі|усе|вместе|разом)\)?\s*[–—:-]*\s*$", re.I)
# «фильтра» окремим рядком, а далі «м 250», «в 350»: скорочення мають сенс лише разом із заголовком
FILTER = re.compile(r"^(?:(фильтр)|фільтр)(?:а|ы|и|ов|ів)?\s*:?$", re.I)
FILTERS = [("м", "масляный", "масляний"), ("в", "воздушный", "повітряний"), ("п", "воздушный", "повітряний"),
           ("с", "салонный", "салонний"), ("т", "топливный", "паливний")]
SIDE = re.compile(r"^(?:перед|зад|лев|лів|прав|верх|ниж|низ|внутр|наруж|зовн)[а-яіїєґ]*\.?$", re.I)
YEAR = re.compile(r"(?<![\w.,])(19[89]\d|20[0-4]\d)(?![\w])\s*(?:(?:год[ау]?|г|рік|року|р)(?![^\W\d_])\.?)?", re.I)
YEAR_LINE = re.compile(r"^(?:год|рік|г\.?в\.?|р\.?в\.?)?(?:\s+(?:выпуска|випуску))?[\s:.-]*(19[89]\d|20[0-4]\d)\s*(?:год[ау]?|г|рік|року|р)?\.?$", re.I)
VIN = re.compile(r"(?<![A-Z0-9])(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-HJ-NPR-Z0-9]{17}(?![A-Z0-9])")
VIN_LABEL = re.compile(r"(?:vin|вин|він)(?:[\s-]*(?:код|code|номер))?(?![^\W\d_])[\s:№-]*", re.I)
PLATE = re.compile(r"(?<![A-Z0-9])([ABCEHIKMOPTX]{2})[ -]?(\d{4})[ -]?([ABCEHIKMOPTX]{2})(?![A-Z0-9])")
PLATE_LABEL = re.compile(r"(?:гос\.?\s*номер|держ\.?\s*номер|госномер|держномер|номерний знак|номер)[\s:№-]*$", re.I)
CAR_LABEL = re.compile(r"^(?:авто|машина|автомобиль|автомобіль|марка|модель)\s*[:\-–—]\s*", re.I)
CYR = str.maketrans("АВЕІКМНОРСТХУ", "ABEIKMHOPCTXY")


def _models():
    with open(os.path.join(people.HERE, "static", "cars.json"), encoding="utf-8") as f:
        brands = json.load(f)["brands"]
    own, owner = {}, {}
    for b in brands:
        own[b["n"]] = sorted((m.strip() for m in (b["top"] + "," + b["more"]).split(",") if m.strip()), key=len, reverse=True)
        for m in own[b["n"]]:
            if len(re.sub(r"[\W\d_]", "", m)) >= 3:
                owner.setdefault(m.lower(), set()).add(b["n"])
    return own, sorted(((m, next(iter(b))) for m, b in owner.items() if len(b) == 1), key=lambda p: -len(p[0]))


MODELS, MODEL_BRAND = _models()


def number(s, kilo=None):
    m = re.fullmatch(r"(\d{1,3}(?:[ .,]\d{3})+)(?:[.,](\d{1,2}))?", s)
    v = float(re.sub(r"\D", "", m.group(1)) + "." + (m.group(2) or "0")) if m else float(s.replace(",", "."))
    return r2(v * 1000 if kilo else v)


def show(v):
    return ("%.2f" % v).rstrip("0").rstrip(".")


def tidy(name):
    name = re.sub(r"\(\s*\)", "", re.sub(r"\s+", " ", name)).strip(SEP)
    return name[:1].upper() + name[1:]


def simple(line):
    """Без смайлів, маркерів списку і підписів месенджера."""
    line = "".join(c if c == "№" or unicodedata.category(c) not in ("So", "Sk", "Cs", "Cf", "Mn", "Cc") else " "
                   for c in unicodedata.normalize("NFC", line.replace("\t", " ")))
    line = re.sub(r"\s+", " ", line).strip()
    line = re.sub(r"^\[[^\]]*\d:\d\d[^\]]*\]\s*(?:[^:\d]{1,40}:\s*)?", "", line)          # Viber, WhatsApp
    if re.fullmatch(r".{1,60},? \[[^\]]*\d:\d\d[^\]]*\]:?", line):                         # Telegram
        return ""
    return re.sub(r"^(?:[-–—•*·▪●>+]+|\d{1,2}[.)](?!\d))\s*", "", line)


def part(name, qty=1, price=None, check=""):
    return {"name": tidy(name), "art": "", "qty": qty, "price": price, "check": check}


def under(head, name):
    """Назва для короткого рядка під заголовком або None, якщо рядок самостійний."""
    f = FILTER.match(head)
    if f:
        low = name.lower().strip(" .")
        for short, ru, uk in FILTERS:
            word = ru if f[1] else uk
            if low == short or len(low) > 2 and word.startswith(low[:3]):
                return ("Фильтр " if f[1] else "Фільтр ") + word
    return "%s %s" % (head.strip(SEP), name.lower()) if SIDE.match(name) else None


def item(s):
    """Один рядок -> деталь. Ціна зазвичай у кінці; «2 шт», «3500x2», «по 750» розуміються."""
    note = re.search(r"(?<=[\d.нk₴к])\s*\(([^()]*[^\W\d_]{3}[^()]*)\)\s*$", s)
    if note and not re.search(PCS, note[1], re.I):               # «бампер 7500 (б/у оригінал)»
        r = item(s[:note.start()])
        if r["price"] is not None:
            return dict(r, name="%s (%s)" % (r["name"], note[1].strip()))
    r = plain(s)
    if r["price"] is not None:
        r["name"] = FOR_ALL.sub("", r["name"])
    return r


def plain(s):
    foreign = "Ціна, схоже, не в гривнях. " if re.search(r"[$€]|(?<![^\W\d_])(?:usd|eur|евро|євро|дол)", s, re.I) else ""
    t = re.sub(r"\s*[$€]\s*", " ", s).strip() if foreign else s

    # 3500x2 = 7000, 2 шт х 3500
    m = re.search(r"(?<![\w.,])" + PRICE % ("a", "a") + r"\s*(?P<ap>" + PCS + r")?\s*[xх×*]\s*" + PRICE % ("b", "b")
                  + r"\s*(?P<bp>" + PCS + r")?(?:\s*=\s*" + PRICE % ("t", "t") + r")?" + END, t, re.I)
    if m:
        a, b = number(m["a"], m["ak"]), number(m["b"], m["bk"])
        qty, price = (a, b) if m["ap"] or (not m["bp"] and a < b) else (b, a)
        if 0 < qty <= 100 and (m["t"] or m["ap"] or m["bp"] or (qty <= 20 and price >= 50)):
            total = number(m["t"], m["tk"]) if m["t"] else None
            bad = total is not None and abs(total - r2(qty * price)) > 0.005
            name = re.sub(r"\(?\s*(?<!\d)%s\s*%s\s*\)?" % (show(qty), PCS), " ", t[:m.start()], flags=re.I)   # «(2 шт.) - 1350x2»
            return part(name, qty, price, foreign + ("У повідомленні вийшло %s, а за розрахунком %s"
                                                              % (show(total), show(qty * price)) if bad else ""))

    # кількість у штуках окремо від ціни
    q = re.search(r"\(?\s*(?<![\w.,])(\d{1,3})\s*" + PCS + r"\s*\)?", t, re.I)
    if q and int(q[1]):
        qty, rest = int(q[1]), t[:q.start()] + " " + t[q.end():]
        rest = re.sub(r"\s+", " ", rest).strip()
        m = re.search(r"(?:^|[\s,;:(=-])(?P<po>по\s*)?" + PRICE % ("p", "p") + r"\s*(?P<each>/\s*шт\.?|за\s*(?:шт\.?|штуку|1))?"
                      r"(?:\s*=\s*" + PRICE % ("t", "t") + r")?" + END, rest, re.I)
        if m:
            p, name = number(m["p"], m["pk"]), rest[:m.start()]
            if m["t"] or m["po"] or m["each"]:
                total = number(m["t"], m["tk"]) if m["t"] else r2(qty * p)
                bad = abs(total - r2(qty * p)) > 0.005
                return part(name, qty, p, foreign + ("У повідомленні вийшло %s, а за розрахунком %s"
                                                     % (show(total), show(qty * p)) if bad else ""))
            if qty == 1:
                return part(name, 1, p, foreign)
            if p % qty == 0:
                return part(name, qty, p / qty, foreign + "Вважаю %s ціною за всі %d шт. Перевірте" % (show(p), qty))
            return part("%s (%d шт)" % (name.strip(SEP), qty), 1, p, foreign + "Записано однією позицією: %s за %d шт порівну не ділиться"
                        % (show(p), qty))
        if not re.search(r"\d{3}", rest):
            return part(rest, qty, None, "Немає ціни")

    # ціна в кінці
    m = re.search(r"(?P<sep>^|[\s,;:=(-]|[–—])" + PRICE % ("p", "p") + END, t, re.I)
    if m:
        p, money = number(m["p"], m["pk"]), bool(m["pk"] or re.search(CUR, m.group(0), re.I) or foreign)
        glued = m["sep"] == "-" and m.start() and not t[m.start() - 1].isspace()      # «5W-30» - не ціна
        if p <= 1e6 and (money or p >= (100 if glued else 10)):
            return part(t[:m.start()], 1, p, foreign or ("" if t[:m.start()].strip(SEP) else "Немає назви"))
    # ціна на початку
    m = re.match(PRICE % ("p", "p") + r"\s*[-–—:,]?\s+(?=[^\W\d_])", t, re.I)
    if m and 50 <= number(m["p"], m["pk"]) <= 1e6:
        return part(t[m.end():], 1, number(m["p"], m["pk"]), foreign)
    # ціна всередині: «бампер 7500 б/у»
    found = [m for m in re.finditer(r"(?<![\w.,/-])" + PRICE % ("p", "p") + r"(?![\w/-])", t, re.I)
             if 100 <= number(m["p"], m["pk"]) <= 1e6]
    if found:
        m = found[-1]
        return part(t[:m.start()].strip(SEP) + " " + t[m.end():], 1, number(m["p"], m["pk"]), foreign + "Перевірте назву і ціну")
    return part(t, 1, None, "Немає ціни")


def split_items(s):
    """«бампер 7500, радіатор 4700» в одному рядку. Ділимо, лише якщо ціна є в кожному шматку."""
    pieces = [x for x in re.split(r"[,;]\s*(?=[^\W\d_])", s) if x.strip()]
    rows = [item(x) for x in pieces]
    return rows if len(rows) > 1 and all(r["price"] is not None and r["name"] for r in rows) else [item(s)]


def car_line(s):
    """(марка, модель) або None, якщо рядок не схожий на назву машини."""
    brand, rest = people.split_car(s)
    if not brand:
        low = s.lower()
        hit = next(((m, b) for m, b in MODEL_BRAND if low.startswith(m) and not low[len(m):len(m) + 1].isalnum()), None)
        if not hit:
            return None
        brand, rest = hit[1], s
    # «PAJERO/MONTERO SPORT» - дві назви однієї моделі
    twin = re.match(r"([^\s/]+)/[^\s/]+(.*)$", rest)
    if twin and any((twin[1] + twin[2]).lower().startswith(m.lower()) for m in MODELS.get(brand, ())):
        rest = twin[1] + twin[2]
    tail = rest
    for m in MODELS.get(brand, ()):
        if rest.lower().startswith(m.lower()) and not rest[len(m):len(m) + 1].isalnum():
            tail = rest[len(m):]
            rest = m + tail                                    # назва, як у списку: «FORESTER» -> «Forester»
            break
    # «Ford фільтр 800» - це деталь, а не модель
    if re.search(r"[а-яіїєґ]{3}", tail.lower()) and item(tail)["price"] is not None:
        return None
    return brand, re.sub(r"\s*,\s*(?:,\s*)*", " ", rest).strip(SEP + "()/")


def parse(text):
    res = {"brand": "", "model": "", "year": "", "plate": "", "vin": "", "parts": [], "ignored": [], "totals": []}
    parts, works, mark = res["parts"], 0.0, 0.0
    own = False                                                # рядки під заголовком «З нашого складу»
    head, waiting = "", False                                  # заголовок групи і чи ще стоїть він рядком без ціни

    def skip(line, why):
        res["ignored"].append({"text": line, "why": why})

    def summa():
        return r2(sum(p["qty"] * (p["price"] or 0) for p in parts))

    for raw in str(text).splitlines():
        s = simple(raw)
        if not re.search(r"\w", s):
            head, own = "", False
            continue
        if re.fullmatch(r"\d{1,2}:\d\d|\d{1,2}\.\d{1,2}\.\d{2,4}(?:,? \d{1,2}:\d\d)?", s) or re.fullmatch(r"\+?[\d ()-]{10,}", s) \
                and 10 <= len(re.sub(r"\D", "", s)) <= 12:
            skip(s, "дата або телефон")
            continue

        up = s.upper().translate(CYR)                         # довжина рядка не змінюється
        if len(up) == len(s):
            label = VIN_LABEL.search(s)
            m = VIN.search(up)
            if not m and label and not parts:
                m = re.compile(r"[A-Z0-9]{5,20}(?![A-Z0-9])").match(up, label.end())
            if m:
                if res["vin"] and res["vin"] != m.group(0):
                    skip(s, "ще один VIN: для іншої машини створіть окреме замовлення")
                    continue
                res["vin"] = m.group(0)
                start = label.start() if label and label.end() <= m.start() and not s[label.end():m.start()].strip(SEP) else m.start()
                s = (s[:start] + " " + s[m.end():]).strip(SEP)
                up = s.upper().translate(CYR)
            m = PLATE.search(up)
            if m and not res["plate"] and not parts:
                res["plate"] = "".join(m.groups())
                s = (PLATE_LABEL.sub("", s[:m.start()]) + " " + s[m.end():]).strip(SEP)
        if not re.search(r"\w", s):
            continue

        if TOTAL.match(s):
            own = False
            nums = re.findall(NUM, s)
            if nums:
                said, now = number(nums[-1]), summa()
                fits = (now, r2(now + works), r2(now + works - mark))
                res["totals"].append({"said": said, "counted": now, "extra": r2(works), "ok": any(abs(said - x) < 0.005 for x in fits)})
                mark = now + works
            continue
        if WORK.match(s):
            works += item(s)["price"] or 0
            skip(s, "робота, а не деталь")
            continue
        if MINUS.match(s):
            skip(s, "не деталь")
            continue

        if REFUSED.search(s):
            skip(s, "позначено, що не замовляємо")
            continue
        if own or OWN.search(s):
            mine = split_items(s)
            own = own or mine[0]["price"] is None
            works += sum(p["qty"] * (p["price"] or 0) for p in mine)     # «Итого» може їх включати
            skip(s, "зі свого складу, постачальнику не платимо")
            continue

        if not parts:
            y = YEAR_LINE.match(s)
            if y and not res["year"]:
                res["year"] = y[1]
                continue
            if not res["brand"]:
                c = CAR_LABEL.sub("", s)
                y = YEAR.search(c)
                found = car_line(re.sub(r"\s+", " ", (c[:y.start()] + " " + c[y.end():])).strip(SEP) if y else c)
                if found:
                    res["brand"], res["model"] = found
                    if y:
                        res["year"] = y[1]
                    continue

        rows = split_items(s)
        last = parts[-1] if parts else None
        if len(rows) == 1 and not rows[0]["name"] and rows[0]["price"] and last and last["price"] is None:
            last["price"], last["check"] = rows[0]["price"], ""        # назва і ціна в сусідніх рядках
            continue
        if len(rows) == 1 and head and rows[0]["price"] is not None:
            name = under(head, rows[0]["name"])
            if name:
                if waiting:
                    parts.pop()                                # сам заголовок - не деталь
                waiting, rows[0]["name"] = False, tidy(name)
        if len(rows) == 1 and rows[0]["price"] is None and rows[0]["name"]:
            head, waiting = rows[0]["name"], True
        elif not (len(rows) == 1 and head and not waiting):
            head = ""
        for r in rows:
            if SHOP.search(r["name"]) and not r["check"]:
                r["check"] = "Перевірте, чи входить це в рахунок постачальника"
        parts.extend(rows)
    return res
