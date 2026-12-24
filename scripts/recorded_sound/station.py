"""Sounds of a station and its security: doors, lifts, docking collars, switchboards, drones.

Adds to the tables in ship.py, so these clips share the ship's rooms, loudness plan and player.
Door, lift and collar lengths follow the times the server uses for them.
"""
import ship
from ship import *


# ---- doors -----------------------------------------------------------------------
def leaves(t, d, sp, top=5200):
    """Real elevator doors running on their track."""
    return shelf(norm(tidy(lp(speed(cut("584911", t, d * sp, 0.04, 0.1), sp), top), 2.2)), 220, 3)


def glass_door(opening):
    d = 0.46 if opening else 0.6
    def f(m, k, r):  # light leaves on rubber: a breath of air, a short run, a soft stop
        p = r.uniform(0.96, 1.04)
        m.add(relay(k, 1.05 * p, 1800), 0, -12)
        m.add(air(0.1 * k + 0.05, d, 3800, 0.03, d * 0.6), 0.01, -9)
        m.add(leaves((17.9 if opening else 27.0) + 0.1 * k, d, 1.35 * p, 3600), 0.02, -6)
        m.add(soft("585575", 0.11, 0.35, 1.05 * p, 1300, (0.18, 0.14, 0.1, 0.08)), d, -5 if opening else -2)
        m.add(thud(1.5, k, 0.08), d, -10)
    return f


def slide_door(opening):
    d = 0.55 if opening else 0.72
    def f(m, k, r):  # the everyday metal door: pneumatic train door for the catch and the air
        p = r.uniform(0.96, 1.04)
        m.add(soft("349140", 1.13 if k % 2 else 0.87, 0.3, 0.75 * p, 2400, (0.2, 0.16, 0.12, 0.08)), 0, -8)
        m.add(lp(cut("439499", 0.3 + 0.22 * k, d, 0.03, 0.2), 4200), 0.03, -7)
        m.add(leaves((17.8 if opening else 26.9) + 0.12 * k, d, 1.15 * p), 0.04, -5)
        m.add(bang(k, 1.05, 0.35), d + 0.02, -4 if opening else 3)
        m.add(low("450766", DOOR[(k + 2) % 6], 0.35, 0.85 * p, 700, 0.25), d + 0.02, -4 if opening else -2)
        if not opening:
            m.add(soft("811949", 0.76, 0.3, 0.95 * p, 2000, (0.18, 0.14, 0.1, 0.08)), d + 0.1, -9)
    return f


def rattle(t, d, sp=0.8, top=3000):
    """Electric shutters: slats over a drum."""
    return norm(tidy(lp(speed(cut("557377", t, d * sp, 0.06, 0.15), sp), top), 2.2))


def cargo_door(opening):
    d = 1.5 if opening else 1.95
    def f(m, k, r):
        p = r.uniform(0.97, 1.03)
        m.add(relay(k, 0.65, 1500), 0, -4)
        m.add(bang(k, 0.9, 0.4), 0.03, -7)
        m.add(shelf(norm(tidy(lp(speed(cut("161228" if opening else "161230", 0.42 + 0.15 * k, d * 0.92, 0.06, 0.2), 0.92 * p), 4200), 2.2)), 200, 2), 0.05, -5)
        m.add(rattle(2 + 3 * k, d, 0.7), 0.05, -10)
        m.add(motor(d, 0.45 if opening else 0.55, 0.5 if opening else 0.42, top=1100), 0.05, -9)
        m.add(damp(tidy(speed(hit("406197", 0.3, 0.8, win=0.12), 0.78 * p), 2.4), (0.6, 0.45, 0.28, 0.18)), d + 0.04, -7 if opening else 0)
        m.add(bang(k + 1, 0.7, 0.55), d + 0.045, -5 if opening else 0)
    return f


