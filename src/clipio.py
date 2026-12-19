"""Clipboard adapters. Called only when the user requests a paste."""
import base64
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile

MAX_IMAGE=8*1024*1024
MAX_TEXT=240000
PNG=b"\x89PNG\r\n\x1a\n"
WIN_SCRIPT=r"""
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$image=[Windows.Forms.Clipboard]::GetImage()
if($null -ne $image) {
  try {
    if([long]$image.Width*[long]$image.Height -gt 24000000) { throw 'Clipboard image is too large.' }
    $stream=New-Object IO.MemoryStream
    try {
      $image.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
      if($stream.Length -gt 8388608) { throw 'Clipboard image exceeds 8 MiB.' }
      [Console]::Write('I'+[Convert]::ToBase64String($stream.ToArray()))
    } finally {$stream.Dispose()}
  } finally {$image.Dispose()}
} else {
  $value=[Windows.Forms.Clipboard]::GetText()
  if([Text.Encoding]::UTF8.GetByteCount($value) -gt 240000) {throw 'Clipboard text is too large.'}
  if($value) {[Console]::Write('T'+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($value)))}
}
"""


def read_bounded(command,limit, hidden=False):
    with tempfile.TemporaryFile() as capture:
        opts={"creationflags":subprocess.CREATE_NO_WINDOW} if hidden else {}
        try:
            p=subprocess.run(command,stdin=subprocess.DEVNULL,stdout=capture,
                             stderr=subprocess.DEVNULL,timeout=5,**opts)
        except (OSError,subprocess.TimeoutExpired):
            return None
        if p.returncode:
            return None
        capture.seek(0)
        data=capture.read(limit+1)
        if len(data)>limit:
            raise ValueError("Clipboard exceeds the size limit.")
        return data


def check_image(data):
    if len(data)>MAX_IMAGE or len(data)<24 or data[:8]!=PNG or data[12:16]!=b"IHDR":
        raise ValueError("Clipboard did not contain a supported PNG image.")
    w,h=struct.unpack(">II",data[16:24])
    if not w or not h or w*h>24000000:
        raise ValueError("Unsupported clipboard image dimensions.")
    return w,h


def read():
    if os.name=="nt":
        p=Path(os.environ.get("SystemRoot",r"C:\Windows"))/"System32"/"WindowsPowerShell"/"v1.0"/"powershell.exe"
        answer=read_bounded([str(p),"-NoLogo","-NoProfile","-NonInteractive","-STA","-Command",WIN_SCRIPT], MAX_IMAGE*2,True)
        if answer is None:
            raise ValueError("Windows clipboard unavailable, busy, or too large.")
        if not answer:
            return None,None
        raw=base64.b64decode(answer[1:],validate=True)
        return ("image",raw) if answer[:1]==b"I" else ("text",raw.decode("utf-8"))
    commands=[]
    if os.environ.get("WAYLAND_DISPLAY") and shutil.which("wl-paste"):
        p=shutil.which("wl-paste")
        commands += [("image",[p,"-t","image/png"]),("text",[p,"-n","-t","text"])]
    if os.environ.get("DISPLAY") and shutil.which("xclip"):
        p=shutil.which("xclip")
        commands += [("image",[p,"-selection","clipboard","-t","image/png","-o"]),
                     ("text",[p,"-selection","clipboard","-t","UTF8_STRING","-o"])]
    if sys.platform=="darwin" and shutil.which("pbpaste"):
        commands += [("text",[shutil.which("pbpaste")])]
    for kind,cmd in commands:
        raw=read_bounded(cmd,MAX_IMAGE if kind=="image" else MAX_TEXT)
        if raw:
            return kind,raw if kind=="image" else raw.decode("utf-8",errors="replace")
    if not commands:
        raise ValueError("Clipboard adapter unavailable. Use terminal paste for text.")
    return None,None
