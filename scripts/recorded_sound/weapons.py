"""Personal weapons, impacts and handling. Each function returns one dry take; build.py adds the shared rooms.

Times are seconds inside the named recording. Speeds under 1 are slower and lower. Gains are dB.
"""
import zlib
from kit import *

DAMAGES = ("ballistic", "laser", "plasma")
FAMILIES = ("pistol", "heavy-pistol", "smg", "carbine", "assault-rifle", "sniper-rifle", "shotgun", "heavy-gun", "launcher", "melee")
SURFACES = ("metal", "glass", "soft", "body", "armor", "shield")
PARTS = ("out", "in", "ready", "dry", "equip", "eject", "casing", "charge", "vent", "drop", "holster")
QUIET = ("light", "rifle", "heavy")

AR15 = [1.01, 4.97, 7.28, 10.73, 13.06]
MAG357 = [0.10, 1.56, 3.12, 4.88, 6.25]
ACP45 = [1.27, 5.04, 9.01, 11.59, 16.27]
SLUG = [0.04, 5.69, 8.58, 12.29, 15.73]
ARC = [0.10, 0.78, 1.62, 2.05, 2.55, 3.05, 3.60, 4.10]
HELD = [1.65, 2.05, 2.50, 3.00, 3.45, 3.95, 4.10]
RELAY = [3.69, 14.73, 19.83, 16.34]
SLIDE = [3.88, 7.36, 10.93, 15.70, 20.91]
PUMP = [4.73, 9.15, 10.30, 13.88, 2.34]
DOOR = [2.70, 3.93, 6.31, 7.42, 4.87, 8.40]
MALLET = [1.35, 2.79, 14.95, 20.23, 16.94]
SWITCH = [2.98, 4.24, 5.60, 7.72, 8.80, 18.32, 19.79]
DECK = [1.57, 2.86, 4.20, 13.00, 1.57]  # tape deck keys: sprung, heavy, dull
BREAKER = [9.34, 16.59, 23.03, 35.31, 48.42]


def rng(*key):
    return np.random.default_rng(zlib.crc32("/".join(map(str, key)).encode()))


# Big guns and blasts: recording, seconds, and the playing speed at which it has the weight the recipes were tuned with.
BIG = {
    "cannon": [("251401", 0.06, 1.3)],  # dynamite on a mountain road
    "cannon-low": [("249298", 0.11, 0.7)],  # three shots of a rocket launcher
    "tank": [("249298", 3.96, 0.5), ("251401", 0.06, 1.15), ("169170", 14.2, 0.7)],
    "tank-low": [("249298", 0.11, 0.6), ("249298", 3.96, 0.6), ("249298", 7.86, 0.8)],
    "mortar": [("764954", 2.33, 0.8), ("668071", 0.03, 0.5), ("169170", 25.25, 0.8), ("49513", 0.06, 0.7), ("249298", 3.96, 1.0)],
    "launcher": [("169170", 14.2, 0.7), ("249298", 7.86, 0.6), ("251401", 0.06, 1.5), ("249298", 0.11, 1.0), ("737570", 0.03, 1.15)],
    "fifty": [("251401", 0.06, 0.6), ("169170", 25.25, 0.5), ("249146", 1.33, 0.6), ("169170", 14.2, 0.8), ("249146", 2.08, 0.6)],
}


def event(name, k, dur, sp, fo=0.05):
    i, t, rate = BIG[name][k % len(BIG[name])]
    return speed(hit(i, t, dur * rate, fo=fo), sp * rate)


def low(i, t, dur, sp, cut_, t60):
    """Only the weight of a big source: slowed, filtered and stopped quickly."""
    x = event(i, t, dur, sp) if i in BIG else speed(hit(i, t, dur), sp)
    return damp(lp(x, cut_), (t60, t60 * 0.7, t60 * 0.4, t60 * 0.2))


def coil(t0, dur, a, b):
    """A large Tesla coil collapsing: the recording itself is slowed from speed a to speed b."""
    n = int(dur * SR)
    x = cut("145506", t0, dur * 3, ch=2)
    return fade(norm(vari(x, np.geomspace(a, b, n))), 0.002, dur * 0.5)


def thud(sp=1.0, k=0, t60=0.16):
    return low("445775", [0.7, 2.65, 4.55][k % 3], 0.4, sp, 320, t60)


