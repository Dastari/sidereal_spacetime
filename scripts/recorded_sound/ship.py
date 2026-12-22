"""Ship, station, foley, alarms and interface. All mono: the player places them.

EVENTS maps a cue to (recipe, takes, seconds); BEDS maps a loop to its recipe.
Times are seconds inside the named recording, gains are dB.
"""
from kit import *
from weapons import AR15, ARC, BREAKER, DECK, DOOR, HELD, MALLET, RELAY, SWITCH, coil, event, low, rng, thud

LOOP, GUARD = 16.0, 0.1  # every bed is 16 s, with 0.1 s of itself repeated at both ends


# ---- small helpers -----------------------------------------------------------
def soft(i, t, d, sp=1.0, top=2200, t60=(0.4, 0.3, 0.2, 0.12), limit_=2.6):
    """A contact with the sting taken out."""
    return damp(tidy(lp(speed(hit(i, t, d), sp), top), limit_), t60)


def air(t, d, top=5000, fi=0.02, fo=0.4, sp=1.0, i="457294"):
    return fade(lp(speed(norm(cut(i, t, d * sp)), sp), top), fi, fo)


def cloth(t, d=0.4, sp=0.9):
    return speed(cut("658410", t, d, 0.06, 0.2), sp)


def bang(k, sp=0.8, t60=0.5):
    """Weight of a heavy steel part coming to rest."""
    return soft("475313", 0.07, 0.6, sp * (1 + 0.03 * (k - 2)), 1100, (t60, t60 * 0.7, 0.2, 0.1))


def relay(k, sp=0.72, top=1700):
    return soft("870770", RELAY[k % 4], 0.4, sp, top, (0.3, 0.22, 0.15, 0.1))


def motor(d, a, b, i="754342", t=14, top=900):
    """An electric drive running from speed a to speed b."""
    n = int(d * SR)
    y = tidy(norm(vari(cut(i, t, min(18, d * max(a, b) * 1.3 + 0.5)), np.linspace(a, b, n))), 1.7)
    return fade(lp(tidy(y, 1.7), top), 0.06, 0.12)


def groan(t, d, sp=0.5, top=600):
    return fade(lp(tidy(norm(speed(cut("500008", t, d * sp, 0.05, 0.1), sp)), 3), top), 0.15, d * 0.5)


def flame(t, d, a, b, i="387924"):
    x = norm(cut(i, t, d))
    return openlp(x, np.linspace(a, b, len(x)))


def rise(x, a, b, bend=1.0):
    return auto(x, a + (b - a) * np.linspace(0, 1, len(x)) ** bend)


# ---- feet and hands ----------------------------------------------------------
FT = [0.61, 1.12, 1.62, 2.21, 3.28, 3.77, 4.43, 5.00]
BOOT = [3.41, 4.26, 5.11, 6.01, 11.12, 13.46, 16.86, 17.71]
GRID = [1.86, 3.12, 3.73, 5.61, 6.23, 4.36, 0.67, 7.24]


def step(m, k, r):  # footsteps A: metal structure leads, work boot for the heel, dumpster for weight
    p = r.uniform(0.96, 1.04)
    m.add(lp(tidy(speed(hit("foot", FT[(k * 3) % 8], 0.4, win=0.08), 0.85 * p)), 5000), 0, 0)
    m.add(tidy(speed(hit("798870", BOOT[k], 0.35, win=0.08), p)), 0.004, -2)
    m.add(lp(speed(hit("445775", [0.7, 2.65, 4.55][k % 3], 0.35, win=0.08), 1.1), 240), 0, -11)
    m.add(cloth(1.05 + k * 0.12, 0.28), 0.1, -20)


def grating(m, k, r):
    p = r.uniform(0.95, 1.05)
    m.add(lp(tidy(speed(hit("398937", GRID[k], 0.35, win=0.08), 0.8 * p), 2.4), 5200), 0, 0)
    m.add(tidy(speed(hit("798870", BOOT[k], 0.35, win=0.08), 0.95 * p)), 0.004, -5)
    m.add(lp(tidy(speed(cut("cm_cabinet", 1.5 + 0.35 * k, 0.25, 0.01, 0.15), 0.9), 2.2), 3000), 0.02, -17)
    m.add(thud(1.2, k), 0, -13)


def magboot(m, k, r):
    p = r.uniform(0.95, 1.05)
    m.add(soft("696374", [2.22, 3.33, 5.78, 8.16, 9.50][k], 0.4, 0.8 * p, 1800, (0.3, 0.22, 0.14, 0.1)), 0, 0)
    m.add(relay(k, 0.85 * p, 1500), 0.012, -5)
    m.add(thud(1.0, k), 0, -4)
    m.add(cloth(1.0 + k * 0.17, 0.3), 0.08, -19)


def land(m, k, r):
    p = r.uniform(0.94, 1.04)
    m.add(tidy(speed(hit("798870", BOOT[k], 0.4, win=0.08), 0.8 * p)), 0, 0)
    m.add(tidy(speed(hit("798870", BOOT[k + 2], 0.4, win=0.08), 0.84 * p)), 0.05 + 0.01 * k, -3)
    m.add(soft("585575", 0.11, 0.5, 0.62 * p, 900), 0, -3)
    m.add(lp(tidy(speed(hit("foot", FT[k], 0.4, win=0.08), 0.7 * p)), 2600), 0.004, -6)
    m.add(cloth(1.0 + k * 0.2, 0.4), 0.05, -11)


def item(m, k, r):
    i, t = [("456977", 0.4), ("675009", 0.05), ("435533", 7.48), ("585575", 0.11), ("608371", 1.5)][k]
    m.add(soft(i, t, 0.4, 0.9 * r.uniform(0.95, 1.05), 2600, (0.25, 0.2, 0.14, 0.1)), 0.02, 0)
    m.add(thud(1.3, k, 0.1), 0.02, -9)
    m.add(cloth(1.1 + k * 0.2, 0.3), 0, -10)


def pickup(m, k, r):
    m.add(cloth(1.0 + k * 0.3, 0.45, 1.0), 0, -2)
    m.add(lp(speed(cut("413277", 3.0 + k * 0.8, 0.4, 0.05, 0.15), 1.05), 5200), 0.03, -2)
    m.add(soft(*[("384406", 0.59), ("830198", 2.78), ("384406", 5.71), ("830198", 12.60)][k], 0.2, 0.75, 3200, (0.15, 0.12, 0.1, 0.08)), 0.24, -7)
    m.add(thud(1.5, k, 0.08), 0.24, -13)


def equip(m, k, r):
    m.add(speed(cut("555307", 1.7 + 0.4 * k, 0.5, 0.06, 0.2), 0.9), 0, 0)
    m.add(soft(*[("377145", 0.21), ("52195", 0.40), ("52195", 2.23), ("415304", 0.65)][k], 0.4, 0.85, 3600, (0.2, 0.18, 0.13, 0.1)), 0.09, -4)
    m.add(soft(*[("384406", 4.61), ("830198", 6.49), ("384406", 2.08), ("830198", 12.60)][k], 0.2, 0.7, 3000, (0.15, 0.12, 0.1, 0.08)), 0.3, -7)
    m.add(thud(1.2, k, 0.12), 0.3, -10)


def empty(m, k, r):
    m.add(soft("508745", [4.58, 12.64, 18.32, 19.41][k], 0.16, 0.8, 4200, (0.14, 0.12, 0.09, 0.07)), 0, 0)
    m.add(thud(1.6, k, 0.07), 0, -10)


def hurt(m, k, r):
    i, t = [("460509", 0.39), ("540131", 0.4), ("276600", 0.22), ("190396", 2.44)][k]
    m.add(damp(lp(speed(hit(i, t, 0.4), 0.8), 2600), (0.26, 0.2, 0.13, 0.08)), 0, 0)
    m.add(low("623691", 1.97, 0.45, 0.8, 500, 0.24), 0, -3)
    m.add(speed(cut("555307", 1.7 + k * 0.4, 0.45, 0.01, 0.25), 0.85), 0.03, -9)
    m.add(lp(speed(cut("413277", 2.0 + k, 0.35, 0.02, 0.2), 0.9), 3500), 0.05, -13)


def death(m, k, r):
    hurt(m, 0, r)
    m.add(soft("798870", BOOT[2], 0.4, 0.75, 2200), 0.42, -6)
    m.add(low("445775", 2.65, 0.7, 0.75, 420, 0.4), 0.72, 2)
    m.add(damp(lp(speed(hit("540131", 0.4, 0.4), 0.6), 1400), (0.4, 0.25, 0.1, 0.1)), 0.72, 0)
    m.add(speed(cut("413277", 3.0, 0.8, 0.02, 0.5), 0.8), 0.72, -8)
    m.add(air(0.4, 1.0, 1800, 0.05, 0.8), 0.95, -17)


