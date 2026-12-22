import { weaponRulesId } from "@sidereal/content/military-guns";
import type { SceneState } from "@sidereal/render";
import {
  isPersonalWeapon,
  type DriveSound,
  type SoundCue,
} from "@sidereal/render/game-sound";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { gameAudio } from "./game-audio";
export function firearm(definition = ""): SoundCue {
  const id = weaponRulesId(definition);
  if (isPersonalWeapon(id)) return id;
  if (/laser|beam/.test(id)) return "beam-rifle";
  if (/stun/.test(id)) return "stun-gun";
  if (/plasma/.test(id)) return "plasma";
  if (/rail/.test(id)) return "rail-rifle";
  if (/long-rifle|sniper/.test(id)) return "long-rifle";
  if (/baton|blade|knife|melee/.test(id)) return "baton";
  if (/grenade/.test(id)) return "grenade";
  if (/shotgun|scatter/.test(id)) return "shotgun";
  if (/pistol|handgun/.test(id)) return "pistol";
  return "rifle";
}
function battery(id: string): SoundCue {
  if (/missile|torpedo/.test(id)) return "missile";
  if (/laser|beam/.test(id)) return "ship-laser";
  if (/plasma/.test(id)) return "plasma";
  if (/rail/.test(id)) return "railgun";
  return /point-defense|flak|pdc|gatling|autocannon\.(sm|xs|md)/.test(id)
    ? "pdc"
    : "cannon";
}
type Feedback = {
  cruise: boolean;
  weaponDefinitionId?: string;
  locked?: boolean;
  health?: number;
  contacts?: number;
  error?: string;
  mass?: number;
  powered?: boolean;
  engineMounts?: readonly { id: string; component: string }[];
  engineCatalog?: string;
  engineSlots?: readonly { mountId: string; componentDefinitionId: string }[];
};

function mainDrives(s: SceneState, meta: Feedback): DriveSound[] | undefined {
  if (
    !s.mountShipId ||
    !meta.engineMounts ||
    !s.flightActuators?.length ||
    s.eva ||
    meta.powered === false ||
    !Number.isFinite(s.heading)
  )
    return;
  const prefix = s.mountShipId + ":";
  const c = Math.cos(s.heading),
    sin = Math.sin(s.heading);
  const drives: DriveSound[] = [];
  for (const a of s.flightActuators) {
    if (
      !a.placedObjectId?.startsWith(prefix) ||
      !(a.throttle > 0) ||
      !Number.isFinite(a.throttle) ||
      !Number.isFinite(a.nozzleX) ||
      !Number.isFinite(a.nozzleY)
    )
      continue;
    const mount = prefabSourceMountId(a.placedObjectId.slice(prefix.length));
    if (!mount) continue;
    const id =
      meta.engineSlots?.find((m) => m.mountId === mount)
        ?.componentDefinitionId ??
      meta.engineMounts.find((m) => m.id === mount)?.component;
    if (!id) continue;
    const part = prefabComponentDefinition(id, meta.engineCatalog);
    if (
      part?.propulsion?.role !== "main" ||
      (part.sizeClass !== "MD" && part.sizeClass !== "LG")
    )
      continue;
    drives.push({
      size: part.sizeClass,
      throttle: Math.min(1, a.throttle),
      x: c * a.nozzleX - sin * a.nozzleY,
      z: -sin * a.nozzleX - c * a.nozzleY,
    });
  }
  return drives;
}