# ---- shots -----------------------------------------------------------------
def ballistic(f, k):
    r = rng("ballistic", f, k)
    p = r.uniform(0.975, 1.025)
    m = Mix(1.35)
    if f == "pistol":
        i, t = [("427592", 0.12), ("828786", 0.02), ("402789", 1.26), ("828790", 0.02), ("427592", 0.12)][k]
        m.add(decay(tidy(shelf(speed(hit(i, t, 0.5), [1, 1, 1, 0.9, 0.93][k] * p), 220, 4), 4), 0.42, 0.01), 0, 0)
        m.add(low("49513", 0.06, 0.4, 1.25 * p, 260, 0.2), 0, -2)
        m.add(lp(tidy(speed(hit("393734", SLIDE[k], 0.2), 0.8 * p)), 3800), 0.062, -22)
    elif f == "heavy-pistol":
        m.add(decay(tidy(speed(hit("49512", MAG357[k], 0.7), 0.88 * p), 4), 0.6, 0.015), 0, -1)
        m.add(decay(tidy(shelf(speed(hit("835199", ACP45[k], 0.6), 0.8 * p), 230, 6), 4), 0.5, 0.01), 0.001, -4)
        m.add(low("cannon-low", 0, 0.6, 1.2 * p, 230, 0.34), 0, 1)
        m.add(lp(tidy(speed(hit("675008", [2.33, 4.48, 2.33, 4.48, 0.2][k], 0.22), 0.66 * p)), 3000), 0.125, -22)
    elif f == "smg":
        m.add(decay(tidy(speed(hit("712085", 0.02, 0.35), 1.12 * p), 4), 0.2, 0.008), 0, -1)
        m.add(fade(shelf(speed(hit("201672", [0.54, 0.69, 0.99, 1.15, 1.44][k], 0.13), 0.95 * p), 250, 5), 0, 0.05), 0, -4)
        m.add(low("49513", 0.06, 0.3, 1.45 * p, 300, 0.13), 0, -2)
        m.add(lp(tidy(speed(hit("263513", 4.26, 0.12), 0.95 * p)), 3500), 0.045, -20)
    elif f == "carbine":
        m.add(decay(tidy(shelf(speed(hit("815698", AR15[k], 0.7), 1.1 * p), 220, 5), 4), 0.4, 0.02), 0, 0)
        m.add(fade(hp(speed(hit("427596", 0.07, 0.16), 1.1 * p), 700), 0, 0.1), 0, -8)
        m.add(low("49513", 0.06, 0.4, 1.02 * p, 260, 0.22), 0, -2)
        m.add(lp(tidy(speed(hit("263513", 4.26, 0.14), 0.88 * p)), 3400), 0.05, -21)
    elif f == "assault-rifle":  # the owner's pick, rifle B
        m.add(tidy(shelf(speed(hit("815698", AR15[k], 1.0), 0.86 * p), 190, 6), 3.4), 0, 0)
        m.add(decay(tidy(speed(hit("812211", 0.02, 0.7), 0.9 * p)), 0.6, 0.02), 0.001, -5)
        m.add(low("cannon-low", 0, 0.7, 1.05 * p, 190, 0.5), 0, -1)
        m.add(fade(hp(speed(hit("427596", 0.07, 0.22), 0.8 * p), 500), 0, 0.15), 0, -8)
        m.add(bp(speed(hit("263513", 4.26, 0.2), 0.7 * p), 200, 3000), 0.07, -20)
    elif f == "sniper-rifle":
        m.add(decay(tidy(shelf(speed(hit(*[("764954", 2.33, 1.1), ("764954", 8.55, 1.1), ("668071", 0.03, 1.0), ("764954", 8.68, 1.1), ("696023", 0.27, 1.0)][k]), [0.8, 0.84, 0.72, 0.77, 0.74][k]), 200, 7), 4), 0.95, 0.03), 0, 0)
        m.add(decay(tidy(speed(hit(*(("764954", 2.33) if k == 2 else ("668071", 0.03)), 0.9), 0.8 * p)), 0.8, 0.02), 0, -2)
        m.add(fade(hp(speed(hit("696023", 0.27, 0.3), 0.9 * p), 600), 0, 0.2), 0, -7)
        m.add(low("cannon-low", 0, 1.0, 0.86 * p, 200, 0.75), 0, 1)
        m.add(lp(tidy(speed(hit("675008", [2.33, 4.48][k % 2], 0.4), 0.72 * p)), 3000), 0.36, -19)
    elif f == "shotgun":
        m.add(decay(tidy(speed(hit("232954", SLUG[k], 0.8), 0.84 * p), 4), 0.7, 0.02), 0, 0)
        m.add(decay(tidy(speed(hit("148841", [0.76, 6.15, 9.17, 6.15, 9.17][k], 0.7), 0.8 * p)), 0.55, 0.02), 0.001, -3)
        m.add(low("tank-low", k % 2, 0.7, 1.2 * p, 260, 0.45), 0, 3)
        for n, d in enumerate((0.27, 0.41)):
            m.add(lp(tidy(speed(hit("755495", PUMP[k] + 0.2 * n, 0.18), 0.62 * p), 2.4), 2800), d, -14)
            m.add(thud(1.3, k + n, 0.1), d, -17)
    elif f == "heavy-gun":  # the owner's pick, heavy A
        m.add(tidy(event("fifty", k, 0.11, p, 0.05)), 0, 2)
        m.add(decay(speed(hit("668071", 0.03, 0.4), p), 0.38), 0, -2)
        m.add(fade(hp(speed(hit("815698", AR15[k], 0.12), p * 0.9), 900), 0, 0.08), 0, -9)
        m.add(low("cannon-low", 0, 0.35, 1.15 * p, 170, 0.28), 0, -4)
        m.add(lp(speed(hit("475313", 0.07, 0.3), 0.8 * p), 420), 0.03, -13)
    elif f == "launcher":
        m.add(decay(tidy(event("launcher", k, 0.5, 0.6 * p)), 0.6, 0.02), 0, -1)
        m.add(decay(tidy(lp(event("mortar", k, 0.9, 0.72 * p), 2600)), 0.8, 0.03), 0, 0)
        m.add(low("tank-low", 0, 0.8, 0.95 * p, 240, 0.6), 0, 0)
        m.add(fade(lp(cut("504865", 0.02, 0.8, 0.01, 0.5), 3600), 0.02, 0.5), 0.06, -17)
        m.add(lp(tidy(speed(hit("811949", 0.76, 0.35), 0.8)), 1700), 0.34, -13)
    else:
        swing(m, k, p, 0.8)
        m.add(low("445775", 2.65, 0.4, 0.9, 240, 0.14), 0.16, -14)
    return m


def swing(m, k, p, sp=1.0, g=0.0):
    # Swings have one band of their own. Two broad layers of moving air widen it so that no swing is a note.
    i, t = [("352719", 0.10), ("60013", 0.05), ("72189", 0.07), ("352719", 0.10), ("72189", 0.07)][k]
    m.add(shelf(deband(speed(norm(cut(i, max(0, t - 0.08), 0.42, 0.03, 0.15)), sp * p * (1.12 if k == 3 else 0.9 if k == 4 else 1)), 1.8, 150, 2048), 260, 5), 0, g)
    m.add(shelf(speed(norm(cut("789222", 0.0, 0.2, 0.03, 0.1)), 0.42 * sp * p), 500, 6), 0.02, g - 4)
    n = int(0.36 * SR)
    m.add(norm(openlp(cut("504865", 0.8 + 0.5 * k, 0.4)[:n], 0.75 * np.sin(np.linspace(0, np.pi, n)) ** 2)) * np.sin(np.linspace(0, np.pi, n)) ** 2, 0, g - 5)
    m.add(speed(cut("658410", 1.05 + k * 0.17, 0.34, 0.04, 0.18), 0.85), 0.01, g - 4)


