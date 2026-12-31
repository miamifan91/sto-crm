"""CRM в окремому вікні, без адресного рядка і вкладок: режим програми в Edge або Chrome.
Якщо їх немає або вікно вимкнено в налаштуваннях, відкривається звичайний браузер."""
import json
import os
import subprocess
import webbrowser

TITLES = {"/": "CRM СТО", "/supply": "Постачання - CRM СТО"}       # ті самі, що в app.js і supply.js
_browser = webbrowser.open


def settings_path():
    return os.path.join(os.environ["STO_DATA"], "launch.json")


def enabled():
    try:
        with open(settings_path(), encoding="utf-8") as f:
            return json.load(f)["window"] is not False
    except (OSError, ValueError, KeyError, TypeError):
        return True


def enable(on):
    path = settings_path()
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump({"window": bool(on)}, f)
    os.replace(path + ".tmp", path)


def find():
    """Шлях до Edge, без нього до Chrome."""
    if os.name != "nt":
        return ""
    for tail in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
        for base in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"):
            path = os.path.join(os.environ.get(base) or "", tail)
            if os.path.isabs(path) and os.path.isfile(path):
                return path
    return ""


def title_of(page, demo):
    return TITLES[page] + (" (демо)" if demo else "")


def focus(title):
    """Вікно CRM уже відкрите: показати його, а не відкривати друге."""
    if os.name != "nt":
        return False
    import ctypes
    from ctypes import wintypes as w
    user = ctypes.WinDLL("user32")
    user.FindWindowW.argtypes, user.FindWindowW.restype = [w.LPCWSTR, w.LPCWSTR], w.HWND
    for f in (user.IsIconic, user.SetForegroundWindow):
        f.argtypes = [w.HWND]
    user.ShowWindow.argtypes = [w.HWND, ctypes.c_int]
    h = user.FindWindowW("Chrome_WidgetWin_1", title)     # у звичайній вкладці заголовок довший
    if not h:
        return False
    if user.IsIconic(h):
        user.ShowWindow(h, 9)
    user.SetForegroundWindow(h)
    user.GetForegroundWindow.restype = w.HWND
    if user.GetForegroundWindow() != h:                    # Windows не дає фоновій програмі виводити вікно вперед,
        user.keybd_event(0xFC, 0, 0, 0)                    # доки від неї не було вводу; ця клавіша нічого не робить
        user.keybd_event(0xFC, 0, 2, 0)
        user.SetForegroundWindow(h)
    return True


def open_page(url, demo=False, page="/"):
    url = url.rstrip("/") + page
    try:
        exe = find() if enabled() else ""
        if exe:
            if not focus(title_of(page, demo)):
                profile = os.environ.get("STO_WINDOW_PROFILE")          # лише для перевірок
                subprocess.Popen([exe, "--app=" + url, "--no-first-run"] + (["--user-data-dir=" + profile] if profile else []))
            return True
    except OSError:
        pass
    return _browser(url)
