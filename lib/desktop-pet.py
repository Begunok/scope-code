"""Local desktop overlay. The only input protocol is idle/run/think over stdin."""
import sys
import threading
import time

# The same block silhouette as the approved Scope gecko, drawn in terminal-sized pixels.
BODY = (
    ".....................#...",
    "......................#..",
    "..#####................#.",
    ".#######................#",
    ".##.##.#...............#.",
    ".###########.########.#..",
    ".#####################...",
    "..##################.....",
    "..##...##....##...##.....",
)
POSES = {"idle", "run", "think"}
CELL = 4
W, H = 112, 62


def mode_for(pose, age):
    if pose != "idle":
        return pose
    return "sleep" if age >= 12 else ("run" if age < 1.4 else "idle")


def pixel_rows(pose, frame):
    rows = [list(row.ljust(25, ".")) for row in BODY]
    if pose == "sleep":
        rows[4][3] = rows[4][6] = "#"
        rows[5][3] = rows[5][6] = "."
        rows[-1] = list("." * 25)
    elif pose == "run":
        rows[-1] = list(("..##....##..##.....##...." if frame % 2 else "...##..##.....##..##....."))
    return rows


class Input:
    def __init__(self):
        self.pose = "idle"
        self.last = time.monotonic()
        self.closed = False
        self.lock = threading.Lock()

    def feed(self, token):
        if token not in POSES:
            return False
        with self.lock:
            self.pose = token
            self.last = time.monotonic()
        return True

    def snapshot(self):
        with self.lock:
            return self.pose, self.last, self.closed

    def read(self):
        while True:
            raw = sys.stdin.buffer.readline(16)
            if not raw:
                with self.lock:
                    self.closed = True
                return
            # A malformed overlong line cannot supply a valid trailing command.
            if not raw.endswith(b"\n"):
                while raw and not raw.endswith(b"\n"):
                    raw = sys.stdin.buffer.readline(16)
                continue
            try:
                self.feed(raw.rstrip(b"\r\n").decode("ascii"))
            except UnicodeDecodeError:
                continue


class X11Shape:
    def __init__(self, root):
        import ctypes as c
        from ctypes.util import find_library
        self.c = c
        self.x = c.CDLL(find_library("X11") or "libX11.so.6")
        self.shape = c.CDLL(find_library("Xext") or "libXext.so.6")
        self.x.XOpenDisplay.argtypes = [c.c_char_p]
        self.x.XOpenDisplay.restype = c.c_void_p
        self.x.XCloseDisplay.argtypes = [c.c_void_p]
        self.x.XFlush.argtypes = [c.c_void_p]
        self.shape.XShapeQueryExtension.argtypes = [c.c_void_p, c.POINTER(c.c_int), c.POINTER(c.c_int)]
        self.display = self.x.XOpenDisplay(None)
        if not self.display:
            raise RuntimeError("no X11 connection")
        if not self.shape.XShapeQueryExtension(self.display, c.byref(c.c_int()), c.byref(c.c_int())):
            self.close()
            raise RuntimeError("no X11 shape extension")

        class Rect(c.Structure):
            _fields_ = [("x", c.c_short), ("y", c.c_short),
                        ("width", c.c_ushort), ("height", c.c_ushort)]
        self.rect = Rect
        self.shape.XShapeCombineRectangles.argtypes = [
            c.c_void_p, c.c_ulong, c.c_int, c.c_int, c.c_int,
            c.POINTER(Rect), c.c_int, c.c_int, c.c_int,
        ]
        self.window = int(str(root.tk.call("wm", "frame", root._w)), 0)

    def apply(self, rectangles):
        values = (self.rect * len(rectangles))(*(self.rect(*r) for r in rectangles))
        self.shape.XShapeCombineRectangles(self.display, self.window, 0, 0, 0, values, len(values), 0, 0)
        self.x.XFlush(self.display)

    def close(self):
        if self.display:
            self.x.XCloseDisplay(self.display)
            self.display = None


