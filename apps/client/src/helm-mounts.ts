import {
  prefabMountArcs,
  sideGunArc,
  volumeGeometry,
  type PrefabMountArc,
} from "@sidereal/content/ship-prefab";
import { mountArc, mountTileAccepts } from "@sidereal/content/ship-mount-tiles";
import {
  fireControlArc,
  mountOrigin,
  weaponCycle,
} from "@sidereal/sim/ship-defense";
import { prefabShipObjects } from "@sidereal/sim/prefab-deck-objects";
import { shipComponentCatalogFor } from "@sidereal/sim/prefab-ship-systems";
import { isDamageUpdate, isStalePower } from "./pilot-power";
import type { GroupMode } from "@sidereal/canvas-ui";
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
  const geoms = doc.volumes.map(volumeGeometry);
  const gun = (arc: PrefabMountArc, x: number, y: number, height: number) => {
    const item = weapons.find((w) => w.id === arc.component);
    if (!item?.weapon) return [];
    const { cooldownMs, chargeMs, roundsPerShot } = weaponCycle(item);
    // Rotary bursts chain without a gap. The server bounds their rate.
    const rotary = item.kind === "point-defense";
    const group: Battery =
      item.weapon.class === "missile" ? "missiles" : "guns";
    return [
      {
        ...arc,
        damageType: item.weapon.damageType,
        rpm: item.weapon.shotsPerMinute,
        rounds: roundsPerShot,
        x,
        y,
        height,
        group,
        chargeMs,
        rotary,
        cadenceMs: cooldownMs + (rotary ? 0 : 50),
      },
    ];
  };
  return (slots: readonly Socket[] = []) => {
    const fitted = (mount: string, component: string) => {
      const slot = slots.find((s) => s.mountId === mount);
      return slot
        ? slot.socketedItemId && slot.componentDefinitionId
        : component;
    };
    const roof = mounts.flatMap(({ arc, x, y, height, tile }) => {
      const slot = slots.find((s) => s.mountId === arc.mount);
      if (slot && !slot.frameKind.startsWith(`roof.${tile.kind}.`)) return [];
      const component = fitted(arc.mount, arc.component);
      const item = weapons.find((w) => w.id === component);
      if (!item?.weapon) return [];
      const spec = catalog.get(item.id);
      if (
        !spec?.attach.includes("top") ||
        !mountTileAccepts(tile.kind, tile.size, arc.linked, item.sizeClass)
      )
        return [];
      return gun(
        {
          ...arc,
          ...fireControlArc(
            doc.id,
            arc.mount,
            mountArc(tile.kind, tile.size, tile.facing, spec),
            item.id,
          ),
          component: item.id,
          category: spec.category,
          rangeM: spec.rangeM ?? 0,
        },
        x,
        y,
        height,
      );
    });
    const sides = doc.mounts.flatMap((m) => {
      const spec = catalog.get(fitted(m.id, m.component));
      const arc = sideGunArc(doc, m, spec, geoms);
      return arc ? gun(arc, ...mountOrigin(doc, arc), arc.heightM ?? 0) : [];
    });
    return [...roof, ...sides];
  };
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
  switchedOff: ReadonlySet<string> = new Set(),
) {
  const bank = (key: Battery) => {
    const fitted = mounts.filter((m) => m.group === key);
    const enabled = fitted.filter(
      (m) =>
        !switchedOff.has(m.mount) &&
        !disabled.some((o) => o.hp <= 0 && o.objectId === "mount:" + m.mount),
    );
    return {
      count: fitted.length,
      blocked: !fitted.length
        ? "Not fitted"
        : !enabled.length
          ? fitted.some((m) => switchedOff.has(m.mount))
            ? "Switched off"
            : "Destroyed"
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

export type FireSource = "mouse" | "key" | "button" | "gamepad";
type Edge = "begin" | "hold" | "release" | "cancel";
type Send = (action: Edge) => Promise<unknown>;
export type GroupIntent = {
  shipId: string;
  group: number;
  mode: string;
  membersJson: string;
  variant: string;
  payload: string;
  targetShipId: string;
  action: Edge;
  operationId: string;
};

/** All assigned mounts travel together, even when switched off or still slewing.
 * The server chooses the firing bank and revalidates aim, power and authority. */
export function groupIntent(
  group: number,
  mode: GroupMode,
  members: readonly HelmMount[],
  aim: (m: HelmMount) => {
    heading: number | "turning" | undefined;
    distance?: number;
  },
) {
  return {
    group,
    mode: mode === "Round robin" ? "round_robin" : mode.toLowerCase(),
    membersJson: JSON.stringify(
      members.map((m) => {
        const { heading, distance } = aim(m);
        const aimValid =
          typeof heading === "number" && Number.isFinite(heading);
        return {
          mountId: m.mount,
          localHeading: aimValid ? heading : 0,
          aimM: distance,
          aimValid,
        };
      }),
    ),
  };
}

/** A held trigger is a short lease on one ship and group. Only its final
 * deliberate up edge can discharge. Heartbeats update aim, never rotation. */
export function helmTrigger() {
  const held = new Set<FireSource>();
  let active:
    { scope: string; send: Send; due: number; retry: boolean } | undefined;
  function cancel() {
    const old = active;
    active = undefined;
    held.clear();
    if (old) void old.send("cancel").catch(() => {}); // Lease expires on transport loss.
  }
  return {
    get held() {
      return held.size > 0;
    },
    hold(source: FireSource, down: boolean) {
      if (down) held.add(source);
      else if (held.delete(source) && !held.size) cancel();
    },
    cancel,
    reset: cancel,
    update(
      scope: string,
      now: number,
      send: Send,
      fail: (err: unknown) => void,
      release?: FireSource,
    ) {
      if (!held.size) return;
      if (!scope || (active && active.scope !== scope)) return cancel();
      if (release) {
        if (!held.delete(release) || held.size || !active) return;
        active = undefined;
        void send("release").catch(fail);
        return;
      }
      if (active && now < active.due) return;
      const action = active && !active.retry ? "hold" : "begin";
      const lease = (active ??= { scope, send, due: now, retry: false });
      lease.retry = false;
      lease.due = now + 50;
      void send(action).catch((err) => {
        if (active !== lease) return;
        if (
          isStalePower(err) ||
          isDamageUpdate(err) ||
          /outside firing arc|cooling down|travers|overheated|mount unavailable|not enough|empty|rounds left|reloading|no eligible|no ready|lock required/i.test(
            String(err),
          )
        ) {
          // A refused begin committed no turn. Holds alone cannot start a charge.
          if (action === "begin") lease.retry = true;
          return;
        }
        cancel();
        fail(err);
      });
    },
  };
}

type Rows<T> = { iter(): Iterable<T> };
type Shot = { key: string; sequence: bigint };
type Barrel = Shot & { component: string; barrelMask: number };
/** The last shot of each gun in sight. Those of the own ship come live, and the others with the next
 * world step, which also repeats the own ones: the newer row of the two counts. */
export function mountShots<S extends Shot>(db: {
  visibleShipMountTraces: Rows<S>;
  visibleShipBarrels: {
    key: { find(key: string): Barrel | null | undefined };
  };
  ownShipShots: Rows<S & Barrel>;
}): (S & { componentId?: string; barrelMask?: number })[] {
  const shots = new Map<
    string,
    S & { componentId?: string; barrelMask?: number }
  >();
  const add = (event: S, barrel: Omit<Barrel, "key"> | null | undefined) =>
    shots.set(
      event.key,
      barrel?.component && barrel.sequence === event.sequence
        ? {
            ...event,
            componentId: barrel.component,
            barrelMask: barrel.barrelMask,
          }
        : event,
    );
  for (const event of db.visibleShipMountTraces.iter())
    add(event, db.visibleShipBarrels.key.find(event.key));
  for (const event of db.ownShipShots.iter())
    if (event.sequence >= (shots.get(event.key)?.sequence ?? 0n))
      add(event, event);
  return [...shots.values()];
}
