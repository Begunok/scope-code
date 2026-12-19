"""Original terminal artwork for Scope Code. No assets from the reference clip."""
import math
import random

DURATION = 6.85
ASCII = " .,:;=+*o%#"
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
    tracks = {}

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

    camera = 2.75

    def project(x, y, z):
        f = camera / (camera - z)
        return x * f, y * f

    def sphere_depth(x, y, radius):
        # Trace the camera ray through the projected coordinate.
        a = x*x + y*y
        b = a + camera*camera
        disc = a*a - b*(a-radius*radius)
        if disc < 0:
            return None
        return camera * (a + math.sqrt(disc)) / b

    def trace(x, y, z, energy, color):
        x, y = project(x,y,z)
        u, v = cx + x*sx, cy + y*sy
        col, row = math.floor(u), math.floor(v)
        fx, fy = u-col, v-row
        for px, py, w in ((col,row,(1-fx)*(1-fy)),(col+1,row,fx*(1-fy)),
                          (col,row+1,(1-fx)*fy),(col+1,row+1,fx*fy)):
            e = energy*w
            if e < .07 or not (0 <= px < cols and 0 <= py < rows):
                continue
            depth, previous, hue = tracks.get((px,py), (-10.0,0.0,color))
            if z > depth + .105:
                tracks[px,py] = z,min(1.5,e),color
            elif z >= depth - .105:
                tracks[px,py] = max(z,depth),min(1.5,previous+e*.62),color if e>previous else hue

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
    # A softly shaded globe; unlike an additive point cloud, its rear side
    # is opaque, so rings actually disappear behind it and come back in front.
    core = ramp(t, .82, 1.68) * (1-settle)
    globe = (.20 + .103 * ramp(t, 1.55, 2.8)) * (1 - .45 * settle)
    if core:
        for row in range(rows):
            for col in range(cols):
                x,y = (col-cx)/sx,(row-cy)/sy
                z = sphere_depth(x,y,globe)
                if z is None:
                    continue
                k = (camera-z)/camera
                nx,ny,nz = x*k/globe,y*k/globe,z/globe
                light = max(0., -.52*nx - .56*ny + .645*nz)
                grain = .90 + .10*math.sin(5*col + 11*row)
                energy = core * (.11 + .64*light**1.35) * grain
                if energy > .10:
                    cells[col,row] = energy, (4 if light>.65 else 8)
    opening = ramp(t, 1.31, 2.59)
    growth = .34 + .66 * opening
    for ring in range(3):
        get = ramp(t, 1.30 + ring*.16, 1.97 + ring*.24) * (1-settle)
        if get <= .005:
            continue
        radius = (.48 + ring*.162)*growth*(1-.49*settle)
        yaw = (.44 + .23*ring)*math.sin(t*1.21 + ring*1.66)
        tilt = 1.17*math.cos(t*1.33 - ring*1.30)
        roll = ring*1.16 + .34*t + .69*settle
        for j in range(184):
            theta = math.tau*j/184
            if (j+ring*17)%92 in range(0,4):
                continue
            for offset,weight in ((0,1),(.027,.55),(-.027,.50)):
                x,y,z = ring_point(theta,radius+offset,yaw,tilt,roll)
                u,v = project(x,y,z)
                globe_z = sphere_depth(u,v,globe)
                if core>.17 and globe_z is not None and z<globe_z-.025:
                    continue
                facing = smooth((z / max(radius,.11) + .70)/1.35)
                tracer = (.5+.5*math.cos(theta - t*(2.3 + ring*.29)))**22
                hue = (3 if facing>.51 else 7) if ring != 1 else (5 if facing>.51 else 8)
                energy = get*weight*(.075+.68*facing+.32*tracer)
                trace(x,y,z,energy,hue)
    for pos,(depth,energy,hue) in tracks.items():
        if energy>.075:
            old,shade = cells.get(pos,(0,0))
            cells[pos] = max(energy,old*.28),hue if energy>old*.40 else shade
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
                strength = " .:-=+*o%#".find(c)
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