LASER = {  # start speed, end speed, seconds, thunder dB, low speed, low cut, low t60, low dB, relay speed
    "pistol": (1.55, 0.70, 0.30, -14, 1.55, 280, 0.18, -4, 1.05),
    "heavy-pistol": (1.15, 0.40, 0.48, -7, 1.20, 230, 0.36, -1, 0.80),
    "smg": (1.75, 0.95, 0.19, -15, 1.70, 300, 0.12, -4, 1.20),
    "carbine": (1.35, 0.56, 0.34, -10, 1.35, 250, 0.24, -3, 0.95),
    "assault-rifle": (0.95, 0.30, 0.72, -6, 1.10, 185, 0.50, -1, 0.75),
    "sniper-rifle": (0.80, 0.19, 0.98, -1, 0.85, 190, 0.80, 0, 0.62),
    "shotgun": (1.20, 0.34, 0.52, -4, 1.05, 230, 0.44, 0, 0.70),
    "heavy-gun": (0.98, 0.46, 0.34, -9, 1.10, 190, 0.28, 0, 0.66),
    "launcher": (0.62, 0.15, 1.05, -3, 0.75, 200, 0.80, 1, 0.55),
}


def laser(f, k, twin=False):
    r = rng("laser", f, k)
    p = r.uniform(0.97, 1.03)
    m = Mix(1.35)
    if f == "melee":
        swing(m, k, p, 0.85, -3)
        m.add(decay(lp(speed(cut("396240", HELD[k], 0.6, 0.03, 0.3), 0.62 * p), 4200), 0.55, 0.1), 0.03, -8)
        m.add(low("cannon-low", 0, 0.3, 1.5, 260, 0.14), 0.13, -10)
        return m
    a, b, d, th, ls, lc, lt, lg, rs = LASER[f]
    for n, at in enumerate((0, 0.021, 0.047) if f == "shotgun" else (0, 0.046) if twin else (0,)):
        g = -2.5 * n
        m.add(lp(coil(5 + ((k * 5 + n * 2) % 9) * 2.3, d, a * p * (1 - 0.07 * n), b * p), 2800), at, g, 0)
        m.add(decay(lp(speed(hit("396240", ARC[(k + 3 * n) % 8], 0.5), (0.55 + 0.25 * a) * p), 6000), 0.35 + 0.35 * d, 0.05), at, g - 3)
    m.add(decay(speed(hit("840628", 0.66, 0.6), (0.8 + 0.4 * a) * p), 0.2 + 0.4 * d), 0, -6)
    m.add(decay(bell(speed(hit("434359", 3.0, 1.1), (0.75 + 0.35 * a) * p), 700, -3, 0.8), 0.3 + 0.7 * d), 0, th)
    m.add(low("cannon-low", 0, 0.9, ls * p, lc, lt), 0, lg)
    m.add(low("698400", 0.72, 0.5, 0.8 * ls * p, 320, lt), 0.002, lg - 3)
    m.add(lp(tidy(speed(hit("870770", RELAY[k % 4], 0.3), rs * p)), 1300), 0.002 if f in ("smg", "heavy-gun") else 0.09 + 0.12 * d, -10)
    return m


PLASMA = {  # ignition speed, seconds, tank speed, tank cut, tank t60, fire seconds, fire dB, thunder dB
    "pistol": (0.86, 0.42, 1.40, 420, 0.28, 0.42, -6, -14),
    "heavy-pistol": (0.66, 0.70, 1.10, 380, 0.50, 0.75, -3, -8),
    "smg": (1.02, 0.24, 1.60, 440, 0.16, 0.22, -7, -18),
    "carbine": (0.84, 0.38, 1.35, 400, 0.30, 0.38, -5, -12),
    "assault-rifle": (0.72, 0.52, 1.18, 380, 0.42, 0.52, -4, -9),
    "sniper-rifle": (0.55, 0.95, 0.90, 330, 0.80, 1.05, -2, -3),
    "shotgun": (0.62, 0.70, 1.00, 350, 0.55, 0.70, -1, -6),
    "heavy-gun": (0.62, 0.40, 1.05, 330, 0.34, 0.36, -4, -9),
    "launcher": (0.44, 1.10, 0.78, 300, 0.90, 1.15, 0, -4),
}


def plasma(f, k):
    r = rng("plasma", f, k)
    p = r.uniform(0.96, 1.04)
    m = Mix(1.35)
    fire = lambda d: cut("387924", 3 + k * 2.1, d + 0.1)[: int(d * SR)] + 1.2 * lp(cut("395039", 4 + k * 2, d + 0.1), 3000)[: int(d * SR)]
    if f == "melee":
        swing(m, k, p, 0.7, -2)
        n = int(0.5 * SR)
        m.add(openlp(fade(norm(fire(0.5)), 0.08, 0.3), np.linspace(0.7, 0.1, n)), 0.04, -4)
        m.add(low("698400", 0.72, 0.4, 0.8, 300, 0.2), 0.13, -7)
        return m
    s, d, ts, tc, tt, fd, fg, th = PLASMA[f]
    for n, at in enumerate((0, 0.026, 0.055) if f == "shotgun" else (0,)):
        i, t = [("698400", 0.72), ("698400", 4.99)][(k + n) % 2]
        m.add(lp(decay(tidy(speed(hit(i, t, 1.0), s * p * (1 - 0.08 * n)), 4), d, 0.02), 5000, 1), at, -2.5 * n)
    m.add(low("tank-low", k % 3, 0.9, ts * p, tc, tt), 0, -2)
    n = int(fd * SR)
    m.add(decay(openlp(fade(norm(fire(fd)), 0.02, fd * 0.6), np.linspace(0.95, 0.1, n)), fd * 1.2), 0.012, fg)
    m.add(decay(lp(speed(hit("396240", ARC[(k + 2) % 8], 0.4), 0.45 * p), 2600), 0.15 + 0.25 * d), 0, -6)
    m.add(decay(speed(hit("574412", 3.05, 1.2), 1 / s * 0.7), d * 1.2), 0, th)
    m.add(decay(hp(cut("457294", 0.1 + k * 0.05, 0.6, 0.01, 0.4), 3500, 1), 0.2 + 0.4 * d), 0.01, -19)
    m.add(lp(speed(hit("450766", DOOR[k], 0.25), 1.05 * p), 1500), 0.08 + 0.1 * d, -12)
    return m


