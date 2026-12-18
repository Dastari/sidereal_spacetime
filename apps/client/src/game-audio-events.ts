import type { SceneState } from "@sidereal/render";
import type { SoundCue } from "@sidereal/render/game-sound";
import { gameAudio } from "./game-audio";
export function firearm(id = ""): SoundCue {
  if (/laser|beam/.test(id)) return "laser";
  if (/stun/.test(id)) return "stun";
  if (/plasma/.test(id)) return "plasma";
  if (/rail|long-rifle|sniper/.test(id)) return "sniper";
  if (/baton|blade|knife|melee/.test(id)) return "melee";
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
  locked?: boolean;
  health?: number;
  contacts?: number;
  error?: string;
  mass?: number;
  powered?: boolean;
};
export function createWorldSound(audio = gameAudio) {
  const { play } = audio;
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
        thrust = Math.max(thrust, a.throttle);
    audio.update({
      scene: eva ? "eva" : s.seated ? "helm" : "deck",
      thrust,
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
      const level = self
        ? 1
        : 0.7 /
          (1 + Math.hypot(a.originX - s.localX, a.originY - s.localY) / 8);
      const pan = self ? 0 : (a.originX - s.localX) / 9;
      const seed = baseline || !prev?.interior;
      if (fresh("shot:" + a.characterId, a.shotSequence, seed)) {
        play(firearm(a.crewItemId ?? s.combat?.itemId), level, pan);
        if (a.points.some((p) => p[2])) play("impact", level * 0.5, pan);
      }
      if (
        a.detonated &&
        fresh("detonate:" + a.characterId, a.shotSequence, seed)
      )
        play("explosion", level, pan);
      if (fresh("reload:" + a.characterId, a.reloadSequence, seed))
        play("reload", level, pan);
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
      s.combat.shotSequence !==
        (prev.combat?.shotSequence ?? s.combat.shotSequence) &&
      !s.combatActions?.some((a) => a.characterId === s.selfCharacterId) &&
      fresh("shot:" + s.selfCharacterId, s.combat.shotSequence, false)
    )
      play(firearm(s.combat.itemId));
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
