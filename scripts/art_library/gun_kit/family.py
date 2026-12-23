"""Every gun of the kit by its component: eight kinds, SM to LG (#761)."""

import guns
import heavy
import light

GUNS = {**light.table(), **heavy.table()}


def build(name):
    return guns.build(name, GUNS[name])