def quiet(size, k):
    """Suppressed: a short dull puff, the low end of the round and the action, which is now easy to hear."""
    r = rng("quiet", size, k)
    p = r.uniform(0.97, 1.03)
    m = Mix(1.0)
    if size == "light":
        i, t = [("828790", 0.02), ("828790", 0.77), ("828790", 1.47), ("627087", 0.05), ("627087", 0.05)][k]
        sp, lt, ls, act, at = 0.86, 0.12, 1.5, ("393734", SLIDE[k]), 0.055
    elif size == "rifle":
        i, t, v = [("828790", 0.77, 0.9), ("737570", 0.03, 1.3), ("827945", 0.02, 0.75), ("828790", 0.02, 0.65), ("737570", 0.03, 1.5)][k]
        sp, lt, ls, act, at = v, 0.17, 1.25, ("263513", 4.26), 0.06
    else:
        i, t, v = [("737570", 0.03, 0.8), ("737570", 0.03, 0.95), ("828790", 1.47, 0.6), ("737570", 0.03, 0.7), ("827945", 0.02, 0.55)][k]
        sp, lt, ls, act, at = v, 0.32, 0.95, ("675008", [2.33, 4.48][k % 2]), 0.3
    m.add(decay(lp(tidy(speed(hit(i, t, 0.6), sp * p), 2.6), 3600), lt * 2.2, 0.006), 0, 0)
    m.add(low("49513", 0.06, 0.4, ls * p, 230, lt), 0, 0)
    m.add(decay(lp(cut("457294", 0.1 + k * 0.05, 0.3, 0.002, 0.2), 2600), 0.2), 0.002, -13)
    m.add(lp(tidy(speed(hit(*act, 0.2), 0.75 * p), 2.4), 3000), at, -9)
    m.add(thud(1.3, k, 0.08), at + 0.004, -12)
    return m


def legend(slug, k):
    if slug == "double-feature":
        return laser("smg", k, twin=True)
    m = ballistic("heavy-pistol", k)  # house-edge: the cylinder turns after the blast
    m.add(decay(tidy(speed(hit("434359", 3.0, 1.0), 1.05)), 0.7), 0, -6)
    m.add(lp(tidy(speed(cut("795318", 0.3 + k * 1.1, 0.5, 0.02, 0.2), 0.8), 2.4), 2600), 0.24, -10)
    return m


def gadget(name, k):
    r = rng(name, k)
    p = r.uniform(0.96, 1.04)
    m = Mix(1.0)
    if name == "stun":
        m.add(lp(tidy(speed(cut("265247", 0.24 + k * 0.4, 0.4, 0.002, 0.1), 0.6 * p), 2.0), 5200), 0, -4)
        m.add(decay(lp(speed(cut("396240", HELD[k], 0.5, 0.002, 0.2), 0.75 * p), 5200), 0.55, 0.12), 0, -2)
        m.add(decay(tidy(lp(coil(7 + 2 * k, 0.5, 1.2, 0.6), 2600), 2.0), 0.5, 0.1), 0, -5)
        m.add(low("cannon-low", 0, 0.4, 1.4, 260, 0.2), 0, -3)
        m.add(lp(tidy(speed(hit("870770", RELAY[k % 4], 0.3), 0.9)), 1500), 0.0, -8)
    elif name == "baton":
        swing(m, k, p, 0.9)
        m.add(decay(lp(speed(cut("265247", 0.6 + k * 0.4, 0.2, 0.002, 0.1), 0.6), 4200), 0.2), 0.13, -11)
        m.add(low("cannon-low", 0, 0.3, 1.5, 260, 0.14), 0.13, -8)
    else:  # grenade leaving the hand: clip, cloth, arm
        m.add(lp(tidy(speed(hit("454590", BREAKER[k], 0.15), 0.8 * p)), 3600), 0, -8)
        m.add(speed(cut("658410", 1.0 + k * 0.15, 0.4, 0.05, 0.2), 0.85), 0.04, -2)
        m.add(shelf(speed(norm(cut("60013", 0, 0.38, 0.05, 0.15)), 0.62 * p), 260, 4), 0.1, -3)
    return m


