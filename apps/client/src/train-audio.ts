import { HOLD_REFUSAL } from "@sidereal/sim/salvage";
import { latestSalvageReceipt } from "@sidereal/sim/salvage-receipt";
import { LEVELS } from "@sidereal/content/progression";
/** Private accepted rows and the same projected build stages as the picture.
 * One listener, one swarm. Never infer a discovery from a row going away. */
import type { DbConnection } from "@sidereal/net";
import type { SceneState } from "@sidereal/render";
import type { SoundCue, SoundState } from "@sidereal/render/game-sound";
import type {
  BuildDroneFlight,
  BuildStageVisual,
} from "@sidereal/sim/ship-build-queue";

import { rotate } from "@sidereal/sim/eva";
import { levelProgress } from "@sidereal/sim/progression";
import { MINING, isFieldRawMaterial } from "@sidereal/content/asteroid-fields";
import { COMPARTMENT_PRESSURE } from "@sidereal/sim/compartment-pressure";
import { visitorAtDock } from "./delivery-ships";
export function workReadings(
  db: DbConnection["db"],
  shipId?: string,
  stationId?: string,
) {
  const progress = [...db.ownProgress.iter()][0];
  // Only resolve a bearing on the first-contact edge. Never scan the
  // contact list when just another motion sample arrives.
  const bearing = () => {
    if (shipId && !stationId)
      for (const row of db.ownScannerContacts.iter()) {
        if (row.sourceId !== shipId) continue;
        const at = db.visibleShipMotion.shipId.find(row.shipId);
        if (at) return at;
      }
  };
  const research = [...db.ownResearch.iter()][0];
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
    bearing,
    trade: [...db.ownPlayerTrade.iter()][0],
    lock: [...db.ownLockPanel.iter()][0],
    progress: progress && {
      characterId: progress.characterId,
      sequence: progress.gainSequence,
      ...levelProgress(Number(progress.experience), LEVELS),
    },
    research: research?.kind === "study" ? research : undefined,
    pirates: [...db.ownPirateNotices.iter()],
    visitor: stationId ? visitorAtDock(db, stationId) : undefined,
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
    beams: beams.map((b) => ({
      ...b,
      radius: db.nearbyFieldAsteroids.id.find(b.rockId)?.radius,
    })),
    veins: [...db.nearbyFieldRockVeins.iter()],
    rocks: [...db.nearbyFieldAsteroids.iter()],
    shapes: [...db.nearbyRockShapes.iter()],
    impacts: [...db.visibleOrdnanceImpacts.iter()].filter(
      (r) => r.hit && r.shipId === shipId,
    ),
    launchers: [...db.ownShipWeapons.iter()].filter(
      (r) =>
        r.shipId === shipId &&
        /missile|torpedo/.test(r.component) &&
        !r.unlimited,
    ),
    chunks: new Map(
      [...db.visibleSalvageContainers.iter()]
        .filter((p) => p.kind === "ore_chunk")
        .map((p) => [p.id, p] as const),
    ),
    full: shipId
      ? (() => {
          const msg = db.ownShipMiningNotice.shipId.find(shipId)?.message;
          return (
            msg === HOLD_REFUSAL.space ||
            latestSalvageReceipt(msg)?.reason === HOLD_REFUSAL.space
          );
        })()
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
/** A rock that breaks long before its last ore, or a part cut off a massive one: its parts are rocks of
 * their own, named after it. */
const partsOf = (id: string, old: Work, now: Work) =>
  now.veins.some(
    ({ rockId }) =>
      (rockId.startsWith(`${id}~`) ||
        (id.includes("~") && rockId.startsWith(`${id}.`))) &&
      !old.veins.some((x) => x.rockId === rockId),
  );
/** The beam exposes the material it is cutting even on an unsurveyed face. */
function cutSurface(id: string) {
  if (id === "water-ice") return "rock-cut-ice";
  if (id === "phase-quartz" || id === "silica") return "rock-cut-seam-crystal";
  if (id.endsWith("-ore") || id === "uraninite" || id === "raw-scrap")
    return "rock-cut-seam-metal";
  return "rock-cut-stone";
}
function rockHit(component: string) {
  if (/missile|torpedo|flak/.test(component)) return "rock-blast";
  return /laser|beam|plasma/.test(component) ? "rock-laser" : "rock-round";
}
export function createWorkSounds(
  play: (cue: SoundCue, level?: number) => void,
) {
  let leakUntil = 0;
  // The server gathers fire before publishing a cut. Remember only the
  // visible rock at our own impact, never a general "something was hit".
  const impacts = new Map<
    string,
    { until: number; cue: "rock-round" | "rock-blast" | "rock-laser" }
  >();
  let last:
    | {
        w: Work;
        s: SceneState;
        aboard: boolean;
        warned?: boolean;
        waitingForStudy: boolean;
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
      return { loops, soon, material: false, pressureRoom: undefined };
    }
    const aboard =
      !!w.shipId && w.shipId === s.mountShipId && !s.stationWays && !s.eva;
    if (
      !aboard ||
      !prev?.aboard ||
      prev.w.shipId !== w.shipId ||
      prev.s.selfCharacterId !== s.selfCharacterId
    )
      impacts.clear();
    const pressureRoom =
      aboard && room && w.pressure.some((r) => r.compartmentId === room)
        ? room
        : undefined;
    const now = aboard ? build(s, w) : undefined;
    const progress =
      w.progress?.characterId === s.selfCharacterId ? w.progress : undefined;
    if (progress && progress.step && progress.into >= progress.step * 0.75)
      soon.push("builder-finished");
    // The desk displays this deadline. It grants nothing until collection.
    const study =
      w.research?.characterId === s.selfCharacterId ? w.research : undefined;
    const sameStudy =
      study &&
      prev?.w.research?.characterId === study.characterId &&
      prev.w.research.startedMicros === study.startedMicros &&
      prev.w.research.readyMicros === study.readyMicros &&
      prev.w.research.targetId === study.targetId;
    const waitingForStudy =
      !!study &&
      (!sameStudy || prev.waitingForStudy) &&
      Number(study.readyMicros / 1000n) > Date.now();
    if (waitingForStudy) soon.push("console");
    if (
      aboard &&
      w.pirates.some(
        (p) =>
          p.stage === "warning" ||
          p.stage === "attack" ||
          p.stage === "leaving",
      )
    )
      soon.push("confirm");
    last = { s, w, room, aboard, build: now, waitingForStudy };
    if (s.stationWays) soon.push("quest-accept");
    if (s.stationWays && !s.eva && w.visitor?.phase === "docked")
      soon.push("departure");
    if (s.stationWays || aboard) soon.push("hatch-refused");
    if (w.quests.length || s.stationWays) soon.push("quest-step", "quest-done");
    if (aboard) {
      if (pressureRoom) soon.push("air-loss");
      if (w.beams.length) {
        bed("rock-beam", 0.48);
        for (const { materialId } of w.beams) {
          if (materialId === undefined) continue;
          const face = cutSurface(materialId);
          if (!soon.includes(face)) soon.push(face);
        }
        soon.push("rock-cooling", "rock-breakaway", "rock-chip");
        soon.push("vein-break", "rock-laser", "rock-shatter", "cutter-bite");
      }
      if (s.seated && w.launchers.length) soon.push("missile-load", "empty");
      if (w.veins.length && s.pilotMounts?.length) {
        soon.push("rock-shatter");
        for (const { component } of s.pilotMounts) {
          const cue = rockHit(component);
          if (!soon.includes(cue)) soon.push(cue);
        }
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
    const result = { loops, soon, material: false, pressureRoom };
    if (!prev || prev.s.selfCharacterId !== s.selfCharacterId) return result;
    const old = prev.w;
    if (
      w.trade &&
      (old.trade?.id !== w.trade.id || w.trade.revision > old.trade.revision)
    )
      play("trade-change", 0.62);
    if (
      w.lock?.actions.includes("Stop") &&
      old.lock?.target === w.lock.target &&
      old.lock.status !== w.lock.status &&
      prev.s.work?.key === s.work?.key
    )
      play("probe-data", 0.42);
    if (
      progress &&
      old.progress?.characterId === progress.characterId &&
      progress.sequence > old.progress.sequence &&
      progress.level > old.progress.level
    )
      play("builder-finished", 0.57);
    if (sameStudy && prev.waitingForStudy && !waitingForStudy)
      play("console", 0.59);
    if (
      aboard &&
      prev.aboard &&
      old.shipId === w.shipId &&
      w.pirates.some((p) => {
        if (p.stage !== "beaten") return false;
        return old.pirates.some(
          (prior) =>
            prior.shipId === p.shipId &&
            prior.stageMicros < p.stageMicros &&
            (prior.stage === "attack" ||
              prior.stage === "warning" ||
              prior.stage === "leaving"),
        );
      })
    )
      play("confirm", 0.68);
    if (
      s.stationWays &&
      prev.s.stationWays &&
      !s.eva &&
      !prev.s.eva &&
      w.visitor?.phase === "releasing" &&
      old.visitor?.phase === "docked" &&
      w.visitor.stationId === old.visitor.stationId &&
      w.visitor.visitId === old.visitor.visitId
    )
      play("departure", 0.44);
    for (const q of w.quests) {
      const prior = old.quests.find((x) => x.questId === q.questId);
      if (
        q.state === "failed" ||
        (q.state === "done" && prior?.state !== "active")
      )
        continue;
      if (!prior || (q.state === "active" && prior.state === "failed")) {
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
    if (w.items !== old.items) {
      for (const item of w.items) {
        if (item.equipmentSlot !== "helmet" && item.equipmentSlot !== "chest")
          continue;
        if (items.get(item.id)?.equipmentSlot === item.equipmentSlot) continue;
        play(
          item.equipmentSlot === "helmet" ? "helmet-seat" : "suit-fasten",
          0.66,
        );
      }
    }
    for (const item of w.items) {
      // The accepted hand transfer already has its own cue. Do not stack the
      // generic mass-gain pickup on top of a missile or a crate.
      if (item.definitionId.startsWith("ship-ammo-")) {
        const before = items.get(item.id);
        if (!before || before.quantity < item.quantity) result.material = true;
        continue;
      }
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
    if (s.seated && prev.s.seated) {
      let loaded = false,
        empty = false;
      for (const row of w.launchers) {
        const prior = old.launchers.find(
          (m) => m.mountId === row.mountId && m.component === row.component,
        );
        if (!prior || row.ammoCapacity !== prior.ammoCapacity) continue;
        if (row.ammoLeft > prior.ammoLeft) loaded = true;
        if (
          row.ammoLeft === 0 &&
          prior.ammoLeft > 0 &&
          row.lastFiredMicros > prior.lastFiredMicros
        )
          empty = true;
      }
      if (empty) play("empty", 0.52);
      else if (loaded) play("missile-load", 0.6);
    }
    if (w.full && !old.full) play("hold-full", 0.69);
    // Collection can follow the cut by many seconds. Salvage stow bumps
    // the receiving hold revision even when its inventory is out of reach.
    // Never infer a pickup from a chunk leaving discovery alone.
    if (
      [...old.chunks.keys()].some((id) => !w.chunks.has(id)) &&
      [...w.holds].some(([id, n]) => n > (old.holds.get(id) ?? n))
    )
      play("ore-catch", 0.57);
    if (
      w.beams.some(
        (b) =>
          !old.beams.some(
            (x) =>
              x.mountKey === b.mountKey &&
              x.startMicros === b.startMicros &&
              x.rockId === b.rockId,
          ),
      )
    )
      play("cutter-bite", 0.56);
    const cellsOf = ({ shapes }: typeof w, id: string) =>
        shapes.find(({ rockId }) => rockId === id)?.cellsLeft,
      wasCut = (id: string) =>
        !!cellsOf(w, id) && cellsOf(w, id) !== cellsOf(old, id);
    // Many tools may bite on the same tick. The last fracture wins over chips.
    let chip:
      | "rock-round"
      | "rock-laser"
      | "rock-blast"
      | "rock-shatter"
      | "vein-break"
      | undefined;
    let surface: SoundCue | undefined;
    for (const b of old.beams) {
      const before = old.veins.find((x) => x.rockId === b.rockId);
      // Of a rock out of the scanner one sees the cut, and knows how much there was only after it.
      const unknown = before?.known === false;
      if (!before) continue;
      if (!(before.remainingUnits || unknown)) {
        if (w.veins.some((v) => v.rockId === b.rockId) && wasCut(b.rockId))
          surface = "rock-chip";
        continue;
      }
      const after = w.veins.find((x) => x.rockId === b.rockId);
      // A depleted rock is normally removed outright. Require a new visible
      // piece in the release band of miningPiecePosition as well as loss of
      // the last cut and beam. Losing discovery alone can never make a sound.
      const radius = b.radius;
      const parted = partsOf(b.rockId, old, w);
      const broken =
        !after &&
        !unknown &&
        before.remainingUnits <= MINING.chunkUnits &&
        !w.beams.some((x) => x.rockId === b.rockId) &&
        radius !== undefined &&
        [...w.chunks.values()].some((p) => {
          if (old.chunks.has(p.id) || p.systemId !== before.systemId)
            return false;
          const offset = Math.hypot(p.x - b.rockX, p.y - b.rockY) - radius;
          return offset >= 5 && offset <= 9;
        });
      if (
        broken ||
        parted ||
        (after &&
          after.remainingUnits < before.remainingUnits &&
          (!after.remainingUnits ||
            after.primaryMaterialId !== before.primaryMaterialId))
      ) {
        chip = parted ? "rock-shatter" : "vein-break";
        surface = parted && after ? "rock-breakaway" : undefined;
        break;
      }
      if (
        after &&
        (after.remainingUnits < before.remainingUnits ||
          ((unknown || after.totalUnits > before.totalUnits) &&
            wasCut(b.rockId)))
      ) {
        chip = "rock-laser";
        if (b.materialId !== undefined) surface = cutSurface(b.materialId);
      } else if (after && wasCut(b.rockId)) {
        surface = "rock-chip";
      } else if (after && b.materialId && !w.beams.length && !surface) {
        surface = "rock-cooling";
      }
    }
    const time = performance.now();
    const mark = (x: number, y: number, cue: ReturnType<typeof rockHit>) => {
      const rock = old.rocks.find(
        (r) => Math.hypot(x - r.x, y - r.y) <= r.radius + 0.5,
      );
      if (rock) impacts.set(rock.id, { cue, until: time + 750 });
    };
    for (const e of s.mountEvents ?? []) {
      if (
        e.shipId !== w.shipId ||
        !e.hit ||
        e.distanceM === undefined ||
        e.localHeading === undefined ||
        prev.s.mountEvents?.some(
          (p) => p.key === e.key && p.sequence === e.sequence,
        )
      )
        continue;
      const mount = s.pilotMounts?.find((m) => m.mount === e.mountId);
      if (!mount) continue;
      const [x, y] = rotate([mount.x, mount.y], s.heading);
      const angle = e.localHeading + s.heading;
      mark(
        s.x + x - Math.sin(angle) * e.distanceM,
        s.y + y + Math.cos(angle) * e.distanceM,
        rockHit(mount.component),
      );
    }
    for (const e of w.impacts) {
      if (!old.impacts.some((p) => p.id === e.id)) mark(e.x, e.y, "rock-blast");
    }
    for (const [id, hit] of impacts) {
      const before = old.veins.find((r) => r.rockId === id);
      const after = w.veins.find((r) => r.rockId === id);
      if (
        !before ||
        time > hit.until ||
        old.beams.some((b) => b.rockId === id)
      ) {
        impacts.delete(id);
        continue;
      }
      const chipped = wasCut(id);
      if (partsOf(id, old, w)) chip = "rock-shatter";
      else if (
        after &&
        (chipped || after.remainingUnits < before.remainingUnits)
      )
        chip ??= hit.cue;
      else if (after) continue;
      impacts.delete(id);
    }
    if (surface) play(surface, surface === "rock-cooling" ? 0.29 : 0.39);
    if (chip)
      play(
        chip,
        {
          "rock-round": 0.47,
          "rock-blast": 0.56,
          "rock-laser": 0.49,
          "rock-shatter": 0.62,
          "vein-break": 0.64,
        }[chip],
      );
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
    if (room && room === prev.room) {
      const pressure = w.pressure.find((r) => r.compartmentId === room);
      const before = old.pressure.find((r) => r.compartmentId === room);
      if (pressure && before) {
        // Warn once when the air actually becomes unsafe. A cyclic airlock
        // or a slow equalisation at the threshold must not chatter.
        const safe = COMPARTMENT_PRESSURE.breathableThresholdKpa;
        last.warned = !!prev.warned && pressure.pressureKpa < safe + 5;
        if (
          !last.warned &&
          before.pressureKpa >= safe &&
          pressure.pressureKpa < safe
        ) {
          last.warned = true;
          play("air-loss", 0.53);
        }
      }
      if (w.holes && pressure && before && pressure.pressureKpa > 1) {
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