def main():
    try:
        import tkinter as tk
        root = tk.Tk(className="ScopeBracketPet")
    except Exception:
        return 2
    root.title("Scope Code | Bracket")
    root.withdraw()
    root.overrideredirect(True)
    try:
        root.attributes("-topmost", True)
    except tk.TclError:
        pass
    surface, bg = "WINDOW", "#171717"
    window_system = root.tk.call("tk", "windowingsystem")
    try:
        if window_system == "win32":
            bg = "#ff00ff"
            root.attributes("-transparentcolor", bg)
            surface = "WIN32"
        elif window_system == "aqua":
            bg = "systemTransparent"
            root.attributes("-transparent", True)
            root.configure(bg=bg)
            surface = "AQUA"
    except tk.TclError:
        bg = "#171717"
    canvas = tk.Canvas(root, width=W, height=H, bg=bg, highlightthickness=0, borderwidth=0, takefocus=False)
    canvas.pack()
    x = float(max(0, root.winfo_screenwidth() - W - 44))
    y = float(max(0, root.winfo_screenheight() - H - 74))
    velocity = -1
    drag = None
    state = Input()
    threading.Thread(target=state.read, daemon=True).start()
    root.geometry(f"{W}x{H}+{int(x)}+{int(y)}")
    root.deiconify()
    root.update_idletasks()
    shape = None
    if window_system == "x11":
        try:
            shape = X11Shape(root)
            surface = "X11"
        except (OSError, RuntimeError, ValueError):
            pass

    def grab(event):
        nonlocal drag
        drag = (event.x_root - x, event.y_root - y)

    def move(event):
        nonlocal x, y
        if drag:
            x = max(0, min(root.winfo_screenwidth() - W, event.x_root - drag[0]))
            y = max(0, min(root.winfo_screenheight() - H, event.y_root - drag[1]))
            root.geometry(f"+{int(x)}+{int(y)}")

    def release(_event):
        nonlocal drag
        drag = None

    canvas.bind("<ButtonPress-1>", grab)
    canvas.bind("<B1-Motion>", move)
    canvas.bind("<ButtonRelease-1>", release)
    canvas.bind("<ButtonPress-3>", lambda _: root.destroy())
    root.protocol("WM_DELETE_WINDOW", root.destroy)
    signature = None
    previous = time.monotonic()

    def tick():
        nonlocal x, velocity, previous, signature
        pose, last, closed = state.snapshot()
        if closed:
            root.destroy()
            return
        now = time.monotonic()
        active = mode_for(pose, now - last)
        dt, previous = min(0.35, now - previous), now
        frame = int(now * (8 if active == "run" else 3))
        if active == "run" and drag is None:
            limit = max(8, root.winfo_screenwidth() - W - 8)
            x += velocity * 105 * dt
            if x <= 8 or x >= limit:
                x = min(max(x, 8), limit)
                velocity = -velocity
            root.geometry(f"+{int(x)}+{int(y)}")
        step = frame % (3 if active == "think" else 2) if active in ("think", "run", "sleep") else 0
        key = (active, step, velocity > 0)
        if signature != key:
            signature = key
            canvas.delete("all")
            solid = []

            def rectangle(px, py, w=4, h=4, color="#efefef"):
                solid.append((px, py, w, h))
                canvas.create_rectangle(px, py, px + w, py + h, fill=color, width=0)

            b = (step % 2) * 2 if active == "run" else (7 if active == "sleep" else 0)
            for row, pixels in enumerate(pixel_rows(active, step)):
                for col, value in enumerate(pixels):
                    if value == "#":
                        px = 6 + (24 - col if velocity > 0 else col) * CELL
                        py = 16 + row * CELL + b
                        rectangle(px, py)
            if active == "think":
                for spot in range(1 + step):
                    rectangle((75 if velocity > 0 else 17) + spot * 7, 8, 3, 3, "#c8c8c8")
            elif active == "sleep":
                px = 82 if velocity > 0 else 18
                for shift in range(1 + step):
                    for rx, ry in ((0, 0), (3, 0), (2, 2), (0, 4), (3, 4)):
                        rectangle(px+shift*12+rx, 9-shift*4+ry, 2, 2, "#c8c8c8")
            if shape:
                shape.apply(solid)
        root.after(100 if active == "run" else 220 if active == "think" else 420, tick)

    print("READY " + surface, flush=True)
    root.after(0, tick)
    try:
        root.mainloop()
    finally:
        if shape:
            shape.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