def hydraulic(t, d, a, b, top=1500):
    """The pump and ram of a real hydraulic hoist, from speed a to b."""
    n = int(d * SR)
    x = norm(vari(cut("403075", t, min(7.5, d * max(a, b) + 0.4)), np.linspace(a, b, n)))
    return fade(lp(tidy(tidy(x, 1.45), 1.45), top), 0.08, 0.15)


def blast_door(opening):
    d = 1.75 if opening else 2.25
    def f(m, k, r):  # bolts, a slow ram, a slab that lands
        p = r.uniform(0.97, 1.03)
        for n in range(2):
            m.add(soft("811949", 0.76, 0.4, (0.6 - 0.05 * n) * p, 1500), 0.14 * n, -5 + n)
            m.add(low("450766", DOOR[(k + n) % 6], 0.5, 0.7 * p, 600, 0.35), 0.14 * n, -5)
        m.add(hydraulic(1.6 + 2.2 * k, d - 0.2, 0.62, 0.5 if opening else 0.42), 0.22, -6)
        m.add(groan([12, 30, 45][k % 3], d - 0.2, 0.42, 460), 0.22, -9)
        m.add(damp(tidy(speed(hit("406197", 0.3, 1.0, win=0.12), 0.6 * p), 2.4), (0.9, 0.6, 0.3, 0.2)), d, -6 if opening else 0)
        m.add(bang(k, 0.55, 0.75), d + 0.004, -4 if opening else 1)
        if not opening:
            m.add(soft("811949", 0.76, 0.4, 0.55 * p, 1500), d + 0.24, -6)
        m.add(air(0.2 + 0.1 * k, 0.5, 2800, 0.02, 0.4), d + 0.05, -17)
    return f


def refused(m, k, r):  # a locked door: the bolt is tried, two low calls
    p = 1 + 0.03 * (k - 1)
    m.add(relay(k, 0.85, 1800), 0, -6)
    m.add(soft("811949", 0.76, 0.22, 1.1, 1500, (0.14, 0.12, 0.08, 0.06)), 0.02, -7)
    for t in (0.05, 0.23):
        m.add(blare(0.13, 0.52 * p, None, 0, 1700), t, -3)


CLACK = [("707028", 0.52), ("707028", 1.34), ("707028", 2.73), ("707028", 3.67), ("707028", 5.84), ("707028", 7.22), ("707028", 8.97)]


def crank(m, k, r):  # one turn of the hand crank of a dead door: a real ratchet, then the leaf gives
    p = r.uniform(0.95, 1.05)
    for n in range(5):
        m.add(soft(*CLACK[(n + 2 * k) % 7], 0.22, 0.8 * p * (1 + 0.02 * n), 4600, (0.18, 0.15, 0.11, 0.08)), 0.15 * n + 0.012 * r.random(), 1 - 0.5 * (n % 2))
        m.add(thud(1.3, k + n, 0.08), 0.15 * n, -12)
    m.add(groan([12, 30, 45, 62][k % 4], 0.5, 0.5, 700), 0.45, -11)
    m.add(bang(k, 1.0, 0.35), 0.78, -5)
    m.add(cloth(1.0 + 0.2 * k, 0.5), 0.05, -16)


def shutter(up):
    def f(m, k, r):  # a shop front
        p = r.uniform(0.97, 1.03)
        m.add(relay(k, 0.8), 0, -7)
        m.add(rattle(4 + 5 * k, 1.5, 0.9 * p, 3400), 0.04, 0)
        m.add(lp(norm(tidy(speed(cut("350641", 0.6, 1.4, 0.2, 0.3), 0.95 * p), 2.2)), 3000), 0.1, -5)
        m.add(motor(1.5, 0.6, 0.55, top=1200), 0.04, -9)
        m.add(bang(k, 1.0, 0.35), 1.56, -6 if up else 0)
        if not up:
            m.add(soft("811949", 0.76, 0.3, 0.95 * p, 1800, (0.18, 0.14, 0.1, 0.08)), 1.64, -7)
    return f


