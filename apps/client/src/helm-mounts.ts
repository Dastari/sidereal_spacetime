import { prefabMountArcs } from "@sidereal/content/ship-prefab";
import { mountArc, mountTileAccepts } from "@sidereal/content/ship-mount-tiles";
import {
  fireControlArc,
  mountOrigin,
  weaponCycle,
} from "@sidereal/sim/ship-defense";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import type { prefabShipOf } from "./prefab-objects";

export type Battery = "guns" | "missiles";
type Socket = {
  mountId: string;
  frameKind: string;
  socketedItemId: string;
  componentDefinitionId: string;
};
type Binding = ReturnType<typeof prefabShipOf>;

// Compute geometry only when the design changes. Socket updates select an
// installed weapon without replacing the tile's authored yaw pivot.
export function helmLayout(binding: Binding) {
  if (!binding) return;
  const { doc, catalog } = binding;
  const objects = prefabShipObjects(doc, catalog);
  const weapons = shipComponentCatalogFor(catalog.revision).components;
  const mounts = prefabMountArcs(doc, catalog).flatMap((arc) => {
    const obj = objects.find(
      (o) => o.attach === "top" && o.sourceId === arc.mount,
    );
    const tile = doc.mountTiles?.find((t) => t.id === arc.tile);
    if (!obj || !tile) return [];
    const [x, y] = mountOrigin(doc, arc);
    return [
      {
        arc,
        x,
        y,
        height: obj.min[2] + (obj.max[2] - obj.min[2]) * 0.62,
        tile,
      },
    ];
  });
  return (slots: readonly Socket[] = []) =>
    mounts.flatMap(({ arc, x, y, height, tile }) => {
      const slot = slots.find((s) => s.mountId === arc.mount);
      if (slot && !slot.frameKind.startsWith(`roof.${tile.kind}.`)) return [];
      const component = slot
        ? slot.socketedItemId && slot.componentDefinitionId
        : arc.component;
      const item = weapons.find((w) => w.id === component);
      if (!item?.weapon) return [];
      const spec = catalog.get(item.id);
      if (
        !spec?.attach.includes("top") ||
        !mountTileAccepts(tile.kind, tile.size, arc.linked, item.sizeClass)
      )
        return [];
      const group: Battery =
        item.weapon.class === "missile" ? "missiles" : "guns";
      return [
        {
          ...arc,
          ...fireControlArc(
            doc.id,
            arc.mount,
            mountArc(tile.kind, tile.size, tile.facing, spec),
            item.id,
          ),
          damageType: item.weapon.damageType,
          rpm: item.weapon.shotsPerMinute,
          rounds: weaponCycle(item).roundsPerShot,
          component: item.id,
          category: spec.category,
          rangeM: spec.rangeM ?? 0,
          x,
          y,
          height,
          group,
          cadenceMs:
            weaponCycle(item).cooldownMs +
            (item.kind === "point-defense" ? 5 : 50),
        },
      ];
    });
}
export type HelmMount = ReturnType<
  NonNullable<ReturnType<typeof helmLayout>>
>[number];

export function helmMountIds(binding: Binding) {
  return helmLayout(binding)?.().map((m) => m.mount) ?? [];
}

export function batteries(
  mounts: readonly HelmMount[],
  selected: Battery,
  disabled: readonly { objectId: string; hp: number }[],
  blocked?: string,
) {
  const bank = (key: Battery) => {
    const fitted = mounts.filter((m) => m.group === key);
    const enabled = fitted.filter(
      (m) =>
        !disabled.some((o) => o.hp <= 0 && o.objectId === "mount:" + m.mount),
    );
    return {
      count: fitted.length,
      blocked: !fitted.length
        ? "Not fitted"
        : !enabled.length
          ? "Destroyed"
          : blocked,
      enabled,
    };
  };
  const guns = bank("guns"),
    missiles = bank("missiles");
  if (selected === "guns" && !guns.count && missiles.count)
    selected = "missiles";
  else if (selected === "missiles" && !missiles.count) selected = "guns";
  return { guns, missiles, selected };
}

// Momentary command. All timers are local rate limits. Damage, ammo, arcs,
// power, seat access and actual fire rate are checked again by the server.
export function helmTrigger() {
  const due = new Map<string, number>();
  const busy = new Set<string>();
  let mouse = false,
    key = false,
    scope = "";
  return {
    hold(source: "mouse" | "key", held: boolean) {
      if (source === "mouse") mouse = held;
      else key = held;
    },
    cancel() {
      mouse = key = false;
    },
    get held() {
      return mouse || key;
    },
    offer(
      id: string,
      now: number,
      mounts: readonly HelmMount[],
      aim: (mountId: string) => number | "turning" | undefined,
      fire: (m: HelmMount, heading: number) => Promise<unknown>,
      fail: (reason: unknown) => void,
    ) {
      if (!mouse && !key) return;
      if (scope !== id) {
        due.clear();
        scope = id;
      }
      let inside = false;
      for (const m of mounts) {
        const heading = aim(m.mount);
        if (heading === undefined) continue;
        inside = true;
        const token = id + ":" + m.mount;
        if (
          heading === "turning" ||
          busy.has(token) ||
          now < (due.get(token) ?? 0)
        )
          continue;
        due.set(token, now + m.cadenceMs);
        busy.add(token);
        void fire(m, heading)
          .catch((err) => {
            if (scope !== id) return;
            if (
              /cooling down|travers|laser charging|weapon overheated/i.test(
                String(err),
              )
            ) {
              due.set(token, now + Math.min(400, m.cadenceMs));
              return;
            }
            mouse = key = false;
            fail(err);
          })
          .finally(() => busy.delete(token));
      }
      return inside;
    },
  };
}
