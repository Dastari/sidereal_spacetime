"""Sounds of a jump through hyperspace and of the gate (#248): transformers, turbines, thunder, wind in a tunnel.

The recorded rise ends at the light. The ring adds the first 1.6 seconds of the pull.
"""
import ship
from ship import *


def swell(i, t, d, sp, top):
    """A thunder tail heard backwards: it draws in and ends on the strike."""
    return fade(lp(speed(hit(i, t, d), sp), top)[::-1], 0.4, 0.01)


CHARGES = {"gate-charge": 5.5, "gate-charge-ring": 7.1}


def gate_charge(m, d):
    for n in range(2):
        m.add(relay(n, 0.55), 0.16 * n, -10)
        m.add(bang(n, 0.6, 0.7), 0.16 * n + 0.01, -9)
    m.add(rise(lp(tidy(norm(vari(cut("453445", 4, 6), np.geomspace(0.45, 1.0, int(d * SR)))), 1.4), 1500), -15, 0), 0, -2)
    m.add(rise(spool("704945", 19, 52, d, 0.4, 0.8, 2600), -20, 0), 0, 0)
    m.add(rise(openlp(norm(cut("815100", 60, d)), np.linspace(0.05, 0.6, int(d * SR))), -20, 0), 0, -3)
    x = swell("574412", 3.05, 1.7, 0.7, 1800)
    m.add(norm(x), d - len(x) / SR, -2)


def charge_recording(d):
    # No sprite padding or long room fade here. The next frame is the entry.
    m = Mix(d)
    gate_charge(m, d)
    return finish(carry(m.d.mean(1)), -21, mono=True, fo=.008)


def jump_enter(m, k, r):  # the strike as the light closes over the ship, and the pull of air after it
    m.add(decay(speed(hit("574412", 3.05, 3.0), 0.7), 2.4), 0, 0)
    m.add(decay(lp(speed(hit("840628", 1.0, 3.0, win=1.0), 0.6), 2400), 2.6), 0.03, -4)
    m.add(low("cannon-low", 0, 2.0, 0.5, 150, 1.8), 0, 3)
    m.add(decay(tidy(event("tank", 0, 1.6, 0.6)), 1.4), 0, -3)
    n = int(2.4 * SR)
    m.add(fade(openlp(norm(vari(cut("704945", 66, 4), np.geomspace(1.1, 0.5, n))), np.linspace(0.75, 0.1, n)), 0.02, 1.4), 0.02, -7)


def jump_exit(m, k, r):  # out of the tunnel: a soft heavy blow, the wind falls away, the turbine runs down
    m.add(decay(lp(speed(hit("534023", 0.5, 3.6, win=0.5), 0.6), 1800), 2.6), 0, 0)
    m.add(low("tank-low", 0, 1.8, 0.55, 170, 1.4), 0, 1)
    n = int(2.6 * SR)
    m.add(rise(openlp(norm(cut("815100", 90, 2.6)), np.linspace(0.8, 0.0, n)), 0, -22, 1.2), 0, -4)
    m.add(rise(tidy(tidy(spool("704945", 58, 19, 2.8, 0.7, 0.35, 1400), 1.5), 1.5), 0, -22, 1.2), 0, -7)


def rolls():
    """Far thunder that rolls past now and then, never on a beat."""
    y = np.zeros(N)
    for t, i, at, sp in ((0.8, "574412", 4.2, 0.45), (6.1, "534023", 2.0, 0.5), (11.3, "840628", 3.0, 0.45)):
        x = lp(norm(speed(cut(i, at, 2.2, 0.5, 1.2), sp)), 500)
        a = int(t * SR)
        y[a : a + len(x)] += x[: N - a]
    return nrms(y, -20)


ship.EVENTS.update({name: (lambda m, k, r, d=d: gate_charge(m, d), 1, d) for name, d in CHARGES.items()})
ship.EVENTS.update({"jump-enter": (jump_enter, 1, 3.6), "jump-exit": (jump_exit, 1, 3.6)})
ship.BEDS.update({
    "gate-hum": lambda: lay((run("453445", 2, 24, 71, 0.6, 520, 1.3), 0), (run("166014", 40, 80, 72, 0.45, 500), -2), (run("144559", 30, 90, 73, 0.5, 420, 1.3), -12), (run("815100", 20, 60, 74, 0.6, 700), -4)),
    "jump-travel": lambda: lay((run("704945", 62, 24, 74, 0.5, 1500, 1.7), 0), (run("815100", 60, 90, 75, 0.7, 2200), -1), (run("166014", 40, 80, 76, 0.5, 900), -5), (rolls(), -2)),
})
clip, BEDS, EVENTS = ship.clip, ship.BEDS, ship.EVENTS
