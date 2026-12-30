import type { Scene } from "@babylonjs/core/scene";
import { GROUND_FAULT } from "@sidereal/content/item-effects";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  crewItem,
  type CrewItemDefinition,
} from "@sidereal/content/crew-items";
import type { VoxelFxPlayer, FxRay } from "./equipment/voxel-item-fx";
import { createVoxelItemVisual } from "./equipment/voxel-items";
import type { VoxelHeldItem } from "./crew/voxel-held-item";
import {
  closeWeapon,
  DRAW_SETTLE_S,
  GRENADE,
  HANDLING,
  STUN_GUN,
  weaponFeel,
  heardWeapon,
  weaponFeelId,
  type HitMaterial,
  type WeaponFeel,
} from "@sidereal/content/weapon-feel";
import type { HitSurfaceQuery } from "./hit-surface";
import { createCameraKick } from "./weapon-feel/camera-kick";
import {
  createWeaponInHand,
  type WeaponInHand,
} from "./weapon-feel/weapon-in-hand";
import { weaponFeelSettings } from "./weapon-feel/settings";

/**
 * One body's latest accepted combat action (the `visible_combat_actions` row), with the weapon's
 * r001 item resolved from its inventory definition by the client.
 */
export interface CombatActionState {
  characterId: string;
  definitionId?: string;
  shotMicros?: bigint;
  crewItemId: string | null;
  /** beam | pellets | melee | thrown */
  mode: string;
  shotSequence: bigint;
  /** Ship-local ray end points `[x, y, struck, height above support?]`. */
  points: readonly (readonly [number, number, number, number?])[];
  originX: number;
  originY: number;
  landX: number;
  landY: number;
  detonated: boolean;
  blastRadiusM: number;
  reloadSequence: bigint;
  stunSequence: bigint;
  /** The barrels started to turn then, and take so long to come up to speed. 0: at rest. */
  spinStart?: bigint;
  spinUpMs?: number;
}

interface Body {
  /** Ship-frame root of the body (x, elevation, -y). */
  root: TransformNode;
  held?: Pick<VoxelHeldItem, "muzzle" | "itemId"> &
    Partial<Pick<VoxelHeldItem, "visual">> & {
      playItem(...args: Parameters<VoxelHeldItem["playItem"]>): unknown;
      reload(...args: Parameters<VoxelHeldItem["reload"]>): unknown;
      /** "held", "stowed", or on its way there. */
      phase?: string | null;
    };
  /** The same accepted shot drives the upper-body clip and weapon effects. */
  shoot?: () => void;
  /** Plays a gesture once, stretched or squeezed to `lastsS` seconds. */
  play?: (clip: string, lastsS?: number) => void;
  /** Gives way to a blow that goes this way in the world. 1 is a rifle shot. */
  flinch?: (way: Vector3, strength: number) => void;
  /** Rig joints, for recoil. Without them the shot still shows. */
  joints?: ReadonlyMap<string, TransformNode>;
}
/** An effect at work on a body or a drone now (a timed `visible_active_effects` row). */
export interface BodyEffect {
  /** Another one for each start. */
  key: string;
  targetId: string;
  effect: string;
  /** In `performance.now()` milliseconds. */
  endsAt: number;
}
export interface CombatFxOptions {
  /** Something that moves at this ship-local point, so a hit there leaves no mark in the air. */
  onBody?: (x: number, y: number, shooterId: string) => HitMaterial | undefined;
  /** Who stands at this ship-local point. */
  bodyAt?: (x: number, y: number, shooterId: string) => string | undefined;
  /** Everybody within so many metres of this ship-local point. */
  bodiesNear?: (x: number, y: number, withinM: number) => readonly string[];
  /** Face of the structure an accepted end point lies on. */
  surface?: HitSurfaceQuery;
  /** Firing look (profile id) to show for an action, instead of its item's own. */
  look?: (action: CombatActionState) => string | undefined;
}
interface Seen {
  deck?: string;
  /** Once a real row disappears, its replacement is a new baseline. */
  row: "empty" | "present" | "missing";
  shot: bigint;
  reload: bigint;
  stun: bigint;
  spin: bigint;
  detonated: boolean;
  thrown?: { dispose(): void };
}

