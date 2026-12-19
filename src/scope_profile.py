"""User-owned configuration and declarative Creator recipes."""
import json
import re
import tempfile
from pathlib import Path

THEMES = {
    "orbit": {"accent":"96","muted":"90","text":"37","alert":"93"},
    "amber": {"accent":"93","muted":"90","text":"37","alert":"91"},
    "violet": {"accent":"95","muted":"90","text":"37","alert":"93"},
    "mono": {"accent":"97","muted":"90","text":"37","alert":"97"},
}
BUILTINS = {
    "build": {"instructions":"Propose a minimal, testable patch. Do not claim edits were applied."},
    "plan": {"instructions":"Return an implementation plan. Do not perform or claim edits."},
    "review": {"instructions":"Review for correctness and regressions. Cite supplied file lines."},
}
DEFAULT = dict(theme="orbit", layout="split", context_bytes=20000, max_files=8,
               radius=4, auto_context=True, model="", max_output=1400, max_calls=8,
               paste_key="F2", palette_key="F1", preview_key="F4", mode="build",
               endpoint="https://api.openai.com/v1/chat/completions")
RULES = {
    "theme": tuple(THEMES), "layout": ("split","compact"),
    "context_bytes": (1024,240000), "max_files": (1,30), "radius": (0,40),
    "max_output": (32,16000), "max_calls": (1,100), "auto_context": bool, "intro": bool,
    "paste_key": ("F1","F2","F3","F4"), "palette_key": ("F1","F2","F3","F4"),
    "preview_key": ("F1","F2","F3","F4"), "model": str, "endpoint": str,
}
COLOR = re.compile(r'(?:3[0-7]|9[0-7]|38;5;(?:[0-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5]))\Z')
NAME = re.compile(r"[a-z][a-z0-9_-]{0,23}\Z")


def valid(k, value):
    rule = RULES[k]
    if rule is bool:
        return type(value) is bool
    if rule is str:
        return isinstance(value,str) and len(value)<=300 and all(c.isprintable() for c in value)
    if type(rule[0]) is int:
        return type(value) is int and rule[0] <= value <= rule[1]
    return isinstance(value,str) and value in rule


def lookup(path):
    try:
        with path.open(encoding="utf-8") as f:
            cfg=json.loads(f.read(262145))
        return cfg if isinstance(cfg,dict) else {}
    except (OSError, ValueError):
        return {}


class Profile:
    def __init__(self,path):
        self.path=path
        self.raw=lookup(path)
        self.values=DEFAULT.copy()
        for k in RULES:
            if k in self.raw and valid(k,self.raw[k]):
                self.values[k]=self.raw[k]
        keynames=("palette_key","paste_key","preview_key")
        if len(set(self.values[k] for k in keynames))!=len(keynames):
            for k in keynames:
                self.values[k]=DEFAULT[k]
        self.modes={}
        modes=self.raw.get("modes",{})
        if isinstance(modes,dict):
            for k,v in list(modes.items())[:64]:
                if NAME.fullmatch(k) and k not in BUILTINS and isinstance(v,dict):
                    inst=v.get("instructions","")
                    if isinstance(inst,str) and len(inst)<=4000:
                        self.modes[k]={"instructions":inst,**{f:v[f] for f in ("context_bytes","max_files","auto_context","radius","max_output") if f in v and valid(f,v[f])}}
        self.mode=self.raw.get("mode","build")
        if not isinstance(self.mode,str) or self.mode not in self.recipes:
            self.mode="build"

    @property
    def recipes(self):
        return {**BUILTINS,**self.modes}

    def get(self,k):
        return self.recipes[self.mode].get(k,self.values.get(k))

    def theme(self):
        result=THEMES[self.values["theme"]].copy()
        colors=self.raw.get("colors")
        if isinstance(colors,dict):
            result.update({k:v for k,v in colors.items()
                           if k in result and isinstance(v,str) and COLOR.fullmatch(v)})
        return result

    def set(self,k,source):
        if k.startswith("color."):
            role=k.split(".",1)[1]
            if role not in ("accent","text","muted","alert") or not COLOR.fullmatch(source):
                raise ValueError("Use color.accent|text|muted|alert and an ANSI color code.")
            c=self.raw.get("colors",{})
            self.raw["colors"]={**(c if isinstance(c,dict) else {}),role:source}
        else:
            if k not in RULES:
                raise ValueError("Unknown setting. Use /settings.")
            rule=RULES[k]
            v=source
            if rule is bool:
                v={"on":True,"off":False,"true":True,"false":False}.get(source.lower())
            elif rule is not str and type(rule[0]) is int:
                v=int(source)
            if not valid(k,v):
                raise ValueError(f"Invalid value for {k}.")
            if k.endswith("_key") and any(self.values[q]==v for q in
                    ("palette_key","paste_key","preview_key") if q!=k):
                raise ValueError("This key is already assigned.")
            self.raw[k]=self.values[k]=v
        self.save()

    def save(self):
        self.path.parent.mkdir(parents=True,exist_ok=True)
        self.raw["mode"]=self.mode
        self.raw["modes"]=self.modes
        tmp=None
        try:
            with tempfile.NamedTemporaryFile("w",encoding="utf-8",dir=self.path.parent,delete=False) as f:
                tmp=Path(f.name)
                json.dump(self.raw,f,ensure_ascii=False,indent=2)
            tmp.replace(self.path)
        finally:
            if tmp is not None:
                tmp.unlink(missing_ok=True)
