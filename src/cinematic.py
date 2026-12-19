"""Original terminal artwork for Scope Code. No assets from the reference clip."""
import math
import random

DURATION = 6.85
ASCII = " .,:;=+*#%@"
PALETTE = ("90", "37", "36", "96", "33", "93", "97", "2;36", "2;33")
RANDOM = random.Random(127)
STARS = tuple((RANDOM.uniform(-1.75, 1.75), RANDOM.uniform(-1.02, 1.02),
               RANDOM.random(), RANDOM.random() * math.tau) for _ in range(145))
DUST = tuple((RANDOM.random(), RANDOM.random() * math.tau, RANDOM.random())
             for _ in range(440))


def smooth(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def ramp(t, a, b):
    return smooth((t - a) / (b - a))


def ring_point(theta, radius, yaw, tilt, roll):
    x, y = radius * math.cos(theta), radius * math.sin(theta)
    y, z = y * math.cos(tilt), y * math.sin(tilt)
    x, z = x * math.cos(yaw) + z * math.sin(yaw), -x * math.sin(yaw) + z * math.cos(yaw)
    return (x * math.cos(roll) - y * math.sin(roll),
            x * math.sin(roll) + y * math.cos(roll), z)


def scene(t, cols, rows, logo_rows, logo):
    cx = (cols - 1) / 2
    cy = (rows - 1) / 2 - 1.1 * ramp(t, 3.9, 5.2)
    sy = min(rows * .47, cols / 4.1)
    sx = sy * 2.0
    cells = {}

    def add(x, y, energy, color=1):
        col, row = cx + x * sx, cy + y * sy
        u, v = math.floor(col), math.floor(row)
        fx, fy = col - u, row - v
        for px, py, w in (
            (u,v,(1-fx)*(1-fy)), (u+1,v,fx*(1-fy)),
            (u,v+1,(1-fx)*fy), (u+1,v+1,fx*fy),
        ):
            e = energy * w
            if not (0 <= px < cols and 0 <= py < rows) or e < .035:
                continue
            before, shade = cells.get((px,py), (0,0))
            cells[px,py] = (min(1.7, before+e*.72), color if e > before*.40 else shade)

    settle = ramp(t, 3.85, 5.05)
    clear = 1 - ramp(t, 4.55, 5.45)
    kick = ramp(t, .05, .6)
    for x, y, n, phase in STARS:
        k = (.14 + .14 * n + .032 * math.sin(t * (1.7 + n) + phase))
        add(x, y, k * kick * clear, 0)
    # A spiral tightens into a small, bright core.
    dust_out = 1 - ramp(t, 1.05, 2.15)
    for arm, phase, jitter in DUST:
        initial = .16 + .99 * arm
        r = initial * (1 - .88 * ramp(t, .18, 1.48))
        angle = phase + 1.3 * t + 6.1 * arm
        gate = (.5 + .5 * math.cos(2.0 * phase + 6.0 * arm + .18 * t)) ** 3
        add(math.cos(angle) * r * 1.25, math.sin(angle) * r * .74,
            kick * dust_out * gate * (.49 + .45 * jitter), 1 if arm < .66 else 2)
    pulse = max(0.0, 1 - abs(t - 1.51) / .32)
    if pulse:
        for i in range(-65,66):
            x = i / 39
            energy = pulse * (.84 - .30 * abs(x))
            add(x, 0, energy, 3)
    core = ramp(t, .85, 1.5) * (1-settle)
    if core:
        for j in range(145):
            r = (.11 + .045 * ramp(t, 1.6, 2.4)) * math.sqrt((j + .5) / 145)
            theta = j * 2.39996323
            add(r * math.cos(theta), r * math.sin(theta),
                core * (.60 + .39 * math.cos(theta) ** 2), 5 if j % 4 else 6)
    # Three gyroscope rings rotate in different planes, not as one flat glyph.
    opening = ramp(t, 1.43, 2.56)
    growth = .36 + .64 * opening
    for ring in range(3):
        get = ramp(t, 1.38 + ring * .15, 2.05 + ring * .22) * (1 - settle)
        if get <= .005:
            continue
        radius = (.55 + ring * .12) * growth * (1 - .48 * settle)
        yaw = (.68 + .27 * ring) * math.sin(t * 1.50 + ring * 1.43)
        tilt = 1.23 * math.cos(t * 1.61 - ring * 1.12)
        roll = ring * 1.085 + .48 * t + .75 * settle
        for j in range(204):
            theta = math.tau * j / 204
            if (j + ring * 17) % 103 in range(0, 5):
                continue
            x, y, z = ring_point(theta, radius, yaw, tilt, roll)
            facing = .52 + .52 * z / max(.1,radius)
            tracer = (.5 + .5 * math.cos(theta - t * (2.4 + ring*.3))) ** 17
            hue = (3 if facing > .37 else 7) if ring in (0,2) else (5 if facing > .36 else 8)
            add(x, y, get * (.38 + facing * .80 + tracer * .86), hue)
    canvas = {}
    for cr,(energy,color) in cells.items():
        i = min(len(ASCII)-1, round(energy * 6.0))
        if i > 0:
            canvas[cr] = ASCII[i], color

    appearance = ramp(t, 4.15, 5.28)
    if appearance:
        nr = min(21, max(8, rows - 7))
        nc = min(cols - 4, nr * 2)
        theta = math.tau * .40 * (1 - appearance) ** 2
        art = logo_rows(logo, theta, nc, nr, .75 + .25 * appearance)
        top = max(0, round(cy - (nr - 1) / 2))
        left = (cols - nc) // 2
        for y, line in enumerate(art):
            for x, c in enumerate(line):
                strength = " .:-=+*#%@".find(c)
                if strength > 0:
                    i = max(0, min(len(ASCII)-1, round(strength * appearance)))
                    if i:
                        hue = 6 if appearance > .77 else (3 if x % 5 else 5)
                        canvas[(left + x, top + y)] = ASCII[i], hue
        title = "Scope Code"
        count = min(len(title), max(0, int((t - 5.20) / .089) + 1)) if t >= 5.20 else 0
        if count:
            y = min(rows - 1, top + nr + 1)
            x = (cols - len(title)) // 2
            for i, char in enumerate(title[:count]):
                canvas[x+i,y] = char,6
            if count < len(title):
                canvas[x+count,y] = "_",3
    return canvas


def encode(canvas, cols, rows, csi, color):
    out = [csi + "H"]
    for row in range(rows):
        line = []
        current = None
        last = max((x for x in range(cols) if (x,row) in canvas), default=-1)
        for x in range(last + 1):
            glyph, shade = canvas.get((x,row), (" ",1))
            if color and shade != current:
                line.append(f"{csi}0;{PALETTE[shade]}m")
                current = shade
            line.append(glyph)
        out.extend((f"{csi}{row+1};1H", "".join(line), csi + "0m" + csi + "K"))
    return "".join(out)
