import base64
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/"src"))
import clipio
import provider
import scope_context
import termio
from scope_profile import Profile
from workbench import Desk

PIX=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWsYAAAAASUVORK5CYII=")


class FeatureTest(unittest.TestCase):
    def test_context_ranges_budget_and_privacy(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve()
            (root/"api.py").write_text("before\ndef retry_request():\n    return 2\nafter\n",encoding="utf-8")
            (root/"odd name.txt").write_text("line a\nline b",encoding="utf-8")
            (root/".env").write_text("DO_NOT_SHOW=this",encoding="utf-8")
            (root/"secret.py").write_text('API_KEY="something-private"',encoding="utf-8")
            (root/".scopeignore").write_text("odd*\n",encoding="utf-8")
            p,n,notes=scope_context.collect(root,"fix @api.py#L2-L3 @.env @secret.py @../oops.txt",1024)
            self.assertEqual([(x.start,x.end) for x in p],[(2,3)])
            self.assertEqual(n,len(p[0].block.encode()))
            self.assertEqual(len(notes),3)
            self.assertNotIn("before",p[0].text)
            self.assertIn("retry_request",p[0].text)
            self.assertEqual(scope_context.collect(root,'@"odd name.txt"#L1',1024)[0],[])
            self.assertEqual(scope_context.collect(root,"@api.py",10)[0],[])
            self.assertEqual(scope_context.collect(root,"retry_request",1024)[0][0].path,"api.py")
            if os.name!="nt":
                (root/"link.py").symlink_to(root/"api.py")
                self.assertEqual(scope_context.collect(root,"@link.py",1024)[0],[])
            if subprocess.run(["git","--version"],capture_output=True).returncode==0:
                subprocess.run(["git","init","-q",str(root)],check=True)
                (root/".gitignore").write_text("api.py\n")
                self.assertEqual(scope_context.collect(root,"@api.py",1024)[0],[])

    def test_bracketed_paste_does_not_submit(self):
        q=termio.Decoder()
        self.assertEqual(q.feed("\x1b[20"),[])
        self.assertEqual(q.feed("0~первая\r\nвторая\x1b["),[])
        self.assertEqual(q.feed("201~\r"),[("INSERT","первая\nвторая"),("ENTER","")])

    def test_creator_persists_and_image_bytes_are_in_payload(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)
            cfg=Profile(p/"settings.json")
            desk=Desk(cfg,p,lambda:None,"test")
            desk.begin_creator()
            for value in ("focused","Explain only context that was provided.","3000","no"):
                desk.sub.text=value;desk.finish_field()
            cfg.set("model","vision-test")
            cfg.set("color.accent","38;5;123")
            loaded=Profile(p/"settings.json")
            self.assertEqual(loaded.mode,"focused")
            self.assertFalse(loaded.get("auto_context"))
            self.assertEqual(loaded.theme()["accent"],"38;5;123")
            desk.set_menu("")
            with patch("clipio.read",return_value=("image",PIX)):
                desk.paste()
            with patch("clipio.read",return_value=("text","look at it\nwhy?")):
                desk.paste()
            desk.prepare()
            self.assertEqual(clipio.check_image(PIX),(1,1))
            plan=desk.plan
            self.assertIn("look at it\nwhy?",plan.body_text)
            self.assertIn("Explain only context",plan.system)
            class Fake:
                def open(self,r,timeout):
                    self.payload=json.loads(r.data)
                    self.header=r.get_header("Authorization")
                    return io.BytesIO(b'{"choices":[{"message":{"content":"Test answer"}}],"usage":{"prompt_tokens":11,"completion_tokens":3}}')
            f=Fake()
            with patch.dict(os.environ,{"SCOPE_CODE_API_KEY":"test-placeholder"},clear=True):
                answer,usage=provider.invoke(plan,opener=f)
            self.assertEqual(answer,"Test answer")
            self.assertEqual(usage["prompt_tokens"],11)
            self.assertFalse(f.payload["store"])
            self.assertEqual(f.header,"Bearer test-placeholder")
            data=f.payload["messages"][1]["content"][1]["image_url"]["url"]
            self.assertEqual(base64.b64decode(data.split(",")[1]),PIX)

    def test_install_into_selected_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            d=Path(tmp)/"Path With Spaces"
            subprocess.run([sys.executable,str(ROOT/"install.py"),"--dir",str(d)],check=True,capture_output=True)
            z=subprocess.run([sys.executable,str(d/"scopecode.pyz"),"--version"],check=True,capture_output=True,text=True)
            self.assertIn("0.4.0",z.stdout)
            if os.name!="nt":
                printout=subprocess.check_output([str(d/"scopecode"),"--version"],text=True)
                self.assertEqual(z.stdout,printout)


@unittest.skipIf(os.name=="nt","POSIX PTY integration test")
class PtyTest(unittest.TestCase):
    def test_real_terminal_context_review_no_send(self):
        import errno,fcntl,pty,select,struct,termios
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp); (path/"run.py").write_text("def handle():\n    return 'PINNED_LINE'\n")
            master,slave=pty.openpty()
            fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack("HHHH",30,100,0,0))
            env=dict(os.environ,TERM="xterm",XDG_CONFIG_HOME=tmp)
            p=subprocess.Popen([sys.executable,str(ROOT/"build"/"scopecode.pyz"),
                                "--no-intro","--root",tmp],stdin=slave,stdout=slave,stderr=slave,env=env)
            os.close(slave)
            def until(target):
                raw=bytearray();stop=time.monotonic()+4
                while time.monotonic()<stop and select.select([master],[],[],.25)[0]:
                    try: data=os.read(master,65536)
                    except OSError as error:
                        if error.errno==errno.EIO:break
                        raise
                    raw+=data
                    if target in raw:return raw
                self.fail(f"Expected {target!r}; tail {raw[-700:]!r}")
            try:
                until(b"COMPOSER")
                os.write(master,b"\x1b[200~inspect @run.py#L2\nsecond line\x1b[201~")
                until(b"second line")
                os.write(master,b"\r")
                review=until(b"PINNED_LINE")
                self.assertIn(b"REQUEST PREVIEW",review)
                self.assertNotIn(b"Sending this approved",review)
                os.write(master,b"\x1b")
                until(b"COMPOSER")
                os.write(master,b"\x03")
                self.assertEqual(p.wait(timeout=4),0)
            finally:
                os.close(master)
                if p.poll() is None:
                    p.kill();p.wait()
