"""Scope Code terminal workbench: composer, context review, and Creator."""
from dataclasses import dataclass
import os
from pathlib import Path
import shutil
import sys
import textwrap
import unicodedata

import clipio
import provider
import termio
from scope_profile import NAME, BUILTINS, Profile, RULES
from scope_context import collect, find_root, SECRET

CSI="\x1b["

COMMANDS=[
    ("Compose request",""),("Preview request","/preview"),("Context preview","/context"),
    ("Paste from clipboard","/paste"),("Creator Mode","/creator"),("Switch mode","/modes"),
    ("Settings and config","/settings"),("Replay intro","/intro"),
    ("Clear conversation","/clear"),("Quit","/quit"),
]


def width(s):
    return sum(0 if unicodedata.combining(c) else 2 if unicodedata.east_asian_width(c) in "WF" else 1 for c in s)


def crop(s,m):
    s=termio.clean(s).replace("\t","    ").replace("\n"," ")
    out=[]; used=0
    for c in s:
        n=width(c)
        if used+n>m:
            break
        out.append(c);used+=n
    return "".join(out)


def wrap(s,n):
    return [line for p in termio.clean(s).expandtabs(4).split("\n")
            for line in (textwrap.wrap(p,max(5,n),replace_whitespace=False,
                                       drop_whitespace=False) or [""])]


@dataclass
class Editor:
    text: str=""
    cursor: int=0

    def insert(self,s):
        s=termio.clean(s)
        if len(self.text.encode("utf-8"))+len(s.encode("utf-8"))>clipio.MAX_TEXT:
            raise ValueError("Input exceeds the local paste limit.")
        self.text=self.text[:self.cursor]+s+self.text[self.cursor:]
        self.cursor+=len(s)

    def keyboard(self,event,s):
        i=self.cursor
        if event in ("INSERT","TYPE"): self.insert(s)
        elif event=="NEWLINE": self.insert("\n")
        elif event=="LEFT": self.cursor=max(0,i-1)
        elif event=="RIGHT": self.cursor=min(len(self.text),i+1)
        elif event=="HOME": self.cursor=self.text.rfind("\n",0,i)+1
        elif event=="END":
            ln=self.text.find("\n",i)
            self.cursor=len(self.text) if ln<0 else ln
        elif event in ("UP","DOWN"):
            start=self.text.rfind("\n",0,i)+1
            column=i-start
            end=self.text.find("\n",i)
            if event=="UP" and start:
                prev=self.text.rfind("\n",0,start-1)+1
                self.cursor=min(start-1,prev+column)
            elif event=="DOWN" and end>=0:
                nextend=self.text.find("\n",end+1)
                self.cursor=min(nextend if nextend>=0 else len(self.text),end+1+column)
        elif event=="BACKSPACE" and i: self.text=self.text[:i-1]+self.text[i:]; self.cursor=i-1
        elif event=="DELETE" and i<len(self.text): self.text=self.text[:i]+self.text[i+1:]
        elif event=="CLEAR": self.text="";self.cursor=0