# ---- impacts, near misses, explosions --------------------------------------
def impact(d, s, k):
    r = rng("impact", d, s, k)
    p = r.uniform(0.93, 1.07)
    m = Mix(0.95)
    door = lambda sp, c, t: low("450766", DOOR[k], 0.35, sp * p, c, t)
    mallet = lambda sp: damp(tidy(speed(hit("342888", MALLET[k], 0.3), sp * p), 2.6), (0.25, 0.2, 0.14, 0.09))
    if s == "metal":  # hull hit A
        m.add(fade(bp(speed(hit("427598", 0.03, 0.05), 1.2 * p), 700, 7000), 0, 0.04), 0, -9 if d == "ballistic" else -15)
        m.add(mallet(0.72), 0, -2)
        m.add(damp(tidy(speed(hit("344592", 0.65, 0.45), 1.02 * p), 2.6), (0.6, 0.38, 0.26, 0.16)), 0, 0)
        m.add(door(0.95, 380, 0.32), 0, -3)
        m.add(lp(speed(cut("179341", [0.55, 2.42, 11.6, 0.7, 2.6][k], 0.5, 0.03, 0.3), 0.8 * p), 5000), 0.05, -13)
    elif s == "glass":
        i, t = [("221528", 0.34), ("591069", 2.85), ("591069", 11.42), ("648134", 0.02), ("591069", 7.21)][k]
        m.add(damp(tidy(speed(hit(i, t, 0.8), 0.8 * p), 2.2), (0.5, 0.5, 0.45, 0.35)), 0, 0)
        m.add(mallet(0.8), 0, -5)
        m.add(door(1.2, 420, 0.18), 0, -5)
        m.add(lp(speed(cut("179341", 2.42, 0.6, 0.05, 0.4), 1.1), 6000), 0.12, -12)
    elif s == "soft":
        i, t = [("108521", 2.76), ("190396", 1.38), ("190396", 2.77), ("389799", 1.67), ("389799", 3.42)][k]
        m.add(damp(lp(speed(hit(i, t, 0.4), 0.95 * p), 2600), (0.22, 0.2, 0.16, 0.12)), 0, 0)
        m.add(speed(cut("658410", 1.05 + k * 0.17, 0.3, 0.004, 0.2), 0.9), 0.004, -9)
        m.add(low("623691", 1.97, 0.4, 0.95 * p, 600, 0.2), 0, -6)
    elif s == "body":
        i, t = [("460509", 0.39), ("460509", 1.69), ("276600", 0.22), ("540131", 0.4), ("190396", 2.44)][k]
        m.add(damp(lp(speed(hit(i, t, 0.4), 0.85 * p), 3000), (0.24, 0.18, 0.12, 0.08)), 0, 0)
        m.add(low("841318", 12.0 + k * 9, 0.35, 0.8 * p, 2400, 0.16), 0.004, -7)
        m.add(low("623691", 1.97, 0.4, 0.8, 500, 0.2), 0, -5)
        m.add(speed(cut("555307", 1.7 + k * 0.3, 0.3, 0.004, 0.2), 0.9), 0.02, -14)
    elif s == "armor":
        i, t = [("383720", 0.95), ("383720", 11.06), ("383720", 6.34), ("383720", 0.95), ("383720", 11.49)][k]
        m.add(damp(tidy(speed(hit(i, t, 0.35), 0.62 * p), 2.4), (0.25, 0.18, 0.12, 0.08)), 0, -2)
        m.add(mallet(0.6), 0, -3)
        m.add(low("623691", 1.97, 0.4, 0.9, 700, 0.18), 0, -4)
        m.add(door(1.1, 400, 0.2), 0, -4)
        m.add(speed(cut("555307", 1.7 + k * 0.3, 0.3, 0.004, 0.2), 0.9), 0.03, -16)
    else:  # shield: charge jumping to the round, and the push behind it
        m.add(decay(lp(speed(hit("396240", ARC[k], 0.5), 0.5 * p), 3800), 0.5, 0.03), 0, -2)
        m.add(decay(lp(coil(9 + 3 * k, 0.55, 0.62 * p, 0.32 * p), 1700), 0.6, 0.05), 0, -2)
        m.add(low("cannon-low", 0, 0.5, 1.2 * p, 260, 0.32), 0, 0)
        m.add(lp(tidy(speed(hit("434359", 3.0, 0.6), 0.8)), 1200), 0, -11)
    if d == "laser" and s != "shield":
        m.add(decay(speed(hit("840628", 0.66, 0.3), 1.5 * p), 0.14), 0, -7)
        m.add(decay(lp(speed(cut("396240", HELD[k], 0.5, 0.004, 0.3), 0.7 * p), 4600), 0.45, 0.05), 0.004, -10)
    if d == "plasma" and s != "shield":
        m.add(decay(lp(speed(hit("698400", [0.72, 4.99][k % 2], 0.5), 0.95 * p), 2600), 0.3, 0.02), 0, -5)
        m.add(decay(fade(norm(lp(cut("395038", 10.2 + k * 0.4, 0.6), 2600)), 0.02, 0.4), 0.6), 0.01, -8)
    if s == "shield" and d == "plasma":
        m.add(decay(fade(norm(lp(cut("395038", 10.2 + k * 0.4, 0.6), 2400)), 0.02, 0.4), 0.5), 0.0, -7)
    if s == "shield" and d == "ballistic":
        m.add(mallet(0.65), 0, -6)
    return m


def near_miss(d, k):
    p = rng("pass", d, k).uniform(0.95, 1.05)
    m = Mix(0.6)
    i, t = [("789222", 0.03), ("72189", 0.07), ("60013", 0.05), ("352719", 0.10), ("72189", 0.07)][k]
    q = (1.35 if d == "ballistic" else 1.05) * p * (0.7 if k == 0 else 0.76 if k == 4 else 1)
    m.add(shelf(deband(speed(norm(cut(i, max(0, t - 0.04), 0.3, 0.015, 0.12)), q), 2.0, 150, 2048), 300, 3), 0, 0)
    m.add(shelf(speed(norm(cut("789222", 0.0, 0.2, 0.02, 0.1)), (0.55 + 0.08 * k) * p), 400, 4), 0.0, -5)
    if d == "ballistic":
        m.add(fade(hp(speed(hit("427598", 0.03, 0.05), 1.3 * p), 900), 0, 0.03), 0.045, -8)
    elif d == "laser":
        m.add(fade(lp(speed(cut("396240", HELD[k], 0.4, 0.05, 0.2), 0.8 * p), 4200), 0.05, 0.2), 0, -5)
    else:
        m.add(fade(norm(lp(cut("395038", 10.2 + k * 0.4, 0.4), 2200)), 0.06, 0.2), 0, -2)
    return m


