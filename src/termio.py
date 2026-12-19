"""Small terminal input decoder with bracketed paste and UTF-8 support."""
import codecs
from contextlib import contextmanager
import os
import re
import sys

START="\x1b[200~"
END="\x1b[201~"
KEYS={"\x1b[A":"UP","\x1b[B":"DOWN","\x1b[C":"RIGHT","\x1b[D":"LEFT",
      "\x1b[H":"HOME","\x1b[F":"END","\x1b[1~":"HOME","\x1b[4~":"END",
      "\x1b[3~":"DELETE","\x1b[5~":"PGUP","\x1b[6~":"PGDN",
      "\x1bOP":"F1","\x1bOQ":"F2","\x1bOR":"F3","\x1bOS":"F4",
      "\x1b[11~":"F1","\x1b[12~":"F2","\x1b[13~":"F3","\x1b[14~":"F4",
      "\x1b[19~":"F8","\x1b[1;2M":"NEWLINE","\x1b[13;2u":"NEWLINE","\x1b[27;2;13~":"NEWLINE"}
WKEYS={"B":"F8",";":"F1","<":"F2","=":"F3",">":"F4","H":"UP","P":"DOWN","M":"RIGHT","K":"LEFT",
       "G":"HOME","O":"END","S":"DELETE","I":"PGUP","Q":"PGDN"}
Ctl={"\r":"ENTER","\x7f":"BACKSPACE","\b":"BACKSPACE","\x03":"QUIT",
     "\x04":"QUIT","\x16":"PASTE","\x0a":"NEWLINE","\t":"TAB",
     "\x01":"HOME","\x05":"END","\x15":"CLEAR"}


def clean(data):
    return "".join(c for c in data if c in "\t\n" or c.isprintable())


class Decoder:
    def __init__(self):
        self.pending=""
        self.pasting=False
        self.retained=""
        self.overflow=False

    def feed(self,s,flush=False):
        self.pending+=s
        out=[]
        while self.pending:
            q=self.pending
            if self.pasting:
                at=q.find(END)
                count=at if at>=0 else max(0,len(q)-len(END)+1)
                if len(self.retained)+count>240000:
                    self.overflow=True
                if not self.overflow:
                    self.retained+=q[:count]
                self.pending=q[count:]
                if at<0:
                    break
                self.pending=self.pending[len(END):]
                out.append(("OVERFLOW","") if self.overflow else
                           ("INSERT",clean(self.retained.replace("\r\n","\n").replace("\r","\n"))))
                self.pasting=False
                self.retained=""
                self.overflow=False
                continue
            if q.startswith(START):
                self.pasting=True
                self.pending=q[len(START):]
                continue
            key=next((seq for seq in KEYS if q.startswith(seq)),None)
            if key:
                out.append((KEYS[key],""));self.pending=q[len(key):];continue
            if q[0]=="\x1b":
                if not flush and any(k.startswith(q) for k in (*KEYS,START)):
                    break
                match=re.match(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|O.)",q)
                if match:
                    self.pending=q[len(match[0]):]
                    continue
                out.append(("ESC","")); self.pending=q[1:];continue
            if q[0] in ("\xe0","\x00") and os.name=="nt":
                if len(q)==1 and not flush:
                    break
                if len(q)>1 and q[1] in WKEYS:
                    out.append((WKEYS[q[1]],""))
                self.pending=q[2:];continue
            if q[0] in Ctl:
                out.append((Ctl[q[0]],""))
            elif q[0].isprintable():
                out.append(("TYPE",q[0]))
            self.pending=q[1:]
        return out


@contextmanager
def input_context():
    if os.name=="nt":
        yield
    else:
        import termios,tty
        fd=sys.stdin.fileno()
        old=termios.tcgetattr(fd)
        try:
            tty.setraw(fd)
            yield
        finally:
            termios.tcsetattr(fd,termios.TCSADRAIN,old)


def inputs():
    decoder=Decoder()
    if os.name=="nt":
        import msvcrt,time
        while True:
            if msvcrt.kbhit():
                # Pass the second byte as part of the same event so the first
                # byte never becomes printable input.
                q=msvcrt.getwch()
                if q in ("\xe0","\x00"):
                    yield from decoder.feed(q+msvcrt.getwch())
                else:
                    yield from decoder.feed(q)
            else:
                yield from decoder.feed("",flush=True)
                yield "TICK",""
                time.sleep(.025)
    else:
        import select
        fd=sys.stdin.fileno()
        utf=codecs.getincrementaldecoder("utf-8")("replace")
        while True:
            ready=select.select([fd],[],[],.15)[0]
            if not ready:
                yield from decoder.feed("",flush=True)
                yield "TICK",""
                continue
            raw=os.read(fd,32768)
            if not raw:
                yield "QUIT",""
                return
            yield from decoder.feed(utf.decode(raw))