# ---- doors and fittings --------------------------------------------------------
def door(opening):
    def f(m, k, r):  # door A
        p = r.uniform(0.96, 1.04)
        m.add(soft("450766", DOOR[k % 6], 0.3, 0.9 * p, 2600, (0.22, 0.18, 0.12, 0.08)), 0, -7)
        m.add(lp(cut("430992", 20.2 if opening else 8.6, 0.55, 0.02, 0.4), 6500), 0.03, -2 if opening else -8)
        a, d = (17.8 + 0.12 * k, 1.05) if opening else (26.9 + 0.1 * k, 0.95)
        x = tidy(speed(cut("584911", a, d, 0.05, 0.15), (1.5 if opening else 1.35) * p), 2.4)
        m.add(shelf(norm(x), 220, 3), 0.1, -5)
        e = 0.1 + len(x) / SR
        m.add(bang(k, 0.95, 0.4), e - 0.1, -6 if opening else 0)
        m.add(low("450766", DOOR[(k + 2) % 6], 0.4, 0.8 * p, 700, 0.3), e - 0.095, -4 if opening else -1)
        if not opening:
            m.add(soft("811949", 0.76, 0.3, 0.85 * p, 2200, (0.2, 0.16, 0.1, 0.08)), e + 0.09, -9)
    return f


def heavy_door(m, k, r, slide=0.55):  # door B: cargo and hangar
    p = r.uniform(0.96, 1.04)
    m.add(soft("811949", 0.76, 0.4, 0.6 * p, 1500), 0, -4)
    m.add(low("450766", DOOR[k % 6], 0.5, 0.7 * p, 700, 0.35), 0, -2)
    m.add(air(0.05, slide, 4200, 0.004, slide * 0.7, 0.85, "504865"), 0.05, -13)
    m.add(shelf(norm(tidy(speed(cut("164632", 1.55 + 0.1 * k, slide, 0.1, 0.12), 0.88 * p), 2.4)), 200, 3), 0.12, -9)
    e = 0.12 + slide / 0.88
    m.add(damp(tidy(speed(hit("406197", 0.3, 0.8, win=0.12), 0.8 * p), 2.4), (0.7, 0.5, 0.3, 0.2)), e, 0)
    m.add(bang(k, 0.72, 0.6), e + 0.004, 0)
    m.add(soft("811949", 0.76, 0.4, 0.62 * p, 1600), e + 0.17, -7)


def hatch(m, k, r):
    heavy_door(m, k, r, 0.3)


def ramp(m, k, r):
    m.add(soft("811949", 0.76, 0.4, 0.6, 1500), 0, -4)
    m.add(shelf(motor(1.9, 0.5, 0.42, top=1400), 200, 4), 0.1, -8)
    m.add(rise(lp(tidy(cut("221925", 28.2, 1.9, 0.1, 0.2), 2), 2200), -4, 0), 0.1, -10)
    m.add(groan(12, 1.8, 0.45, 500), 0.2, -11)
    m.add(damp(tidy(speed(hit("406197", 0.3, 0.8, win=0.12), 0.72), 2.4), (0.8, 0.5, 0.3, 0.2)), 1.95, 0)
    m.add(bang(0, 0.62, 0.7), 1.955, 1)


def lift_stop(m, k, r):
    m.add(motor(0.8, 0.5, 0.12, top=900), 0, -6)
    m.add(shelf(norm(tidy(cut("186731", 20 + k, 0.7, 0.05, 0.4), 2.4)), 200, 2), 0, -10)
    m.add(bang(k, 0.85, 0.5), 0.7, 0)
    m.add(soft("475313", 0.07, 0.3, 1.1, 1400), 0.86, -9)
    m.add(air(0.3, 0.6, 3500), 0.8, -18)


def clamps(m, k, r):
    for n in range(3):
        m.add(relay(k + n, 0.72 - 0.04 * n), 0.2 * n, -3)
        m.add(bang(n + 1, 0.85, 0.45), 0.2 * n + 0.02, -1 + n)


def seat(m, k, r):
    m.add(lp(speed(cut("429695", 3.0 + k, 0.5, 0.05, 0.2), 0.85), 3200), 0, -3)
    m.add(shelf(tidy(norm(speed(cut("818299", 0.72, 0.45, 0.02, 0.1), 0.85)), 2.4), 250, 2), 0.1, -7)
    m.add(soft("629317", 4.28, 0.35, 0.8, 2000, (0.25, 0.2, 0.14, 0.1)), 0.46, 0)
    m.add(thud(1.0, k), 0.46, -5)


def harness(m, k, r):
    m.add(speed(cut("555307", 2.2, 0.5, 0.04, 0.2), 0.95), 0, -8)
    m.add(tidy(lp(speed(hit("830198", [2.78, 6.49, 12.60][k], 0.3), 0.9), 7000), 3), 0.24, 0)
    m.add(tidy(lp(speed(hit("383348", [6.30, 10.65, 14.39][k], 0.25), 0.85), 6500), 3), 0.25, -4)
    m.add(thud(1.6, k, 0.08), 0.24, -13)


def breaker(m, k, r):
    m.add(soft("454590", BREAKER[k], 0.3, 0.68, 2600, (0.25, 0.2, 0.14, 0.1)), 0, 0)
    m.add(relay(k, 0.75), 0.03, -4)
    m.add(thud(1.2, k), 0.03, -7)


def lights(m, k, r):  # fluorescent tubes really flickering on
    m.add(relay(k, 0.9, 2200), 0, -4)
    x = cut("232447", (1.90, 0.80)[k], 0.75, 0.01, 0.2)
    m.add(hp(denoise(norm(x), cut("232447", 10, 1.0), 1.2, 0.2), 90), 0.05, 0)


def console(m, k, r):
    m.add(soft("403247", DECK[k], 0.25, 0.8, 3200, (0.16, 0.14, 0.1, 0.08)), 0, 0)
    m.add(soft("188194", SWITCH[k], 0.25, 0.75, 2800, (0.16, 0.14, 0.1, 0.08)), 0.13, -3)
    m.add(fade(lp(tidy(cut("594042", 9 + k, 0.45), 2), 1600), 0.15, 0.2), 0.12, -15)


# ---- machines and belts ----------------------------------------------------------
def machine_start(m, k, r):
    m.add(breaker_hit(k), 0, -6)
    m.add(spool("139663", 0.6 + 0.3 * k, 5.4, 1.05, 0.62, 0.9 + 0.04 * k, 4200), 0.05, 0)
    m.add(rise(spool("483361", 0.0, 1.0, 1.0, 0.5, 0.85, 3200), -8, 0), 0.05, -3)


def breaker_hit(k):
    m = Mix(0.5)
    breaker(m, k, None)
    return m.d.mean(1)


def stopping(m, k, r):
    m.add(rise(spool("139663", 6.2 + 0.4 * k, 2.0, 1.05, 0.88, 0.4, 3600), 0, -14), 0, 0)
    m.add(rise(spool("483361", 5.0, 0.0, 1.0, 0.85, 0.35, 3000), 0, -16), 0, -3)
    m.add(bang(k, 0.9, 0.35), 0.95, -10)


def starved(m, k, r):  # runs empty: two loose knocks and a sigh of air
    m.add(soft("454082", 16.6 + 0.7 * k, 0.35, 0.8, 2400), 0, -1)
    m.add(soft("608371", 1.5, 0.3, 0.8, 1600), 0.24, -5)
    m.add(air(0.2 + 0.1 * k, 0.6, 2600, 0.03, 0.4), 0.2, -9)


def blocked(m, k, r):  # something heavy held against a stop
    m.add(bang(k, 0.95, 0.3), 0, 0)
    m.add(tidy(lp(speed(hit("342888", MALLET[k], 0.3), 0.6), 2000)), 0.004, -3)
    m.add(motor(0.6, 0.35, 0.16, top=700), 0.06, -5)
    m.add(bang(k + 1, 1.05, 0.25), 0.4, -6)


def fault(m, k, r):  # the drive stumbles under arcs
    m.add(decay(lp(speed(hit("396240", ARC[k], 0.4), 0.7), 6000), 0.35), 0, 0)
    m.add(decay(lp(speed(hit("396240", ARC[k + 3], 0.3), 0.8), 6000), 0.2), 0.16, -3)
    m.add(rise(spool("139663", 5.0, 1.8, 0.8, 0.8, 0.35, 2600), 0, -14), 0.02, -5)
    m.add(relay(k, 0.7), 0.55, -5)


def batch_done(m, k, r):  # the piece drops, a gate closes
    p = r.uniform(0.95, 1.05)
    m.add(soft("456977", 0.4, 0.4, 0.8 * p, 1800), 0, 0)
    m.add(soft("342888", MALLET[k], 0.3, 0.55 * p, 1800, (0.25, 0.2, 0.14, 0.09)), 0.01, -3)
    m.add(air(0.1 * k + 0.05, 0.45, 3600, 0.01, 0.3), 0.2, -11)
    m.add(relay(k, 0.85 * p), 0.36, -5)