/** Beam height above the standing support (the server shot is planar; see remote-crew). */
const BEAM_HEIGHT_M = 1.3;
const THROW_SPEED_MPS = 11;
/** How hard a body gives way, where a rifle shot is 1. */
const BLOW = { blast: 1.8, stun: 1.1, melee: 1.1, least: 0.55, most: 1.7 };
/** Camera nudge of the weapon whose shot is a blow of 1, metres. */
const RIFLE_KICK_M = 0.014;
/** Speed of the barrel clip when they start and when they are ready; how long they wait for a shot
 * before they run down, and how long that takes. */
const SPIN_RATE = [0.35, 2] as const;
const SPIN_WAITS_S = 0.7;
const SPIN_DOWN_S = 0.8;

/** The end of a held thing that is furthest from the grip, in its own frame. */
const farEnds = new WeakMap<TransformNode, Vector3>();
function farEnd(root: TransformNode): Vector3 | undefined {
  const known = farEnds.get(root);
  if (known) return known;
  const lo = new Vector3(Infinity, Infinity, Infinity),
    hi = lo.scale(-1);
  const local = Matrix.Invert(root.computeWorldMatrix(true));
  for (const mesh of root.getChildMeshes()) {
    const place = mesh.computeWorldMatrix(true).multiply(local);
    for (const corner of mesh.getBoundingInfo().boundingBox.vectors) {
      const p = Vector3.TransformCoordinates(corner, place);
      lo.minimizeInPlace(p);
      hi.maximizeInPlace(p);
    }
  }
  if (!(hi.x >= lo.x)) return undefined;
  const end = lo.add(hi).scaleInPlace(0.5);
  const far = (["x", "y", "z"] as const)
    .map((axis) => ({
      axis,
      at: Math.abs(lo[axis]) > Math.abs(hi[axis]) ? lo[axis] : hi[axis],
    }))
    .reduce((a, b) => (Math.abs(b.at) > Math.abs(a.at) ? b : a));
  end[far.axis] = far.at;
  farEnds.set(root, end);
  return end;
}

/**
 * Turns accepted combat actions into r001 presentation: the shooter's item part clip (slide, pump,
 * barrel spin), muzzle flash, tracer / beam / stun arc to every server ray end, impact sparks,
 * reloads, a thrown charge's arc and its blast at the server's detonation, and stun crackle. The
 * first snapshot of a visible body (including an empty one) is its baseline.
 */
