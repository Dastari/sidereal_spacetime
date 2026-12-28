import { qualityOf } from "../quality-presets";
/**
 * The guns on the roof and the struts of a station (#490), from the kit that ships and stations share.
 * Which weapon a mount has comes from the station's services.
 *
 * Every part is an instance of one mesh for its weapon, distance and lamps, so all guns
 * of a kind that are in the same state cost one draw for each part.
 */
import "@babylonjs/core/Meshes/instancedMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { plainPartId } from "@sidereal/content/technology";
import type { StationPlan } from "@sidereal/content/station-plan";
import { STATION_ARM_TOP_M } from "@sidereal/content/station-services";
import {
  createGunMaterials,
  plasmaTurret,
  type GunMaterials,
  gunKitPiece,
  loadGunKitPiece,
  turretFor,
  type GunKitNode,
  type GunNode,
  type GunState,
} from "../gun-kit";
import { canAppear } from "../appear-fade";
import { machineCover } from "../machine-damage";
import { setMeshRole } from "../mesh-roles";
import { alwaysOpens } from "../see-player";
import { createAtRest } from "../station/at-rest";
import { stationGunOrigins } from "../station-gun-origins";

/** A gun looks ahead again so long after its last shot. */
const REST_AFTER_S = 8;
/** How fast it turns to a target and back, per second. */
const TURN_RATE = 14,
  RETURN_RATE = 1.5;
/** How far the barrels slide back with a shot, metres, and how fast they go and return. */
const RECOIL_M: Readonly<Record<string, number>> = {
  "laser-cannon.lg": 0.19,
  "autocannon.lg": 0.42,
  "autocannon.xl": 0.56,
  "point-defense.md": 0.06,
};
const KICK_RATE = 45,
  SLIDE_RATE = 7;
/** Rotary barrels: turns per second while they fire, and how fast they run up and down. */
const SPIN_TURNS = 6,
  SPIN_RATE = 3;
/** Without power the barrels sink, slowly. */
const SUNK_RAD = (-8 * Math.PI) / 180,
  SINK_RATE = 2;
/** Pixels for a metre at which the far version is drawn, and the near one again. */
const FAR_BELOW = 10,
  NEAR_ABOVE = 12;

/** Goes towards a goal; true while it moved. */
const ease = (
  from: number,
  to: number,
  share: number,
  still: number,
): [value: number, moved: boolean] =>
  from === to
    ? [to, false]
    : Math.abs(to - from) < still
      ? [to, true]
      : [from + (to - from) * share, true];