def gate(m, k, r):
    m.add(air(0.1 * k + 0.05, 0.3, 3600, 0.004, 0.2), 0, -8)
    m.add(relay(k, 0.95 * r.uniform(0.95, 1.05)), 0.05, 0)
    m.add(thud(1.2, k), 0.055, -5)


def merge(m, k, r):
    p = r.uniform(0.94, 1.06)
    m.add(soft("456977", 0.4, 0.35, 0.95 * p, 2000), 0, 0)
    m.add(soft("608371", 1.5, 0.3, 0.85 * p, 1500), 0.09, -5)
    m.add(thud(1.3, k), 0, -5)


def corner(m, k, r):
    p = r.uniform(0.94, 1.06)
    m.add(norm(lp(tidy(speed(cut("454082", 16.4 + 0.9 * k, 0.5, 0.05, 0.25), 0.72 * p), 2.4), 2600)), 0, 0)
    m.add(soft("342888", MALLET[k], 0.3, 0.6 * p, 1500), 0.2, -5)
    m.add(thud(1.2, k), 0.2, -7)


def ramp_roller(m, k, r):
    p = r.uniform(0.94, 1.06)
    for n in range(3):
        m.add(soft("454082", 15.95 + 0.9 * k + 0.23 * n, 0.3, 0.75 * p, 2400), 0.13 * n, -2.5 * n)
        m.add(thud(1.4, k + n, 0.1), 0.13 * n, -8 - 2.5 * n)


def jam(m, k, r):
    m.add(bang(k, 0.9, 0.35), 0, 0)
    m.add(shelf(norm(tidy(speed(cut("729589", 2.0 + 2 * k, 0.4, 0.02, 0.15), 0.6), 2.2)), 1500, -8, True), 0.05, -7)
    m.add(motor(0.6, 0.5, 0.12, top=800), 0.02, -5)
    m.add(bang(k + 1, 0.8, 0.4), 0.45, -3)


def power_loss(m, k, r):
    m.add(relay(k, 0.65), 0, 0)
    m.add(bang(0, 0.75, 0.5), 0.01, -3)
    m.add(rise(motor(1.2, 0.6, 0.06, top=1000), 0, -14), 0.03, -3)
    m.add(rise(lp(tidy(norm(vari(cut("453445", 8, 3), np.linspace(1.4, 0.3, int(1.1 * SR)))), 2), 1000), 0, -20), 0.03, -7)


def feed(m, k, r):
    p = r.uniform(0.94, 1.06)
    m.add(norm(speed(cut("395876", [0.96, 5.77, 6.89, 11.15, 17.55][k], 0.62, 0.01, 0.3), 0.92 * p)), 0, 0)
    m.add(norm(lp(speed(cut("179341", 11.6 - 2 * k, 0.5, 0.02, 0.25), 0.9), 6000)), 0.02, -5)
    m.add(thud(1.0, k), 0.01, -9)


# ---- hull -----------------------------------------------------------------------
def creak(m, k, r):
    m.add(groan([12, 30, 45, 62][k], 1.7, 0.42, 900), 0, 0)
    m.add(low("475313", 0.07, 0.6, 0.5, 260, 0.6), 0.1, -7)
    m.add(lp(tidy(speed(cut("cm_cabinet", 1.5 + k * 0.5, 0.6, 0.1, 0.3), 0.6), 2), 900), 0.3, -14)


def damage(m, k, r):
    m.add(damp(tidy(speed(hit("406197", 0.3, 0.9, win=0.12), 0.9), 2.4), (0.8, 0.5, 0.3, 0.2)), 0, 0)
    m.add(decay(lp(speed(hit("396240", ARC[k], 0.4), 0.6), 4200), 0.4), 0.06, -6)
    m.add(lp(speed(cut("703248", 0.1 + 0.3 * k, 0.9, 0.05, 0.6), 0.8), 3600), 0.06, -10)
    m.add(low("tank-low", 0, 0.6, 1.2, 260, 0.4), 0, -3)


def pipes(m, k, r):
    m.add(soft("104087", [2.0, 9.0, 14.0, 24.0][k], 0.6, 0.7, 1500, (0.5, 0.4, 0.25, 0.15)), 0, 0)
    m.add(soft("812063", 0.3, 0.5, 0.75, 1200, (0.45, 0.3, 0.2, 0.1)), 0.21, -5)
    m.add(air(0.2 * k, 0.9, 3000, 0.1, 0.5), 0.3, -12)


def misfire(m, k, r):  # an engine catching and failing
    m.add(shelf(rise(norm(cut("431478", 2.0 + 0.13 * k, 0.75, 0.01, 0.3)), 0, -9), 220, 3), 0, 0)
    m.add(lp(decay(tidy(speed(hit("698400", 0.72, 0.5), 0.6)), 0.3), 2200), 0.03 + 0.05 * k, -4)
    m.add(decay(flame(5 + k, 0.5, 0.5, 0.05), 0.4), 0.03 + 0.05 * k, -9)


def hull_hit(m, k, r):  # hull hit A, scaled up to a ship's plate
    p = r.uniform(0.93, 1.07)
    m.add(fade(bp(speed(hit("427598", 0.03, 0.05), 1.0 * p), 600, 6000), 0, 0.04), 0, -11)
    m.add(damp(tidy(speed(hit("342888", MALLET[k], 0.3), 0.62 * p), 2.4), (0.3, 0.24, 0.16, 0.1)), 0, -2)
    m.add(damp(tidy(speed(hit("344592", 0.65, 0.5), 0.86 * p), 2.4), (0.9, 0.6, 0.35, 0.2)), 0, 0)
    m.add(damp(tidy(speed(hit("406197", 0.3, 0.9, win=0.12), 0.75 * p), 2.4), (1.0, 0.6, 0.3, 0.2)), 0.004, -5)
    m.add(low("tank-low", k % 3, 0.8, 1.1 * p, 260, 0.6), 0, -2)
    m.add(lp(speed(cut("179341", [0.55, 2.42, 11.6, 0.7, 2.6][k], 0.7, 0.03, 0.5), 0.8 * p), 4200), 0.06, -13)
    m.add(groan(12 + 9 * k, 1.1, 0.5, 420), 0.1, -13)


# ---- ship weapons, seen from space or felt through the mount -----------------------
def pdc(m, k, r):
    p = r.uniform(0.97, 1.03)
    m.add(tidy(event("fifty", k, 0.1, 0.9 * p, 0.05)), 0, 2)
    m.add(decay(speed(hit("668071", 0.03, 0.3), 0.95 * p), 0.24), 0, -3)
    m.add(low("cannon-low", 0, 0.3, 1.2 * p, 200, 0.2), 0, -3)
    m.add(lp(speed(hit("475313", 0.07, 0.25), 0.9 * p), 420), 0.03, -12)


def flak(m, k, r):
    p = r.uniform(0.96, 1.04)
    m.add(decay(lp(tidy(event("launcher", k, 0.5, 0.65 * p)), 3000, 1), 0.36), 0, 2)
    m.add(decay(tidy(speed(hit("764954", 2.33, 0.7), 0.7 * p)), 0.5), 0, -2)
    m.add(low("tank-low", 0, 0.6, 1.15 * p, 280, 0.38), 0, 4)
    m.add(soft("811949", 0.76, 0.3, 0.8, 1500), 0.22, -12)


def cannon(m, k, r):
    p = r.uniform(0.95, 1.04)
    m.add(decay(tidy(event("tank", k, 1.0, 0.85 * p), 4), 0.9), 0, 0)
    m.add(decay(tidy(event("cannon", 0, 1.0, 0.95 * p), 4), 0.8), 0, -3)
    m.add(decay(fade(hp(speed(hit("764954", 2.33, 0.4), 0.7 * p), 400), 0, 0.3), 0.3), 0, -5)
    m.add(low("cannon-low", 0, 1.0, 0.7 * p, 170, 0.8), 0, 0)
    m.add(bang(k, 0.7, 0.5), 0.33, -12)


def railgun(m, k, r):  # coils close, the slug cracks away, the frame rings down dull
    p = r.uniform(0.96, 1.04)
    m.add(relay(k, 0.6, 1400), 0, -4)
    m.add(decay(tidy(speed(hit("434359", 3.0, 1.8), 0.95 * p), 4), 1.5), 0.012, -2)
    m.add(decay(lp(coil(4 + 4 * k, 1.1, 1.5 * p, 0.16), 3000), 1.0), 0.012, -3)
    m.add(low("cannon-low", 0, 1.6, 0.75 * p, 180, 1.3), 0.012, 0)
    m.add(decay(tidy(speed(hit("840628", 0.66, 0.8), 0.9 * p)), 0.5), 0.012, -4)
    m.add(damp(tidy(speed(hit("406197", 0.3, 1.2, win=0.12), 0.6), 2.2), (1.6, 0.9, 0.4, 0.2)), 0.05, -8)
    m.add(lp(speed(hit("721072", 0.8, 2.0, fo=1.2), 1.1), 900), 0.1, -12)


