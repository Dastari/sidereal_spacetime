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
import { helmCharges, type ChargeAim, type ChargeCommand } from "./helm-charge";
import { planTurn, type FireGroup } from "./fire-turn";
import type { prefabShipOf } from "./prefab-objects";
import { isDamageUpdate, isStalePower, SEAT_RETRY_MS } from "./pilot-power";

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

// Rotary commands may overlap a slow acknowledgement and arrive slightly early.
const ROTARY_IN_FLIGHT = 3;
const ROTARY_EARLY_MS = 25;
const RETRY_MS = 50;

// Momentary command. All timers are local rate limits. Damage, ammo, arcs,
// power, seat access and actual fire rate are checked again by the server.
export type FireSource = "mouse" | "key" | "button" | "gamepad";
export function helmTrigger() {
  const charges = helmCharges();
  const due = new Map<string, number>();
  const busy = new Map<string, number>();
  const held = new Set<string>();
  const rotations = new Map<
    number,
    { mode: FireGroup["mode"]; cursor: number; pending: number; nextAt: number }
  >();
  let scope = "",
    generation = 0;
  return {
    hold(source: FireSource, down: boolean) {
      // A fresh press may take a new turn immediately, subject to mount cooldowns.
      if (down && !held.size)
        for (const turn of rotations.values()) turn.nextAt = 0;
      if (down) held.add(source);
      else if (held.delete(source) && !held.size) charges.finish();
    },
    release(source: FireSource, aim: ChargeAim) {
      if (held.delete(source) && !held.size) charges.finish(aim);
    },
    cancel() {
      charges.finish();
      held.clear();
    },
    reset() {
      generation++;
      charges.finish();
      held.clear();
      due.clear();
      busy.clear();
      rotations.clear();
      scope = "";
    },
    cursor(group: number, mode: FireGroup["mode"]) {
      const turn = rotations.get(group);
      return turn?.mode === mode ? turn.cursor : 0;
    },
    get held() {
      return held.size > 0;
    },
    offer(
      id: string,
      now: number,
      mounts: readonly HelmMount[],
      aim: (mountId: string) => number | "turning" | undefined,
      fire: (m: HelmMount, heading: number) => Promise<unknown>,
      fail: (reason: unknown) => void,
      charge?: ChargeCommand,
      group?: FireGroup,
    ) {
      if (!held.size) return;
      if (scope !== id) {
        if (scope) {
          this.reset();
          return;
        }
        due.clear();
        rotations.clear();
        scope = id;
      }
      charges.tick(now, mounts);
      const rotating = group && group.mode !== "Together";
      let turn = group && rotations.get(group.number);
      if (group && turn?.mode !== group.mode) {
        turn = { mode: group.mode, cursor: 0, pending: 0, nextAt: 0 };
        rotations.set(group.number, turn);
      }

      const headings = new Map<HelmMount, number>();
      let inside = false;
      for (const m of mounts) {
        // A rotating group admits one charging turn per press. Ordinary
        // weapons can continue their cadenced turns alongside that hold.
        if (
          m.chargeMs &&
          (!charge || charges.has(m.mount) || (rotating && charges.holding))
        )
          continue;
        const heading = aim(m.mount);
        if (heading === undefined) continue;
        inside = true;
        const token = id + ":" + m.mount;
        if (
          heading === "turning" ||
          (busy.get(token) ?? 0) >= (m.rotary ? ROTARY_IN_FLIGHT : 1) ||
          now < (due.get(token) ?? 0) - (m.rotary ? ROTARY_EARLY_MS : 0)
        )
          continue;
        headings.set(m, heading);
      }
      if (rotating && turn && (turn.pending || now < turn.nextAt))
        return inside;
      const plan =
        group &&
        planTurn(
          {
            ...group,
            budget: (m) => (headings.has(m) ? group.budget(m) : undefined),
          },
          turn?.cursor ?? 0,
        );
      const shots = plan?.shots ?? [...headings.keys()];
      if (rotating && turn) turn.pending = shots.length;
      for (const m of shots) {
        const token = id + ":" + m.mount;
        const heading = headings.get(m)!;
        // Run rotary bursts from the last deadline. Timer drift cannot open
        // a gap, and a real pause starts a new schedule.
        const from = m.rotary
          ? Math.max(now - ROTARY_EARLY_MS, due.get(token) ?? now)
          : now;
        if (!m.chargeMs) due.set(token, from + m.cadenceMs);
        busy.set(token, (busy.get(token) ?? 0) + 1);
        const gen = generation;
        const command = m.chargeMs
          ? group?.waking
            ? charge!(m.mount, "begin", heading)
            : charges.begin(m.mount, heading, now, charge!, fail)
          : fire(m, heading);
        void command
          .then(() => {
            if (gen !== generation || scope !== id) return;
            // Consume a turn on accepted fire only. The next held turn is
            // spaced by weapon cadence, independent of render and input ticks.
            if (rotating && turn && plan && !group.waking) {
              turn.cursor = plan.next;
              turn.nextAt =
                now +
                Math.min(...plan.shots.map((s) => s.cadenceMs)) / plan.turns;
            }
          })
          .catch((err) => {
            if (gen !== generation || scope !== id) return;
            // Power and damage can be recomputed between shots. Let the
            // next held input check the pilot and aim again, never replay a shot.
            if (isStalePower(err) || isDamageUpdate(err)) {
              due.set(token, now + SEAT_RETRY_MS);
              return;
            }
            if (
              /rail charging/i.test(String(err)) ||
              ((m.chargeMs || m.rotary) && /cooling down/i.test(String(err)))
            ) {
              due.set(token, now + (m.rotary ? RETRY_MS : RETRY_MS * 3));
              return;
            }
            if (
              /cooling down|travers|laser charging|plasma charging|weapon overheated|mount unavailable|not enough capacitor energy|no capacitor connected|not enough power to charge|launcher empty|rounds left|reloading|magazine unavailable|live missile lock required/i.test(
                String(err),
              )
            ) {
              due.set(token, now + Math.min(400, m.cadenceMs));
              return;
            }
            charges.finish();
            held.clear();
            fail(err);
          })
          .finally(() => {
            if (rotating && turn) turn.pending--;
            if (gen === generation)
              busy.set(token, Math.max(0, (busy.get(token) ?? 1) - 1));
          });
      }
      return inside;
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
