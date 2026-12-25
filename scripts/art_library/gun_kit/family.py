"""Every gun of the kit by its component: eight kinds for roofs (#761), the autocannon up to XL (#1047), and two for the side of a hull."""

import capital
import guns
import heavy
import light
import sides

ROOF = {**light.table(), **heavy.table(), **capital.table()}
SIDE = sides.table()
GUNS = {**ROOF, **SIDE}


def build(name):
    return sides.build(name) if name in SIDE else guns.build(name, ROOF[name])
