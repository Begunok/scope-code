"""Scope Code's offline terminal shell and branded first-run experience."""
import argparse
from contextlib import contextmanager
import json
import math
import os
from pathlib import Path
import shutil
import sys
import tempfile
import time
from zipfile import ZipFile

VERSION = "0.1.0"
CSI = "\x1b["
TITLE = "Scope Code"
INTRO_SECONDS = 3.55
MASK_SIZE = 64
INK = " .:-=+*#%@"
HELP = "Commands: help, status, intro [on|off], exit"


def logo_pixels():
    entry = Path(__file__).absolute()
    try:
        raw = entry.with_name("logo.gray").read_bytes()
    except (FileNotFoundError, NotADirectoryError):
        with ZipFile(entry.parent) as app:
            raw = app.read("logo.gray")
    if len(raw) != MASK_SIZE ** 2:
        raise ValueError("Invalid Scope Code logo asset")
    return raw


def preferences():
    if os.name == "nt" and os.environ.get("APPDATA"):
        base = Path(os.environ["APPDATA"])
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    return base / "scope-code" / "settings.json"


def get_intro(path):
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(value, dict) and type(value.get("intro")) is bool:
            return value["intro"]
    except (OSError, ValueError):
        pass
    return None


def put_intro(path, enabled):
    tmp = None
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, delete=False
        ) as f:
            tmp = Path(f.name)
            json.dump({"intro": enabled}, f)
        tmp.replace(path)
        return True
    except OSError:
        return False
    finally:
        if tmp is not None:
            try:
                tmp.unlink(missing_ok=True)
            except OSError:
                pass


def interactive():
    return sys.stdin.isatty() and sys.stdout.isatty()


@contextmanager
def terminal_mode():
    if os.name != "nt":
        yield os.environ.get("TERM", "") not in ("", "dumb")
        return
    import ctypes
    from ctypes import wintypes

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetStdHandle.argtypes = [wintypes.DWORD]
    kernel.GetStdHandle.restype = wintypes.HANDLE
    kernel.GetConsoleMode.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    kernel.SetConsoleMode.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    handle = kernel.GetStdHandle(wintypes.DWORD(-11).value)
    mode = wintypes.DWORD()
    allowed = bool(kernel.GetConsoleMode(handle, ctypes.byref(mode)) and
                   kernel.SetConsoleMode(handle, mode.value | 4))
    try:
        yield allowed
    finally:
        if allowed:
            kernel.SetConsoleMode(handle, mode.value)


def smooth(value):
    x = max(0.0, min(1.0, value))
    return x * x * (3 - 2 * x)


def logo_rows(pixels, angle, cols, rows, scale=1.0):
    # Bilinear sampling in logo space; three sub-samples smooth motion.
    sine, cosine = math.sin(angle), math.cos(angle)
    out = []
    for y in range(rows):
        line = []
        for x in range(cols):
            opacity = 0.0
            for dx, dy in ((-0.24, -0.23), (0.24, -0.23), (0.0, 0.26)):
                nx = ((x + 0.5 + dx) / cols - 0.5) / scale
                ny = ((y + 0.5 + dy) / rows - 0.5) / scale
                u = (0.5 + nx * cosine + ny * sine) * (MASK_SIZE - 1)
                v = (0.5 - nx * sine + ny * cosine) * (MASK_SIZE - 1)
                if not (0 <= u < MASK_SIZE - 1 and 0 <= v < MASK_SIZE - 1):
                    continue
                i, j = int(u), int(v)
                fx, fy = u - i, v - j
                a = j * MASK_SIZE + i
                val = ((pixels[a] * (1 - fx) + pixels[a + 1] * fx) * (1 - fy) +
                       (pixels[a + MASK_SIZE] * (1 - fx) +
                        pixels[a + MASK_SIZE + 1] * fx) * fy)
                opacity += (255 - val) / 255
            line.append(INK[round((len(INK) - 1) * opacity / 3)])
        out.append("".join(line))
    return out


def draw_at(row, col, text):
    return f"{CSI}{row};{col}H{text}"