def blast(d, k):
    r = rng("blast", d, k)
    p = r.uniform(0.92, 1.05)
    m = Mix(2.4)
    m.add(damp(tidy(event("tank", k, 1.6, 0.95 * p), 4), (1.9, 1.3, 0.7, 0.4)), 0, 0)
    m.add(damp(tidy(event("mortar", k, 1.4, 0.7 * p)), (1.4, 1.0, 0.6, 0.4)), 0, -3)
    m.add(decay(speed(hit("721072", 0.8, 1.9), 0.9 * p), 1.9), 0.01, -5)
    m.add(low("cannon-low", 0, 1.6, 0.75 * p, 160, 1.4), 0, 0)
    m.add(lp(speed(cut("703248", 0.05 + k * 0.25, 1.6, 0.05, 1.0), 0.85 * p), 4200), 0.16, -11)
    m.add(lp(cut("179341", 11.6, 1.2, 0.1, 0.8), 4200), 0.3, -17)
    if d == "laser":
        m.add(decay(speed(hit("434359", 3.0, 1.6), 0.8 * p), 1.4), 0, -2)
        m.add(decay(lp(coil(6 + 3 * k, 1.2, 0.8, 0.2), 2200), 1.3), 0, -4)
    if d == "plasma":
        x = cut("387924", 3 + k * 2.1, 1.9)
        m.add(decay(openlp(fade(norm(x), 0.04, 1.2), np.linspace(0.9, 0.05, len(x))), 2.0), 0.02, 0)
        m.add(decay(tidy(speed(hit("698400", 0.72, 1.4), 0.4 * p)), 1.2), 0, -2)
    return m


# ---- handling --------------------------------------------------------------
STEPS = {  # recording, seconds, length for five takes of each step, per damage type
    ("ballistic", "out"): [("263513", 0.24, 0.3), ("725397", 0.56, 0.35), ("393734", 20.91, 0.3), ("725401", 1.25, 0.3), ("725397", 2.16, 0.35)],
    ("ballistic", "in"): [("263513", 2.87, 0.3), ("725397", 2.56, 0.3), ("725397", 3.13, 0.3), ("725401", 6.58, 0.3), ("725397", 4.25, 0.3)],
    ("ballistic", "ready"): [("879840", 2.79, 0.45), ("675008", 2.33, 0.4), ("675008", 4.48, 0.4), ("675008", 0.20, 0.4), ("263513", 3.62, 0.35)],
    ("laser", "out"): [("403247", 2.86, 0.3), ("871540", 1.0, 0.35), ("403247", 1.57, 0.3), ("840869", 2.0, 0.35), ("403247", 13.0, 0.3)],
    ("laser", "in"): [("403247", 4.20, 0.3), ("188194", 5.60, 0.3), ("403247", 1.57, 0.3), ("188194", 7.72, 0.3), ("403247", 2.86, 0.3)],
    ("laser", "ready"): [("188194", 2.98, 0.3), ("870770", 3.69, 0.35), ("188194", 8.80, 0.3), ("870770", 14.73, 0.35), ("188194", 19.79, 0.3)],
    ("plasma", "out"): [("811949", 0.76, 0.35), ("450766", 6.31, 0.3), ("725401", 0.27, 0.35), ("450766", 11.05, 0.3), ("725401", 4.21, 0.35)],
    ("plasma", "in"): [("725401", 6.58, 0.4), ("811949", 0.76, 0.35), ("725401", 5.54, 0.4), ("450766", 4.87, 0.3), ("725401", 7.49, 0.35)],
    ("plasma", "ready"): [("811949", 0.76, 0.35), ("188194", 5.60, 0.3), ("870770", 19.83, 0.35), ("454590", 1.26, 0.3), ("870770", 16.34, 0.35)],
}