def roar(t0, n):
    """A rocket leaving: a large gas fire, its pitch falling away."""
    x = cut("387924", t0, 1.7 * n / SR + 0.3)
    return norm(hp(lp(vari(x, np.geomspace(1.7, 0.8, n)), 7000), 320, 1))


def missile(m, k, r):
    p = r.uniform(0.95, 1.05)
    m.add(bang(k, 0.8, 0.4), 0, -7)
    m.add(decay(tidy(speed(hit("698400", [0.72, 4.99][k % 2], 0.9), 0.75 * p), 4), 0.5), 0.04, -4)
    n = int(1.35 * SR)
    x = roar(3 + 3.2 * k, n) + 0.7 * norm(cut("387924", 2 + 2.4 * k, 1.5)[:n])
    x = hp(x, 300, 2)  # the fire itself is very deep; keep the tearing gas
    m.add(openlp(fade(norm(x), 0.03, 1.0), np.linspace(1, 0.35, n)), 0.05, 5)
    m.add(low("tank-low", 1, 1.0, 0.9, 240, 0.8), 0.04, -5)


def explosion(m, k, r):
    p = r.uniform(0.9, 1.05)
    m.add(damp(tidy(event("tank", k, 1.8, 0.72 * p), 4), (2.6, 1.7, 0.9, 0.5)), 0, 0)
    m.add(damp(tidy(event("mortar", k, 1.6, 0.55 * p)), (2.2, 1.5, 0.8, 0.5)), 0, -2)
    m.add(decay(speed(hit("574412", 3.05, 2.8), 0.8 * p), 2.6), 0.01, -3)
    m.add(low("cannon-low", 0, 2.4, 0.55 * p, 150, 2.2), 0, 1)
    m.add(decay(flame(3 + 3 * k, 2.4, 0.8, 0.03), 2.2), 0.03, -5)
    m.add(lp(speed(cut("703248", 0.05 + k * 0.25, 2.2, 0.05, 1.4), 0.7 * p), 3600), 0.22, -12)
    m.add(groan(12 + 15 * k, 2.0, 0.4, 380), 0.4, -13)


def ship_laser(m, k, r):  # laser B, longer and heavier
    p = r.uniform(0.96, 1.04)
    m.add(relay(k, 0.65, 1200), 0, -7)
    m.add(decay(bell(speed(hit("434359", 3.0, 0.9), 1.0 * p), 700, -3, 0.8), 0.75), 0, -3)
    m.add(decay(lp(speed(hit("396240", ARC[k], 0.6), 0.6 * p), 5200), 0.6, 0.1), 0, -2)
    m.add(decay(lp(coil(6 + 3 * k, 0.85, 0.85 * p, 0.25 * p), 2400), 0.8, 0.15), 0, 1)
    m.add(low("cannon-low", 0, 0.8, 0.95 * p, 180, 0.65), 0, 0)


def ship_plasma(m, k, r):  # plasma B, longer and heavier
    p = r.uniform(0.95, 1.05)
    m.add(lp(decay(tidy(speed(hit("698400", [0.72, 4.99][k % 2], 1.2), 0.52 * p), 4), 1.0), 4500, 1), 0, 0)
    m.add(low("tank-low", k % 3, 1.0, 0.95 * p, 360, 0.8), 0, -2)
    m.add(decay(flame(3 + 2.4 * k, 1.4, 0.95, 0.08), 1.3), 0.02, -2)
    m.add(decay(lp(speed(hit("396240", ARC[(k + 2) % 8], 0.4), 0.42 * p), 2400), 0.4), 0, -7)
    m.add(decay(speed(hit("574412", 3.05, 1.4), 0.9), 1.2), 0, -6)


def flyby(m, k, r):
    i, t = [("789222", 0.03), ("352719", 0.10), ("72189", 0.07), ("60013", 0.05), ("789222", 0.03)][k]
    m.add(shelf(tidy(speed(norm(cut(i, max(0, t - 0.04), 0.3, 0.015, 0.12)), [0.6, 0.9, 0.85, 0.8, 0.48][k]), 2), 300, 5), 0, 0)
    m.add(fade(hp(speed(hit("427598", 0.03, 0.05), 1.0), 700), 0, 0.04), 0.07, -8)
    m.add(low("cannon-low", 0, 0.3, 1.5, 260, 0.2), 0.07, -7)


def shield(m, k, r):
    p = r.uniform(0.95, 1.05)
    m.add(decay(lp(speed(hit("396240", ARC[k], 0.6), 0.45 * p), 3200), 0.7, 0.03), 0, -2)
    m.add(decay(lp(coil(9 + 3 * k, 0.8, 0.55 * p, 0.24 * p), 1500), 0.8, 0.05), 0, -2)
    m.add(low("cannon-low", 0, 0.8, 1.0 * p, 240, 0.55), 0, 0)
    m.add(lp(tidy(speed(hit("434359", 3.0, 0.8), 0.75)), 1100), 0, -9)


def shield_up(m, k, r):
    n = int(1.15 * SR)
    m.add(relay(0, 0.6, 1300), 0, -3)
    m.add(rise(lp(tidy(norm(vari(cut("145506", 12, 4), np.geomspace(0.2, 0.62, n))), 2.4), 1700), -14, 0), 0.02, -1)
    m.add(rise(lp(tidy(norm(vari(cut("453445", 6, 4), np.linspace(0.6, 1.5, n))), 2), 1200), -8, 0), 0.02, -6)
    m.add(low("cannon-low", 0, 0.7, 0.9, 220, 0.5), 0.95, -1)
    m.d = fade(m.d, 0, 0.25)


def shield_down(m, k, r):
    m.add(decay(lp(speed(hit("396240", 2.05, 0.8), 0.5), 3400), 0.7), 0, -2)
    m.add(decay(lp(coil(20, 1.4, 0.7, 0.12), 1800), 1.4), 0, 0)
    m.add(low("cannon-low", 0, 1.0, 0.85, 200, 0.8), 0, 0)
    m.add(relay(2, 0.6, 1300), 1.05, -8)


def jump(m, k, r):
    n = int(1.5 * SR)
    m.add(rise(lp(tidy(norm(vari(cut("145506", 14, 6), np.geomspace(0.16, 0.95, n))), 2.4), 2200), -20, 0), 0, -4)
    m.add(rise(openlp(norm(cut("704945", 70, 1.5)), np.linspace(0.1, 0.8, n)), -20, 0), 0, -4)
    m.add(decay(speed(hit("574412", 3.05, 2.6), 0.8), 1.6), 1.45, 0)
    m.add(low("cannon-low", 0, 1.6, 0.6, 160, 1.4), 1.45, 2)
    m.add(decay(tidy(event("tank", 0, 1.4, 0.7)), 1.2), 1.45, -2)


def puff(m, k, r):
    m.add(relay(k, 1.1, 1500), 0, -9)
    m.add(air([0.10, 9.7, 10.4, 11.1, 11.9][k], 0.45, 4200, 0.008, 0.35, 0.8), 0.01, 0)
    m.add(air(0.02 + 0.05 * k, 0.4, 1600, 0.008, 0.3, 0.8, "504865"), 0.01, 0)
    m.add(low("445775", 2.65, 0.3, 1.1, 260, 0.12), 0.005, -6)


# ---- power, drives, charge ---------------------------------------------------------
def spool(i, t0, t1, d, a=1.0, b=1.0, top=None, w=0.36):
    """A real start-up or run-down pressed into d seconds: overlapping pieces step through the recording."""
    x = load(i)
    n, h = int(w * SR), int(w * SR / 2)
    win = np.sin(np.linspace(0, np.pi, n)) ** 1.0
    y = np.zeros(int(d * SR) + 2 * n)
    r = np.random.default_rng(int(t0 * 100 + d * 10))
    cut(i, min(t0, t1), 0.1)  # listed as a source
    for k in range(int(d * SR / h) + 1):
        u = min(1.0, k * h / (d * SR))
        q = a + (b - a) * u
        p = int((t0 + (t1 - t0) * u + r.uniform(-0.04, 0.04)) * SR)
        g = norm(speed(np.asarray(x[max(0, p) : max(0, p) + int(n * q) + 8], float), q))[:n]
        g = g * rms(x[max(0, p) : max(0, p) + int(n * q)]) / rms(g)
        y[k * h : k * h + len(g)] += g * win[: len(g)]
    y = tidy(norm(y[h : h + int(d * SR)]), 3)
    if i == "139663":  # its gears hold one note
        y = tidy(tidy(shelf(bell(y, 410, -6, 1.2), 250, -2), 1.6), 1.6)
    return fade(norm(lp(y, top) if top else y), 0.03, 0.05)


