"""Bounded local context. No network and no following filesystem links."""
import fnmatch
import os
from pathlib import Path
import re
import subprocess
from dataclasses import dataclass

FILE_CAP=160000
SCAN_BYTES=2_400_000
SCAN_FILES=160
SKIP_DIRS={".git",".hg",".svn","node_modules","vendor","dist","build",".venv","venv",
           "__pycache__",".cache",".idea",".ssh",".aws",".gnupg",".kube"}
BLOCKED={".npmrc",".pypirc",".netrc",".git-credentials",".scopeignore","id_rsa","id_ed25519",
         "credentials","credentials.json","secrets.json","secrets.toml","auth.json"}
EXTS=set(".py .js .jsx .ts .tsx .mjs .cjs .json .yaml .yml .toml .md .txt .rs .go .java .kt .c .cpp .h .hpp .cs .sh .ps1 .rb .php .lua .luau .css .html .sql .xml .vue .svelte .swift .zig".split())
SECRET=re.compile(r"""(?im)-----BEGIN[^\r\n]{0,40}PRIVATE KEY-----|\b(?:sk-(?:proj-)?[a-z0-9_-]{16,}|gh[pousr]_[a-z0-9]{15,}|AKIA[A-Z0-9]{16})\b|^\s*(?:export\s+)?[\w.-]*(?:secret|password|api[_-]?key|access[_-]?token)\s*[:=]\s*["']?[^\s"'$<{][^\s"']{7,}""")
MENTION=re.compile(r'(?<![\w\x60])@(?:"([^"\r\n]+)"|([^\s<>()\[\]{}\x60]+))')
RANGE=re.compile(r"^(.*?)#L(\d+)(?:-L?(\d+))?$",re.I)
WORDS=re.compile(r"[\w-]{3,}",re.UNICODE)
STOP={"the","and","for","with","this","that","from","would","could","для","как","где","который","что","это"}


def git(where,*args):
    try:
        flags=subprocess.CREATE_NO_WINDOW if os.name=="nt" else 0
        p=subprocess.run(["git","-c","core.fsmonitor=false","-C",str(where),*args],stdin=subprocess.DEVNULL,
                         capture_output=True,timeout=3,creationflags=flags)
        return p.stdout if p.returncode==0 else None
    except (OSError,subprocess.TimeoutExpired):
        return None


def find_root(start):
    raw=git(start,"rev-parse","--show-toplevel")
    if raw:
        p=Path(os.fsdecode(raw).strip())
        if p.is_dir():
            return p.resolve()
    return start.resolve()


def ignore_patterns(root):
    p=root/".scopeignore"
    try:
        if p.is_symlink() or getattr(p,"is_junction",lambda:False)():
            return ()
        with p.open(encoding="utf-8") as f:
            return tuple(x.strip().replace("\\","/") for x in f.read(32768).splitlines()
                         if x.strip() and not x.lstrip().startswith("#"))
    except (OSError,UnicodeError):
        return ()


def blocked(parts):
    return any(x in SKIP_DIRS or x in BLOCKED or x.startswith((".env","secret.","credentials."))
               or Path(x).suffix in {".pem",".key",".pfx",".p12",".kdbx",".jks"} for x in parts)


def safe_path(root,name,patterns):
    path=Path(name)
    if path.is_absolute() or path.drive or any(x==".." or ":" in x for x in path.parts):
        raise ValueError("outside workspace")
    bits=tuple(x.casefold() for x in path.parts)
    rel=path.as_posix()
    if not bits or blocked(bits):
        raise ValueError("blocked by privacy filter")
    if any(rel==p.rstrip("/") or rel.startswith(p.rstrip("/")+"/") or
           fnmatch.fnmatchcase(rel,p) or fnmatch.fnmatchcase(path.name,p) for p in patterns):
        raise ValueError("blocked by .scopeignore")
    target=root
    for part in path.parts:
        target=target/part
        if target.is_symlink() or getattr(target,"is_junction",lambda:False)():
            raise ValueError("links are excluded")
        if os.name=="nt":
            try:
                if target.lstat().st_file_attributes & 1024:
                    raise ValueError("reparse points are excluded")
            except FileNotFoundError:
                pass
    target=target.resolve()
    if not target.is_relative_to(root) or not target.is_file():
        raise ValueError("not a workspace file")
    return target


def read_text(p,max_bytes=FILE_CAP):
    with p.open("rb") as f:
        raw=f.read(max_bytes+1)
    if len(raw)>max_bytes:
        raise ValueError("file exceeds read limit")
    if b"\x00" in raw:
        raise ValueError("binary file")
    text=raw.decode("utf-8-sig")
    if SECRET.search(text):
        raise ValueError("possible credential in file")
    return text.splitlines(),len(raw)