# ---- lifts -------------------------------------------------------------------------
def lift_arrive(m, k, r):  # the cabin is here: a contactor and one short warm call, no bell
    m.add(relay(k, 0.95, 1800), 0, -5)
    p = 1 + 0.03 * (k - 1)
    m.add(blare(0.16, 0.74 * p, None, 0, 1500), 0.03, -4)
    m.add(blare(0.22, 0.6 * p, None, 0, 1400), 0.2, -5)


def cabin_doors(opening):
    d = 0.7 if opening else 0.9
    def f(m, k, r):
        p = r.uniform(0.97, 1.03)
        m.add(relay(k, 0.9, 1800), 0, -10)
        m.add(leaves((17.8 if opening else 26.9) + 0.15 * k, d, 1.0 * p, 4600), 0.02, -2)
        m.add(motor(d, 0.7, 0.55, top=1100), 0.02, -13)
        m.add(bang(k, 1.15, 0.3), d, -6 if opening else -2)
        m.add(thud(1.3, k, 0.1), d, -8)
    return f


def goods_doors(opening):
    d = 1.4 if opening else 1.8
    def f(m, k, r):
        p = r.uniform(0.97, 1.03)
        m.add(soft("811949", 0.76, 0.4, 0.75 * p, 1700), 0, -5)
        m.add(shelf(norm(tidy(lp(speed(cut("161228" if opening else "161230", (0.45 if opening else 0.6) + 0.2 * k, d * 1.05, 0.05, 0.2), 1.05 * p), 4600), 2.2)), 200, 2), 0.04, 0)
        m.add(bang(k, 0.85, 0.45), d, -4 if opening else 1)
        m.add(damp(tidy(speed(hit("406197", 0.3, 0.6, win=0.12), 0.95 * p), 2.4), (0.45, 0.35, 0.22, 0.15)), d, -7 if opening else -3)
    return f


def cabin_stop(m, k, r):
    m.add(motor(0.7, 0.55, 0.14, top=800), 0, -4)
    m.add(bang(k, 1.1, 0.35), 0.62, -2)
    m.add(relay(k, 0.85), 0.64, -8)


# ---- docking -----------------------------------------------------------------------
def dock_clamp(m, k, r):  # two arms take the ship: approach of the ram, then its whole weight
    m.add(hydraulic(5.4 + k, 0.75, 0.5, 0.36), 0, -7)
    for n, t in enumerate((0.62, 0.86 + 0.03 * k)):
        m.add(damp(tidy(speed(hit("406197", 0.3, 1.0, win=0.12), (0.62 - 0.06 * n) * r.uniform(0.97, 1.03)), 2.4), (1.0, 0.7, 0.35, 0.2)), t, -2 + n)
        m.add(bang(k + n, 0.52, 0.9), t + 0.004, 0 + n)
        m.add(low("tank-low", 0, 0.8, 0.9, 200, 0.6), t, -5)
    m.add(groan([12, 45, 62][k % 3], 1.5, 0.38, 520), 0.95, -5)
    m.add(air(0.2 + 0.2 * k, 0.8, 2600, 0.02, 0.6), 1.05, -14)


def dock_release(m, k, r):
    m.add(air(0.1 + 0.2 * k, 0.9, 3400, 0.01, 0.7), 0, -7)
    for n, t in enumerate((0.16, 0.38 + 0.03 * k)):
        m.add(soft("811949", 0.76, 0.4, 0.58 - 0.04 * n, 1500), t, -3)
        m.add(bang(k + n, 0.72, 0.6), t + 0.01, -1)
    m.add(hydraulic(2.0 + k, 0.9, 0.36, 0.55), 0.42, -8)
    m.add(groan([30, 12, 45][k % 3], 1.0, 0.45, 520), 0.5, -8)