def ignite(m, k, r):  # the start cart's own light-off, then its climb
    m.add(relay(0, 0.62), 0, -7)
    m.add(spool("704945", 9.6, 34, 2.3, 0.8, 0.95), 0.1, 0)
    m.add(decay(tidy(speed(hit("698400", 0.72, 0.8), 0.5), 4), 0.6), 0.45, -7)
    m.add(rise(lp(tidy(vari(cut("606933", 6, 4), np.linspace(0.4, 0.95, int(1.9 * SR))), 2.2), 900), -14, 0), 0.35, -7)
    m.d = fade(m.d, 0, 0.5)


def shutdown(m, k, r):
    m.add(rise(spool("704945", 60, 19, 2.2, 0.95, 0.45), 0, -20, 1.3), 0, 0)
    m.add(rise(lp(tidy(vari(cut("606933", 6, 4), np.linspace(0.95, 0.25, int(2.0 * SR))), 2.2), 700), 0, -22, 1.4), 0, -6)
    m.add(relay(1, 0.6), 1.5, -9)
    m.add(bang(0, 0.65, 0.6), 1.55, -10)
    m.add(air(0.2, 1.0, 2400, 0.1, 0.7), 1.1, -13)


def power_up(m, k, r):  # breakers, then a real shredder motor winding up, slowed
    for n in range(3):
        m.add(relay(n, 0.7 + 0.04 * n), 0.2 * n, -5)
        m.add(bang(n, 0.85, 0.35), 0.2 * n + 0.01, -10)
    m.add(spool("139663", 0.5, 5.2, 1.6, 0.5, 0.72, 3200), 0.2, 0)
    m.add(spool("483361", 0.0, 0.8, 1.5, 0.45, 0.8, 2600), 0.3, -6)
    m.d = fade(m.d, 0, 0.35)


def power_down(m, k, r):
    m.add(rise(spool("139663", 6.0, 2.0, 1.5, 0.75, 0.35, 3000), 0, -16), 0, 0)
    m.add(rise(spool("483361", 6.0, 0.0, 1.4, 0.8, 0.3, 2400), 0, -20), 0, -5)
    for n in range(3):
        m.add(relay(n + 1, 0.68 - 0.04 * n), 0.6 + 0.33 * n, -9 - n)
        m.add(bang(n, 0.8, 0.35), 0.61 + 0.33 * n, -13 - n)


def cruise_on(m, k, r):
    m.add(relay(0, 0.6), 0, -9)
    m.add(rise(spool("704945", 19, 60, 3.3, 0.7, 1.1), -9, 0), 0.05, 0)
    m.add(rise(spool("322178", 1, 13, 3.0, 0.7, 1.0), -12, 0), 0.05, -5)
    m.add(rise(fade(norm(cut("387924", 4, 2.6)), 0.2, 0.05), -20, 0), 0.05, -6)
    m.add(low("tank-low", 0, 1.2, 0.8, 260, 0.9), 2.3, -6)
    m.add(decay(flame(8, 1.0, 0.7, 0.1), 0.9), 2.3, -5)
    m.d = fade(m.d, 0, 0.5)


def cruise_off(m, k, r):
    m.add(rise(spool("704945", 60, 20, 2.3, 1.05, 0.5), 0, -14, 1.3), 0, 0)
    m.add(rise(flame(10, 1.8, 0.6, 0.05), 0, -24), 0, -5)
    m.add(low("tank-low", 1, 0.8, 0.9, 260, 0.5), 0.03, -12)


def boost(m, k, r):
    n = int(1.0 * SR)
    m.add(decay(tidy(speed(hit("698400", 4.99, 0.7), 0.55), 4), 0.5), 0, -4)
    m.add(roar(17, n), 0, 0)
    m.add(spool("704945", 34, 60, 1.05, 0.85, 1.15), 0, -2)
    m.add(fade(flame(12, 1.05, 0.95, 0.7), 0.02, 0.3), 0, -3)
    m.add(low("tank-low", 0, 0.6, 0.85, 240, 0.4), 0, -7)
    m.d = fade(m.d, 0, 0.3)


def boost_off(m, k, r):
    m.add(rise(spool("704945", 60, 21, 0.98, 1.1, 0.6), 0, -16), 0, 0)
    m.add(rise(flame(9, 0.9, 0.7, 0.05), 0, -20), 0, -3)
    m.add(air(0.1, 0.8, 2600, 0.02, 0.6), 0.1, -10)


def overheat(m, k, r):
    m.add(relay(3, 0.7), 0, -5)
    m.add(air(9.6, 1.9, 5200, 0.03, 1.2, 0.9), 0.05, 0)
    m.add(air(0.3, 1.8, 2200, 0.03, 1.2, 0.8, "504865"), 0.05, 0)
    for n, t in enumerate((0.4, 0.78, 1.25)):
        m.add(soft("342888", MALLET[n], 0.2, 1.1, 2400, (0.12, 0.1, 0.08, 0.06)), t, -15)


def rail_charge(d):
    def f(m, k, r):
        n = int(d * SR)
        up = np.linspace(0, 1, n)
        m.add(rise(lp(tidy(norm(vari(cut("145506", 14, 6), np.geomspace(0.18, 0.95, n))), 2.0), 2200), -18, 0), 0, -1)
        m.add(rise(lp(tidy(norm(vari(cut("453445", 6, 8), 0.5 + 1.5 * up)), 2), 1300), -12, 0), 0, -5)
        m.add(rise(lp(tidy(norm(vari(cut("606933", 8, 8), 0.4 + 0.9 * up)), 2), 500), -10, 0), 0, -4)
        for q in range(3):
            m.add(relay(q, 0.7, 1300), d * (0.0, 0.42, 0.7)[q], -8)
        m.d = fade(m.d, 0.01, 0.06)
    return f


def pass_by(m, k, r):  # a ship going past
    n = int(1.5 * SR)
    u = np.linspace(-1, 1, n)
    x = tidy(vari(norm(cut("704945", 70, 3)), 0.78 - 0.18 * np.tanh(3 * u)), 2.6)
    m.add(auto(openlp(norm(x), 0.75 * np.exp(-3 * u * u)), -22 * u * u), 0, 0)
    m.add(auto(openlp(norm(cut("387924", 6, 1.6)[:n]), 0.6 * np.exp(-3 * u * u)), -22 * u * u), 0, -2)
    m.d = fade(m.d, 0.1, 0.3)


# ---- airlock ----------------------------------------------------------------------
def pressure(d, out):
    """Air leaving or coming back: wide at first, thin and dark as the room empties."""
    n = int(d * SR)
    u = np.linspace(1, 0, n) ** 0.8 if out else np.sin(np.linspace(0, np.pi, n) ** 0.9) .clip(0) ** 0.7
    lev = -26 + 26 * np.clip(u, 0, 1) ** 0.7
    a = loop("457294", 9.6, 4.6, d, 3, ch=1)
    b = loop("504865", 1.0, 3.6, d, 4, ch=1)
    w = lp(tidy(loop("815100", 40, 60, d, 5, ch=1), 2.2), 900)
    return auto(openlp(bell(tidy(a, 4), 1700, -5, 1), 0.15 + 0.7 * u), lev) + db(3) * auto(openlp(b, 0.1 + 0.65 * u), lev) + db(-8) * auto(w, lev * 0.4 - 4)


def airlock(m, k, r):  # airlock A: door seals, three clamps, the air goes
    door(False)(m, 0, r)
    for n in range(3):
        m.add(relay(n, 0.72), 1.15 + 0.22 * n, -4 + n)
        m.add(bang(n, 0.85, 0.45), 1.17 + 0.22 * n, -3 + n)
    m.add(pressure(4.0, True), 2.0, 9)
    m.add(motor(3.2, 0.3, 0.62, top=420), 2.0, -11)


def repressurize(m, k, r):
    m.add(soft("811949", 0.76, 0.35, 0.7, 900), 0, -5)
    m.add(pressure(3.4, False), 0.15, 9)
    m.add(motor(2.8, 0.5, 0.35, top=420), 0.2, -12)
    for n in range(3):
        m.add(relay(n + 1, 0.72), 3.6 + 0.2 * n, -5)
        m.add(bang(n, 0.85, 0.45), 3.62 + 0.2 * n, -5)
    x = Mix(1.7)
    door(True)(x, 1, r)
    m.add(x.d, 4.4, -1)