@dataclass(frozen=True)
class Piece:
    path: str
    start: int
    end: int
    text: str

    @property
    def block(self):
        return f"\n--- {self.path}:{self.start}-{self.end} ---\n{self.text}\n"


def relatives(root,stage):
    if stage is not None:
        yield from list(dict.fromkeys(os.fsdecode(n) for n in stage.split(b"\x00") if n))[:2500]
    else:
        seen=0
        for base,dirs,files in os.walk(root,followlinks=False):
            dirs[:]=sorted(x for x in dirs if not blocked((x.casefold(),)) and not x.startswith("."))
            for file in sorted(files):
                seen+=1
                if seen>2500:
                    return
                yield (Path(base)/file).relative_to(root).as_posix()


def collect(root,prompt,cap,max_files=8,radius=4,auto=True):
    patterns=ignore_patterns(root)
    indexed=git(root,"ls-files","-z","--cached","--others","--exclude-standard")
    # Explicit selection also honors ignored untracked files inside Git.
    known=None if indexed is None else {
        os.fsdecode(n).replace("\\","/") for n in indexed.split(b"\x00") if n}
    used=0
    chosen=[]
    notices=[]
    seen=set()

    def add(piece):
        nonlocal used
        k=(piece.path,piece.start,piece.end)
        if k in seen:
            return
        seen.add(k)
        cost=len(piece.block.encode("utf-8"))
        if cost+used>cap:
            notices.append(f"Skipped {piece.path}: context limit")
            return
        if len(chosen)>=max_files:
            notices.append(f"Skipped {piece.path}: fragment limit")
            return
        chosen.append(piece)
        used+=cost

    explicit=[]
    for found in MENTION.finditer(prompt):
        n=(found[1] or found[2]).rstrip(".,;")
        if found[1] is not None:
            tail=re.match(r"#L\d+(?:-L?\d+)?",prompt[found.end():],re.I)
            if tail:
                n+=tail[0]
        if not ("/" in n or "\\" in n or "." in n or "#L" in n):
            continue
        explicit.append(n)
        if len(explicit)>=64:
            break
    for n in explicit:
        m=RANGE.fullmatch(n)
        raw_name=m[1] if m else n
        raw_name=raw_name.replace("\\","/")
        norm=Path(raw_name).as_posix()
        try:
            p=safe_path(root,norm,patterns)
            if known is not None and norm not in known:
                raise ValueError("ignored or not indexed by Git")
            lines,_=read_text(p)
            a,b=(int(m[2]),int(m[3] or m[2])) if m else (1,len(lines))
            if not 1<=a<=b<=len(lines):
                raise ValueError("invalid line range")
            add(Piece(norm,a,b,"\n".join(lines[a-1:b])))
        except (OSError,ValueError,UnicodeError) as exc:
            notices.append(f"Skipped {norm}: {exc if isinstance(exc,ValueError) and not isinstance(exc,UnicodeError) else 'cannot read UTF-8 text'}")
    if auto and not explicit:
        terms=list(dict.fromkeys(w.casefold() for w in WORDS.findall(prompt)[:120] if w.casefold() not in STOP))[:24]
        if terms:
            names=[n for n in relatives(root,indexed) if Path(n).suffix.casefold() in EXTS]
            names.sort(key=lambda n: -sum(x in n.casefold() for x in terms))
            matches=[]
            inspected=0
            for name in names[:SCAN_FILES]:
                if inspected>=SCAN_BYTES:
                    break
                try:
                    p=safe_path(root,name,patterns)
                    lines,n=read_text(p,min(FILE_CAP,SCAN_BYTES-inspected))
                    inspected+=n
                    named=sum(t in name.casefold() for t in terms)
                    best_score,best_ln=0,0
                    for j,line in enumerate(lines):
                        if len(line)>2048:
                            continue
                        score=sum(t in line.casefold() for t in terms)
                        if score>best_score:
                            best_score,best_ln=score,j
                    if (best_score or named) and lines:
                        a,b=max(0,best_ln-radius),min(len(lines),best_ln+radius+1)
                        matches.append((3*named+best_score,name,Piece(name,a+1,b,"\n".join(lines[a:b]))))
                except (OSError,ValueError,UnicodeError):
                    continue
            for _,_,piece in sorted(matches,key=lambda q:(-q[0],q[1]))[:max_files]:
                add(piece)
    return chosen,used,notices