def animate():
    if not interactive():
        return
    with terminal_mode() as capable:
        if not capable:
            print(TITLE)
            return
        width, height = shutil.get_terminal_size((80, 24))
        if width < 32 or height < 15:
            print(TITLE)
            return
        pixels = logo_pixels()
        lr = min(18, max(8, height - 12))
        lc = min(width - 4, lr * 2)
        final_top = max(2, (height - lr - 4) // 2)
        final_left = max(1, (width - lc) // 2 + 1)
        title_row = final_top + lr + 1
        title_col = (width - len(TITLE)) // 2 + 1
        print(CSI + "?1049h" + CSI + "?25l" + CSI + "2J", end="", flush=True)
        start = time.monotonic()
        next_frame = start
        try:
            while True:
                now = time.monotonic()
                t = min(INTRO_SECONDS, now - start)
                # Rotate once, ease into alignment, then settle into the center.
                spin = smooth(t / 1.65)
                settle = smooth((t - 1.30) / 0.68)
                twist = math.tau * spin
                size = 0.72 + 0.28 * settle
                top = max(1, final_top - round(2 * (1 - settle)))
                left = final_left + round(min(6, width - lc - final_left) * (1 - settle))
                art = logo_rows(pixels, twist, lc, lr, size)
                count = max(0, min(len(TITLE), int((t - 1.98) / 0.105)))
                title = TITLE[:count]
                frame = [CSI + "H" + CSI + "2J"]
                frame += [draw_at(top + i, left, line.rstrip()) for i, line in enumerate(art)]
                if count:
                    caret = "_" if count < len(TITLE) else ""
                    frame.append(draw_at(title_row, title_col, title + caret))
                print("".join(frame), end="", flush=True)
                if t >= INTRO_SECONDS:
                    break
                next_frame = max(next_frame + 1 / 30, now)
                time.sleep(max(0, next_frame - time.monotonic()))
        except KeyboardInterrupt:
            pass  # Ctrl+C skips the splash and enters the utility.
        finally:
            print(CSI + "?25h" + CSI + "?1049l", end="", flush=True)


def shell(path, splash_shown):
    if not splash_shown:
        print(f"{TITLE}  {VERSION}")
    else:
        # Keep first-run input in scrollback, but leave a clean workspace.
        with terminal_mode() as capable:
            if capable:
                print(CSI + "2J" + CSI + "H", end="", flush=True)
        print(f"{TITLE}  {VERSION}")
    print("Offline preview. Type help to see commands.")
    while True:
        try:
            command = input("scope> ").strip().lower()
        except (EOFError, KeyboardInterrupt):
            print()
            return 0
        if command in ("exit", "quit"):
            return 0
        if command == "help":
            print(HELP)
        elif command == "status":
            print("Offline. No API requests. No project files read.")
        elif command == "intro":
            animate()
        elif command in ("intro on", "intro off"):
            enabled = command == "intro on"
            if put_intro(path, enabled):
                print(f"Startup animation: {'on' if enabled else 'off'}.")
            else:
                print("Could not save preferences.")
        elif command:
            print("Unknown command. Type help.")


def main(argv=None):
    parser = argparse.ArgumentParser(prog="scopecode", description="Scope Code offline CLI preview")
    parser.add_argument("--version", action="version", version=f"%(prog)s {VERSION}")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--intro", action="store_true", help="play the intro once")
    group.add_argument("--no-intro", action="store_true", help="skip the intro once")
    args = parser.parse_args(argv)
    if not interactive():
        print(f"{TITLE} {VERSION} (offline preview; interactive terminal required)")
        return 0
    path = preferences()
    allowed = get_intro(path)
    if args.intro or args.no_intro:
        allowed = args.intro
    elif allowed is None:
        print(f"{TITLE}  /  First launch")
        try:
            answer = input("Play the ASCII intro on startup? [y/N] ").strip().lower()
        except (EOFError, KeyboardInterrupt):
            print()
            return 0
        allowed = answer in ("y", "yes", "д", "да")
        if not put_intro(path, allowed):
            print("Could not save preferences. This choice applies to this run.")
    if allowed:
        animate()
    return shell(path, bool(allowed))


if __name__ == "__main__":
    raise SystemExit(main())