# ---- alarms -----------------------------------------------------------------------
# One family: a door buzzer with a real warning horn an octave under it. Rhythm and height carry the meaning.
def blare(d, sp=0.6, horn=None, horn_db=0.0, top=1800, limit_=5.0):
    """Alarm B with its held note lowered: the horn runs slow and its strongest partials are held down, not removed."""
    n = int(d * SR)
    g = np.random.default_rng(int(d * 1000 + sp * 100))
    y = np.zeros(n)
    # A recorded apartment door buzzer (120 Hz mains rattle) and a recorded air horn.
    for (i, t, l), f, gain in ((("455746", 0.95, 2.0), 1.3 * sp, 0.0), (("571317", 0.22, 0.2), horn or sp, horn_db)):
        a = norm(cut(i, t, l, 0.004, 0.004))
        a = np.concatenate([a, a[::-1]])
        w = smooth(g.normal(size=n), 10)
        y += db(gain) * norm(tidy(vari(a, f * (1 + 0.005 * w / w.std())), limit_))
    y = shelf(lp(sat(norm(y), 1.8), top, 1), 700, 6)
    return fade(norm(y), 0.012, min(0.09, d * 0.3))


def strike(k=0):
    """The contactor that switches the horn: gives every call a physical start."""
    return relay(k, 0.8, 1500)


def pattern(calls, tail=None):
    def f(m, k, r):
        for n, (t, d, sp, g) in enumerate(calls):
            m.add(strike(n), t, g - 11)
            m.add(blare(d, sp), t + 0.01, g)
        if tail:
            tail(m)
    return f


def klaxon(m, k, r):  # incoming fire: the real diving alarm of a submarine
    n = int(1.42 * SR)
    a = norm(cut("156672", 0.22, 1.18, 0.01, 0.08))
    for f, g in ((0.8, 0), (0.6, -5)):  # the same alarm twice, the second lower
        w = smooth(np.random.default_rng(int(f * 1000)).normal(size=n), 10)
        x = np.interp(np.cumsum(f * (1 + 0.006 * w / w.std())), np.arange(len(a)), a, right=0)
        m.add(lp(sat(tidy(x, 5), 1.8), 2600, 1), 0, g)
    m.add(blare(0.3, 0.7, 0.5), 0, -8)
    m.add(low("tank-low", 0, 0.5, 1.2, 300, 0.3), 0, -7)
    m.add(strike(0), 0, -10)


def deep_horn(m, k, r):  # reactor: an oil rig air horn, very low, over a groaning frame
    x = cut("131930", 0.42, 1.5, 0.02, 0.2)
    n = int(2.2 * SR)
    y = np.zeros(n)
    for f, g in ((0.5, 1), (0.75, 0.4)):
        w = smooth(np.random.default_rng(int(f * 1000)).normal(size=n), 12)
        y += g * norm(tidy(vari(x, f * (1 + 0.005 * w / w.std())), 5))
    m.add(lp(sat(fade(norm(y), 0.03, 0.5), 1.8), 3000, 1), 0, 0)
    m.add(blare(0.7, 0.42), 0, -5)
    m.add(blare(0.7, 0.42), 1.0, -6)
    m.add(groan(30, 2.0, 0.4, 420), 0, -10)
    m.add(strike(1), 0, -9)


def breach_tail(m):
    m.add(fade(openlp(loop("504865", 0.7, 4.2, 2.1, 1, ch=1), np.linspace(0.55, 0.25, int(2.1 * SR))), 0.05, 0.8), 0.05, 6)
    s = sat(norm(cut("336640", 30, 2.1, 0.3, 0.8)), 2.5)
    m.add(lp(tidy(s, 2), 1500), 0, -19)


def oxygen_tail(m):
    for t in (0.0, 1.0):
        m.add(air(9.7 + t, 0.7, 3200, 0.12, 0.45, 0.8), t + 0.36, -21)


ALARMS = dict(
    notice=(pattern([(0, 0.34, 0.42, -2)]), 0.9),
    caution=(pattern([(0, 0.2, 0.5, 0), (0.42, 0.2, 0.5, -1)]), 1.1),
    warning=(pattern([(0, 0.46, 0.6, 0), (0.62, 0.5, 0.6, -1)]), 1.6),  # alarm B
    critical=(pattern([(0.34 * n, 0.2, 0.78, 0) for n in range(4)]), 1.6),
    breach=(pattern([(0, 0.75, 0.52, 0), (0.95, 0.75, 0.52, -1)], breach_tail), 2.3),
    fire=(pattern([(0.18 * n, 0.12, 0.72, 0) for n in range(4)] + [(1.0 + 0.18 * n, 0.12, 0.72, 0) for n in range(4)]), 1.9),
    oxygen=(pattern([(0, 0.34, 0.44, 0), (1.0, 0.34, 0.44, -1)], oxygen_tail), 2.0),
    lock=(pattern([(0.13 * n, 0.07, 0.95, 0) for n in range(6)]), 1.0),
    intruder=(pattern([(0.4 * n, 0.34, (0.72, 0.5)[n % 2], 0) for n in range(4)]), 1.9),
    docking=(pattern([(0, 0.5, 0.36, -1), (0.75, 0.24, 0.36, -2)]), 1.4),
)
ALARMS["incoming"] = (klaxon, 1.6)
ALARMS["reactor-alarm"] = (deep_horn, 2.4)


# ---- interface -------------------------------------------------------------------
CLICK = [("403247", 5.32), ("399443", 3.30), ("403247", 10.69), ("399443", 6.58)]


def key(i, t, sp=0.9, top=3200):
    return damp(lp(tidy(speed(hit(i, t, 0.12), sp), 2.2), top), (0.07, 0.07, 0.05, 0.04))


def click(m, k, r):
    m.add(key(*CLICK[k]), 0, 0)
    m.add(thud(1.9, k, 0.04), 0, -14)


def ui(a, b, gap, up):
    def f(m, k, r):
        m.add(key(*a, 0.8 if up else 0.95), 0, -3 if up else 0)
        m.add(key(*b, 0.95 if up else 0.75), gap, 0 if up else -3)
        m.add(thud(1.7, 0, 0.06), gap if up else 0, -12)
        m.add(cloth(1.4, 0.2), 0, -16)
    return f


def confirm(m, k, r):
    m.add(key("829850", 0.03, 0.8), 0, -2)
    m.add(relay(0, 1.2, 1700), 0.085, -1)
    m.add(thud(1.5, 1, 0.08), 0.085, -8)


def error(m, k, r):
    for t in (0, 0.15):
        m.add(relay(2, 0.75, 900), t, -2)
        m.add(blare(0.085, 0.42, None, 0, 1500), t, -7)
        m.add(thud(1.0, 1, 0.1), t, -5)


def notify(m, k, r):
    m.add(key("829850", 0.03, 0.75), 0, -3)
    for t, s in ((0.03, 0.5), (0.19, 0.62)):
        m.add(blare(0.12, s, None, 0, 1800), t, -5)


def scan(m, k, r):
    n = int(0.75 * SR)
    m.add(key("403247", 1.57), 0, -4)
    m.add(fade(lp(tidy(norm(vari(cut("754342", 14, 2), 0.7 + 0.35 * np.sin(np.linspace(0, np.pi, n)))), 2), 2200), 0.05, 0.15), 0.03, -4)
    m.add(fade(lp(tidy(norm(cut("594042", 9, 0.75)), 2), 2600), 0.1, 0.2), 0.03, -8)
    m.add(key("403247", 13.0), 0.76, -3)


EVENTS = {
    "step": (step, 8, 0.38), "grating": (grating, 8, 0.4), "magboot": (magboot, 5, 0.45), "land": (land, 5, 0.6), "item": (item, 5, 0.45),
    "pickup": (pickup, 4, 0.5), "equip": (equip, 4, 0.6), "empty": (empty, 4, 0.2), "hurt": (hurt, 4, 0.55), "death": (death, 1, 2.0),
    "door-open": (door(True), 5, 1.3), "door-close": (door(False), 5, 1.35), "hatch": (hatch, 5, 1.2), "ramp": (ramp, 1, 2.8), "lift-stop": (lift_stop, 3, 1.5),
    "clamps": (clamps, 2, 1.0), "seat": (seat, 2, 0.85), "harness": (harness, 3, 0.7), "breaker": (breaker, 4, 0.5), "lights": (lights, 2, 0.8), "console": (console, 4, 0.6),
    "machine-start": (machine_start, 3, 1.15), "stopping": (stopping, 3, 1.3), "starved": (starved, 3, 0.85), "blocked": (blocked, 3, 0.8), "fault": (fault, 3, 0.95),
    "batch-done": (batch_done, 5, 0.75), "gate": (gate, 5, 0.5), "merge": (merge, 5, 0.45), "corner": (corner, 5, 0.65), "ramp-roller": (ramp_roller, 5, 0.6),
    "jam": (jam, 3, 0.95), "power-loss": (power_loss, 1, 1.4), "feed": (feed, 5, 0.65),
    "creak": (creak, 4, 1.8), "damage": (damage, 4, 1.1), "pipes": (pipes, 4, 1.3), "misfire": (misfire, 4, 0.8), "hull-hit": (hull_hit, 5, 1.4),
    "pdc": (pdc, 5, 0.3), "flak": (flak, 5, 0.65), "cannon": (cannon, 5, 1.05), "railgun": (railgun, 4, 2.0), "missile": (missile, 5, 1.45), "explosion": (explosion, 4, 2.9),
    "ship-laser": (ship_laser, 5, 0.95), "ship-plasma": (ship_plasma, 5, 1.4), "flyby": (flyby, 5, 0.5), "shield": (shield, 5, 0.9),
    "shield-up": (shield_up, 1, 1.6), "shield-down": (shield_down, 1, 1.6), "jump": (jump, 1, 3.4), "puff": (puff, 5, 0.5),
    "ignite": (ignite, 1, 2.3), "shutdown": (shutdown, 1, 2.3), "power-up": (power_up, 1, 1.8), "power-down": (power_down, 1, 1.8),
    "cruise-on": (cruise_on, 1, 3.4), "cruise-off": (cruise_off, 1, 2.4), "boost": (boost, 1, 1.1), "boost-off": (boost_off, 1, 1.0), "overheat": (overheat, 1, 2.0),
    "rail-charge": (rail_charge(1.18), 1, 1.2), "rail-charge-heavy": (rail_charge(2.1), 1, 2.12), "pass": (pass_by, 1, 1.5),
    "airlock": (airlock, 1, 6.2), "repressurize": (repressurize, 1, 6.0),
    "click": (click, 4, 0.12), "open": (ui(("403247", 1.57), ("403247", 5.32), 0.09, True), 1, 0.3), "close": (ui(("403247", 5.32), ("403247", 1.57), 0.08, False), 1, 0.28),
    "confirm": (confirm, 1, 0.32), "error": (error, 1, 0.42), "notify": (notify, 1, 0.45), "scan": (scan, 1, 0.95),
}
EVENTS |= {k: (f, 1, d) for k, (f, d) in ALARMS.items()}


