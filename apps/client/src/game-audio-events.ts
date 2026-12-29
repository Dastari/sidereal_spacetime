import { vaultSeconds } from "@sidereal/sim/vault";
import {
  glassCue,
  glassRate,
  handCue,
  impactCue,
  plantRates,
} from "./soundscape";
import type { ScreenSound } from "./page-screens";
import type { PageScreenPlace } from "@sidereal/sim/page-screens";
import { exchange, stillHere, type Battle } from "./combat-music";
import { createLampSound, type HeardLamp } from "./lamp-sound";
import { createEquipmentSounds } from "./equipment-sound";
import type { ScreenEffect } from "@sidereal/content/screen-effects";
import { inOwnHangar } from "@sidereal/sim/station-pad";
import type {
  AreaMoment,
  CombatActionState,
  PaneMoment,
  SceneState,
  StationMoment,
} from "@sidereal/render";
import type { WeaponEvent } from "@sidereal/render/weapon-events";
import { marksWanted, onShards } from "@sidereal/render/glass-shards";
import { hasHood } from "@sidereal/sim/structure/from-ship";
import type { AmbienceMusic } from "@sidereal/content/ambience";
import { findCrewItem } from "@sidereal/content/crew-items";
import { heardWeapon, weaponFeelId } from "@sidereal/content/weapon-feel";
import { weaponSound } from "@sidereal/content/weapon-sound";
import {
  splitProfile,
  weaponProfileOf,
  type DriveSound,
  type MountAudio,
  hasCue,
  type SoundCue,
  type SoundState,
  type Surface,
  type WeaponPlace,
} from "@sidereal/render/game-sound";
import { prefabSourceMountId } from "@sidereal/sim/prefab-flight-supply";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { createWorkSounds, type workReadings } from "./train-audio";
import { gameAudio } from "./game-audio";
import { createStormSounds } from "./storm-sounds";
import { createFieldSounds, type FieldBeds } from "./field-sounds";
import { createPadSounds, preparePad, type PadVisit } from "./pad-sound";
import { createFactorySounds } from "./factory-sounds";
import { createGateSounds, type GateListener } from "./gate-sounds";
import type { jumpGateScene } from "./jump-gate";
import { createSoundPaths, type SoundPaths } from "@sidereal/sim/sound-path";
import { shipSoundPlan, type ShipCabin } from "./ship-sound-plan";
import { createCraneSounds } from "./station-crane-sounds";
import type { StationDockingState } from "@sidereal/render/station-docking";
import { stationToWorld } from "@sidereal/sim/station-docking";
import { createStationSounds, falloff } from "./station-sounds";
type Audio = Pick<
  typeof gameAudio,
  | "mountAudio"
  | "play"
  | "stop"
  | "callOff"
  | "weapon"
  | "arm"
  | "cancelWeapon"
  | "update"
  | "cameraAlpha"
> &
  Partial<Pick<typeof gameAudio, "combatMusic" | "storm" | "prepare">>;
/** Whether the renderer sends weapon events for this action (the rule in combat-fx.ts). */
function sendsEvents(a: CombatActionState) {
  if (a.mode === "melee" || a.mode === "thrown") return false;
  const item = findCrewItem(a.crewItemId);
  return !!item && !!weaponFeelId(item, a.definitionId);
}
/** Whether the renderer also sends the draw, holster and empty click of this item in hand. */
function sendsHandling(s: SceneState, heldItem?: string | null) {
  if (!s.weaponAudio || !s.interior || s.eva) return false;
  const item = findCrewItem(heldItem);
  return !!item && !!weaponFeelId(item);
}
/** The weapon in the player's hand as it sounds: with a silencer on it, another one. */
function ownWeapon(s: SceneState, { weaponDefinitionId: id }: Feedback) {
  const item = id ? findCrewItem(s.heldItem) : undefined;
  return id && item ? heardWeapon(item, id) : id;
}
const quick = new Set(["pistol", "heavy-pistol", "smg"]);
/** Reload steps at the times the hand moves the magazine, cell or shell (crew-reload-hand.ts). */
export function playReload(
  audio: Pick<Audio, "weapon">,
  profile: string,
  characterId: string,
  place?: WeaponPlace,
  weaponId?: string,
) {
  const { family } = splitProfile(profile);
  if (family === "melee") return;
  const own = weaponSound(weaponId)?.reload,
    shell = family === "shotgun";
  const steps = [
    ["out", own?.out ?? (shell ? 0.12 : 0.3)],
    ["in", own?.in ?? 1.04],
    ["ready", own?.ready ?? (shell || quick.has(family) ? 1.2 : 1.3)],
  ] as const;
  for (const [part, delay] of steps)
    audio.weapon({ kind: "part", part, profile, characterId, delay }, place);
}

/** Called only for a validated user selection or an observed contact loss.
 * A manual close or the automatic berth window is not a target change. */
export function playTargetChange(
  play: Audio["play"],
  from?: string,
  to?: string,
) {
  if (from === to) return;
  if (!to) play("target-pick", 0.24, 0, 0, 0.76);
  else if (from) play("target-pick", 0.29);
  else play("target-inspect", 0.38);
}
function battery(id: string): SoundCue {
  if (/missile|torpedo/.test(id)) return "missile";
  if (/laser|beam/.test(id)) return "ship-laser";
  if (/plasma/.test(id)) return "ship-plasma";
  if (/rail/.test(id)) return "railgun";
  return /point-defense|flak|pdc|gatling|autocannon\.(sm|xs|md)/.test(id)
    ? "pdc"
    : "cannon";
}
type Feedback = Battle & {
  fireRoom?: string;
  spraying?: boolean;
  dialogue?: boolean;
  repair?: import("./ship-trouble").OwnHandRepairRow;
  /** Unset or true: the player is in the world. False: it loads behind a menu. */
  entered?: boolean;
  work?: ReturnType<typeof workReadings>;
  station?: boolean;
  systemId?: string;
  /** A star wears down the shields of the ship, or is about to. */
  radiation?: import("./star-radiation").HazardWarning;
  chargingDrive?: boolean;
  jumpDrive?: SoundState["jumpDrive"];
  field?: boolean;
  helmetSealed?: boolean;
  lowAir?: boolean;
  detected?: boolean;
  lowMagazine?: boolean;
  shield?: number;
  tractor?: string;
  crouched?: boolean;
  berth?: PadVisit & { collar: boolean };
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
  /** The deck the player is on, for its rooms and doors. */
  cabin?: ShipCabin;
};
/** What the hull leaves of a sound from the other side of it. */
const HULL = 2;
/** Marks lie on walls: the side nearer to the player counts. */
const ON_WALL = { reach: 0.3, onHull: true };
/** Nearer than this it is the player's own suit. */
const SUIT_M = 1;
/** Steps of others: how far they carry, and how many at once. */
const STEPS_HEARD_M = 14;
const STEPS_AT_ONCE = 3;
/** Breaking glass against the hit that breaks it, and boots on the pieces against the step itself (#3025). */
const GLASS = { crack: 0.6, burst: 0.75, step: 0.6 } as const;
/** A crouched step is this much quieter. */
const CROUCHED_STEP = 0.35;
const strideOf = (sprinting?: boolean) => (sprinting ? 0.91 : 0.67);

function propulsion(s: SceneState, meta: Feedback) {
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
  let jets = 0;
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
    if (part?.propulsion?.role === "maneuver")
      jets = Math.max(jets, Math.min(1, a.throttle));
    if (
      part?.propulsion?.role !== "main" ||
      (part.sizeClass !== "SM" &&
        part.sizeClass !== "MD" &&
        part.sizeClass !== "LG")
    )
      continue;
    drives.push({
      size: part.sizeClass,
      throttle: Math.min(1, a.throttle),
      x: c * a.nozzleX - sin * a.nozzleY,
      z: -sin * a.nozzleX - c * a.nozzleY,
    });
  }
  return { drives, jets };
}