export function createWorldSound(audio = gameAudio) {
  const { play } = audio;
  // The listener is the player. Express deck XY relative to screen-right,
  // including both the ship heading and the player's current camera orbit.
  function deckSound(
    s: SceneState,
    cue: SoundCue,
    x: number,
    y: number,
    level: number,
    delay = 0,
  ) {
    const dx = x - s.localX,
      dy = y - s.localY;
    const distance = Math.hypot(dx, dy);
    const angle = audio.cameraAlpha() + s.heading;
    const pan =
      (dx * Math.sin(angle) + dy * Math.cos(angle)) / Math.hypot(3, distance);
    play(cue, level / (1 + distance / 9), pan, delay);
  }
  let previous: SceneState | undefined,
    last: Feedback | undefined,
    stride = 0;
  // Sequence history survives view churn. Bound memory in long fleet sessions.
  const doors = new Map<string, number>();
  const recent = new Map<string, bigint>();
  function fresh(key: string, value: bigint, baseline: boolean) {
    const old = recent.get(key) ?? 0n;
    if (value <= old) return false;
    recent.delete(key);
    recent.set(key, value);
    if (recent.size > 512) recent.delete(recent.keys().next().value!);
    return !baseline;
  }
  return function update(s: SceneState, meta: Feedback) {
    const prev = previous,
      before = last;
    previous = s;
    last = meta;
    if (!s.selfCharacterId) {
      previous = last = undefined;
      recent.clear();
      doors.clear();
      audio.update();
      return;
    }
    const eva = s.eva;
    let thrust = 0;
    if (eva) thrust = Math.min(1, Math.hypot(eva.forward, eva.strafe));
    else
      for (const a of s.flightActuators ?? [])
        if (Number.isFinite(a.throttle))
          thrust = Math.max(thrust, Math.min(1, a.throttle));
    audio.update({
      scene: eva ? "eva" : s.seated ? "helm" : "deck",
      thrust,
      drives: mainDrives(s, meta),
      speed: Math.hypot(s.vx ?? 0, s.vy ?? 0),
      powered: meta.powered ?? true,
      cruise: meta.cruise,
    });
    const baseline =
      !prev ||
      !before ||
      s.selfCharacterId !== prev.selfCharacterId ||
      s.mountShipId !== prev.mountShipId;
    if (baseline) {
      recent.clear();
      stride = 0;
    }
    const now = Date.now();
    const timely = (at: bigint) => Math.abs(Number(at) / 1000 - now) < 1500;
    for (const e of s.mountEvents ?? []) {
      if (
        fresh("gun:" + e.key, e.activatedMicros, baseline) &&
        timely(e.activatedMicros)
      ) {
        const cue = battery(e.componentId ?? e.mountId);
        // The render clock follows each muzzle release, including hidden roof guns.
        if (s.mountAudio && (cue === "pdc" || cue === "cannon")) continue;
        play(cue, e.shipId === s.mountShipId ? 1 : 0.3);
      }
    }
    for (const e of s.mountCharges ?? []) {
      if (
        fresh("charge:" + e.key, e.startedMicros, baseline) &&
        timely(e.startedMicros)
      )
        play(
          e.component.endsWith(".lg") ? "rail-charge-heavy" : "rail-charge",
          e.shipId === s.mountShipId ? 1 : 0.3,
        );
    }
    for (const e of s.shieldImpacts ?? []) {
      if (
        fresh("shield:" + e.key, e.activatedMicros, baseline) &&
        timely(e.activatedMicros)
      )
        play("shield", e.shipId === s.mountShipId ? 1 : 0.32, e.localX / 14);
    }
    for (const e of s.ordnanceImpacts ?? []) {
      if (
        fresh("blast:" + e.id, e.impactMicros, baseline) &&
        timely(e.impactMicros)
      )
        play(
          "explosion",
          1 / (1 + Math.hypot(e.x - s.x, e.y - s.y) / 85),
          (e.x - s.x) / 90,
        );
    }
    for (const a of s.combatActions ?? []) {
      const self = a.characterId === s.selfCharacterId;
      const seed = baseline || !prev?.interior;
      // Shot counters belong to the item and can reset on swap. The view
      // zeroes the sequence for shots fired outside this deck.
      const shot = a.shotSequence ? (a.shotMicros ?? a.shotSequence) : 0n;
      if (fresh("shot:" + a.characterId, shot, seed)) {
        const cue = firearm(
          a.definitionId ||
            (self && meta.weaponDefinitionId) ||
            a.crewItemId ||
            undefined,
        );
        if (self) play(cue);
        else deckSound(s, cue, a.originX, a.originY, 0.83);
        // One spatial impact per accepted volley, even for a shotgun.
        const hit = a.points.find((p) => p[2] === 1);
        if (hit && a.mode !== "thrown") {
          const arc =
            cue === "baton" || cue === "stun-gun" || cue === "beam-rifle";
          const range = Math.hypot(hit[0] - a.originX, hit[1] - a.originY);
          deckSound(
            s,
            arc ? "arc-impact" : "impact",
            hit[0],
            hit[1],
            0.72,
            cue === "baton" ? 0.055 : 0.012 + range / 420,
          );
        }
      }
      if (a.detonated && fresh("detonate:" + a.characterId, shot, seed))
        deckSound(s, "charge-blast", a.landX, a.landY, 1);
      if (fresh("reload:" + a.characterId, a.reloadSequence, seed))
        if (self) play("reload");
        else deckSound(s, "reload", a.originX, a.originY, 0.7);
    }
    if (s.constructionDoors !== prev?.constructionDoors || baseline) {
      if (baseline) doors.clear();
      for (const d of s.constructionDoors ?? []) {
        const old = doors.get(d.openingId);
        if (old === 0 && d.fraction > 0) play("door-open");
        if (old === 1 && d.fraction < 1) play("door-close");
      }
      doors.clear();
      for (const d of s.constructionDoors ?? [])
        doors.set(d.openingId, d.fraction);
    }
    if (baseline || !prev || !before) return;
    if ((s.eva?.cycling && !prev.eva?.cycling) || !!eva !== !!prev.eva)
      play("airlock");
    if (eva?.phase === "maglocked" && prev.eva?.phase === "free") play("land");
    if (!!s.seated !== !!prev.seated) play("seat");
    if (
      meta.powered !== undefined &&
      before.powered !== undefined &&
      meta.powered !== before.powered
    )
      play(meta.powered ? "power-up" : "power-down");
    if (meta.cruise !== before.cruise)
      play(meta.cruise ? "cruise-on" : "cruise-off");
    if (meta.locked && !before.locked) play("lock");
    else if (
      s.seated &&
      prev.seated &&
      before.contacts === 0 &&
      (meta.contacts ?? 0) > 0
    )
      play("notify");
    if (meta.error && meta.error !== before.error)
      play(
        /empty|ammunition|reload|no compatible/i.test(meta.error)
          ? "empty"
          : "error",
      );
    if (
      s.combat?.shotSequence &&
      (!s.interior || s.combat.presentation !== "scoped") &&
      s.combat.itemId === prev.combat?.itemId &&
      s.combat.shotSequence >
        (prev.combat?.shotSequence ?? s.combat.shotSequence) &&
      !s.combatActions?.some((a) => a.characterId === s.selfCharacterId)
    )
      play(firearm(meta.weaponDefinitionId ?? s.heldItem ?? s.combat.itemId));
    if (s.shipSystems?.power?.brownout && !prev.shipSystems?.power?.brownout)
      play("warning");
    if (s.dead && !prev.dead) play("death");
    else if ((meta.health ?? Infinity) < (before.health ?? 0)) play("hurt");
    if ((meta.mass ?? 0) > (before.mass ?? Infinity)) play("pickup");
    if (
      s.heldItem &&
      s.heldItem !== prev.heldItem &&
      s.interior &&
      prev.interior
    )
      play("equip");
    if (s.shipLogic && prev.shipLogic)
      for (const [id, open] of s.shipLogic.doors) {
        if (prev.shipLogic.doors.get(id) === !open)
          play(open ? "door-open" : "door-close");
      }
    const delta = Math.hypot(s.localX - prev.localX, s.localY - prev.localY);
    if (
      !s.dead &&
      !s.seated &&
      ((s.interior && prev.interior) || eva?.walking) &&
      delta < 2
    ) {
      stride += delta;
      const length = s.sprinting ? 0.91 : 0.67;
      if (stride >= length) {
        stride %= length;
        play("step", s.sprinting ? 0.88 : 0.63);
      }
    } else stride = 0;
  };
}
