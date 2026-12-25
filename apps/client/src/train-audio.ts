/** Private accepted rows and the same projected build stages as the picture.
 * One listener, one swarm. Never infer a discovery from a row going away. */
import type { DbConnection } from "@sidereal/net";
import type { SceneState } from "@sidereal/render";
import type { SoundCue, SoundState } from "@sidereal/render/game-sound";
import type {
  BuildDroneFlight,
  BuildStageVisual,
} from "@sidereal/sim/ship-build-queue";

import { isFieldRawMaterial } from "@sidereal/content/asteroid-fields";
export function workReadings(db: DbConnection["db"], shipId?: string) {
  const beams = [...db.visibleMiningBeams.iter()].filter(
    (b) => b.shipId === shipId,
  );
  const holds = new Map(
    [...db.ownShipCargoContainers.iter()]
      .filter((c) => c.shipId === shipId)
      .map((c) => [c.id, c.revision] as const),
  );
  return {
    shipId,
    berthed: !!(shipId && db.ownStationBerth.shipId.find(shipId)),
    quests: [...db.ownQuests.iter()],
    items: [...db.ownInventoryItems.iter()],
    queue: shipId ? db.ownShipBuildQueue.shipId.find(shipId) : undefined,
    pressure: [...db.ownShipAtmosphere.iter()].filter(
      (r) => r.shipId === shipId,
    ),
    holes: [...db.ownShipVoxelDamage.iter()].filter(
      (r) => r.shipId === shipId && r.integrity <= 0,
    ).length,
    beams,
    veins: [...db.nearbyFieldRockVeins.iter()],
    chunks: new Set(
      [...db.visibleSalvageContainers.iter()]
        .filter((p) => p.kind === "ore_chunk")
        .map((p) => p.id),
    ),
    full: shipId
      ? db.ownShipMiningNotice.shipId.find(shipId)?.message === "Cargo full"
      : false,
    holds,
  };
}
type Work = ReturnType<typeof workReadings>;
type Loop = NonNullable<SoundState["loops"]>[number];
export function materialCue(id: string): SoundCue | undefined {
  if (id.includes("titanium")) return "item-titanium";
  if (/crystal|quartz|glass|silicon-wafer|shards/.test(id))
    return "item-crystal";
  if (
    isFieldRawMaterial(id) ||
    /-ore$|-ingot$|-alloy$|silica|chromium-metal|tungsten-bar|copper-cathode|water-ice/.test(
      id,
    )
  )
    return "item-mineral";
  if (/composite|ceramic|laminate|polymer|carbon-fiber|phase-mesh/.test(id))
    return "item-composite";
}
function build(s: SceneState, w: Work) {
  const q = w.queue;
  if (q?.status !== "active") return;
  const bay = s.repairBays?.find(
    (b) => b.deviceId === "build-queue:" + q.shipId,
  );
  if (!bay?.buildStageJson) return;
  try {
    const stage: BuildStageVisual = JSON.parse(bay.buildStageJson);
    const flights: BuildDroneFlight[] = JSON.parse(bay.dronesJson);
    if (stage.paused) return;
    return {
      step: q.currentStep,
      last: q.currentStep + 1 === q.totalSteps,
      flying: flights.some(
        (f) => f.phase === "outbound" || f.phase === "return",
      ),
      welding: flights.some((f) => f.phase === "welding"),
      stage: stage.stage,
    };
  } catch {
    return;
  }
}
export function createWorkSounds(
  play: (cue: SoundCue, level?: number) => void,
) {
  let leakUntil = 0;
  let last:
    | {
        w: Work;
        s: SceneState;
        aboard: boolean;
        room?: string;
        build: ReturnType<typeof build>;
      }
    | undefined;
  return function work(s: SceneState, w?: Work, room?: string) {
    const loops: Loop[] = [],
      soon: SoundCue[] = [];
    const bed = (kind: Loop["kind"], level: number) =>
      loops.push({ kind, distance: 0, pan: 0, level });
    const prev = last;
    const leaking = leakUntil;
    leakUntil = 0;
    if (!w || !s.selfCharacterId || s.dead) {
      last = undefined;
      return { loops, soon, material: false };
    }
    const aboard =
      !!w.shipId && w.shipId === s.mountShipId && !s.stationWays && !s.eva;
    const now = aboard ? build(s, w) : undefined;
    last = { s, w, room, aboard, build: now };
    if (s.stationWays) soon.push("quest-accept");
    if (s.stationWays || aboard) soon.push("hatch-refused");
    if (w.quests.length || s.stationWays) soon.push("quest-step", "quest-done");
    if (aboard) {
      if (w.beams.length) {
        bed("rock-beam", 0.48);
        soon.push("vein-break");
      }
      if (w.chunks.size) soon.push("ore-catch", "hold-full");
      if (w.berthed || now) soon.push("hologram-open", "builder-clamp");
      if (now) {
        soon.push("builder-place", "hologram-solid", "builder-finished");
        if (now.flying) bed("builder-fly", 0.34);
        if (now.welding) bed("builder-weld", 0.37);
        bed("hologram-hold", 0.23);
      }
      if (s.shipSystems) soon.push("hull-breach", "hull-patch", "part-lost");
    }
    const result = { loops, soon, material: false };
    if (!prev || prev.s.selfCharacterId !== s.selfCharacterId) return result;
    const old = prev.w;
    for (const q of w.quests) {
      const prior = old.quests.find((x) => x.questId === q.questId);
      if (q.state === "done" && prior?.state !== "active") continue;
      if (!prior) {
        play("quest-accept", 0.58);
        break;
      }
      if (/ready|done/.test(q.state) && prior.state === "active") {
        play("quest-done", 0.64);
        break;
      }
      if (
        q.steps.some(
          (step, i) =>
            (step.done && !prior.steps[i]?.done) ||
            step.have > (prior.steps[i]?.have ?? 0),
        )
      ) {
        play("quest-step", 0.47);
        break;
      }
    }
    const items = new Map(old.items.map((i) => [i.id, i]));
    for (const item of w.items) {
      const cue = materialCue(item.definitionId);
      if (!cue) continue;
      if (!soon.includes(cue)) soon.push(cue);
      const before = items.get(item.id);
      if (
        !before ||
        before.containerId !== item.containerId ||
        before.x !== item.x ||
        before.y !== item.y ||
        before.rotated !== item.rotated ||
        before.quantity !== item.quantity
      ) {
        play(cue, 0.61);
        result.material = true;
        break;
      }
      items.delete(item.id);
    }
    if (!result.material)
      for (const item of items.values()) {
        const cue = materialCue(item.definitionId);
        if (cue) {
          play(cue, 0.57);
          result.material = true;
          break;
        }
      }
    if (!aboard || !prev.aboard || w.shipId !== old.shipId) return result;
    if (w.full && !old.full) play("hold-full", 0.69);
    // Collection can follow the cut by many seconds. Salvage stow bumps
    // the receiving hold revision even when its inventory is out of reach.
    // Never infer a pickup from a chunk leaving discovery alone.
    if (
      [...old.chunks].some((id) => !w.chunks.has(id)) &&
      [...w.holds].some(([id, n]) => n > (old.holds.get(id) ?? n))
    )
      play("ore-catch", 0.57);
    for (const b of old.beams) {
      const v = w.veins.find((x) => x.rockId === b.rockId);
      if (
        v &&
        old.veins.some(
          (x) =>
            x.rockId === b.rockId &&
            x.remainingUnits > 0 &&
            (v.remainingUnits === 0 ||
              v.primaryMaterialId !== x.primaryMaterialId),
        )
      ) {
        play("vein-break", 0.64);
        break;
      }
    }
    const was = prev.build;
    if (now && !was && !old.queue) play("hologram-open", 0.48);
    if (now && was && now.step === was.step) {
      if (now.stage >= 1 && was.stage === 0) play("builder-clamp", 0.54);
      if (now.stage === 3 && was.stage < 3) play("hologram-solid", 0.52);
    }
    if (was && now && now.step > was.step) play("builder-place", 0.61);
    if (
      was?.last &&
      !w.queue &&
      s.shipSystems &&
      prev.s.shipSystems &&
      s.shipSystems.revision > prev.s.shipSystems.revision
    )
      play("builder-finished", 0.65);
    if (s.shipSystems && prev.s.shipSystems) {
      if (w.holes > old.holes) play("hull-breach", 0.79);
      else if (w.holes < old.holes) play("hull-patch", 0.6);
    }
    if (room && room === prev.room && w.holes) {
      const pressure = w.pressure.find((r) => r.compartmentId === room);
      const before = old.pressure.find((r) => r.compartmentId === room);
      if (pressure && before && pressure.pressureKpa > 1) {
        const time = performance.now();
        if (pressure.pressureKpa < before.pressureKpa) leakUntil = time + 1200;
        else if (pressure.updatedMicros === before.updatedMicros)
          leakUntil = leaking;
        if (time < leakUntil) bed("hull-air", 0.55);
      }
    }
    return result;
  };
}