# ---- beds: every one runs LOOP seconds and joins itself ----------------------------
N = int((LOOP + 1.0) * SR)  # one second more than needed; seam() folds it in


def run(i, t0, src, seed=0, sp=1.0, top=None, limit_=2.4):
    """A steady stretch of a recording, long enough for one bed, at a fixed speed."""
    x = loop(i, t0, src, (LOOP + 1.2) * max(1, sp) + 0.2, seed, ch=1)
    x = x if sp == 1 else vari(x, np.full(N, float(sp)))
    x = tidy(x[:N], limit_) if limit_ else x[:N]
    return nrms(lp(x, top) if top else x, -20)


def lay(*parts):
    y = np.zeros(N)
    for x, g in parts:
        y += x[:N] * db(g)
    return y


def beats(f, times, seed=0):
    """Repeated work of a machine, on a grid that closes with the loop, each stroke a little different."""
    y = np.zeros(N + 2 * SR)
    r = np.random.default_rng(seed)
    for k, t in enumerate(times):
        x = f(k, r) * db(r.uniform(-1.5, 1.0))
        for a in ([t] if t >= 1.0 else [t, t + LOOP]):  # the overlap second carries the same strokes
            i = int(a * SR)
            y[i : i + len(x)] += x[: len(y) - i]
    return y[:N]


def every(step_, jitter=0.0, seed=1):
    r = np.random.default_rng(seed)
    n = round(LOOP / step_)
    return [max(0.0, (k + (jitter * r.uniform(-1, 1))) * LOOP / n) for k in range(n)]


def press(k, r):
    m = Mix(0.9)
    m.add(air(0.1 + 0.1 * (k % 5), 0.3, 3600), 0, -13)
    m.add(bang(k % 5, 0.8, 0.45), 0.16, 0)
    m.add(soft("342888", MALLET[k % 5], 0.3, 0.55, 1500), 0.165, -4)
    return m.d.mean(1)


def clunk(k, r):
    m = Mix(0.6)
    m.add(relay(k, 0.8 * r.uniform(0.95, 1.05), 1500), 0, 0)
    m.add(thud(1.1, k), 0.01, -3)
    return m.d.mean(1)


def hammer(k, r):
    m = Mix(1.4)
    m.add(damp(tidy(speed(hit("406197", 0.3, 0.9, win=0.12), 0.7 * r.uniform(0.96, 1.04)), 2.2), (0.9, 0.5, 0.25, 0.15)), 0, 0)
    m.add(bang(k % 5, 0.6, 0.7), 0.004, 2)
    m.add(low("tank-low", 0, 0.8, 0.9, 200, 0.6), 0, -3)
    return m.d.mean(1)


def drop(k, r):
    m = Mix(1.1)
    p = r.uniform(0.8, 0.95)
    m.add(soft("342888", MALLET[k % 5], 0.3, 0.55 * p, 1800, (0.25, 0.2, 0.14, 0.09)), 0, -7)
    m.add(low("450766", DOOR[k % 6], 0.5, 0.75 * p, 420, 0.35), 0.01, -2)
    m.add(norm(shelf(speed(cut("395876", [0.96, 5.77, 6.89, 11.15, 17.55, 17.88][k % 6], 0.8, 0.02, 0.4), 0.72 * p), 2200, -6, True)), 0.1, -4)
    m.add(fade(norm(lp(cut("395038", 10.1 + (k % 6) * 0.35, 1.0, 0.02, 0.4), 2000)), 0.18, 0.6), 0.1, -9)
    return m.d.mean(1)


def spark(k, r):
    return decay(lp(speed(hit("396240", ARC[k % 8], 0.4), 0.55 * r.uniform(0.9, 1.1)), 3200), 0.3)


def bubble(k, r):
    return lp(speed(cut("436905", 55 + (k * 1.7) % 9, 0.7, 0.1, 0.3), 0.9), 1800)


def wob(x, depth, ms, seed):
    w = smooth(np.random.default_rng(seed).normal(size=N), ms)
    return auto(x, depth * w / w.std())


def idle():  # diesel generator: the pulse of engine A at rest
    return lay((shelf(hp(run("606933", 3, 50, 1, 0.98, None, 2.2), 48), 110, -4), 0), (run("704945", 58, 38, 2, 0.45, 700), -9), (run("839814", 20, 120, 3, 1, 900), -13))


def drive(size):
    sp, gen, top = dict(sm=(0.95, -13, 6000), md=(0.8, -8, 5200), lg=(0.6, -4, 4200))[size]

    def f():
        x = lay((lp(run("704945", 58, 38, 2, sp, None, 3.0), top, 1), 0), (lp(run("322178", 20, 32, 4, 0.9 * sp, None, 3.0), top, 1), -3),
                (wob(run("387924", 2, 15, 3, sp, None, None), 0.7, 90, 5), -3), (run("606933", 3, 50, 1, 1.2 * sp, 700, 2.2), gen))
        return x if size != "lg" else lay((x, 0), (wob(run("534023", 2.2, 4, 6, 0.7, 260, None), 0.8, 200, 7), -4))
    return f


def burn():  # afterburner over the drive: fire, thunder and shaking panels
    return lay((wob(run("387924", 2, 15, 3, 0.85, None, None), 1.0, 60, 1), 0), (wob(run("395039", 4, 8, 4, 0.7, 3000, None), 1.0, 80, 2), -4),
               (wob(run("534023", 2.2, 4, 6, 0.75, 400, None), 1.0, 120, 3), -2), (run("704945", 58, 38, 7, 0.9, 5200, 3.0), -5), (wob(run("cm_cabinet", 1.4, 2.2, 5, 1, 800, 2.4), 1.5, 90, 4), -9))


def cruise():
    return lay((run("704945", 58, 38, 9, 0.62, 2600, 2.6), 0), (run("447825", 60, 120, 8, 0.8, 2200, 2.4), -2), (run("606933", 3, 50, 1, 0.8, 500, 2.2), -5))


def jet_burst():
    return lay((run("504865", 0.9, 3.8, 4, 0.9, 4200, None), 0), (run("457294", 9.6, 4.6, 3, 0.85, 4600, None), -2), (run("815100", 40, 60, 5, 1, 700, 2.2), -6))


def rush():
    return lay((run("504865", 0.9, 3.8, 4, 0.75, 3600, None), 0), (wob(run("815100", 40, 60, 5, 1.3, 1500, 2.2), 1.5, 250, 2), 0), (run("457294", 9.6, 4.6, 3, 0.7, 5000, None), -7))


def belt():
    return lay((shelf(run("519027", 8, 70, 4, 0.95, None, 2.8), 2500, -3, True), 0), (run("754342", 12, 6, 2, 0.5, 700, 2.0), -12))


def rollers():
    return lay((run("454082", 15.5, 16, 5, 0.75, 2600, 2.2), 0), (run("519027", 8, 70, 6, 0.8, 900, 2.2), -8))


def lift():
    return lay((run("186731", 6, 24, 1, 0.9, 1800, 2.2), 0), (run("754342", 12, 6, 2, 0.55, 800, 2.0), -7), (beats(clunk, every(2.0, 0.05), 3), -13))


