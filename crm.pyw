"""Запуск CRM без чорного вікна: pythonw.exe crm.pyw [--demo] [--no-browser] [--supply]
Те саме, що run.py, але помилки показує віконцем, бо консолі тут немає."""
import ctypes
import os
import sys
import time
import webbrowser

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def main():
    import run
    try:                                 # сторінка відкривається окремим вікном, а не вкладкою браузера
        import window
        page = "/supply" if "--supply" in sys.argv else "/"
        webbrowser.open = lambda url, *a, **k: window.open_page(url, run.DEMO, page)
    except Exception:  # noqa
        pass
    code = run.main()
    if code == run.PORT_BUSY:            # можливо, клацнули двічі і перша CRM ще запускається
        end = time.time() + 10
        while time.time() < end:
            if run.running():
                if "--no-browser" not in sys.argv:
                    webbrowser.open(run.URL)
                return ""
            time.sleep(0.5)
        return "Порт %d зайнятий іншою програмою." % run.PORT
    log = os.path.join(os.environ["STO_DATA"], "crm.log")
    return "CRM зупинилася через помилку (код %s).\nПодробиці: %s" % (code, log) if code else ""


try:
    error = main()
except Exception as e:  # noqa
    error = "CRM не запустилася: %r" % e
if error:
    ctypes.windll.user32.MessageBoxW(None, error, "CRM СТО", 0x10)
    sys.exit(1)
