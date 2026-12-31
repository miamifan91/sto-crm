"""Ярлики Windows для запуску CRM без чорного вікна: на робочому столі та в автозапуску."""
import filecmp
import os
import shutil
import sys

import updater
import window

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = updater.ROOT
LAUNCHER = ("window.py", "crm.ico", "supply.ico", "crm.pyw")     # запускаються з основної папки, crm.pyw останній
FOLDERS = {"desktop": 0x10, "supply": 0x10, "autostart": 0x07}      # CSIDL_DESKTOPDIRECTORY, CSIDL_STARTUP


def pythonw():
    return os.path.join(os.path.dirname(sys.executable), "pythonw.exe")


def supported():
    return os.name == "nt" and bool(ROOT) and os.path.isfile(pythonw())


def link_path(kind, demo):
    folder = os.environ.get("STO_LINKS")            # лише для перевірок
    if folder:
        folder = os.path.join(folder, kind)
    else:
        import ctypes
        buf = ctypes.create_unicode_buffer(260)
        if ctypes.windll.shell32.SHGetFolderPathW(None, FOLDERS[kind], None, 0, buf):
            raise ValueError("Не знайдено папку Windows для ярлика")
        folder = buf.value
    name = "Постачання СТО" if kind == "supply" else "CRM СТО"
    return os.path.join(folder, name + (" (демо).lnk" if demo else ".lnk"))


def state(demo):
    if not supported():
        return {"supported": False}
    return dict({k: os.path.isfile(link_path(k, demo)) for k in FOLDERS}, supported=True,
                window=window.enabled(), window_found=bool(window.find()))


def refresh():
    """Після оновлення нові файли лежать у versions/<номер>, а ярлик запускає ті, що в основній папці."""
    if not ROOT or os.path.normcase(HERE) == os.path.normcase(os.path.abspath(ROOT)):
        return
    for name in LAUNCHER:
        src, dst = os.path.join(HERE, name), os.path.join(ROOT, name)
        if not os.path.isfile(dst) or not filecmp.cmp(src, dst, shallow=False):
            shutil.copyfile(src, dst + ".tmp")
            os.replace(dst + ".tmp", dst)


def change(kind, on, demo):
    if kind == "window" and supported():
        try:
            window.enable(on)
        except OSError as e:
            raise ValueError("Не вдалося зберегти: %s" % e)
        return state(demo)
    if kind not in FOLDERS or not supported():
        raise ValueError("Ярлик тут створити не можна")
    path = link_path(kind, demo)
    try:
        if on:
            refresh()
            args = '"%s"' % os.path.join(ROOT, "crm.pyw")
            args += (" --demo" if demo else "") + {"autostart": " --no-browser", "supply": " --supply"}.get(kind, "")
            write_link(path, pythonw(), args, ROOT, os.path.join(ROOT, "supply.ico" if kind == "supply" else "crm.ico"))
        elif os.path.isfile(path):
            os.remove(path)
    except OSError as e:
        raise ValueError("Не вдалося змінити ярлик: %s" % e)
    return state(demo)


def write_link(path, target, args, folder, icon):
    """IShellLinkW напряму: працює з кирилицею в шляхах за будь-якої мови Windows."""
    import ctypes
    from ctypes import wintypes as w
    ole = ctypes.OleDLL("ole32")                    # помилки COM стають OSError

    def guid(s):
        g = ctypes.create_string_buffer(16)
        ole.CLSIDFromString(ctypes.c_wchar_p(s), g)
        return g

    def call(obj, index, types, *values):
        table = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
        return ctypes.WINFUNCTYPE(ctypes.HRESULT, ctypes.c_void_p, *types)(table[index])(obj, *values)

    def release(obj):
        table = ctypes.cast(obj, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
        ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(table[2])(obj)

    ole.CoInitialize(None)
    link, file = ctypes.c_void_p(), ctypes.c_void_p()
    try:
        ole.CoCreateInstance(guid("{00021401-0000-0000-C000-000000000046}"), None, 1,
                             guid("{000214F9-0000-0000-C000-000000000046}"), ctypes.byref(link))
        call(link, 20, [w.LPCWSTR], target)
        call(link, 11, [w.LPCWSTR], args)
        call(link, 9, [w.LPCWSTR], folder)
        call(link, 17, [w.LPCWSTR, ctypes.c_int], icon, 0)
        call(link, 0, [ctypes.c_char_p, ctypes.c_void_p],
             guid("{0000010B-0000-0000-C000-000000000046}"), ctypes.addressof(file))
        call(file, 6, [w.LPCWSTR, w.BOOL], path, True)
    finally:
        for obj in (file, link):
            if obj:
                release(obj)
        ctypes.windll.ole32.CoUninitialize()