def handling(d, part, k):
    r = rng("part", d, part, k)
    p = r.uniform(0.95, 1.05)
    m = Mix(1.35)
    soft = lambda at, g, t=1.05: m.add(speed(cut("658410", t + k * 0.17, 0.4, 0.06, 0.2), 0.9), at, g)

    def part_hit(i, t, dur, at=0.0, g=0.0, sp=0.85, lo=4200, weight=-11, lim=2.6):
        m.add(lp(tidy(speed(hit(i, t, dur), sp * p), lim), lo), at, g)
        m.add(thud(1.15 * p, k, 0.13), at, g + weight)

    if part in ("out", "in", "ready"):
        i, t, dur = STEPS[d, part][k]
        sp = {"ballistic": 0.85, "laser": 0.74, "plasma": 0.7}[d]
        if part == "out":
            part_hit(i, t, dur, 0, -2, sp)
            if d == "ballistic":
                m.add(lp(speed(cut("456195", 1.72, 0.4, 0.03, 0.15), (0.75 + 0.05 * k) * p), 3600), 0.05, -7)
            elif d == "plasma":
                m.add(decay(lp(cut("457294", 0.1 + 0.05 * k, 0.4, 0.01, 0.3), 3400), 0.35), 0.03, -12)
            soft(0.02, -10)
        elif part == "in":
            part_hit(i, t, dur, 0.04, 0, sp, weight=-5)
            m.add(low("450766", DOOR[k], 0.3, 1.05 * p, 420, 0.16), 0.045, -6)
            soft(0, -13)
        else:
            part_hit(i, t, dur, 0, -1, sp, weight=-6)
            if d == "laser":
                m.add(decay(lp(coil(5 + 3 * k, 0.4, 0.7, 1.2), 1500), 0.5), 0.05, -21)
            elif d == "plasma":
                m.add(fade(norm(lp(cut("395038", 10.2 + k * 0.4, 0.35), 1500)), 0.05, 0.2), 0.05, -16)
    elif part == "dry":
        i, t = [("508745", 4.58), ("171211", 1.29), ("508745", 12.64), ("725402", 0.04), ("508745", 19.41)][k] if d == "ballistic" else ("188194", SWITCH[k]) if d == "laser" else ("454590", BREAKER[k])
        part_hit(i, t, 0.16, 0, 0, 0.8, 4200, -9, 2.3)
    elif part == "equip":
        i, t = [("377145", 0.21), ("52195", 0.40), ("52195", 2.23), ("415304", 0.65), ("52195", 10.20)][k]
        m.add(lp(tidy(speed(hit(i, t, 0.45), 0.85 * p)), 4200), 0.06, -4)
        soft(0, 0)
        m.add(speed(cut("555307", 1.7 + 0.2 * k, 0.4, 0.05, 0.2), 0.9), 0.02, 0)
        i, t, dur = STEPS[d, "ready"][(k + 2) % 5]
        part_hit(i, t, 0.25, 0.24, -7, 0.8, 3600, -4)
    elif part == "holster":
        i, t = [("388819", 0.39), ("52195", 6.23), ("435533", 7.48), ("52195", 12.12), ("388819", 0.21)][k]
        m.add(lp(tidy(speed(hit(i, t, 0.45), 0.85 * p)), 3400), 0.1, -3)
        soft(0, 0)
        m.add(damp(lp(speed(hit("429695", [5.03, 3.0, 7.5, 9.56, 1.33][k], 0.4), p), 1800), (0.25, 0.2, 0.15, 0.1)), 0.13, -5)
    elif part == "eject":
        i, t = ("393734", SLIDE[k]) if d == "ballistic" else ("870770", RELAY[k % 4]) if d == "laser" else ("450766", DOOR[k])
        part_hit(i, t, 0.2, 0, 0, 0.8, 3600, -8 if d == "ballistic" else -13, 2.3)
        if d == "plasma":
            part_hit(*STEPS[d, "out"][(k + 1) % 5][:2], 0.2, 0.0, 0, 0.8, 3600, -30)
        if d != "ballistic":
            m.add(decay(lp(cut("457294", 0.15 + 0.05 * k, 0.4, 0.01, 0.3), 3000), 0.35), 0.03, -9)
    elif part == "casing":  # plastic and brass, both held well below a ring
        i, t = [("773860", 0.27), ("620929", 0.30), ("773860", 0.58), ("620929", 1.10), ("773860", 0.73)][k]
        for n, at in enumerate((0, 0.17, 0.27)[: 2 + k % 2]):
            m.add(damp(lp(tidy(speed(hit(i, t, 0.16), (0.8 + 0.09 * n) * p), 2.0), 3800), (0.1, 0.08, 0.06, 0.05)), at + 0.02 * r.random(), -5 * n)
            m.add(thud(1.7, k + n, 0.05), at, -16 - 5 * n)
    elif part == "drop":  # an empty magazine, cell or canister on the deck
        i, t = [("675009", 0.05), ("675009", 1.49), ("725397", 3.68), ("675009", 2.96), ("725401", 7.49)][k]
        for n, at in enumerate((0, 0.13)):
            m.add(damp(lp(tidy(speed(hit(i, t, 0.25), (0.8 + 0.12 * n) * p), 2.4), 4200), (0.16, 0.16, 0.12, 0.09)), at, -6 * n)
            m.add(thud(1.4, k + n, 0.1), at, -14 - 6 * n)
            j, u, w = STEPS[d, "in"][(k + n) % 5]
            m.add(damp(lp(tidy(speed(hit(j, u, 0.2), {"ballistic": 0.75, "laser": 0.66, "plasma": 0.58}[d] * p), 2.2), 3400), (0.1, 0.14, 0.1, 0.07)), at, -5 - 6 * n)
    elif part == "charge":
        n = int(1.0 * SR)
        up = np.linspace(0, 1, n)
        if d == "plasma":
            m.add(auto(openlp(norm(cut("387924", 3 + 2 * k, 1.05)[:n]), 0.25 + 0.65 * up), -16 + 15 * up), 0, 1)
            m.add(auto(lp(coil(5 + 3 * k, 1.0, 0.4, 1.0), 1800), -16 + 14 * up), 0, -5)
        else:
            m.add(auto(lp(tidy(norm(vari(cut("145506", 20 + k, 4.0), np.geomspace(0.35, 1.15, n))), 2.0), 2600), -18 + 17 * up), 0, 0)
            m.add(auto(lp(tidy(norm(vari(cut("453445", 2 + 3 * k, 4.0), np.geomspace(0.8, 1.9, n))), 2.0), 1400), -12 + 10 * up), 0, -5)
        m.add(lp(tidy(speed(hit("870770", RELAY[k % 4], 0.25), 0.8)), 1400), 0, -10)
        m.d = fade(m.d[:n], 0.02, 0.02)
    else:  # vent
        m.add(lp(speed(cut("457294", 0.1 + 0.1 * k, 0.9, 0.01, 0.6), 0.85 * p), 4600), 0.03, -2)
        m.add(fade(lp(cut("504865", 0.02 + 0.03 * k, 0.8, 0.01, 0.5), 2600), 0.01, 0.5), 0.03, -5)
        part_hit("450766", DOOR[k], 0.25, 0, -4, 0.9, 1800, -4)
    return m


def cylinder(part, k):
    """Reload through a swing-out cylinder: a real revolver opened, loaded and closed by hand."""
    r = rng("cylinder", part, k)
    p = r.uniform(0.95, 1.05)
    m = Mix(1.2)

    def tick(i, t, dur, at, g, sp=0.8, lo=4000, weight=-9):
        m.add(lp(tidy(speed(hit(i, t, dur), sp * p), 2.4), lo), at, g)
        m.add(thud(1.15 * p, k, 0.13), at, g + weight)

    m.add(speed(cut("658410", 1.05 + k * 0.17, 0.4, 0.06, 0.2), 0.9), 0, -11)
    if part == "out":
        tick("475420", [5.0, 6.54, 9.25, 14.64, 15.42][k], 0.16, 0, -3)  # latch
        tick("722902" if k % 2 else "475420", 0.15 if k % 2 else [8.48, 0, 12.18, 0, 8.48][k], 0.22, 0.07, -2, 0.72 + 0.03 * k, 3400, -5)  # swings out to its stop
        for n in range(5):  # the empties tip out together
            i, t = [("773860", 0.27), ("620929", 0.30), ("773860", 0.58), ("620929", 1.10), ("773860", 0.73)][(k + n) % 5]
            at = 0.27 + 0.045 * n + 0.025 * r.random()
            m.add(damp(lp(tidy(speed(hit(i, t, 0.16), (0.78 + 0.06 * ((n * 2 + k) % 5)) * p), 2.0), 3600), (0.1, 0.08, 0.06, 0.05)), at, -6 - 2 * n)
            m.add(thud(1.7, k + n, 0.05), at, -20 - 2 * n)
    elif part == "in":
        tick("722902", 1.45, 0.24, 0.02, 0, 0.74 + 0.035 * k, 3800, -6)  # six rounds slide home at once
        tick("475420", [9.90, 16.20, 18.51, 21.90, 25.81][k], 0.16, 0.05 + 0.02 * r.random(), -6)
        tick("475420", [16.20, 25.81, 9.90, 27.11, 21.90][k], 0.16, 0.14 + 0.03 * r.random(), -9)
    else:
        tick("722902" if k % 2 else "475420", 2.31 if k % 2 else [24.99, 0, 9.25, 0, 14.64][k], 0.24, 0, 0, 0.7 + 0.03 * k, 3800, -3)
        m.add(low("450766", DOOR[k], 0.3, 1.1 * p, 420, 0.14), 0, -7)
        tick("795318", [0.67, 1.56, 2.46, 3.45, 4.41][k], 0.14, 0.12, -10, 0.85)  # the cylinder locks
    return m