def collar(out):
    def f(m, k, r):  # 2.5 s of travel in telescoping stages
        m.add(relay(k, 0.7), 0, -4)
        m.add(hydraulic(1.4 + 2 * k, 2.4, 0.45 if out else 0.6, 0.62 if out else 0.44), 0.05, -4)
        m.add(norm(tidy(lp(speed(cut("164632", 1.5, 2.1, 0.2, 0.3), 0.88), 2600), 2.2)), 0.1, -9)
        m.add(rise(lp(tidy(cut("221925", 28.2 - 2 * k, 2.4, 0.1, 0.2), 2), 2000), -4, 0), 0.05, -12)
        for n, t in enumerate((0.85, 1.65)):
            m.add(bang(k + n, 1.05, 0.3), t, -8)
        m.add(bang(k, 0.7, 0.6), 2.48, 0)
        m.add(soft("811949", 0.76, 0.4, 0.68, 1700), 2.5, -4)
    return f


def collar_seal(m, k, r):  # the gasket bites and air comes in
    m.add(soft("585575", 0.11, 0.5, 0.6, 900), 0, -4)
    m.add(thud(0.8, k), 0, -7)
    m.add(rise(air(0.02 + 0.3 * k, 1.5, 4200, 0.02, 1.1, 0.9, "504865"), 0, -8), 0.06, 0)
    m.add(air(9.7, 1.3, 3400, 0.1, 0.9, 0.8), 0.1, -6)
    m.add(relay(k, 0.8), 1.25, -8)


# ---- switchboards --------------------------------------------------------------------
KNIFE = [17.01, 18.65, 20.21]


def hum(d, a, b, top=520):
    """A real transformer at a railway station, from level a to b in dB."""
    x = norm(cut("144559", 40, d)) + 0.8 * norm(cut("398851", 33, d))
    return rise(fade(lp(tidy(tidy(x, 1.35), 1.35), top), 0.03, d * 0.3), a, b)


def reactor_breaker(on):
    def f(m, k, r):  # a knife switch as tall as a hand, thrown on purpose
        p = r.uniform(0.96, 1.04)
        m.add(cloth(1.0 + 0.2 * k, 0.3), 0, -16)
        m.add(soft("454590", BREAKER[k % 4], 0.3, 0.6 * p, 2200), 0.03, -8)
        t = 0.16
        m.add(damp(lp(tidy(speed(hit("797930", KNIFE[k], 0.5), 0.7 * p), 2.4), 3400), (0.4, 0.3, 0.2, 0.12)), t, 0)
        m.add(soft("130153", 0.1, 0.4, 0.55 * p, 2000), t + 0.006, -2)
        m.add(bang(k, 0.62, 0.7), t + 0.01, 1)
        m.add(soft("807384", [34.33, 49.84, 66.60][k], 0.35, 0.6 * p, 2400), t + 0.2, -4)
        m.add(low("tank-low", 0, 0.6, 1.0, 200, 0.4), t + 0.2, -8)
        if on:
            m.add(hum(1.7, -14, 0), t + 0.2, -10)
        else:
            m.add(decay(lp(speed(hit("396240", ARC[k], 0.4), 0.55), 3600), 0.3), t, -8)
            m.add(hum(1.2, 0, -22), 0, -8)
            m.add(rise(motor(1.2, 0.5, 0.06, top=800), 0, -14), t + 0.1, -7)
    return f


DROPS = [13.20, 15.54, 16.73, 17.58, 19.05]


def station_dark(m, k, r):  # contactors fall one after another along the hall, then nothing
    m.add(soft("693569", 16.55, 0.4, 0.7, 1400), 0, 0)
    m.add(bang(0, 0.65, 0.7), 0.01, 0)
    for n, i in enumerate(DROPS):
        m.add(soft("807384", i, 0.3, 0.62 + 0.03 * n, 2400 - 280 * n), 0.32 + 0.27 * n, -3 - 3 * n)
        m.add(thud(0.9, n), 0.32 + 0.27 * n, -7 - 3 * n)
    m.add(rise(norm(tidy(lp(vari(cut("360376", 7.5, 7), np.linspace(1.2, 0.5, int(2.7 * SR))), 900), 1.8)), 0, -24), 0.02, -5)
    m.add(hum(1.0, 0, -20), 0, -9)


