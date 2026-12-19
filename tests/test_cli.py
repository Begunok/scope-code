import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "build" / "scopecode.pyz"


class CliTest(unittest.TestCase):
    def run_app(self, *args, **kwargs):
        return subprocess.run([sys.executable, str(APP), *args], text=True,
                              capture_output=True, timeout=12, **kwargs)

    def test_version(self):
        r = self.run_app("--version")
        self.assertEqual(r.returncode, 0)
        self.assertEqual(r.stdout.strip(), "scopecode 0.1.0")

    def test_noninteractive_no_ansi_and_no_settings(self):
        with tempfile.TemporaryDirectory() as config:
            r = self.run_app("--intro", input="exit\n",
                             env=dict(os.environ, XDG_CONFIG_HOME=config))
            self.assertEqual(r.returncode, 0)
            self.assertNotIn("\x1b", r.stdout)
            self.assertEqual(list(Path(config).iterdir()), [])

    def test_conflicting_options(self):
        r = self.run_app("--intro", "--no-intro")
        self.assertEqual(r.returncode, 2)

    @unittest.skipIf(os.name == "nt", "This particular PTY test needs POSIX")
    def test_first_run_opt_out_persists(self):
        import errno
        import json
        import pty
        import select

        def run_tty(config, inputs, args=()):
            master, slave = pty.openpty()
            env = dict(os.environ, TERM="xterm-256color", XDG_CONFIG_HOME=config)
            p = subprocess.Popen([sys.executable, str(APP), *args], stdin=slave,
                                 stdout=slave, stderr=slave, env=env)
            os.close(slave)
            try:
                os.write(master, inputs.encode("ascii"))
                out = bytearray()
                while select.select([master], [], [], 3)[0]:
                    try:
                        x = os.read(master, 65536)
                    except OSError as exc:
                        if exc.errno == errno.EIO:
                            break
                        raise
                    if not x:
                        break
                    out += x
                self.assertEqual(p.wait(timeout=3), 0)
                return out.decode("utf-8")
            finally:
                os.close(master)
                if p.poll() is None:
                    p.kill()
                    p.wait()

        with tempfile.TemporaryDirectory() as config:
            first = run_tty(config, "n\nstatus\nexit\n")
            self.assertIn("Play the ASCII intro", first)
            self.assertIn("No API requests", first)
            self.assertNotIn("\x1b[?1049h", first)
            path = Path(config)/"scope-code"/"settings.json"
            self.assertEqual(json.loads(path.read_text()), {"intro": False})
            second = run_tty(config, "help\nexit\n")
            self.assertNotIn("Play the ASCII intro", second)
            self.assertIn("Commands: help", second)
            skip = run_tty(config, "exit\n", ("--no-intro",))
            self.assertNotIn("\x1b[?1049h", skip)


if __name__ == "__main__":
    unittest.main()