export function createStationGuns(
  scene: Scene,
  parent: TransformNode,
  plan: StationPlan,
  factionId?: string,
  load: typeof loadGunKitPiece = loadGunKitPiece,
) {
  const root = new TransformNode("station-guns", scene);
  root.parent = parent;
  const materials = createGunMaterials(scene, factionId),
    rest = createAtRest("station-guns", root, true);
  let plasmaMaterials: GunMaterials | undefined;
  interface Gun {
    id: string;
    component: string;
    mount?: string;
    /** Hidden with the roof while the player is inside. */
    onRoof: boolean;
    nodes: Readonly<Record<GunNode, TransformNode>>;
    turn: number;
    to: number;
    shotAt: number;
    /** 0 at rest, 1 all the way back. */
    slide: number;
    spin: number;
    sunk: number;
    firing: boolean;
    far: boolean;
    /** What is drawn now, and all copies made so far, by lamps and distance. */
    cover?: Mesh;
    look: string;
    looks: Map<string, InstancedMesh[]>;
  }
  const guns = new Map<string, Gun>();
  for (const [id, { component, ...at }] of stationGunOrigins(plan)) {
    const node = (name: string, below: TransformNode) => {
      const made = new TransformNode(`station-gun:${id}:${name}`, scene);
      made.parent = below;
      return made;
    };
    const mount = turretFor(component),
      frame = node("frame", root),
      yaw = node("yaw", frame),
      pitch = node("pitch", yaw),
      barrel = node("barrel", pitch),
      spin = node("spin", barrel);
    frame.position.set(at.x, at.deck, at.z);
    frame.rotation.y = at.rest;
    yaw.position.y = gunKitPiece(mount ?? "")?.sockets["socket.gun"]?.[1] ?? 0;
    pitch.position.fromArray(gunKitPiece(component)?.pivot ?? [0, 0, 0]);
    guns.set(id, {
      id,
      component,
      mount,
      onRoof: at.deck !== STATION_ARM_TOP_M,
      nodes: { frame, yaw, pitch, barrel, spin },
      turn: 0,
      to: 0,
      shotAt: -Infinity,
      slide: 0,
      spin: 0,
      sunk: 0,
      firing: false,
      far: false,
      look: "",
      looks: new Map(),
    });
  }
  /** Meshes to copy, by piece and distance, then by lamps. */
  const loaded = new Map<string, Map<GunKitNode, Mesh>>(),
    lit = new Map<string, Mesh>();
  let disposed = false,
    last: number | undefined;
  const loads = [];
  for (const id of new Set(
    [...guns.values()].flatMap(({ component, mount }) => [
      component,
      ...(mount ? [mount] : []),
    ]),
  ))
    for (const far of [false, true])
      loads.push(
        load(scene, id, far).then(
          (parts) => {
            if (disposed) for (const mesh of parts.values()) mesh.dispose();
            else loaded.set(`${id}:${far}`, parts);
          },
          () => {
            // The arm stands without its gun; the shots are drawn all the same.
          },
        ),
      );
  /** The copies of a gun for a look, or none while its files are on the way. */
  function copies(gun: Gun, state: GunState, far: boolean) {
    const out: InstancedMesh[] = [];
    const plasma = plasmaTurret(gun.component);
    for (const piece of [gun.component, gun.mount]) {
      if (!piece) continue;
      const parts = loaded.get(`${piece}:${far}`);
      if (!parts) return;
      for (const [node, mesh] of parts) {
        const key = `${plasma ? "plasma:" : ""}${piece}:${far}:${node}:${state}`;
        let source = lit.get(key);
        if (!source) {
          source = mesh.clone(key, null)!;
          const palette = plasma
            ? (plasmaMaterials ??= createGunMaterials(scene, factionId, true))
            : materials;
          source.material = palette.of(state);
          source.isVisible = false;
          source.isPickable = false;
          source.layerMask = 0x0fffffff;
          // The copies are drawn with the shader of this one, and it hangs below nothing.
          alwaysOpens(canAppear(setMeshRole(source, "environment")));
          lit.set(key, source);
        }
        const copy = source.createInstance(`station-gun:${gun.id}:${key}`);
        // Side guns have more nodes; they stand on no ring of a station.
        copy.parent = gun.nodes[node as GunNode];
        copy.isPickable = false;
        alwaysOpens(setMeshRole(copy, "environment"));
        out.push(copy);
      }
    }
    return out;
  }
  function show(gun: Gun, state: GunState) {
    // A look whose files are still missing leaves the gun as it is.
    for (const far of [gun.far, !gun.far]) {
      const look = `${state}:${far}`;
      if (look === gun.look) return false;
      let parts = gun.looks.get(look);
      if (!parts) {
        parts = copies(gun, state, far);
        if (!parts) continue;
        gun.looks.set(look, parts);
      }
      for (const mesh of gun.looks.get(gun.look) ?? []) mesh.setEnabled(false);
      for (const mesh of parts) mesh.setEnabled(true);
      gun.look = look;
      return true;
    }
    return false;
  }
  return {
    /** When all files are there, or did not come. */
    loaded: Promise.all(loads),
    /** For the weapon effects: which guns fire, and how far each is turned from its rest. */
    aim(
      active: ReadonlySet<string>,
      headings: ReadonlyMap<string, number>,
      seconds: number,
    ) {
      for (const id of active) {
        const gun = guns.get(id);
        if (!gun) continue;
        gun.firing = true;
        gun.shotAt = seconds;
      }
      for (const [id, turn] of headings) {
        const gun = guns.get(id);
        if (!gun || !Number.isFinite(turn)) continue;
        gun.to = turn;
        gun.shotAt = seconds;
      }
    },
    /** True while something changed or moves. `powered`: false when no gun can shoot.
     * `seen`: all from space, only those on struts while the roof is not drawn. */
    update(
      seconds: number,
      reduced: boolean,
      stationPowered = true,
      seen: "all" | "struts" | "none" = "all",
      broken?: readonly string[],
      detached?: readonly string[],
    ): boolean {
      const dt = Math.min(0.1, Math.max(0, seconds - (last ?? seconds)));
      last = seconds;
      let changed = false;
      const camera = scene.activeCamera,
        across =
          qualityOf(scene).technology * scene.getEngine().getRenderHeight();
      for (const gun of guns.values()) {
        const { yaw, pitch, barrel, spin, frame } = gun.nodes;
        const drawn = seen === "all" || (seen === "struts" && !gun.onRoof);
        if (frame.isEnabled(false) !== drawn) {
          frame.setEnabled(drawn);
          changed = true;
        }
        const back = seconds - gun.shotAt > REST_AFTER_S;
        if (back) gun.to = 0;
        if (camera) {
          const away = Math.hypot(
              camera.globalPosition.x - frame.absolutePosition.x,
              camera.globalPosition.y - frame.absolutePosition.y,
              camera.globalPosition.z - frame.absolutePosition.z,
            ),
            pixels =
              across / (2 * Math.max(1, away) * Math.tan(camera.fov / 2));
          gun.far = pixels < (gun.far ? NEAR_ABOVE : FAR_BELOW);
        }
        const gone = !!detached?.includes(gun.id),
          failed = gone || broken?.includes(gun.id),
          powered = stationPowered && !failed;
        const state: GunState = !powered
          ? "off"
          : gun.firing
            ? "firing"
            : back
              ? "idle"
              : "tracking";
        if (show(gun, state)) changed = true;

        // The short way round; without power it stays where it is.
        const left = Math.atan2(
          Math.sin(gun.to - gun.turn),
          Math.cos(gun.to - gun.turn),
        );
        if (powered && Math.abs(left) >= 1e-3) {
          gun.turn += reduced
            ? left
            : left * Math.min(1, dt * (back ? RETURN_RATE : TURN_RATE));
          yaw.rotation.y = gun.turn;
          changed = true;
        }
        const share = (rate: number) => (reduced ? 1 : Math.min(1, dt * rate));
        let moved: boolean;
        [gun.sunk, moved] = ease(
          gun.sunk,
          powered ? 0 : SUNK_RAD,
          share(SINK_RATE),
          1e-3,
        );
        if (moved) {
          pitch.rotation.x = gun.sunk;
          changed = true;
        }
        // A fault leaves a torn casing. A gun shot off the station
        // leaves only its fixed ring until the next refit.
        if (yaw.isEnabled(false) === gone) {
          yaw.setEnabled(!gone);
          changed = true;
        }
        if (!gone && failed && !gun.cover && gun.look) {
          gun.cover = machineCover(yaw, gun.looks.get(gun.look)!, true, gun.id);
          if (gun.cover) {
            alwaysOpens(setMeshRole(gun.cover, "environment"));
            changed = true;
          }
        } else if ((!failed || gone) && gun.cover) {
          gun.cover.dispose();
          gun.cover = undefined;
          changed = true;
        }
        const kicked = !failed && gun.firing && !reduced;
        [gun.slide, moved] = ease(
          gun.slide,
          kicked ? 1 : 0,
          share(kicked ? KICK_RATE : SLIDE_RATE),
          0.01,
        );
        if (moved) {
          barrel.position.z =
            gun.slide * (RECOIL_M[plainPartId(gun.component)] ?? 0);
          changed = true;
        }
        if (loaded.get(`${gun.component}:${gun.far}`)?.has("spin")) {
          [gun.spin] = ease(gun.spin, kicked ? 1 : 0, share(SPIN_RATE), 0.01);
          if (gun.spin) {
            spin.rotation.z += gun.spin * SPIN_TURNS * 2 * Math.PI * dt;
            changed = true;
          }
        }
        gun.firing = false;
      }
      // The guns that nobody uses are one draw, however many parts and weapons they have.
      if (
        rest.update(
          [...guns.values()].flatMap((gun) => gun.looks.get(gun.look) ?? []),
        )
      )
        changed = true;
      return changed;
    },
    dispose() {
      disposed = true;
      rest.dispose();
      root.dispose();
      for (const mesh of lit.values()) mesh.dispose();
      for (const parts of loaded.values())
        for (const mesh of parts.values()) mesh.dispose();
      plasmaMaterials?.dispose();
      materials.dispose();
    },
  };
}