def station_light(m, k, r):  # they pull in again in the same order, lamps after them
    for n, i in enumerate(DROPS[::-1]):
        m.add(soft("807384", i, 0.3, 0.75 - 0.02 * n, 1400 + 250 * n), 0.02 + 0.24 * n, -10 + 2 * n)
        m.add(thud(1.0, n), 0.02 + 0.24 * n, -13 + 2 * n)
    m.add(soft("693569", 16.82, 0.4, 0.75, 1500), 1.25, 0)
    m.add(bang(1, 0.75, 0.6), 1.255, -2)
    m.add(hum(1.5, -16, 0), 1.2, -11)
    m.add(lp(tidy(hp(denoise(norm(cut("232447", 1.90, 0.75, 0.01, 0.2)), cut("232447", 10, 1.0), 1.2, 0.2), 90), 2.2), 4200), 1.35, -10)


# ---- drones --------------------------------------------------------------------------
def rotors(i, t, d, a, b, top=3400, limit_=1.5):
    """A real drone with its whistle held down, its speed running from a to b."""
    n = int(d * SR)
    return lp(tidy(tidy(norm(vari(cut(i, t, d * max(a, b) + 0.3), np.linspace(a, b, n))), limit_), limit_), top)


def drone_wake(m, k, r):  # 0.9 s on the pad: arms unfold and lock, rotors catch
    for n, t in enumerate((0.0, 0.13, 0.27)):
        m.add(soft("870770", RELAY[(k + n) % 4], 0.25, 0.95 + 0.05 * n, 2400, (0.16, 0.13, 0.1, 0.07)), t, -5)
        m.add(soft("384406", [0.59, 2.08, 4.61][(k + n) % 3], 0.2, 0.75, 2800, (0.12, 0.1, 0.08, 0.06)), t + 0.03, -8)
    m.add(motor(0.4, 0.8, 1.2, top=1600), 0, -13)
    m.add(fade(rise(rotors("246351", 3.4 + k, 0.95, 0.35, 0.95, 3800, 1.7), -11, 0), 0.05, 0.3), 0.2, 2)


def drone_alert(m, k, r):  # it has seen you: the head snaps round, two short calls
    m.add(motor(0.22, 1.5, 0.9, top=2000), 0, -5)
    m.add(soft("870770", RELAY[k % 4], 0.2, 1.0, 2400, (0.14, 0.12, 0.09, 0.07)), 0.18, -4)
    for t, s in ((0.2, 0.86), (0.34, 1.02)):
        m.add(blare(0.1, s * (1 + 0.035 * (k - 1)), None, 0, 2000), t, -4)


def drone_down(m, k, r):  # card in the rotors of a real one, then the wreck lands
    p = r.uniform(0.9, 1.05)
    m.add(decay(lp(speed(hit("396240", ARC[k], 0.35), 0.75), 5200), 0.3), 0, -4)
    x = cut("332036", 23.4 + 0.55 * k, 1.0, 0.004, 0.4)
    m.add(rise(norm(lp(tidy(speed(x, 0.8 * p), 2.2), 4200)), 0, -9), 0.02, -2)
    m.add(rise(rotors("246351", 6 + 2 * k, 0.75, 0.95, 0.25, 4600, 1.7), 0, -10), 0.02, -1)
    m.add(damp(tidy(speed(hit("406197", 0.3, 0.6, win=0.12), 1.15 * p), 2.4), (0.4, 0.3, 0.2, 0.14)), 0.66, 1)
    m.add(bang(k, 0.95, 0.4), 0.66, 0)
    m.add(soft("456977", 0.4, 0.4, 0.75 * p, 2200), 0.8, -6)
    m.add(soft("675009", 1.49, 0.3, 0.7 * p, 2200), 0.97, -10)