export function createCombatFx(
  scene: Scene,
  shipRoot: TransformNode,
  fx: VoxelFxPlayer,
  bodyOf: (characterId: string) => Body | undefined,
  options: CombatFxOptions = {},
) {
  const seen = new Map<string, Seen>();
  let disposed = false;
  let own: string | undefined;
  const kick = createCameraKick();
  // Recoil and weapon light for each body that has fired, rebuilt if its rig is replaced.
  const armed = new Map<
    string,
    { hand: WeaponInHand; joints: Body["joints"]; held: Body["held"] }
  >();
  const inHand = (id: string, body: Body | undefined) => {
    const old = armed.get(id);
    if (!body?.held) return undefined;
    if (
      old &&
      !old.hand.disposed &&
      old.joints === body.joints &&
      old.held === body.held
    )
      return old.hand;
    old?.hand.dispose();
    const { held, joints } = body;
    const hand = createWeaponInHand(scene, {
      joints,
      visual: () => held.visual,
    });
    armed.set(id, { hand, joints, held });
    return hand;
  };
  const itemOf = (id: string | null): CrewItemDefinition | undefined => {
    try {
      return id ? crewItem(id) : undefined;
    } catch {
      return undefined;
    }
  };
  /** What fired. An action names the model; the gun in the hand also has its look, and its silencer. */
  const firedItem = (action: CombatActionState) => {
    const item = itemOf(action.crewItemId),
      held = itemOf(bodyOf(action.characterId)?.held?.itemId ?? null);
    return item && held?.id === item.id ? held : item;
  };
  const feelOf = (
    item: CrewItemDefinition,
    action: CombatActionState,
  ): WeaponFeel | undefined => {
    const id =
      options.look?.(action) ?? weaponFeelId(item, action.definitionId);
    return id ? weaponFeel(id) : undefined;
  };
  const heard = (action: CombatActionState) => {
    const id = action.definitionId || action.crewItemId || undefined,
      item = id && firedItem(action);
    return item ? heardWeapon(item, id) : id;
  };
  /** The weapon a listener hears. A look that replaces its own brings its own sound. */
  const weaponId = (action: CombatActionState) =>
    options.look?.(action) ? undefined : heard(action);
  const toShip = (world: Vector3) =>
    Vector3.TransformCoordinates(
      world,
      Matrix.Invert(shipRoot.computeWorldMatrix(true)),
    );
  const inShip = (world: { position: Vector3; direction: Vector3 }) => ({
    position: toShip(world.position),
    direction: Vector3.TransformNormal(
      world.direction,
      Matrix.Invert(shipRoot.computeWorldMatrix(true)),
    ).normalize(),
  });
  const socket = (body: Body | undefined) => {
    const world = body?.held?.muzzle();
    return world && inShip(world);
  };
  const muzzleOf = (body: Body | undefined, action: CombatActionState) => {
    const initial = socket(body);
    if (initial && body?.held) {
      const held = body.held;
      const id = held.itemId;
      return {
        ...initial,
        follow: () =>
          !disposed &&
          held.itemId === id &&
          !body.root.isDisposed() &&
          body.root.isEnabled()
            ? socket(body)
            : undefined,
      };
    }
    const y = (body?.root.position.y ?? 0) + BEAM_HEIGHT_M;
    const first = action.points[0];
    const position = new Vector3(action.originX, y, -action.originY);
    const direction = first
      ? new Vector3(first[0], y, -first[1]).subtract(position).normalize()
      : new Vector3(0, 0, -1);
    return { position, direction };
  };

  /** Barrels on their way up to speed, by shooter. */
  const spins = new Map<string, { stop: (quiet?: boolean) => void }>();
  /** The barrels turn faster and faster until the first shot, or run down when none comes. */
  const spinUp = (action: CombatActionState) => {
    const id = action.characterId,
      item = firedItem(action),
      body = bodyOf(id),
      feel = item && feelOf(item, action),
      seconds = (action.spinUpMs ?? 0) / 1000;
    spins.get(id)?.stop(false);
    if (!body?.held || !feel || !seconds) return;
    const { held } = body,
      itemId = held.itemId,
      visual = held.visual,
      clip = visual?.partClip("fire"),
      { position } = muzzleOf(body, action);
    const tell = (phase: "start" | "cancel") =>
      fx.feel.emit({
        characterId: id,
        profile: feel.id,
        weaponId: weaponId(action),
        kind: "charge",
        phase,
        durationMs: seconds * 1000,
        x: position.x,
        y: -position.z,
      });
    let t = 0,
      down = false;
    clip?.start(true, SPIN_RATE[0]);
    tell("start");
    const step = scene.onBeforeRenderObservable.add(() => {
      const dt = Math.min(0.1, scene.getEngine().getDeltaTime() / 1000);
      if (held.itemId !== itemId || held.visual !== visual) return stop();
      t += dt;
      // Nobody fired: they run down.
      if (!down && t > seconds + SPIN_WAITS_S) {
        down = true;
        tell("cancel");
      }
      const up = Math.min(1, t / seconds),
        rate = down
          ? SPIN_RATE[1] * (1 - (t - seconds - SPIN_WAITS_S) / SPIN_DOWN_S)
          : SPIN_RATE[0] + (SPIN_RATE[1] - SPIN_RATE[0]) * up * up;
      if (rate <= 0.05) return stop(false);
      if (clip) clip.speedRatio = rate;
    });
    function stop(say = !down) {
      if (spins.get(id) !== entry) return;
      spins.delete(id);
      scene.onBeforeRenderObservable.remove(step);
      if (clip) {
        clip.speedRatio = 1;
        clip.stop();
      }
      if (say) tell("cancel");
    }
    const entry = { stop };
    spins.set(id, entry);
  };

  const shot = (action: CombatActionState, entry: Seen) => {
    const item = firedItem(action);
    const body = bodyOf(action.characterId);
    if (!item) return;
    spins.get(action.characterId)?.stop(false);
    if (item.id !== "grenade" && body?.root.isEnabled()) body.shoot?.();
    body?.held?.playItem("fire");
    const muzzle = muzzleOf(body, action);
    const at = (p: readonly [number, number, number, number?]) =>
      new Vector3(
        p[0],
        p[3] === undefined
          ? muzzle.position.y
          : (body?.root.position.y ?? 0) + p[3],
        -p[1],
      );
    if (action.mode === "thrown") {
      const launched = item.id !== "grenade";
      if (launched) {
        const feel = feelOf(item, action);
        if (feel) inHand(action.characterId, body)?.fire(feel);
      } else body?.play?.("throw", GRENADE.throwS);
      entry.thrown?.dispose();
      const to = new Vector3(
        action.landX,
        (body?.root.position.y ?? 0) + 0.1,
        -action.landY,
      );
      const from = muzzle.position.clone();
      const flightS = Math.max(
        0.25,
        Math.min(
          launched ? 0.45 : 1.1,
          Vector3.Distance(from, to) / THROW_SPEED_MPS,
        ),
      );
      let node: TransformNode | undefined;
      let cancelled = false;
      const start = performance.now();
      const arc = launched
        ? 0.18
        : Math.min(1.2, 0.3 + Vector3.Distance(from, to) * 0.1);
      const step = scene.onBeforeRenderObservable.add(() => {
        if (!node) return;
        const u = Math.min(1, (performance.now() - start) / 1000 / flightS);
        Vector3.LerpToRef(from, to, u, node.position);
        node.position.y += 4 * arc * u * (1 - u);
        if (u < 1) node.rotation.x += 0.3;
      });
      const deck = body?.root.position.y ?? 0;
      fx.feel.fuse(
        action.characterId,
        () => (cancelled || disposed ? undefined : (node?.position ?? from)),
        deck,
      );
      const holder = new TransformNode("combat-fx-thrown", scene);
      holder.parent = shipRoot;
      entry.thrown = {
        dispose() {
          cancelled = true;
          scene.onBeforeRenderObservable.remove(step);
          holder.dispose();
        },
      };
      void createVoxelItemVisual(scene, holder, "grenade")
        .then((visual) => {
          if (cancelled) return visual.dispose();
          node = visual.root;
          node.position.copyFrom(from);
        })
        .catch(() => undefined);
      return;
    }
    const rays: FxRay[] = action.points.map((p) => ({
      end: at(p),
      struck: p[2] === 1,
      deckY: body?.root.position.y,
    }));
    rays.forEach((ray, i) => {
      if (!ray.struck) return;
      const [x, y, , height = BEAM_HEIGHT_M] = action.points[i];
      ray.surface = options.onBody?.(x, y, action.characterId);
      if (ray.surface) return;
      const face = options.surface?.(
        [action.originX, action.originY],
        [x, y],
        height,
      );
      ray.surface = face?.material;
      ray.normal = face?.normal;
    });
    const feel = feelOf(item, action);
    const blow =
      action.mode === "melee"
        ? BLOW.melee
        : feel
          ? Math.min(
              BLOW.most,
              Math.max(BLOW.least, Math.sqrt(feel.kick.metres / RIFLE_KICK_M)),
            )
          : BLOW.least;
    const pellets = new Map<string, number>();
    for (const [x, y, struck] of action.points) {
      const id = struck === 1 && options.bodyAt?.(x, y, action.characterId);
      if (id) pellets.set(id, (pellets.get(id) ?? 0) + 1);
    }
    // Pellets share the blow: one that grazes somebody does not throw them back like all of them.
    for (const [id, count] of pellets) {
      const to = bodyOf(id)?.root.position;
      if (to)
        flinch(
          id,
          to.x - action.originX,
          -to.z - action.originY,
          blow * Math.sqrt(count / action.points.length),
        );
    }
    if (action.mode === "melee") {
      // The body swings on its own for every accepted hit; the light follows the end of the weapon.
      const root = body?.held?.visual?.root;
      const end = root && farEnd(root);
      const read = () =>
        end && !disposed && !root.isDisposed() && root.isEnabled()
          ? {
              position: toShip(
                Vector3.TransformCoordinates(
                  end,
                  root.computeWorldMatrix(true),
                ),
              ),
              direction: muzzle.direction,
            }
          : undefined;
      fx.melee(
        item,
        end ? { ...muzzle, ...read(), follow: read } : muzzle,
        rays,
        action.characterId,
      );
      return;
    }
    if (!feel) {
      fx.shot(item, muzzle, rays, { shooterId: action.characterId });
      if (closeWeapon(item.id) === "stun-gun")
        inHand(action.characterId, body)?.push(STUN_GUN.recoil);
      return;
    }
    const hand = inHand(action.characterId, body);
    // The flash starts from where the weapon is now; the recoil it causes follows.
    fx.shot(item, muzzle, rays, {
      shooterId: action.characterId,
      profile: feel.id,
      definitionId: weaponId(action),
      eject: hand
        ? () => {
            const pose = hand.eject();
            return pose && inShip(pose);
          }
        : undefined,
      vent:
        hand && feel.heat.vent
          ? () => {
              // It may have changed hands or been swapped while its shooter paused.
              const pose =
                body?.held?.itemId === item.id ? hand.vent() : undefined;
              return pose && inShip(pose);
            }
          : undefined,
    });
    hand?.fire(feel);
    if (action.characterId === own && !weaponFeelSettings(scene).reducedMotion)
      kick.push(feel.kick, muzzle.direction);
  };

  /** Struck by something that goes this way in the ship. */
  const flinch = (id: string, dx: number, dy: number, strength: number) =>
    bodyOf(id)?.flinch?.(
      Vector3.TransformNormal(
        new Vector3(dx, 0, -dy),
        shipRoot.computeWorldMatrix(),
      ),
      strength,
    );

  /** A charge going off near the player pushes the view away from it. */
  const shake = (at: Vector3) => {
    const me = own && bodyOf(own)?.root.position;
    if (!me || weaponFeelSettings(scene).reducedMotion) return;
    const near = 1 - Vector3.Distance(me, at) / GRENADE.kickReachM;
    if (near > 0)
      kick.push(
        { ...GRENADE.kick, metres: GRENADE.kick.metres * near },
        at.subtract(me),
      );
  };

  // Drawing and putting away, seen from the weapon itself. A body is watched from its first row on.
  const carried = new Map<string, { since: number; what: string }>();
  let clock = 0;
  const poseOf = (body: Body): { position: Vector3; direction: Vector3 } => {
    const seen = socket(body);
    if (seen) return seen;
    const held = body.held?.visual?.root;
    const position = held
      ? toShip(held.computeWorldMatrix(true).getTranslation())
      : body.root.position.add(new Vector3(0, BEAM_HEIGHT_M, 0));
    return { position, direction: new Vector3(0, -1, 0) };
  };
  const gunOf = (body: Body, itemId: string | null, definitionId?: string) => {
    const item = itemOf(itemId);
    const id = item && weaponFeelId(item, definitionId);
    return id && body.held ? weaponFeel(id) : undefined;
  };
  function watch(id: string) {
    const body = bodyOf(id);
    const { phase, itemId } = body?.held ?? {};
    if (!body || !itemId || (phase !== "held" && phase !== "stowed")) return;
    const what = `${itemId}|${phase}`;
    const old = carried.get(id);
    if (old?.what === what) return;
    carried.set(id, { since: old?.since ?? clock, what });
    // Coming into view, or arriving with it, is not a draw.
    if (!old || clock - old.since < 1.2 || !body.root.isEnabled()) return;
    const feel = gunOf(body, itemId);
    if (!feel) return;
    const drawn = phase === "held";
    fx.feel.handle(drawn ? "equip" : "holster", feel, id, poseOf(body), itemId);
    const settle = () => {
      const now = bodyOf(id);
      if (disposed || now?.held?.phase !== phase || now.held.itemId !== itemId)
        return;
      inHand(id, now)?.handle(feel, drawn ? HANDLING.draw : HANDLING.stow);
    };
    if (drawn) fx.feel.later(DRAW_SETTLE_S, settle);
    else settle();
  }
  const watcher = scene.onBeforeRenderObservable.add(() => {
    clock += Math.min(0.1, scene.getEngine().getDeltaTime() / 1000);
    for (const id of seen.keys()) watch(id);
  });

  const effectEnds = new Map<string, number>();
  return {
    /** Fires, knock-outs and shields. Each is drawn until its time is over or its row changes. */
    syncEffects(list: readonly BodyEffect[]) {
      if (disposed) return;
      const before = new Set(effectEnds.keys());
      for (const { key, targetId, effect, endsAt } of list) {
        const known = before.delete(key);
        effectEnds.set(key, endsAt);
        if (known) continue;
        const at = () => {
          const root = bodyOf(targetId)?.root;
          return !disposed &&
            performance.now() < (effectEnds.get(key) ?? 0) &&
            root &&
            !root.isDisposed() &&
            root.isEnabled()
            ? root.position
            : undefined;
        };
        const place = at();
        // Out of sight now. It is looked at again with the next change of the list.
        if (!place) {
          effectEnds.delete(key);
          continue;
        }
        if (effect === "burning") fx.feel.burning(targetId, at);
        else if (effect === "shield") fx.feel.shielded(targetId, at);
        else if (effect === "groundfault")
          fx.feel.groundFault(targetId, place, GROUND_FAULT.radiusM);
        else if (effect === "knockout") {
          fx.feel.knocked(targetId, at);
          // The accepted stun of a character draws its own charge.
          if (!seen.get(targetId)?.stun) fx.feel.stunned(at);
        }
      }
      for (const key of before) effectEnds.delete(key);
    },
    /** The player's own trigger on an empty weapon. Nothing was sent and nothing was fired. */
    dry(characterId: string) {
      const body = bodyOf(characterId);
      if (disposed || body?.held?.phase !== "held") return;
      const { itemId } = body.held;
      const feel = gunOf(body, itemId);
      if (!itemId || !feel) return;
      fx.feel.handle("dry", feel, characterId, poseOf(body), itemId);
      inHand(characterId, body)?.handle(feel, HANDLING.dry);
    },
    sync(
      actions: readonly CombatActionState[],
      ownId?: string,
      crew?: readonly {
        id: string;
        deckId?: string;
        connected: boolean;
        shotSequence: bigint;
      }[],
      deck?: string,
      drones: readonly CombatActionState[] = [],
    ) {
      if (disposed) return;
      const changedViewer = own !== ownId;
      own = ownId;
      // A rig can outlive visibility while it fades, or arrive after a shot.
      // Use the same admitted bodies as the deck, never the loaded meshes.
      const visible = new Map<
        string,
        { deckId?: string; shotSequence?: bigint }
      >();
      const rows = new Map<string, CombatActionState>();
      if (ownId) visible.set(ownId, { deckId: deck });
      for (const mate of crew ?? [])
        if (mate.connected) visible.set(mate.id, mate);
      for (const action of actions) {
        rows.set(action.characterId, action);
        // Standalone effect players have no separate crew list.
        if (!crew) visible.set(action.characterId, { deckId: deck });
      }
      for (const drone of drones) {
        visible.set(drone.characterId, { deckId: deck });
        rows.set(drone.characterId, drone);
      }
      for (const [id, entry] of seen) {
        const body = visible.get(id);
        if (!changedViewer && body && body.deckId === entry.deck) {
          if (entry.row !== "present" || rows.has(id)) continue;
          // Lost the action subscription while the body remained in view.
          entry.row = "missing";
        } else seen.delete(id);
        entry.thrown?.dispose();
        spins.get(id)?.stop(false);
        armed.get(id)?.hand.dispose();
        armed.delete(id);
        carried.delete(id);
      }
      for (const [id, body] of visible) {
        const action = rows.get(id);
        const entry = seen.get(id);
        if (!entry || entry.row === "missing") {
          // A look already reporting a shot can precede its action row.
          if (!action && (entry || body.shotSequence)) continue;
          seen.set(id, {
            deck: body.deckId,
            row: action ? "present" : "empty",
            shot: action?.shotMicros ?? action?.shotSequence ?? 0n,
            reload: action?.reloadSequence ?? 0n,
            stun: action?.stunSequence ?? 0n,
            spin: action?.spinStart ?? 0n,
            detonated: action?.detonated ?? false,
          });
          continue;
        }
        if (!action) continue;
        entry.row = "present";
        // Counters belong to individual guns. A deck-redacted zero or an
        // older copy from a room handoff must never rewind the last shot.
        const shotId = action.shotMicros ?? action.shotSequence;
        if (shotId > entry.shot && action.shotSequence > 0n) {
          entry.shot = shotId;
          entry.detonated = action.detonated;
          shot(action, entry);
        }
        const turning = action.spinStart ?? 0n;
        if (turning !== entry.spin) {
          entry.spin = turning;
          if (turning) spinUp(action);
          else spins.get(action.characterId)?.stop();
        }
        if (action.reloadSequence > entry.reload) {
          entry.reload = action.reloadSequence;
          const body = bodyOf(action.characterId);
          body?.held?.reload();
          const item = firedItem(action);
          const feel = item && feelOf(item, action);
          if (feel && body)
            fx.feel.reload(
              feel,
              action.characterId,
              () => (body.root.isDisposed() ? undefined : body.root.position),
              weaponId(action),
            );
        }
        if (action.stunSequence > entry.stun) {
          entry.stun = action.stunSequence;
          const body = bodyOf(action.characterId),
            root = body?.root;
          body?.play?.("stagger");
          if (root)
            fx.feel.stunned(() =>
              root.isDisposed() || !root.isEnabled()
                ? undefined
                : root.position,
            );
        }
        if (
          shotId === entry.shot &&
          action.mode === "thrown" &&
          action.detonated &&
          !entry.detonated
        ) {
          entry.detonated = true;
          entry.thrown?.dispose();
          entry.thrown = undefined;
          const deck = bodyOf(action.characterId)?.root.position.y ?? 0;
          const at = new Vector3(action.landX, deck + 0.12, -action.landY);
          fx.feel.blast(action.characterId, at, deck, action.blastRadiusM);
          shake(at);
          for (const id of options.bodiesNear?.(
            action.landX,
            action.landY,
            action.blastRadiusM,
          ) ?? []) {
            const to = bodyOf(id)?.root.position;
            if (to)
              flinch(id, to.x - action.landX, -to.z - action.landY, BLOW.blast);
          }
        }
      }
    },
    /** The shooter's own view nudge for this frame. False while at rest. */
    cameraKick(dt: number, out: Vector3) {
      if (!kick.step(dt, out)) return false;
      Vector3.TransformNormalToRef(out, shipRoot.computeWorldMatrix(), out);
      return true;
    },
    dispose() {
      disposed = true;
      scene.onBeforeRenderObservable.remove(watcher);
      for (const spin of [...spins.values()]) spin.stop(false);
      for (const { hand } of armed.values()) hand.dispose();
      armed.clear();
      for (const entry of seen.values()) entry.thrown?.dispose();
      seen.clear();
    },
  };
}