def spin(down, k):
    """Barrel motor from a real vacuum cleaner motor, run up or down by speed."""
    p = 1 + 0.03 * (k - 2)
    n = int((0.52 if down else 1.0) * SR)
    u = np.linspace(1, 0, n) ** 1.4 if down else np.linspace(0, 1, n) ** 0.7
    m = Mix(n / SR + 0.02)
    x = tidy(cut("483361", 8 + k * 2, 5.0), 2.4)
    m.add(auto(lp(norm(vari(x, (0.16 + 0.5 * u) * p)), 2600), -16 + 16 * u), 0, 0)
    m.add(auto(lp(norm(vari(cut("454082", 16 + k, 5.0), (0.35 + 0.75 * u) * p)), 1800), -14 + 14 * u), 0, -4)
    if down:
        m.add(lp(tidy(speed(hit("811949", 0.76, 0.3), 0.8)), 1300), 0.36, -9)
    else:
        m.add(lp(tidy(speed(hit("870770", RELAY[k % 4], 0.25), 0.8)), 1400), 0, -8)
        m.d = m.d[:n]
    m.d = fade(m.d, 0.01, 0.02 if not down else 0.12)
    return m


# ---- catalogue ---------------------------------------------------------------
SHOTS = [f"{d}.{f}" for d in DAMAGES for f in FAMILIES] + [f"quiet.{q}" for q in QUIET] + ["legend.house-edge", "legend.double-feature", "stun", "baton", "grenade"]
OTHERS = ["spin", "spin-down"] + [f"{k}.{d}" for d in DAMAGES for k in ("pass", "blast")] + [f"impact.{d}.{s}" for d in DAMAGES for s in SURFACES] + [f"part.{d}.{x}" for d in DAMAGES for x in PARTS] + [f"cylinder.{x}" for x in ("out", "in", "ready")]
SECONDS = {"pistol": 0.6, "smg": 0.42, "carbine": 0.6, "assault-rifle": 0.8, "heavy-gun": 0.5, "sniper-rifle": 1.2, "shotgun": 0.9, "launcher": 1.2, "heavy-pistol": 0.8, "melee": 0.55}
# Weight of the far tail, in dB, and its colour. The two shared rooms do the rest.
TAIL = {"pistol": -30, "smg": -34, "carbine": -26, "assault-rifle": -20, "heavy-gun": -22, "sniper-rifle": -13, "shotgun": -17, "launcher": -15, "heavy-pistol": -21, "melee": None}


def take(key, k):
    a, *b = key.split(".")
    if a in DAMAGES:
        m = dict(ballistic=ballistic, laser=laser, plasma=plasma)[a](b[0], k)
        n = SECONDS[b[0]]
    elif a == "quiet":
        m, n = quiet(b[0], k), 0.5 if b[0] != "heavy" else 0.7
    elif a == "legend":
        m, n = legend(b[0], k), 0.9 if b[0] == "house-edge" else 0.5
    elif a == "impact":
        m, n = impact(b[0], b[1], k), 0.6
    elif a == "pass":
        m, n = near_miss(b[0], k), 0.34
    elif a == "blast":
        m, n = blast(b[0], k), 1.9
    elif a == "part":
        m, n = handling(b[0], b[1], k), 1.0 if b[1] == "charge" else 0.75 if b[1] == "vent" else 0.55
    elif a == "cylinder":
        m, n = cylinder(b[0], k), 0.75 if b[0] == "out" else 0.45
    elif a in ("spin", "spin-down"):
        m = spin(a == "spin-down", k)
        return m.d.mean(1)
    else:
        m, n = gadget(a, k), 0.55
    x = m.d.mean(1)[: int(n * SR)]
    if a in ("ballistic", "laser", "plasma", "impact", "part", "cylinder", "legend"):
        # Damped steel around everything: a breath of the cabin glues layers from different places together.
        h = room("cabin").mean(1)
        x = x + signal.oaconvolve(x, h)[: len(x)] * db(-19)
    if key in ("part.plasma.charge", "part.plasma.eject"):
        x = shelf(hp(x, 90), 420, -11)
    if key.endswith("charge"):
        return x
    return fade(x, 0, min(0.18, len(x) / SR / 3))


def tail(key, k, dry):
    """Stereo return for one take: 0 ship corridor, 1 open station."""
    a, *b = key.split(".")
    f = b[0] if a in DAMAGES else {"quiet": "melee", "legend": "heavy-pistol"}.get(a, "melee")
    space = ("corridor", "hangar")[k]
    seconds = {"sniper-rifle": 2.1, "launcher": 2.0, "shotgun": 1.7}.get(f, 1.4) * (1 if k else 0.8)
    n = int(seconds * SR)
    x = np.concatenate([dry, np.zeros(max(0, n - len(dry)))])[:n]
    h = room(space)
    y = np.stack([signal.oaconvolve(x, h[:, c])[:n] for c in (0, 1)], 1)
    g = TAIL[f]
    if g is not None:
        z = speed(hit("721072", 0.8, 2.4, 2, fo=1.8), 1.05 if k else 1.25)[:n]
        z = width(lp(z, 1500), 1.3) * rms(y) / rms(z) * db(g + 22)
        y[: len(z)] += z
    return fade(deband(y, 2.2, 150, 4096), 0.002, min(0.7, seconds * 0.45))