class Desk:
    def __init__(self,profile,root,animate,version):
        self.profile=profile
        self.root=root
        self.animate=animate
        self.version=version
        self.editor=Editor()
        self.images=[]
        self.menu=""
        self.menu_index=0
        self.query=""
        self.plan=None
        self.data=[]
        self.news=[("LOCAL", "Ready. Type a task below. Use @file#L5-L20 to pin exact lines.")]
        self.info="No request sent"
        self.scroll=0
        self.sub=None
        self.step=""
        self.wizard={}
        self.sending=False
        self.calls=0
        self.done=False
        self.repaint=True

    def say(self,label,text):
        self.news.append((label,str(text)[:36000]))
        self.news=self.news[-24:]
        self.scroll=0

    def paste(self):
        kind,r=clipio.read()
        if kind=="text":
            (self.sub or self.editor).insert(r)
            self.info=f"Pasted {len(r.splitlines()) or 1} line(s)"
        elif kind=="image":
            if self.sub is not None:
                raise ValueError("Paste image into the main composer, not a settings field.")
            w,h=clipio.check_image(r)
            if len(self.images)>=4 or sum(len(x[0]) for x in self.images)+len(r)>12*1024*1024:
                raise ValueError("Image limit: 4 files / 12 MiB total.")
            self.images.append((r,w,h))
            self.info=f"Attached PNG {w} x {h} ({len(r):,} bytes)"
        else:
            self.info="Clipboard empty or format unsupported"

    def prepare(self):
        text=self.editor.text.strip()
        if not text and not self.images:
            raise ValueError("Type a task or attach an image before preview.")
        if SECRET.search(text):
            raise ValueError("Possible credential in prompt. Remove it before preview.")
        cap=self.profile.get("context_bytes")-len(text.encode("utf-8"))
        instructions=self.profile.recipes[self.profile.mode]["instructions"]
        overhead=len((provider.TEXT_SYSTEM+instructions+"\nMode instructions:\nSelected local excerpts:\n").encode("utf-8"))
        if cap<overhead:
            raise ValueError("Draft and mode instructions exceed the configured input budget.")
        lookup=collect(self.root,text,cap-overhead,self.profile.get("max_files"),
                       self.profile.get("radius"),self.profile.get("auto_context"))
        pieces,used,notes=lookup
        endpoint=self.profile.values["endpoint"]
        provider.validate(endpoint)
        self.plan=provider.RequestPlan(endpoint,self.profile.values["model"],instructions,text,
                       tuple(pieces),tuple(self.images),self.profile.get("max_output"),self.profile.mode)
        self.data=[
            f"Destination: {endpoint}",
            f"Mode: {self.plan.mode}  Model: {self.plan.model or '(not set)'}",
            f"Text: {len(self.plan.body_text.encode('utf-8'))+len(self.plan.system.encode('utf-8')):,} bytes; {len(pieces)} fragment(s); {used:,} excerpt bytes",
            f"Output cap: {self.plan.max_output:,} tokens. Images have separate provider metering.",
            *[f"[PNG {i}] {w} x {h}  {len(raw):,} bytes" for i,(raw,w,h) in enumerate(self.images,1)],
            *notes,"","SYSTEM",self.plan.system,"","USER",self.plan.body_text or "Review the attached image.",
        ]
        self.set_menu("preview")

    def send(self):
        plan=self.plan
        if plan is None:
            raise ValueError("Preview the request first.")
        if self.calls >= self.profile.get("max_calls"):
            raise ValueError("Session request limit reached. Change /set max_calls or exit.")
        self.sending=True
        self.calls+=1
        self.render()
        try:
            self.plan=None  # Require a new review even after an uncertain failure.
            content,usage=provider.invoke(plan)
            self.say("YOU",plan.prompt or "[image]")
            self.say("MODEL",content)
            in_t,out_t=usage.get("prompt_tokens"),usage.get("completion_tokens")
            self.info=f"API usage: {in_t} in / {out_t} out tokens" if type(in_t) is int and type(out_t) is int else "API reply received; token usage unavailable"
            self.editor=Editor()
            self.images.clear()
        finally:
            self.sending=False
            self.menu=""

    def set_menu(self,name):
        self.menu=name
        self.menu_index=0
        self.query=""
        self.scroll=0

    def begin_creator(self,name=None):
        self.wizard={"old":name}
        self.step="instructions" if name else "name"
        here=self.profile.modes[name]["instructions"] if name else ""
        self.sub=Editor(here,len(here))
        self.set_menu("wizard")

    def finish_field(self):
        val=self.sub.text.strip()
        if self.step=="name":
            val=val.lower()
            if not NAME.fullmatch(val) or val in self.profile.recipes:
                raise ValueError("Use a new lowercase name: 1–24 letters, digits, _ or -.")
            if len(self.profile.modes)>=64:
                raise ValueError("At most 64 custom modes.")
            self.wizard["name"]=val
            self.step="instructions"
            self.sub=Editor()
        elif self.step=="instructions":
            if len(val)>4000:
                raise ValueError("Mode instructions are limited to 4,000 characters.")
            self.wizard["instructions"]=val
            self.step="budget"
            old=self.profile.modes.get(self.wizard["old"],{})
            existing=str(old.get("context_bytes",self.profile.values["context_bytes"]))
            self.sub=Editor(existing,len(existing))
        elif self.step=="budget":
            amount=int(val)
            if not 1024<=amount<=240000:
                raise ValueError("Context limit must be between 1,024 and 240,000 bytes.")
            self.wizard["context_bytes"]=amount
            self.step="auto"
            old=self.profile.modes.get(self.wizard["old"],{})
            existing="yes" if old.get("auto_context",self.profile.values["auto_context"]) else "no"
            self.sub=Editor(existing,len(existing))
        else:
            if val.lower() not in ("y","yes","n","no","on","off"):
                raise ValueError("Choose yes or no.")
            name=self.wizard["old"] or self.wizard["name"]
            old=self.profile.modes.get(name,{})
            self.profile.modes[name]={**old,"instructions":self.wizard["instructions"],
                "context_bytes":self.wizard["context_bytes"],"auto_context":val.lower() in ("y","yes","on")}
            self.profile.mode=name
            self.profile.save()
            self.sub=None
            self.set_menu("creator")
            self.info=f"Saved and activated {name}"

    def command(self,raw):
        cmd,_,arg=raw.partition(" ")
        arg=arg.strip()
        if cmd in ("/quit","/exit"):
            self.done=True
        elif cmd in ("/","/help","/palette"):
            self.set_menu("palette")
        elif cmd in ("/preview","/context"):
            if arg:
                self.editor=Editor(arg,len(arg))
            self.prepare()
        elif cmd=="/paste":
            self.paste()
        elif cmd=="/detach":
            n=int(arg) if arg else len(self.images)
            if not 1<=n<=len(self.images):
                raise ValueError("Use /detach N with the attachment number.")
            self.images.pop(n-1); self.info="Image removed"
        elif cmd=="/creator":
            self.set_menu("creator")
        elif cmd=="/modes":
            self.set_menu("modes")
        elif cmd=="/mode":
            if arg not in self.profile.recipes:
                raise ValueError("Unknown mode. Open /modes.")
            self.profile.mode=arg;self.profile.save()
            self.info=f"Mode: {arg}"
        elif cmd=="/settings":
            self.set_menu("settings")
        elif cmd=="/set":
            k,_,s=arg.partition(" ")
            if not s:
                raise ValueError("Usage: /set setting value")
            if k=="endpoint":
                provider.validate(s)
            self.profile.set(k,s)
            self.info=f"Saved {k}"
        elif cmd=="/clear":
            self.news.clear();self.images.clear();self.plan=None;self.info="Cleared local session"
        elif cmd=="/intro":
            self.animate()
            print(CSI+"?1049h"+CSI+"?25l"+CSI+"?2004h"+CSI+"2J",end="",flush=True)
        else:
            raise ValueError("Unknown command. Open /help.")

    def choices(self):
        if self.menu=="palette":
            return [(label,action) for label,action in COMMANDS if self.query.casefold() in (label+" "+action).casefold()]
        if self.menu=="modes":
            return [(name+("  [active]" if name==self.profile.mode else ""),"/mode "+name) for name in self.profile.recipes]
        if self.menu=="creator":
            return [("New custom mode","NEW"),*[(f"Edit {key}","EDIT "+key) for key in self.profile.modes]]
        if self.menu=="settings":
            k=list(RULES)+["color.accent","color.muted","color.text","color.alert"]
            return [(f"{s}  =  {self.profile.theme()[s.split('.')[1]] if s.startswith('color.') else self.profile.values.get(s,'(ask)')}","SET "+s) for s in k]
        return []

    def handle(self,event,s):
        if event=="QUIT":
            self.done=True;return
        if event=="OVERFLOW":
            raise ValueError("Terminal paste exceeds the local size limit.")
        if event=="ESC":
            if self.menu:
                self.sub=None;self.set_menu("");self.plan=None
            else:
                self.set_menu("palette")
            return
        if self.menu=="preview":
            if event=="F8":
                self.send()
            elif event in ("PGUP","UP"):
                self.scroll=max(0,self.scroll-4)
            elif event in ("PGDN","DOWN"):
                self.scroll+=4
            return
        if self.menu in ("wizard","edit"):
            if event==self.profile.get("paste_key") or event=="PASTE": self.paste()
            elif event=="ENTER":
                if self.menu=="wizard": self.finish_field()
                else:
                    raw=self.sub.text
                    if self.step=="endpoint":
                        provider.validate(raw)
                    self.profile.set(self.step,raw)
                    self.sub=None;self.set_menu("settings");self.info="Setting saved"
            else: self.sub.keyboard(event,s)
            return
        if self.menu:
            options=self.choices()
            if event in ("DOWN","UP") and options:
                self.menu_index=(self.menu_index+(1 if event=="DOWN" else -1))%len(options)
            elif event=="ENTER" and options:
                action=options[self.menu_index%len(options)][1]
                if action=="NEW": self.begin_creator()
                elif action.startswith("EDIT "): self.begin_creator(action[5:])
                elif action.startswith("SET "):
                    key=action[4:]
                    old=(self.profile.theme()[key.split(".")[1]] if key.startswith("color.") else self.profile.values.get(key,""))
                    value=("on" if old else "off") if type(old) is bool else str(old)
                    self.step=key;self.sub=Editor(value,len(value));self.set_menu("edit")
                else:
                    self.set_menu("")
                    if action: self.command(action)
            elif self.menu=="palette":
                if event in ("TYPE","INSERT"):
                    self.query=termio.clean(self.query+s).replace("\n"," ")[:80];self.menu_index=0
                elif event=="BACKSPACE":
                    self.query=self.query[:-1];self.menu_index=0
            return
        if event==self.profile.get("palette_key"):
            self.set_menu("palette")
        elif event in (self.profile.get("paste_key"),"PASTE"):
            self.paste()
        elif event==self.profile.get("preview_key"):
            self.prepare()
        elif event=="PGUP":
            self.scroll+=4
        elif event=="PGDN":
            self.scroll=max(0,self.scroll-4)
        elif event=="TAB" and not self.editor.text:
            self.set_menu("modes")
        elif event=="ENTER":
            t=self.editor.text.strip()
            if t.startswith("/") and "\n" not in t:
                self.editor=Editor()
                self.command(t)
            else:
                self.prepare()
        else:
            self.editor.keyboard(event,s)

    def render(self):
        w,h=shutil.get_terminal_size((90,28));w,h=max(1,w-1),max(1,h-1)
        signature=(w,h)
        self.last_size=signature
        colors=self.profile.theme()
        mono=bool(os.environ.get("NO_COLOR"))
        rows=[""]*h
        def paint(i,value,role="text"):
            if 0<=i<h:
                rows[i]=(CSI+colors[role]+"m" if not mono else "")+crop(value,w)
        paint(0,f" Scope Code {self.version}    /    {self.root.name or 'workspace'}", "accent")
        paint(1," "+("-"*max(0,w-1)),"muted")
        right=None
        if self.sending:
            paint(3," Sending this approved request...","alert")
            paint(4," No automatic retry. The provider may bill the call.")
        elif self.menu=="preview":
            paint(2," REQUEST PREVIEW  /  Nothing sent yet","accent")
            body=[piece for item in self.data for piece in wrap(item,w-4)]
            size=max(1,h-5)
            self.scroll=min(self.scroll,max(0,len(body)-size))
            for i,line in enumerate(body[self.scroll:self.scroll+size],3):paint(i," "+line)
            paint(h-2," F8 Send once  |  Esc Back  |  PgUp/PgDn Scroll","alert")
        elif self.menu in ("wizard","edit"):
            label={"name":"Mode name","instructions":"Mode instructions (Ctrl+J for a new line)",
                   "budget":"Maximum text bytes","auto":"Automatic context? (yes/no)"}.get(self.step,self.step)
            paint(3," "+("Creator Mode" if self.menu=="wizard" else "Edit setting")+" / "+label,"accent")
            for i,line in enumerate(wrap(self.sub.text[:self.sub.cursor]+"_"+
                                 self.sub.text[self.sub.cursor:],w-6)[-max(1,h-9):],5):
                paint(i,"   "+line)
            paint(h-2," Enter Next / Save  |  Esc Cancel","muted")
        elif self.menu:
            names={"palette":"Command palette","creator":"Creator Mode","modes":"Select a mode","settings":"Settings"}
            paint(3," "+names[self.menu],"accent")
            if self.menu=="palette":
                paint(4," Filter: "+self.query+"_")
            if self.menu=="creator":
                paint(4," Configure instructions, context budget and file selection.")
            if self.menu=="settings":
                paint(4," Config: "+str(self.profile.path),"muted")
            options=self.choices()
            span=max(1,h-8)
            start=max(0,self.menu_index-span+1)
            for i,(label,_) in enumerate(options[start:start+span],6):
                pick=i-6+start==self.menu_index
                paint(i,(" > " if pick else "   ")+label,"accent" if pick else "text")
            paint(h-2," Up/Down Select  |  Enter Open  |  Esc Back","muted")
        else:
            if self.profile.get("layout")=="split" and w>=76 and h>=14:
                right=w-30
            left=right-1 if right else w
            rest=[]
            for label,text in self.news:
                rest += [label]+["  "+x for x in wrap(text,left-4)]+[""]
            editor_height=min(6,max(2,h//5))
            composer=max(4,h-editor_height-4)
            log_height=max(1,composer-4)
            end=max(0,len(rest)-min(self.scroll,max(0,len(rest)-log_height)))
            for i,line in enumerate(rest[max(0,end-log_height):end],3):
                paint(i," "+crop(line,left-1),"muted" if line in ("LOCAL","MODEL","YOU") else "text")
            def side(i,body,role="muted"):
                if right and i<h:
                    core=rows[i]
                    plain=core[core.index("m")+1:] if core.startswith(CSI) else core
                    pad=" "*max(0,right-width(plain))
                    rows[i]=core+pad+((CSI+colors[role]+"m") if not mono else "")+"| "+crop(body,w-right-2)
            side(3,"SESSION","accent")
            side(4,"Mode   "+self.profile.mode)
            side(5,"Model  "+(self.profile.get("model") or "not set"))
            side(6,f"Text   {self.profile.get('context_bytes'):,} bytes")
            side(7,f"Output {self.profile.get('max_output'):,} tokens")
            side(8,f"API    {self.calls}/{self.profile.get('max_calls')} attempts")
            side(10,"/creator   /settings","accent")
            paint(composer," COMPOSER  "+("-"*max(0,w-11)),"accent")
            decorated=self.editor.text[:self.editor.cursor]+"_"+self.editor.text[self.editor.cursor:]
            inp=wrap(decorated,w-5)
            if len(inp)>editor_height-1:
                at=len(wrap(self.editor.text[:self.editor.cursor]+"_",w-5))-1
                inp=inp[max(0,at-editor_height+2):max(0,at-editor_height+2)+editor_height-1]
            for i,line in enumerate(inp[:editor_height-1],composer+1):
                paint(i,(" > " if i==composer+1 else "   ")+line)
            attachments="  ".join(f"[{i}: PNG {p[1]}x{p[2]}]" for i,p in enumerate(self.images,1))
            if attachments:
                paint(h-4," "+attachments,"alert")
            paint(h-2,f" {self.profile.get('palette_key')} Menu  {self.profile.get('paste_key')} Paste  Enter Preview  Ctrl+J New line","muted")
        paint(h-1," "+self.info,"muted")
        frame="".join(f"{CSI}{i+1};1H{line}{CSI}0m{CSI}K" for i,line in enumerate(rows))
        print(frame,end="",flush=True)


def run(config,root,animate,version):
    desk=Desk(Profile(config),find_root(root),animate,version)
    print(CSI+"?1049h"+CSI+"?25l"+CSI+"?2004h"+CSI+"2J",end="",flush=True)
    try:
        with termio.input_context():
            desk.render()
            for event,s in termio.inputs():
                if event=="TICK":
                    size=shutil.get_terminal_size((90,28))
                    if tuple(max(1,k-1) for k in size)!=desk.last_size:
                        print(CSI+"2J",end="")
                        desk.render()
                    continue
                try:
                    desk.handle(event,s)
                except (ValueError,OSError) as exc:
                    desk.info=str(exc)
                if desk.done:
                    break
                desk.render()
    finally:
        print(CSI+"?2004l"+CSI+"?25h"+CSI+"?1049l",end="",flush=True)
    return 0