EVENTS = {
    "glass-door-open": (glass_door(True), 5, 0.8), "glass-door-close": (glass_door(False), 5, 0.95),
    "station-door-open": (slide_door(True), 5, 0.95), "station-door-close": (slide_door(False), 5, 1.15),
    "cargo-door-open": (cargo_door(True), 3, 2.1), "cargo-door-close": (cargo_door(False), 3, 2.6),
    "blast-door-open": (blast_door(True), 3, 2.5), "blast-door-close": (blast_door(False), 3, 3.1),
    "door-refused": (refused, 3, 0.45), "door-crank": (crank, 4, 1.1),
    "shutter-up": (shutter(True), 3, 1.95), "shutter-down": (shutter(False), 3, 2.0),
    "lift-arrive": (lift_arrive, 3, 0.55), "lift-doors-open": (cabin_doors(True), 4, 1.05), "lift-doors-close": (cabin_doors(False), 4, 1.25),
    "goods-doors-open": (goods_doors(True), 3, 1.95), "goods-doors-close": (goods_doors(False), 3, 2.35), "cabin-stop": (cabin_stop, 3, 1.0),
    "dock-clamp": (dock_clamp, 3, 2.7), "dock-release": (dock_release, 3, 1.7), "collar-out": (collar(True), 2, 3.2), "collar-in": (collar(False), 2, 3.2),
    "collar-seal": (collar_seal, 2, 1.7),
    "reactor-breaker-on": (reactor_breaker(True), 3, 2.1), "reactor-breaker-off": (reactor_breaker(False), 3, 1.6),
    "station-dark": (station_dark, 1, 3.0), "station-light": (station_light, 1, 2.9),
    "drone-wake": (drone_wake, 3, 1.2), "drone-alert": (drone_alert, 3, 0.55), "drone-down": (drone_down, 3, 1.5),
}


# ---- beds -----------------------------------------------------------------------------
def siren():
    """A hand-cranked fire brigade siren, wound up and down every four seconds as a small one would be."""
    y = np.zeros(N + 2 * SR)
    d, x = 4.12, norm(cut("239498", 5.4, 7.5, 0.02, 0.02))
    n = int(d * SR)
    t = np.linspace(0, 1, n)
    # The recording slows by itself; the last term holds its note level.
    rate = (0.92 + 0.62 * np.sin(np.pi * t) ** 1.3) * (1 + 0.16 * t)
    w = np.sin(np.pi / 2 * np.clip(np.minimum(t, 1 - t) * d / 0.12, 0, 1))
    one = np.interp(np.cumsum(rate), np.arange(len(x)), x) * w
    for k in range(5):
        a = int(4 * k * SR)
        y[a : a + n] += one[: len(y) - a]
    y = lp(sat(tidy(norm(y[:N]), 6), 1.4), 2400, 1)
    return nrms(shelf(y, 600, 3), -20)


ship.EVENTS.update(EVENTS)
ship.BEDS.update({
    "lift-cabin": lambda: lay((run("788542", 6.4, 3.4, 31, 0.75, 900, 1.6), 0), (run("467284", 12.8, 4.2, 32, 0.8, 1500, 1.6), -5), (run("870761", 5, 40, 33, 0.7, 1600, 1.7), -9)),
    "drone-hover": lambda: lay((run("677833", 14, 14, 41, 0.62, 2300, 1.45), 0), (run("635853", 4, 7.5, 42, 0.8, 2600, 1.5), -3)),
    "drone-heavy": lambda: lay((run("263022", 17, 8, 43, 0.7, 2200, 1.5), 0), (run("683298", 2, 24, 44, 0.42, 1600, 1.5), -4), (run("518037", 1, 6, 45, 0.5, 900, 1.6), -8)),
    "drone-siren": siren,
})
ship.SPACE.update({k: "corridor" for k in EVENTS})
ship.SPACE.update({k: "hold" for k in EVENTS if k.startswith(("cargo", "blast", "goods", "dock", "collar", "reactor", "station-dark", "station-light"))})
import jump  # noqa: E402,F401  adds its own sounds to the same tables

clip, BEDS, EVENTS = ship.clip, ship.BEDS, ship.EVENTS
