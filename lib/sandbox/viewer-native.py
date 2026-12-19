"""A separate, read-only Tk window for the authenticated local guest display."""
import base64
import os
import queue
import re
import sys
import threading
import time
import tkinter as tk
import urllib.error
import urllib.parse
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, _req, _fp, _code, _msg, _headers, _url):
        return None


def run():
    raw = sys.stdin.readline(1024).strip()
    source = urllib.parse.urlsplit(raw)
    if (source.scheme != 'http' or source.hostname != '127.0.0.1'
        or not source.port or source.port < 1024 or source.username
        or source.password or source.path != '/' or source.query
        or not re.fullmatch(r'[A-Za-z0-9_-]{32,96}', source.fragment)):
        raise SystemExit('Scope viewer needs an authenticated private display URL.')
    url = 'http://127.0.0.1:' + str(source.port) + '/frame'
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    view = tk.Tk()
    view.title('Scope | Guest display')
    view.configure(bg='#0c0c0c')
    geometry = os.environ.get('SCOPE_VIEW_GEOMETRY', '')
    if re.fullmatch(r'\d{3,4}x\d{3,4}(?:[+-]\d{1,5}[+-]\d{1,5})?', geometry):
        view.geometry(geometry)
    else:
        w=min(1280,max(420,view.winfo_screenwidth()-100))
        h=min(800,max(300,view.winfo_screenheight()-100))
        view.geometry(f'{w}x{h}')
    screen = tk.Label(view, bg='#0c0c0c', borderwidth=0, highlightthickness=0)
    screen.pack(fill='both',expand=True)
    frames = queue.Queue(maxsize=1)
    stop = threading.Event()

    def pull():
        while not stop.is_set():
            try:
                req = urllib.request.Request(url, headers={'Authorization': 'Bearer ' + source.fragment})
                with client.open(req, timeout=3) as response:
                    if response.headers.get_content_type() != 'image/png':
                        continue
                    data = response.read(8000001)
                if len(data) <= 8000000 and data.startswith(b'\x89PNG\r\n\x1a\n'):
                    try: frames.get_nowait()
                    except queue.Empty: pass
                    frames.put_nowait(data)
            except urllib.error.HTTPError as error:
                if error.code in (401,403): break
            except (OSError, ValueError, queue.Full):
                pass
            stop.wait(.40)

    def draw():
        try:
            data = frames.get_nowait()
            image = tk.PhotoImage(data=base64.b64encode(data))
            factor = max(1, (image.width()+max(1,view.winfo_width())-1)//max(1,view.winfo_width()),
                            (image.height()+max(1,view.winfo_height())-1)//max(1,view.winfo_height()))
            if factor > 1:
                image = image.subsample(factor)
            screen.image = image
            screen.configure(image=image)
        except (queue.Empty, tk.TclError):
            pass
        if not stop.is_set():
            view.after(100,draw)

    def close():
        stop.set()
        view.destroy()

    view.protocol('WM_DELETE_WINDOW',close)
    threading.Thread(target=pull,daemon=True).start()
    view.after(100,draw)
    view.mainloop()


if __name__ == '__main__':
    run()
