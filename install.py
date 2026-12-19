"""Offline, user-directory installer for Scope Code."""
import argparse
import os
from pathlib import Path
import shlex
import shutil
import stat
import sys
import tempfile

HERE=Path(__file__).resolve().parent


def default_dir():
    if os.name=="nt":
        return Path(os.environ.get("LOCALAPPDATA") or Path.home())/"Scope Code"
    return Path.home()/".local"/"bin"


def put(path,data,mode):
    if path.is_symlink() or getattr(path,"is_junction",lambda:False)():
        raise OSError(f"Refusing to replace a link: {path}")
    if path.is_file() and path.read_bytes()==data:
        return
    name=None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
            name=Path(f.name)
            f.write(data)
        if os.name!="nt":
            name.chmod(mode)
        name.replace(path)
    finally:
        if name is not None:
            name.unlink(missing_ok=True)


def add_windows_path(folder):
    import winreg
    with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER,"Environment",0,
                           winreg.KEY_QUERY_VALUE|winreg.KEY_SET_VALUE) as key:
        try: existing,kind=winreg.QueryValueEx(key,"Path")
        except FileNotFoundError: existing,kind="",winreg.REG_EXPAND_SZ
        kind=kind if kind in (winreg.REG_SZ,winreg.REG_EXPAND_SZ) else winreg.REG_EXPAND_SZ
        wanted=os.path.normcase(os.path.normpath(str(folder)))
        vals=[os.path.normcase(os.path.normpath(os.path.expandvars(v.strip('"'))))
              for v in existing.split(";") if v]
        if wanted not in vals:
            winreg.SetValueEx(key,"Path",0,kind,existing.rstrip(";")+(";" if existing else "")+str(folder))
    import ctypes
    from ctypes import wintypes
    u=ctypes.WinDLL("user32",use_last_error=True)
    u.SendMessageTimeoutW.argtypes=[wintypes.HWND,wintypes.UINT,wintypes.WPARAM,
        wintypes.LPCWSTR,wintypes.UINT,wintypes.UINT,ctypes.POINTER(ctypes.c_size_t)]
    u.SendMessageTimeoutW.restype=wintypes.LPARAM
    result=ctypes.c_size_t()
    u.SendMessageTimeoutW(0xffff,0x001a,0,"Environment",2,750,ctypes.byref(result))


def main(argv=None):
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--dir",type=Path,help="choose the installation folder")
    p.add_argument("--path",action="store_true",help="add directory to your Windows user PATH")
    p.add_argument("--replace",action="store_true",help="allow replacement of an existing Scope Code installation")
    a=p.parse_args(argv)
    if a.path and os.name!="nt":
        p.error("--path is available on Windows; choose a directory already on PATH on other systems.")
    if sys.version_info < (3,10):
        p.error("Python 3.10+ is required.")
    d=default_dir()
    if a.dir is None and sys.stdin.isatty():
        answer=input(f"Install folder [{d}]: ").strip()
        if answer:
            d=Path(answer.strip('"'))
    elif a.dir is not None:
        d=a.dir
    source=(HERE/"scopecode.pyz")
    if not source.is_file():
        source=HERE/"build"/"scopecode.pyz"
    if not source.is_file():
        p.error("scopecode.pyz must be next to install.py or in build/.")
    path=d.expanduser().resolve()
    if a.path and ";" in str(path):
        p.error("A PATH folder cannot contain a semicolon.")
    path.mkdir(parents=True,exist_ok=True)
    artifact=path/"scopecode.pyz"
    marker=path/".scopecode-install"
    executable=path/("scopecode.cmd" if os.name=="nt" else "scopecode")
    code=source.read_bytes()
    if artifact.exists() or executable.exists():
        same=artifact.is_file() and artifact.read_bytes()==code
        if not marker.is_file() or (not same and not a.replace):
            p.error("Existing installation or name collision. Choose another folder, or --replace for a Scope Code install.")
    if os.name=="nt":
        # ASCII batch file stays valid regardless of the console code page.
        data=('@echo off\r\nsetlocal DisableDelayedExpansion\r\nwhere py >nul 2>nul\r\nif errorlevel 1 goto direct\r\npy -3 "%~dp0scopecode.pyz" %*\r\nexit /b %errorlevel%\r\n:direct\r\npython "%~dp0scopecode.pyz" %*\r\n').encode("ascii")
    else:
        interpreter=shlex.quote(sys.executable)
        data=(f'#!/bin/sh\nappdir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1\n'
              f'exec {interpreter} "$appdir/scopecode.pyz" "$@"\n').encode()
    put(artifact,code,0o644)
    put(executable,data,0o755)
    put(marker,b"Scope Code installer\n",0o644)
    if a.path:
        add_windows_path(path)
        print("Open a new terminal, then run: scopecode")
    elif shutil.which("scopecode"):
        print("Launch: scopecode")
    else:
        print(f'Launch: "{executable}"')
    print(f"Installed to {path}. No internet or admin access used.")


if __name__=="__main__":
    try:
        main()
    except OSError as e:
        print(f"Installation failed: {e}",file=sys.stderr)
        raise SystemExit(1)