/** Which music belongs to where the player is. `area` is what the place in space asks for. */
function musicZoneOf(
  s: SceneState,
  meta: Feedback,
  area: AmbienceMusic | undefined,
): SoundState["musicZone"] {
  if (meta.station) return "station";
  const aboard = s.interior && !s.eva,
    shipDark =
      s.shipSystems?.dark ||
      meta.powered === false ||
      s.shipSystems?.power?.corePowered === false;
  if (area === "dark" || (aboard && shipDark)) return "dark";
  if (area === "field" || (meta.field && area !== "flight")) return "field";
  return aboard && !s.seated ? "cabin" : undefined;
}
export function createWorldSound(audio: Audio = gameAudio) {
  const { play } = audio;
  const work = createWorkSounds(play);
  const pad = createPadSounds(audio);
  const lamps = createLampSound(play);
  const equipment = createEquipmentSounds((cue, level = 1) =>
    play(cue, level * (last?.dialogue ? 0.3 : 1)),
  );
  let visionReady = false,
    receiver = false;
  let local: ReturnType<typeof work> = {
    loops: [],
    soon: [],
    material: false,
    pressureRoom: undefined,
  };
  // A muzzle flash in view is not a sound path. Only a listener coupled to
  // this hull hears its guns. Keep sending the camera for the drive mix.
  function coupled(s: SceneState) {
    return (
      !!s.mountShipId &&
      !s.stationWays &&
      (!s.eva || s.eva.phase === "maglocked" || s.eva.cycling)
    );
  }
  let emit: ReturnType<MountAudio>;
  const ownRound: NonNullable<ReturnType<MountAudio>> = (
    path,
    travel,
    age,
    local,
    heavy,
    flak,
  ) => {
    if (local) emit?.(path, travel, age, local, heavy, flak);
  };
  const mountAudio: MountAudio = (x, y, camera) => {
    emit = audio.mountAudio(x, y, camera);
    return emit && previous && coupled(previous) ? ownRound : undefined;
  };
  // The listener is the player. Express deck XY relative to screen-right,
  // including both the ship heading and the player's current camera orbit.
  function panOf(s: SceneState, x: number, y: number) {
    const dx = x - s.localX,
      dy = y - s.localY;
    const angle = audio.cameraAlpha() + s.heading;
    return (
      (dx * Math.sin(angle) + dy * Math.cos(angle)) /
      Math.hypot(3, Math.hypot(dx, dy))
    );
  }
  type At = { deck?: number; reach?: number; onHull?: boolean };
  /** How a sound comes from there: how far, from which side, through what. */
  function wayOf(s: SceneState, x: number, y: number, at: At = {}) {
    if (s.stationWays) return onStation.placeOf(s, x, y, at);
    const straight = {
      metres: Math.hypot(x - s.localX, y - s.localY),
      ...{ shut: 0, x, y },
    };
    if (s.eva) {
      // Space carries nothing. Boots on the hull, or a hand on its hatch, do.
      const touching = s.eva.phase === "maglocked" || s.eva.cycling;
      if (!touching && straight.metres > SUIT_M) straight.shut = Infinity;
      return straight;
    }
    if (!cabin || !paths) return straight;
    const way = paths.from(x, y, 0, { reach: at.reach });
    if (way) return way;
    const room = cabin.inside(x, y);
    if (room) return paths.from(x, y, 0, { room })!;
    // Outside the hull: only what strikes it is heard within.
    if (cabin.inside(s.localX, s.localY))
      straight.shut = at.onHull ? HULL : Infinity;
    return straight;
  }
  function placeOf(s: SceneState, x: number, y: number, at?: At) {
    const way = wayOf(s, x, y, at);
    return {
      own: false,
      pan: panOf(s, way.x, way.y),
      distance: way.metres,
      muffle: way.shut,
    } satisfies WeaponPlace;
  }
  /** The leaves of a ship's door, heard on both sides. */
  function doorSound(s: SceneState, id: string, cue: SoundCue) {
    if (
      id === "canopy" &&
      last?.cabin?.prefab &&
      hasHood(last.cabin.prefab.doc)
    ) {
      if (!coupled(s) || s.dead) return;
      cue = cue === "door-open" ? "glass-door-open" : "glass-door-close";
    }
    const spot = cabin?.spots.get(id);
    if (!spot) return play(cue, 0.75);
    const way = (spot.gap && paths?.door(spot.gap)) || wayOf(s, spot.x, spot.y);
    play(cue, 0.75 * falloff(way.metres), panOf(s, way.x, way.y), 0, 1, {
      muffle: way.shut,
    });
  }
  /** Rooms and doors of the ship, once per deck, and the doors as they are now. */
  let shipRoom: SoundState["surroundings"];
  function listen(s: SceneState, next?: ShipCabin) {
    if (
      next?.documentJson !== cabinOf?.documentJson ||
      next?.deckId !== cabinOf?.deckId ||
      next?.prefab?.doc !== cabinOf?.prefab?.doc
    ) {
      cabinOf = next;
      cabin = next && shipSoundPlan(next);
      paths = cabin && createSoundPaths(cabin);
    }
    shipRoom = undefined;
    if (!cabin) return;
    const plan = cabin,
      doors = {
        constructionDoors: s.constructionDoors,
        logic: s.shipLogic?.doors,
        fields: s.shipLogic?.fields,
        bodies: [
          { x: s.localX, y: s.localY },
          ...(s.crewmates ?? []).map((c) => ({ x: c.localX, y: c.localY })),
        ],
      };
    const room = paths?.listen({ deck: 0, x: s.localX, y: s.localY }, (gap) =>
      plan.shut(gap, doors),
    );
    shipRoom = plan.acoustics.hear(room, s.localX, s.localY, doors, plan.shut);
  }
  function surfaceAt(
    s: SceneState,
    x: number,
    y: number,
    deck?: number,
    wall = false,
  ) {
    if (s.eva) return "steel";
    if (s.stationWays)
      return onStation.surface(x, y, deck, wall) ?? "deckplate";
    return cabin?.surface(x, y, wall) ?? (wall ? "enamel" : "deckplate");
  }
  function underfoot(s: SceneState) {
    return !s.eva && s.stationWays && onStation.onStair()
      ? "grating"
      : surfaceAt(s, s.localX, s.localY);
  }
  function foot(
    surface: string,
    running = false,
    landing = false,
    bare = false,
    wet = false,
  ) {
    return {
      surface,
      wet,
      object: bare ? "skin" : "rubber",
      running,
      kg: landing ? 55 : 6,
      speedMps: landing ? 3 : running ? 2.3 : 1.4,
    };
  }
  const glassLies = (s: SceneState, x: number, y: number) =>
    !!s.surfaceDamage?.length &&
    marksWanted() &&
    onShards(s.surfaceDamage, x, y);
  /** Everybody the server shows walks audibly; whom it hides stays silent. */
  function stepsOfOthers(s: SceneState) {
    const steps: {
      id: string;
      contact: ReturnType<typeof foot>;
      place: WeaponPlace;
      loud: number;
      glass: boolean;
    }[] = [];
    const here = new Set<string>();
    for (const c of s.crewmates ?? []) {
      if (c.seated || c.dead || c.eva) continue;
      here.add(c.id);
      const old = walkers.get(c.id),
        moved = old ? Math.hypot(c.localX - old.x, c.localY - old.y) : 0;
      let gone = moved < 2 ? (old?.gone ?? 0) + moved : 0;
      if (gone >= strideOf(c.sprinting)) {
        gone %= strideOf(c.sprinting);
        const place = placeOf(s, c.localX, c.localY, {
          deck: onStation.deckAt(c.elevation),
        });
        if (place.distance < STEPS_HEARD_M)
          steps.push({
            id: c.id,
            contact: foot(
              surfaceAt(s, c.localX, c.localY, onStation.deckAt(c.elevation)),
              c.sprinting,
              false,
              false,
              !!s.stationWays &&
                onStation.wet(
                  c.localX,
                  c.localY,
                  onStation.deckAt(c.elevation),
                ),
            ),
            place,
            loud: c.sprinting ? 0.75 : 0.5 * (c.crouched ? CROUCHED_STEP : 1),
            glass: glassLies(s, c.localX, c.localY),
          });
      }
      walkers.set(c.id, { x: c.localX, y: c.localY, gone });
    }
    for (const id of walkers.keys()) if (!here.has(id)) walkers.delete(id);
    steps.sort((a, b) => a.place.distance - b.place.distance);
    for (const { id, contact, place, loud, glass } of steps.slice(
      0,
      STEPS_AT_ONCE,
    )) {
      if (glass)
        play(
          "shards-step",
          (GLASS.step * loud) / 0.63 / (1 + place.distance / 4),
          place.pan,
          0,
          1,
          { muffle: place.muffle, who: id },
        );
      const carpet = contact.surface === "carpet";
      play(
        carpet ? "soft-carpet" : "step",
        ((carpet ? 0.84 : 1) * loud) / (1 + place.distance / 4),
        place.pan,
        0,
        1,
        {
          muffle: place.muffle,
          who: id,
          contact,
        },
      );
    }
  }
  /** Someone else's round going past the listener. */
  function passing(
    s: SceneState,
    profile: string,
    characterId: string,
    from: readonly [number, number],
    to: readonly [number, number],
  ) {
    const dx = to[0] - from[0],
      dy = to[1] - from[1];
    const length = Math.hypot(dx, dy);
    if (!(length > 1)) return;
    const along =
      ((s.localX - from[0]) * dx + (s.localY - from[1]) * dy) / length;
    // It has to go past: a round that stops at the listener is a hit.
    if (along < 1.2 || along > length - 0.7) return;
    const x = from[0] + (dx / length) * along,
      y = from[1] + (dy / length) * along;
    const place = placeOf(s, x, y);
    if (place.distance < 2.5)
      audio.weapon(
        { kind: "pass", profile, characterId, delay: along / 420 },
        place,
      );
  }
  /** What an accepted hit struck, as far as this client can see. */
  function struck(s: SceneState, x: number, y: number): Surface {
    if (Math.hypot(x - s.localX, y - s.localY) < 0.6) return "body";
    return s.crewmates?.some(
      (c) => Math.hypot(x - c.localX, y - c.localY) < 0.6,
    )
      ? "body"
      : "metal";
  }
  const portal = createCraneSounds(play);
  const onStation = createStationSounds(play, (x, y) =>
    previous ? panOf(previous, x, y) : 0,
  );
  const factory = createFactorySounds();
  const thunder = createStormSounds((frame) => audio.storm?.(frame)),
    inFields = createFieldSounds(
      play,
      audio.stop,
      (levels) => (fieldBeds = levels),
      (...cues) => audio.prepare?.(...cues),
    );
  let fieldBeds: FieldBeds | undefined;
  /** 0 to 1, in tenths: how much of a storm it is where the ship is. */
  let stormy = 0;
  const gates = createGateSounds(play, audio.stop, audio.callOff);
  /** The field of a gate takes hold of the whole hull. A suit that floats free hears nothing. */
  const atGates = (s: SceneState): GateListener => ({
    shipId: s.mountShipId,
    placeOf(x, y) {
      if (s.eva && s.eva.phase !== "maglocked" && !s.eva.cycling) return;
      const c = Math.cos(s.heading),
        sin = Math.sin(s.heading),
        dx = x - s.x,
        dy = y - s.y,
        lx = dx * c + dy * sin,
        ly = dy * c - dx * sin;
      return {
        metres: Math.hypot(lx - s.localX, ly - s.localY),
        pan: panOf(s, lx, ly),
      };
    },
  });
  let emergencyAt = -Infinity;
  const aboard = (s: SceneState) =>
    !!s.mountShipId &&
    s.shipSystems?.shipId === s.mountShipId &&
    !s.stationWays &&
    !s.eva &&
    !s.dead;
  let cabinOf: ShipCabin | undefined,
    cabin: ReturnType<typeof shipSoundPlan>,
    paths: SoundPaths | undefined,
    linesAt = 0;
  let terminal:
    { glass: PageScreenPlace; text: boolean; signal?: boolean } | undefined;
  const walkers = new Map<string, { x: number; y: number; gone: number }>();
  /** What keeps sounding where it stands. */
  const standing = (s: SceneState) => {
    const here = onStation.update(s),
      gate = gates.update(atGates(s));
    const loops = [
      ...local.loops,
      ...(here.loops ?? []),
      ...portal.loops(),
      ...(gate.loops ?? []),
    ];
    const soon: SoundCue[] = [...local.soon];
    equipment.add(loops, soon, visionReady, receiver);
    if (terminal) {
      const { glass, text } = terminal;
      const [x, y] = glass.at;
      const p = placeOf(s, x, y, { deck: glass.deck, reach: 0.3 });
      if (
        s.dead ||
        s.eva ||
        !s.interior ||
        p.muffle >= 1 ||
        p.distance > glass.reachM + 1
      )
        terminal = undefined;
      else {
        if (text)
          loops.push({
            kind: "text-idle",
            level: 0.18,
            distance: p.distance,
            pan: p.pan,
            muffle: p.muffle,
            rate: glassRate(glass.theme),
          });
        if (glass.page === "cameras") {
          // A missing row or revoked access says nothing about a camera.
          const feeds = s.stationScreens?.feeds.filter(
            (f) => f.screenId === glass.id,
          );
          const signal = feeds?.some((f) => f.state === "live")
            ? true
            : feeds?.some((f) => f.state === "no-signal")
              ? false
              : undefined;
          if (signal === false && terminal.signal === true)
            play(
              "screen-no-signal",
              0.42 * falloff(p.distance),
              p.pan,
              0,
              glassRate(glass.theme),
              { muffle: p.muffle },
            );
          terminal.signal = signal;
          if (signal) soon.push("screen-no-signal");
        }
      }
    }
    if (coupled(s) && !s.dead) {
      if (lamps.installed())
        soon.push("front-on", "front-off", "spot-on", "spot-off");
      if (lamps.turning())
        loops.push({ kind: "spot-turn", level: 0.25, distance: 0, pan: 0.085 });
    }
    if (aboard(s)) {
      soon.push("power-loss", "breaker", "door-crank");
      if (
        last?.repair?.targetId &&
        last.repair.characterId === s.selfCharacterId &&
        !loops.some((l) => l.kind === "builder-weld")
      )
        loops.push({ kind: "builder-weld", pan: 0, distance: 0, level: 0.3 });
    }
    if (last?.helmetSealed !== undefined)
      soon.push("alarm-air", "visor-open", "visor-close");
    if (s.watch || s.stationWays) soon.push("alarm-detected");
    if (s.combat?.itemId) soon.push("alarm-magazine");
    if (last?.shield !== undefined)
      soon.push("field-low", "shield-down", "shield-up", "shield");
    if (s.shipSystems && !s.eva) soon.push("oxygen", "warning");
    soon.push(...portal.soon(), ...(here.soon ?? []), ...(gate.soon ?? []));
    if (s.seated || s.eva) soon.push("target-inspect", "target-pick");
    if (s.eva) soon.push("magboot", "land", "repressurize");
    else if (!s.seated) {
      soon.push("step", "vault", "crouch", "stand", "hurt", "pickup", "equip");
      if (cabin?.hasCarpets) soon.push("soft-carpet");
      // From the first star on: nobody waits for a file when the pane gives way.
      if (s.surfaceDamage?.some((row) => row.panes.length) && marksWanted())
        soon.push(
          "pane-crack",
          s.stationWays ? "pane-burst-tempered" : "pane-burst-laminated",
          "shards-step",
        );
      if (cabin)
        soon.push("door-open", "door-close", "seat", "airlock", "repressurize");
    }
    if (s.shipSystems)
      soon.push("hull-hit", "frame", "power-up", "power-down", "engine-switch");
    if (s.seated) {
      // Prepare the selected bank before it fires. Switching groups changes
      // this list too, without warming every armament on the first deck.
      const weapons = new Set<SoundCue>();
      for (const mount of s.pilotMounts ?? []) {
        const cue = battery(mount.component);
        weapons.add(cue);
        if (cue === "railgun")
          weapons.add(
            mount.component.endsWith(".lg")
              ? "rail-charge-heavy"
              : "rail-charge",
          );
        if (cue === "pdc" || cue === "cannon") weapons.add("flyby");
        if (mount.component.includes("flak")) weapons.add("flak");
      }
      soon.push(
        ...weapons,
        "seat",
        "pdc",
        "puff",
        "lock",
        "explosion",
        "cruise-on",
        "cruise-off",
      );
    }
    if (coupled(s)) {
      if (last?.cabin?.prefab && hasHood(last.cabin.prefab.doc))
        soon.push("glass-door-open", "glass-door-close");
      if (s.repairBays?.length || s.salvageDrones?.length)
        soon.push("hatch", "builder-clamp");
    }
    const floor = factory.update(s.factoryLines, (x, y, deck) =>
      placeOf(s, x, y, { deck }),
    );
    if (
      floor.machines?.some(
        (m) =>
          m.facility === "fabricator_sm" &&
          Number.isFinite(m.distance) &&
          Number.isFinite(m.muffle ?? 0),
      )
    )
      soon.push("machine-start", "batch-done");
    if (s.factoryLines?.length) soon.push("gate", "merge", "jam");
    const bay = last?.berth;
    if (
      bay &&
      bay.shipId === s.mountShipId &&
      !s.dead &&
      !s.eva &&
      !s.stationWays
    ) {
      if (bay.phase === "hold") soon.push("console");
      if (bay.pad) {
        preparePad(bay.phase, soon);
        if (inOwnHangar("pad", bay.phase))
          loops.push({
            kind: "own-hangar",
            level: 0.14,
            distance: 0,
            pan: 0,
            muffle: 0.28,
          });
      } else {
        if (bay.phase === "assigned") soon.push("dock-clamp");
        if (bay.phase === "clamping") soon.push("confirm");
        if (bay.phase === "docked") soon.push("dock-release");
        if (bay.collar && bay.phase === "releasing") soon.push("berth-push");
      }
    }
    if (last?.tractor) {
      soon.push("tractor-catch", "tractor-stop");
      loops.push({ kind: "tractor-hold", distance: 0, pan: 0, level: 0.51 });
    }
    return {
      loops,
      soon,
      ...floor,
      contactFloor: !s.dead && (s.interior || s.eva) ? underfoot(s) : undefined,
      surroundings:
        s.dead || s.eva
          ? undefined
          : s.stationWays
            ? onStation.surroundings()
            : shipRoom,
      fields: fieldBeds,
    };
  };
  let previous: SceneState | undefined,
    last: Feedback | undefined,
    mix: SoundState | undefined,
    plateStep = 0,
    stride = 0,
    armed = "",
    armedOutside = false;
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
  // The star is heard through the occupied hull. Never keep a reading across
  // a change of ship or system, an uncoupled listener, or a travel cut.
  const hearsStar = (s: SceneState, meta: Feedback) =>
    !!s.mountShipId && !meta.station && !s.stationWays && !s.dead && !s.eva;
  let opponent: string | undefined;
  let bayOpen: boolean | undefined;
  let areaMusic: AmbienceMusic | undefined;
  function update(s: SceneState, meta: Feedback) {
    if (
      !s.selfCharacterId ||
      s.selfCharacterId !== previous?.selfCharacterId ||
      s.mountShipId !== previous?.mountShipId ||
      s.dead ||
      !coupled(s)
    )
      bayOpen = undefined;
    const prev = previous,
      before = last;
    if (
      !s.selfCharacterId ||
      meta.entered === false ||
      s.dead ||
      s.mountShipId !== prev?.mountShipId ||
      s.selfCharacterId !== prev?.selfCharacterId ||
      meta.systemId !== before?.systemId
    ) {
      terminal = undefined;
      thunder.clear();
      inFields.clear();
    }
    previous = s;
    last = meta;
    // The world is built behind the character screen. Its hum, steps and music
    // wait for Play, so they neither sound there nor slow the first picture.
    if (!s.selfCharacterId || meta.entered === false) {
      pad();
      equipment.moment(undefined, false);
      lamps.moment([], undefined, 0);
      local = work(s);
      terminal = undefined;
      previous = last = mix = undefined;
      recent.clear();
      doors.clear();
      portal.clear();
      onStation.clear();
      gates.clear();
      factory.clear();
      walkers.clear();
      audio.update();
      return;
    }
    if (s.mountShipId !== prev?.mountShipId) {
      factory.clear();
      walkers.clear();
    }
    if (s.selfCharacterId !== prev?.selfCharacterId) {
      pad();
      equipment.moment(undefined, false);
      lamps.moment([], undefined, 0);
    }
    pad(
      !s.dead &&
        !s.eva &&
        !s.stationWays &&
        !meta.station &&
        s.mountShipId === meta.berth?.shipId &&
        meta.berth?.pad
        ? meta.berth
        : undefined,
    );
    listen(s, meta.cabin);
    local = work(s, meta.work, cabin?.roomAt(0, s.localX, s.localY));
    const eva = s.eva;
    let thrust = 0;
    if (eva) thrust = Math.min(1, Math.hypot(eva.forward, eva.strafe));
    else
      for (const a of s.flightActuators ?? [])
        if (Number.isFinite(a.throttle))
          thrust = Math.max(thrust, Math.min(1, a.throttle));
    const engines = propulsion(s, meta);
    const plant = plantRates(s, meta.engineSlots);
    if (
      plant.shieldRate &&
      s.shipSystems?.shields?.some(
        (row) =>
          row.powered && row.chargeHp < row.capacityHp && row.rechargePerS > 0,
      )
    ) {
      local.loops.push({
        kind: "coil-field",
        level: 0.21,
        rate: plant.shieldRate,
        distance: 0,
        pan: 0,
      });
    }
    if (engines)
      thrust = engines.drives.reduce(
        (level, d) => Math.max(level, d.throttle),
        0,
      );
    audio.update(
      (mix = {
        ...standing(s),
        reactorRate: plant.reactorRate,
        dialogue: meta.dialogue,
        star:
          hearsStar(s, meta) &&
          prev &&
          prev.mountShipId === s.mountShipId &&
          prev.selfCharacterId === s.selfCharacterId &&
          before?.systemId === meta.systemId
            ? mix?.star
            : undefined,
        radiation:
          hearsStar(s, meta) &&
          meta.radiation?.star &&
          meta.radiation.shipId === s.mountShipId
            ? meta.radiation
            : undefined,
        fieldDrive:
          !meta.station &&
          !s.stationWays &&
          !s.dead &&
          !eva &&
          s.mountShipId &&
          s.transitSpeed !== undefined
            ? {
                shipId: s.mountShipId,
                speed: s.transitSpeed,
                emergency: !!s.transitFall,
              }
            : undefined,
        jumpDrive:
          !meta.station &&
          !s.stationWays &&
          !s.dead &&
          !eva &&
          meta.jumpDrive?.shipId === s.mountShipId
            ? meta.jumpDrive
            : undefined,
        jump:
          prev &&
          prev.mountShipId === s.mountShipId &&
          prev.selfCharacterId === s.selfCharacterId
            ? mix?.jump
            : undefined,
        musicSystemId: meta.systemId,
        musicZone: musicZoneOf(s, meta, areaMusic),
        scene: eva ? "eva" : s.seated ? "helm" : "deck",
        thrust,
        drives: engines?.drives,
        jets: eva ? thrust : engines?.jets,
        exterior: !s.interior && !eva,
        pressureKpa: local.pressureRoom
          ? meta.work?.pressure.find(
              (r) => r.compartmentId === local.pressureRoom,
            )?.pressureKpa
          : undefined,
        helmetSealed: !s.dead && meta.helmetSealed,
        lowOxygen: !s.dead && meta.lowAir,
        hullContact: !s.dead && coupled(s),
        dead: s.dead,
        localPressureWarning:
          !!local.pressureRoom &&
          !!s.shipSystems?.pressureWarnings?.includes(local.pressureRoom),
        alarms: [
          ...(meta.incoming && !eva ? (["incoming"] as const) : []),
          ...(s.shipSystems?.pressureWarnings?.length && !eva
            ? (["oxygen"] as const)
            : []),
          ...(s.shipSystems?.power?.brownout ? (["warning"] as const) : []),
        ],
        breach: !eva && !!s.shipSystems?.losingAir,
        speed: Math.hypot(s.vx ?? 0, s.vy ?? 0),
        powered: meta.powered ?? true,
        cruise: meta.cruise,
      }),
    );
    // Prepare the weapon in hand, and again where the way it rings changes.
    const hand = ownWeapon(s, meta) ?? "";
    const where = !!eva;
    if (hand !== armed || where !== armedOutside) {
      if (hand !== armed) {
        audio.cancelWeapon(s.selfCharacterId);
        if (
          armed &&
          !sendsHandling(s, prev?.heldItem) &&
          prev?.selfCharacterId === s.selfCharacterId &&
          s.mountShipId === prev.mountShipId
        )
          audio.weapon({
            kind: "part",
            part: "holster",
            profile: weaponProfileOf(armed),
            characterId: s.selfCharacterId,
          });
      }
      armed = hand;
      armedOutside = where;
      audio.arm(hand && weaponProfileOf(hand));
    }
    const baseline =
      !prev ||
      !before ||
      s.selfCharacterId !== prev.selfCharacterId ||
      s.mountShipId !== prev.mountShipId;
    if (baseline) {
      emergencyAt = -Infinity;
      recent.clear();
      stride = 0;
    }
    const now = Date.now();
    const timely = (at: bigint) => Math.abs(Number(at) / 1000 - now) < 1500;
    const next =
      !baseline && prev && before && meta.systemId === before.systemId
        ? exchange(s, prev, meta, before, now)
        : undefined;
    if (next !== undefined) {
      opponent = next;
      audio.combatMusic?.();
    } else if (
      opponent !== undefined &&
      (baseline ||
        s.dead ||
        meta.systemId !== before?.systemId ||
        (opponent && !stillHere(opponent, s, meta)))
    ) {
      opponent = undefined;
      audio.combatMusic?.(false);
    }
    const hull = coupled(s) ? s.mountShipId : undefined;
    for (const e of s.mountEvents ?? []) {
      if (
        fresh("gun:" + e.key, e.activatedMicros, baseline) &&
        e.shipId === hull &&
        timely(e.activatedMicros)
      ) {
        const cue = battery(e.componentId ?? e.mountId);
        // The render clock follows each muzzle release, including hidden roof guns.
        if (s.mountAudio && (cue === "pdc" || cue === "cannon")) continue;
        play(cue, cue === "ship-laser" ? 0.83 : cue === "cannon" ? 0.8 : 1);
      }
    }
    for (const e of s.mountCharges ?? []) {
      if (
        fresh("charge:" + e.key, e.startedMicros, baseline) &&
        e.shipId === hull &&
        timely(e.startedMicros)
      )
        play(
          e.component.endsWith(".lg") ? "rail-charge-heavy" : "rail-charge",
          1,
        );
    }
    for (const e of s.shieldImpacts ?? []) {
      if (
        fresh("shield:" + e.key, e.activatedMicros, baseline) &&
        e.shipId === hull &&
        timely(e.activatedMicros)
      ) {
        // Lightning is not a fight.
        const lightning = s.shipLightning?.some(
          (l) => l.shipId === e.shipId && l.hitMicros === e.activatedMicros,
        );
        // A strike has its own sound, see field-sounds.ts.
        if (!lightning || !hasCue("strike-shield"))
          play("shield", 0.94, e.localX / 14, 0, plant.shieldRate ?? 1);
      }
    }
    for (const e of s.ordnanceImpacts ?? []) {
      if (
        fresh("blast:" + e.id, e.impactMicros, baseline) &&
        hull &&
        e.hit &&
        Math.hypot(e.x - s.x, e.y - s.y) <= e.radiusM &&
        timely(e.impactMicros)
      )
        play(
          "explosion",
          1 / (1 + Math.hypot(e.x - s.x, e.y - s.y) / 85),
          (e.x - s.x) / 90,
          0,
          1,
          { hullBlastM: Math.hypot(e.x - s.x, e.y - s.y) },
        );
    }
    // Weapon events from the renderer replace these triggers where it sends them.
    for (const a of s.combatActions ?? []) {
      const self = a.characterId === s.selfCharacterId;
      const seed = baseline || !prev?.interior;
      // Shot counters belong to the item and can reset on swap. The view
      // zeroes the sequence for shots fired outside this deck.
      const shot = a.shotSequence ? (a.shotMicros ?? a.shotSequence) : 0n;
      const { characterId } = a;
      const directed = !!s.weaponAudio && sendsEvents(a);
      const profile = weaponProfileOf(
        a.definitionId ||
          (self && meta.weaponDefinitionId) ||
          a.crewItemId ||
          undefined,
      );
      const { damage, family } = splitProfile(profile);
      const fired = fresh("shot:" + characterId, shot, seed);
      if (fired && !directed) {
        const place = self ? undefined : placeOf(s, a.originX, a.originY);
        if (a.mode === "thrown" && a.definitionId === "grenade") {
          // The arm and the pin; the charge itself is heard where it goes off.
          audio.weapon(
            {
              kind: "shot",
              profile: "ballistic.melee",
              action: "grenade",
              characterId,
            },
            place,
          );
          audio.weapon(
            { kind: "part", part: "dry", profile, characterId },
            place,
          );
        } else {
          audio.weapon(
            {
              kind: "shot",
              profile,
              characterId,
              action:
                a.definitionId === "stun-gun"
                  ? "stun"
                  : a.definitionId === "baton"
                    ? "baton"
                    : undefined,
            },
            place,
          );
          if (damage === "ballistic" && family !== "melee")
            audio.weapon(
              {
                kind: "part",
                part: "casing",
                profile,
                characterId,
                delay: family === "shotgun" ? 0.62 : 0.34,
              },
              place,
            );
        }
        // One spatial impact per accepted volley, even for a shotgun.
        const hit = a.points.find((p) => p[2] === 1);
        const end = hit ?? a.points[0];
        if (!self && end && a.mode !== "thrown" && family !== "melee")
          passing(
            s,
            profile,
            characterId,
            [a.originX, a.originY],
            [end[0], end[1]],
          );
        if (hit && a.mode !== "thrown") {
          const range = Math.hypot(hit[0] - a.originX, hit[1] - a.originY);
          audio.weapon(
            {
              kind: "impact",
              surface: struck(s, hit[0], hit[1]),
              profile,
              characterId,
              delay:
                family === "melee"
                  ? 0.055
                  : Math.min(0.09, 0.012 + range / 420),
            },
            placeOf(s, hit[0], hit[1], ON_WALL),
          );
        }
      }
      if (a.detonated && fresh("detonate:" + characterId, shot, seed))
        audio.weapon(
          { kind: "blast", profile, characterId },
          placeOf(s, a.landX, a.landY, ON_WALL),
        );
      if (fresh("reload:" + characterId, a.reloadSequence, seed) && !directed)
        playReload(
          audio,
          profile,
          characterId,
          self ? undefined : placeOf(s, a.originX, a.originY),
          a.definitionId,
        );
    }
    if (s.constructionDoors !== prev?.constructionDoors || baseline) {
      if (baseline) doors.clear();
      for (const d of s.constructionDoors ?? []) {
        const old = doors.get(d.openingId);
        if (old === 0 && d.fraction > 0) doorSound(s, d.openingId, "door-open");
        if (old === 1 && d.fraction < 1)
          doorSound(s, d.openingId, "door-close");
      }
      doors.clear();
      for (const d of s.constructionDoors ?? [])
        doors.set(d.openingId, d.fraction);
    }
    if (baseline || !prev || !before) return;
    if (
      s.stationWays?.visit === prev.stationWays?.visit &&
      s.interior &&
      prev.interior &&
      !eva &&
      !prev.eva
    ) {
      const hands = handCue(s, prev);
      if (hands) play(hands, hands === "body-fall" ? 0.68 : 0.48);
      if (
        !s.dead &&
        prev.crewmates?.length &&
        s.crewmates?.length &&
        s.crewmates !== prev.crewmates
      ) {
        const prior = new Map(prev.crewmates.map((c) => [c.id, c]));
        for (const mate of s.crewmates) {
          const old = prior.get(mate.id);
          if (!old || mate.eva || old.eva || !mate.connected || !old.connected)
            continue;
          const cue = handCue(mate, old);
          if (!cue) continue;
          const p = placeOf(s, mate.localX, mate.localY, {
            deck: onStation.deckAt(mate.elevation),
          });
          if (p.distance < STEPS_HEARD_M && p.muffle < 1)
            play(cue, 0.48 * falloff(p.distance), p.pan, 0, 1, {
              who: mate.id,
              muffle: p.muffle,
            });
        }
      }
    }
    // Only the listener’s accepted readings can raise these warnings.
    if (meta.fireRoom && meta.fireRoom !== before.fireRoom)
      play("alarm-air", 1, 0, 0, 0.8);
    if (meta.spraying && !before.spraying) play("air-loss", 0.42, 0, 0, 1.35);
    if (meta.detected && !before.detected) play("alarm-detected", 0.91);
    if (meta.lowAir && before.lowAir === false) play("alarm-air", 1);
    if (
      meta.helmetSealed !== undefined &&
      before.helmetSealed !== undefined &&
      meta.helmetSealed !== before.helmetSealed
    )
      play(meta.helmetSealed ? "visor-close" : "visor-open", 0.72);
    if (
      meta.lowMagazine &&
      before.lowMagazine === false &&
      s.combat?.itemId &&
      prev.combat?.itemId === s.combat.itemId &&
      (s.combat.shotSequence ?? 0n) > (prev.combat.shotSequence ?? 0n)
    )
      play("alarm-magazine", 0.78);
    if (meta.shield !== undefined && before.shield !== undefined) {
      if (meta.shield === 0 && before.shield > 0) play("shield-down", 1);
      else if (meta.shield > 0 && before.shield === 0) play("shield-up", 0.84);
      else if (meta.shield < 0.3 && before.shield >= 0.3)
        play("field-low", 0.9);
    }
    if (meta.tractor !== before.tractor)
      play(
        meta.tractor ? "tractor-start" : "tractor-stop",
        meta.tractor ? 0.72 : 0.69,
      );
    const bay = meta.berth,
      lastBerth = before.berth;
    if (
      bay &&
      bay.shipId === s.mountShipId &&
      !meta.station &&
      !before.station &&
      !s.stationWays &&
      !prev.stationWays &&
      !s.dead &&
      !prev.dead &&
      !eva &&
      !prev.eva
    ) {
      const same =
        lastBerth &&
        lastBerth.shipId === bay.shipId &&
        lastBerth.stationId === bay.stationId &&
        lastBerth.berthId === bay.berthId;
      // A reservation can be replaced while a ship is still flying. Only
      // the station's accepted motion through this berth can move the clamps.
      if (bay.phase === "assigned" && (!same || lastBerth.phase === "hold"))
        play("console", 0.55);
      else if (same && !bay.pad) {
        if (lastBerth.phase === "assigned" && bay.phase === "clamping")
          play("dock-clamp", 0.58);
        if (lastBerth.phase === "clamping" && bay.phase === "docked")
          play("confirm", 0.64);
        if (lastBerth.phase === "docked" && bay.phase === "releasing")
          play("dock-release", 0.55);
        if (
          bay.collar &&
          lastBerth.phase === "releasing" &&
          bay.phase === "departing"
        )
          play("berth-push", 0.64);
      }
    }
    if (s.interior && !s.eva && !s.dead && !s.seated) {
      // A new ground row alone could just be an item entering sight.
      const dropped = (before.mass ?? 0) - (meta.mass ?? Infinity);
      if (dropped > 0 && prev.groundItems && s.groundItems) {
        const item = s.groundItems.find(
          (g) =>
            g.reachable && !prev.groundItems!.some((old) => old.id === g.id),
        );
        if (item)
          play("item", 0.6, panOf(s, item.localX, item.localY), 0, 1, {
            contact: {
              surface: surfaceAt(
                s,
                item.localX,
                item.localY,
                onStation.deckAt(item.elevationM ?? 0),
              ),
              object: "shell",
              wet:
                !!s.stationWays &&
                onStation.wet(
                  item.localX,
                  item.localY,
                  onStation.deckAt(item.elevationM ?? 0),
                ),
              kg: dropped,
              speedMps: 3,
            },
          });
      }
      // The server commits the destination immediately and keeps the vault row
      // after touchdown. A second vault can replace it without ever clearing it.
      if (s.vault && s.vault.at !== prev.vault?.at) {
        const { over } = s.vault;
        play("vault", 0.68, 0, 0, 1, {
          contact: foot(surfaceAt(s, over.fromX, over.fromY), over.quick),
        });
        play("land", 0.76, 0, vaultSeconds(over), 1, {
          contact: foot(
            surfaceAt(s, over.toX, over.toY),
            false,
            true,
            false,
            !!s.stationWays && onStation.wet(over.toX, over.toY),
          ),
        });
      } else if (
        !s.vault &&
        !prev.vault &&
        meta.crouched !== before.crouched &&
        meta.crouched !== undefined &&
        before.crouched !== undefined
      )
        play(meta.crouched ? "crouch" : "stand", 0.49);
    }
    // Some scenes expose only the EVA hand-off. If a cycle was already
    // announced, its completion must not play the entire chamber a second time.
    if (s.airlockCycle) {
      if (s.airlockCycle.startedMicros !== prev.airlockCycle?.startedMicros)
        play(s.airlockCycle.direction === "in" ? "repressurize" : "airlock");
    } else if (!prev.airlockCycle && !prev.eva?.cycling) {
      if (eva && !prev.eva) play("airlock");
      else if (prev.eva && (!eva || eva.cycling)) play("repressurize");
    }
    if (s.evaDocking && prev.evaDocking) {
      const prior = prev.evaDocking.coupled;
      for (const [id, pose] of s.evaDocking.coupled) {
        if (!prior.has(id)) {
          play(
            "clamps",
            1 / (1 + Math.hypot(pose.x, pose.y) / 55),
            pose.x / 35,
          );
          break;
        }
      }
    }
    if (s.shipLogic && prev.shipLogic) {
      for (const [id, panel] of s.shipLogic.panels) {
        const prior = prev.shipLogic.panels.get(id);
        if (prior && panel.pressedMicros > prior.pressedMicros) {
          play("console", 0.55);
          break;
        }
      }
    }
    if (eva?.phase === "maglocked" && prev.eva?.phase === "free") play("land");
    if (!!s.seated !== !!prev.seated) play("seat");
    const onDeck = aboard(s) && aboard(prev);
    const lights = s.shipSystems?.lights,
      priorLights = prev.shipSystems?.lights;
    const outage =
      onDeck &&
      lights === "out" &&
      priorLights !== undefined &&
      priorLights !== "out";
    if (outage) {
      // Power can chatter around zero. Leave the contacts alone for the
      // same three seconds as the emergency lights in running-dark.ts.
      if (now - emergencyAt >= 3000) {
        play("power-loss", 0.66);
        play("breaker", 0.48, 0, 0.09, 1.21);
        emergencyAt = now;
      }
    } else if (
      meta.powered !== undefined &&
      before.powered !== undefined &&
      meta.powered !== before.powered &&
      coupled(s) &&
      coupled(prev)
    )
      play(meta.powered ? "power-up" : "power-down", 0.87);
    if (onDeck) {
      const old = before.repair,
        repair = meta.repair;
      if (repair && repair.characterId === s.selfCharacterId) {
        if (repair.targetId && repair.startedMicros !== old?.startedMicros)
          play("breaker", 0.51, 0, 0, 0.82);
        if (
          old?.targetId &&
          !repair.targetId &&
          repair.sequence > old.sequence
        ) {
          // The breached voxel count already supplies the seal for a hole.
          if (repair.outcome === "done") {
            if (old.targetId.startsWith("mount:")) play("hull-patch", 0.6);
          } else play("breaker", 0.34, 0, 0, 1.22);
        }
      }
    }
    if (meta.cruise !== before.cruise)
      play(meta.cruise ? "cruise-on" : "cruise-off");
    if (meta.locked && !before.locked) play("lock");
    else if (
      s.seated &&
      prev.seated &&
      before.contacts === 0 &&
      (meta.contacts ?? 0) > 0
    ) {
      const spot = meta.work?.bearing?.();
      if (spot && spot.systemId === meta.systemId && !s.stationWays && !s.eva) {
        const dx = spot.x - s.x,
          dy = spot.y - s.y,
          a = audio.cameraAlpha();
        play(
          "bearing",
          0.65,
          (dx * Math.sin(a) + dy * Math.cos(a)) /
            Math.max(1, Math.hypot(dx, dy)),
        );
      } else play("notify");
    }
    if (meta.error && meta.error !== before.error) {
      const empty = /empty|ammunition|reload|no compatible/i.test(meta.error);
      if (empty && !s.seated && meta.weaponDefinitionId) {
        if (!sendsHandling(s, s.heldItem))
          audio.weapon({
            kind: "part",
            part: "dry",
            profile: weaponProfileOf(ownWeapon(s, meta)),
            characterId: s.selfCharacterId,
          });
      } else play(empty ? "empty" : "error");
    }
    if (
      s.combat?.shotSequence &&
      (!s.interior || s.combat.presentation !== "scoped") &&
      s.combat.itemId === prev.combat?.itemId &&
      s.combat.shotSequence >
        (prev.combat?.shotSequence ?? s.combat.shotSequence) &&
      !s.combatActions?.some((a) => a.characterId === s.selfCharacterId)
    )
      audio.weapon({
        kind: "shot",
        profile: weaponProfileOf(
          ownWeapon(s, meta) ?? findCrewItem(s.heldItem)?.id ?? s.combat.itemId,
        ),
        characterId: s.selfCharacterId,
      });
    const systems = s.shipSystems,
      prior = prev.shipSystems;
    if (
      systems &&
      prior &&
      systems.shipId === prior.shipId &&
      systems.damage !== prior.damage
    ) {
      const health = new Map(prior.damage?.map((d) => [d.id, d.hp]));
      let far = false;
      for (const d of systems.damage ?? []) {
        if (d.hp >= (health.get(d.id) ?? d.maxHp)) continue;
        if (
          d.hp <= 0 &&
          !s.eva &&
          !s.stationWays &&
          s.mountShipId === systems.shipId
        ) {
          play("part-lost", 0.76);
          far = false;
          break;
        }
        const at = d.objectId && cabin?.mounts.get(d.objectId);
        if (at && Math.hypot(at[0] - s.localX, at[1] - s.localY) > 10)
          far = true;
        else {
          const hit = impactCue(d.objectId, meta.engineSlots);
          // The new impacts measure 3.4 LU above the old hull recording.
          play(hit, hit === "hull-hit" ? 0.68 : 0.46);
          far = false;
          break;
        }
      }
      if (far) play("frame", 0.56);
    }
    if (s.dead && !prev.dead) play("death");
    else if ((meta.health ?? Infinity) < (before.health ?? 0)) {
      play("hurt");
    }
    if (!local.material && (meta.mass ?? 0) > (before.mass ?? Infinity))
      play("pickup");
    if (
      s.heldItem &&
      s.heldItem !== prev.heldItem &&
      s.interior &&
      prev.interior
    ) {
      if (!meta.weaponDefinitionId) play("equip");
      else if (!sendsHandling(s, s.heldItem))
        audio.weapon({
          kind: "part",
          part: "equip",
          profile: weaponProfileOf(ownWeapon(s, meta)),
          characterId: s.selfCharacterId,
        });
    }
    if (s.shipLogic && prev.shipLogic)
      for (const [id, open] of s.shipLogic.doors) {
        if (prev.shipLogic.doors.get(id) === !open)
          doorSound(s, id, open ? "door-open" : "door-close");
      }
    const delta = Math.hypot(s.localX - prev.localX, s.localY - prev.localY);
    if (
      !s.dead &&
      !s.seated &&
      (!s.vault || s.vault.at === prev.vault?.at) &&
      ((s.interior && prev.interior) || eva?.walking) &&
      delta < 2
    ) {
      const ladder = !eva && onStation.onLadder();
      // One climbs far more than one goes forward.
      stride += delta * (ladder ? 3 : 1);
      const length = strideOf(s.sprinting);
      if (ladder && stride >= length) {
        stride %= length;
        play("ladder-foot", 0.55);
        play("ladder-hand", 0.4, 0, 0.16);
      } else if (stride >= length) {
        stride %= length;
        const surface = underfoot(s),
          carpet = surface === "carpet";
        if (!eva && onStation.loosePlates() && ++plateStep % 4 === 0)
          play("port-plate", 0.42, 0, 0.035);
        if (!eva && glassLies(s, s.localX, s.localY))
          play(
            "shards-step",
            GLASS.step * (s.sprinting ? 1.3 : s.crouched ? CROUCHED_STEP : 1),
          );
        play(
          eva
            ? "magboot"
            : surface === "grating"
              ? "grating"
              : carpet
                ? "soft-carpet"
                : "step",
          (carpet ? 0.53 : 0.63) *
            (s.sprinting ? 0.88 / 0.63 : s.crouched ? CROUCHED_STEP : 1),
          0,
          0,
          1,
          {
            contact: eva
              ? { surface, object: "steel", kg: 8, speedMps: 1.4 }
              : foot(
                  surface,
                  s.sprinting,
                  false,
                  !!s.crewAppearance?.equippedComponents &&
                    !s.crewAppearance.equippedComponents.boots,
                  !!s.stationWays && onStation.wet(s.localX, s.localY),
                ),
          },
        );
      }
    } else stride = 0;
    stepsOfOthers(s);
  }
  /** Weapon events from the renderer, sent on the frame the action is seen. */
  function weaponEvent(e: WeaponEvent) {
    const s = previous;
    if (!s || (e.ageMs ?? 0) > 150) return;
    // Stun gun, baton and grenade are heard from their accepted actions in `update`.
    if (e.profile.startsWith("close.")) return;
    const { characterId } = e;
    // The weapon's own sound; the look alone cannot say that it is suppressed.
    const profile = weaponSound(e.weaponId)
      ? weaponProfileOf(e.weaponId)
      : e.profile;
    const self = characterId === s.selfCharacterId;
    const place = self ? undefined : placeOf(s, e.x, e.y);
    const base = { profile, characterId };
    switch (e.kind) {
      case "shot":
      case "swing":
        audio.weapon({ ...base, kind: "shot" }, place);
        if (
          !self &&
          e.kind === "shot" &&
          e.endX !== undefined &&
          e.endY !== undefined
        )
          passing(s, profile, characterId, [e.x, e.y], [e.endX, e.endY]);
        return;
      case "impact":
        audio.weapon(
          {
            ...base,
            kind: "impact",
            surface: e.surface,
            material: e.material,
            ...((e.material === "floor" || e.material === "wall") && {
              surfaceId: surfaceAt(
                s,
                e.x,
                e.y,
                undefined,
                e.material === "wall",
              ),
            }),
          },
          placeOf(s, e.x, e.y, ON_WALL),
        );
        return;
      case "charge":
        if (e.phase === "cancel") audio.cancelWeapon(characterId);
        else
          audio.weapon(
            {
              ...base,
              kind: "part",
              part: "charge",
              seconds: e.durationMs / 1000,
              soft: e.phase === "refill",
            },
            place,
          );
        return;
      case "reload":
        audio.weapon({ ...base, kind: "part", part: e.step }, place);
        return;
      case "eject":
        audio.weapon(
          { ...base, kind: "part", part: e.vent ? "vent" : "eject" },
          place,
        );
        return;
      case "casing":
        audio.weapon(
          { ...base, kind: "part", part: "casing" },
          placeOf(s, e.x, e.y),
        );
        return;
      case "dry":
      case "equip":
      case "holster":
        audio.weapon({ ...base, kind: "part", part: e.kind }, place);
        return;
      case "throw":
        return;
      case "blast":
        audio.weapon({ ...base, kind: "blast" }, placeOf(s, e.x, e.y, ON_WALL));
    }
  }
  return Object.assign(update, {
    weaponEvent,
    mountAudio,
    /** Glass gives way before the eyes of the player. The hit itself is heard from its weapon. */
    paneMoment({ sound, x, y, elevationM }: PaneMoment) {
      const s = previous;
      if (!s || s.dead || !s.interior) return;
      const p = placeOf(s, x, y, {
        deck: s.stationWays ? onStation.deckAt(elevationM) : undefined,
        ...ON_WALL,
      });
      play(
        sound,
        (sound === "pane-crack" ? GLASS.crack : GLASS.burst) *
          falloff(p.distance),
        p.pan,
        0,
        1,
        { muffle: p.muffle },
      );
    },
    screen(
      sound: ScreenSound,
      glass: PageScreenPlace | undefined,
      text = false,
    ) {
      if (sound === "screen-leave" || sound === "screen-open")
        terminal = undefined;
      const s = previous;
      if (!s || !glass || s.dead || s.eva || !s.interior) return;
      const [x, y] = glass.at;
      const p = placeOf(s, x, y, { deck: glass.deck, reach: 0.3 });
      if (p.muffle >= 1 || p.distance > Math.max(3, glass.reachM + 1)) return;
      if (sound === "screen-open") terminal = { glass, text };
      play(
        glassCue(sound, glass.theme, text),
        (sound === "screen-line" ? 0.26 : 0.52) * falloff(p.distance),
        p.pan,
        0,
        glassRate(glass.theme),
        { muffle: p.muffle },
      );
    },
    starMoment(star: SoundState["star"]) {
      if (!previous || !last || !mix || !hearsStar(previous, last)) return;
      const old = mix.star;
      // The renderer runs every frame. A sub-perceptual change need not
      // resubmit the entire soundscape, including its preload list.
      if (
        old === star ||
        (old &&
          star &&
          old.id === star.id &&
          old.sort === star.sort &&
          Math.abs(old.near - star.near) < 0.002 &&
          Math.abs(old.sweep - star.sweep) < 0.002)
      )
        return;
      audio.update((mix = { ...mix, star }));
    },
    // The renderer tracks proximity to the actual cradles. Cargo-supplied
    // builders have no mount. A formation makes one sound on each edge.
    bayMoment(ship: string | undefined, open: boolean) {
      const s = previous;
      if (!ship || !s || s.mountShipId !== ship || !coupled(s) || s.dead) {
        bayOpen = undefined;
        return;
      }
      if (bayOpen === !open) {
        if (open) play("hatch", 0.46, 0, 0, 1.14);
        else play("builder-clamp", 0.48, 0, 0, 0.84);
      }
      bayOpen = open;
    },
    lampMoment(shown: readonly HeardLamp[], dt: number) {
      const s = previous;
      if (!s || !mix) return;
      const shipId = !s.dead && coupled(s) ? s.mountShipId : undefined;
      if (lamps.moment(shown, shipId, dt))
        audio.update((mix = { ...mix, ...standing(s) }));
    },
    equipmentMoment(
      effects: readonly ScreenEffect[] | undefined,
      active: boolean,
      ready: boolean,
    ) {
      if (!previous || !mix) return;
      const changed = equipment.moment(effects, active);
      if (!changed && visionReady === ready && receiver === active) return;
      visionReady = ready;
      receiver = active;
      audio.update((mix = { ...mix, ...standing(previous) }));
    },
    stationMoment(moment: StationMoment) {
      const s = previous;
      if (
        s?.stationWays &&
        mix &&
        !s.dead &&
        !s.eva &&
        onStation.moment(moment)
      )
        audio.update((mix = { ...mix, ...standing(s) }));
    },
    /** In each frame: the music and the storm of the area where the ship is. */
    areaMoment(area: AreaMoment) {
      const storm = Math.round(Math.min(1, area.storm) * 10) / 10,
        changed = storm !== stormy;
      stormy = storm;
      const beds = JSON.stringify(fieldBeds),
        s = previous,
        now = last,
        playing = mix,
        hears =
          s &&
          now &&
          playing &&
          !playing.jump &&
          !s.dead &&
          (coupled(s) || (s.eva && now.helmetSealed) || now.station);
      // The hull carries them: outside in a suit, or on a station, there is nothing of it.
      if (hears && coupled(s))
        inFields.moment(
          area,
          now?.radiation?.shipId === s.mountShipId ? now?.radiation : undefined,
        );
      else inFields.clear();
      if (storm && hears) {
        const inside =
          !!now.station ||
          !!s.stationWays ||
          (!s.eva &&
            s.interior &&
            (s.seated || !cabin || cabin.inside(s.localX, s.localY)));
        thunder.moment(area, {
          alpha: audio.cameraAlpha(),
          inside: !!inside,
          station:
            !!now.berth ||
            !!s.stations?.some(
              (p) => Math.hypot(p.x - area.x, p.y - area.y) < 950,
            ),
          busy: !!s.stationTalk?.busy || !!s.stationAlarm,
        });
      } else thunder.clear();
      const newBeds = beds !== JSON.stringify(fieldBeds);
      if (area.music === areaMusic && !changed && !newBeds) return;
      areaMusic = area.music;
      if (!previous || !last || !mix) return;
      const musicZone = musicZoneOf(previous, last, areaMusic);
      if (changed || newBeds || musicZone !== mix.musicZone)
        audio.update((mix = { ...mix, musicZone, ...standing(previous) }));
    },
    dockMoment(scene: StationDockingState | undefined) {
      const s = previous;
      if (!s || !mix) return;
      const cargo = scene?.cargo,
        row = cargo?.rows.find((r) => r.craneSpeed);
      const change = portal.dock(
        row?.craneSpeed ? { ...row, craneSpeed: row.craneSpeed } : undefined,
        cargo?.serverSeconds ?? 0,
        performance.now() / 1000,
        ([x, y]) => {
          const silent = { metres: Infinity, level: 0, pan: 0, muffle: 0 };
          if (!scene || s.dead || s.eva) return silent;
          if (s.stationWays) {
            const path = onStation.placeOf(s, x, Math.min(143.5, y), {
              deck: 2,
            });
            return {
              metres: path.metres,
              pan: panOf(s, path.x, path.y),
              muffle: path.shut,
              level: path.metres < 22 ? falloff(path.metres) : 0,
            };
          }
          if (
            scene.viewer?.phase !== "docked" ||
            scene.viewer.berthId !== row?.bayId
          )
            return silent;
          const way = atGates(s).placeOf(...stationToWorld(scene.pose, [x, y]));
          return way && way.metres < 22
            ? { ...way, muffle: 1, level: 0.5 * falloff(way.metres) }
            : silent;
        },
      );
      if (change) audio.update((mix = { ...mix, ...standing(s) }));
    },
    /** In each frame: what the gates in view do now. */
    gateMoment(scene: ReturnType<typeof jumpGateScene>) {
      if (!previous || !mix) return;
      const ship = previous.mountShipId;
      const phase = scene?.jump?.phase;
      const jump =
        phase === "travel" || phase === "build-up"
          ? phase
          : ship &&
              (last?.chargingDrive ||
                scene?.gates.some(
                  (g) => g.shipId === ship && g.phase === "charging",
                ))
            ? "build-up"
            : undefined;
      if (gates.moment(scene, atGates(previous)) || jump !== mix.jump)
        audio.update((mix = { ...mix, jump, ...standing(previous) }));
    },
    /** In each frame with machines in view. What they do changes without a word
     * from the server, so they are read a few times a second. */
    factoryMoment(lines: Parameters<typeof factory.moment>[0]) {
      factory.moment(lines);
      const now = performance.now();
      if (!previous || !mix || now < linesAt) return;
      linesAt = now + 250;
      audio.update((mix = { ...mix, ...standing(previous) }));
    },
  });
}