def smelter():  # smelter A
    f = wob(run("563138", 1, 10, 1, 1, 1700, None), 0.9, 300, 4)
    return lay((f, -4), (wob(run("387924", 2, 15, 2, 0.8, None, None), 1.2, 300, 5), -5), (run("244230", 1, 13, 3, 1, 900), -10), (shelf(run("519027", 8, 70, 4), 2500, -3, True), -1),
               (run("454082", 15.5, 16, 5, 0.7, 2400), -8), (beats(drop, every(2.67, 0.06), 6), -6))


MACHINES = dict(
    extractor=lambda: lay((run("519027", 8, 70, 11, 0.7, 2400), -2), (run("516592", 8, 20, 1, 0.45, 1500, 2.0), -7), (run("179341", 0.3, 12, 2, 0.8, 3000, None), -9), (beats(hammer, every(1.6, 0.03), 1), -8)),
    chemical_refinery=lambda: lay((run("436905", 48, 18, 1, 0.9, 2200, None), -2), (run("876699", 79, 10, 2, 0.8, 1200, 2.0), -3), (run("553257", 2, 18, 3, 1, 3200), -11), (beats(clunk, every(3.2, 0.05), 2), -10)),
    polymer_plant=lambda: lay((run("211147", 14, 30, 1, 0.7, 1800, 2.0), -4), (run("754342", 12, 6, 2, 0.4, 700, 2.0), -4), (run("415608", 106, 18, 3, 1, 1600, None), -5), (beats(press, every(2.67, 0.03), 3), -9)),
    composite_fabricator=lambda: lay((run("211147", 100, 20, 4, 0.9, 2400, 2.0), -3), (run("262592", 28, 30, 2, 1, 1400), -4), (beats(clunk, every(0.8, 0.02), 4), -11), (beats(press, every(4.0, 0.03), 5), -8)),
    advanced_alloy_forge=lambda: lay((wob(run("563138", 1, 10, 6, 0.8, 1500, None), 1.0, 260, 1), -1), (run("387924", 2, 15, 7, 0.7, 2400, None), -4), (beats(hammer, every(2.0, 0.02), 6), -3)),
    biotech_vat=lambda: lay((run("436905", 55, 10, 8, 0.75, 1500, None), -1), (run("189314", 0, 17, 2, 0.7, 700, 2.0), -7), (run("366100", 64, 30, 3, 1, 1200), -6), (beats(bubble, every(1.1, 0.3), 7), -9)),
    capital_forge=lambda: lay((wob(run("387924", 2, 15, 9, 0.55, 1800, None), 1.0, 300, 2), 0), (run("519027", 8, 70, 9, 0.55, 1200), -4), (beats(hammer, every(3.2, 0.02), 8), 0), (beats(drop, every(5.33, 0.04), 9), -6)),
    drydock=lambda: lay((run("839813", 79, 60, 1, 0.9, 2600, 2.0), -1), (run("839814", 20, 120, 2, 1, 1200), -5), (beats(spark, every(0.7, 0.45), 9), -10), (beats(clunk, every(2.67, 0.2), 10), -9)),
    fabricator_sm=lambda: lay((run("211147", 14, 30, 12, 1.0, 3200, 2.0), 0), (run("366100", 64, 30, 5, 1.1, 1600), -4), (beats(clunk, every(1.33, 0.02), 11), -13)),
    fabricator_md=lambda: lay((run("211147", 100, 20, 13, 0.8, 2400, 2.0), -2), (run("765962", 10, 18, 2, 0.6, 1300, 2.0), -5), (run("262592", 28, 30, 6, 0.9, 1200), -5), (beats(press, every(2.0, 0.02), 12), -7)),
    fabricator_lg=lambda: lay((run("209219", 26, 40, 1, 0.7, 2200, 2.0), -2), (run("765962", 10, 18, 3, 0.45, 1000, 2.0), -6), (run("519027", 8, 70, 12, 0.7, 1200), -5), (beats(press, every(2.67, 0.02), 13), -3)),
    recycler=lambda: lay((run("679018", 54, 30, 1, 0.8, 2600, 2.0), 0), (run("179341", 0.3, 12, 4, 0.7, 2600, None), -9), (run("606933", 3, 50, 4, 0.9, 500, 2.2), -6), (beats(drop, every(4.0, 0.15), 14), -10)),
)
MACHINES["machine-idle"] = lambda: lay((run("262592", 28, 30, 7, 0.9, 1100), 0), (run("453445", 3, 20, 2, 1.0, 700, 2.0), -7), (run("366100", 64, 30, 8, 1, 1500), -3))
ROOMS_ = dict(
    bridge=lambda: lay((run("349689", 20, 30, 1, 0.9, 1800, 2.0), 0), (run("366100", 64, 40, 2, 1, 2600), -2), (run("870761", 21, 30, 3, 0.7, 700, 1.8), -11)),
    quarters=lambda: lay((run("351790", 48, 60, 1, 1, 1600, 2.0), 0), (run("381174", 10, 80, 2, 0.8, 900, 2.0), -4), (run("189023", 0, 30, 4, 1, 1400), -5)),
    corridor=lambda: lay((run("381174", 10, 80, 5, 0.9, 1400, 2.0), 0), (run("166014", 10, 60, 3, 0.9, 1500, 2.0), -3), (run("839814", 20, 120, 4, 1, 1100), -9)),
    cargo=lambda: lay((run("166014", 100, 60, 6, 0.75, 1100, 2.0), 0), (run("323796", 54, 40, 2, 0.8, 1400), -6), (run("398851", 31, 28, 3, 0.7, 500, 2.0), -4)),
)
ROOMS_["engine-room"] = lambda: lay((run("398851", 31, 28, 7, 0.9, 1800, 2.2), 0), (run("263538", 122, 60, 2, 0.8, 900, 1.8), -7), (run("606933", 3, 50, 9, 0.7, 700, 2.2), -4), (run("839814", 20, 120, 8, 1, 1800), -9))
BEDS = dict(idle=idle, burn=burn, belt=belt, rollers=rollers, lift=lift, smelter=smelter, rush=rush, cruise=cruise,
            reactor=lambda: lay((tidy(run("144559", 20, 120, 1, 0.8, 600, 1.6), 1.6), -7), (run("398851", 31, 28, 21, 0.6, 600, 1.8), -2), (run("262592", 28, 60, 22, 0.7, 700), 0)),
            air=lambda: lay((run("366100", 64, 40, 9, 1, 3200), 0), (run("166014", 7, 30, 4, 1.1, 2200, 2.0), -4)),
            coolant=lambda: lay((run("553257", 2, 20, 1, 0.8, 3000), 0), (run("876699", 79, 10, 5, 0.9, 900, 2.0), -3), (tidy(run("189314", 0, 17, 6, 0.6, 600, 1.7), 1.7), -13)),
            suit=lambda: lay((run("262592", 28, 30, 11, 1.2, 2200), 0), (run("366100", 64, 40, 12, 1.2, 3000), -4), (run("815100", 128, 30, 3, 1, 300, 2.0), -8)))
BEDS |= MACHINES | ROOMS_ | {"jet-burst": jet_burst, "drive-sm": drive("sm"), "drive-md": drive("md"), "drive-lg": drive("lg")}


# ---- assembly ----------------------------------------------------------------------
SPACE = {k: "corridor" for k in "door-open door-close clamps seat harness breaker lights console lift-stop airlock repressurize damage pipes creak misfire step grating magboot land item pickup equip hurt death power-up power-down shield-up shield-down".split()}
SPACE |= {k: "hold" for k in "hatch ramp machine-start stopping starved blocked fault batch-done gate merge corner ramp-roller jam power-loss feed hull-hit ignite shutdown".split()}
SPACE |= {k: "corridor" for k in ALARMS}
NEAR = {"step": -5, "grating": -5, "magboot": -5, "land": -5, "item": -6, "pickup": -8, "equip": -8, "hurt": -8}


def clip(name, target, sprite):
    if name in BEDS:
        y = bed(carry(BEDS[name](), -3.5), target)[:, 0]
        n = int(LOOP * SR)
        y = y[:n]
        g = int(GUARD * SR)
        return {name: np.concatenate([y[-g:], y, y[:g]])}
    f, takes, d = EVENTS[name]
    out = []
    for k in range(takes):
        r = rng(name, k)
        m = Mix(d + 0.05)
        f(m, k, r)
        # Interface and space sounds stay dry; everything aboard gets the shared room at the house level.
        x = flat(m, SPACE.get(name), NEAR.get(name, 0.0)).mean(1)[: int(d * SR)]
        x = fade(x, 0, min(0.35, d * 0.35))
        out.append(finish(carry(x), target + r.uniform(-0.6, 0.6) * (takes > 1), mono=True, ceil=0.86, fo=0.03))
    return {name: sprite(out)}
