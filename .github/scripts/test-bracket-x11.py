"""Run in isolated Xvfb. No data leaves this test process."""
import re
import subprocess
import sys
import time

pet = subprocess.Popen(
    [sys.executable, "-I", "-u", "lib/desktop-pet.py"],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
)
try:
    assert pet.stdout.readline().strip() == "READY X11", "Native shaped overlay did not start"
    def position():
        tree = subprocess.check_output(["xwininfo", "-root", "-tree"], text=True)
        for line in tree.splitlines():
            if '"Scope Code | Bracket"' not in line:
                continue
            wid = line.strip().split()[0]
            info = subprocess.check_output(["xwininfo", "-id", wid], text=True)
            return tuple(int(re.search(rf"Absolute upper-left {axis}:\s*(-?\d+)", info)[1]) for axis in "XY")
        raise AssertionError("Bracket did not create its own X11 window")

    time.sleep(0.25)
    first = position()
    pet.stdin.write("run\n")
    pet.stdin.flush()
    time.sleep(0.8)
    moved = position()
    assert moved[0] != first[0], (first, moved)
    pet.stdin.write("think\n")
    pet.stdin.flush()
    time.sleep(0.35)
    still = position()
    time.sleep(0.6)
    assert position() == still, "Thinking pose is stationary"
    pet.stdin.close()
    assert pet.wait(timeout=4) == 0, "Desktop pet must terminate on EOF"
    print("Native X11 overlay: shape, desktop movement, thinking and EOF cleanup verified.")
finally:
    if pet.poll() is None:
        pet.terminate()
        pet.wait(timeout=4)
