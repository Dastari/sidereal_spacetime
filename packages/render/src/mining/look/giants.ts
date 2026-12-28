import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateDisc } from "@babylonjs/core/Meshes/Builders/discBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import {
  behindMouth,
  giantPlan,
  inHeart,
  type GiantHeart,
  type GiantShell,
} from "@sidereal/sim/giant-asteroid";
import { smooth } from "@sidereal/sim/rock-noise";
import { answersPing } from "../../sensor-ping/answers";
import { setMeshRole } from "../../mesh-roles";
import { fadeableMaterial } from "../../station/fade";
import { GIANT_PARTS } from "./cave";
import { rockLookOf, rockMaterial, rockMesh } from "./material";
import type { PackedRock } from "./job";
import { createRockBuilder, type RockBuilder } from "./rock-builder";

/** A giant asteroid as the server tells of it. */
export interface SeenGiant {
  id: string;
  x: number;
  y: number;
  shellJson: string;
  /** Empty for those who cannot look in: then it is a rock with a bay. */
  heartJson: string;
}
/** What it does to the picture of somebody who is inside. */
export interface GiantInside {
  /** 0 to 1: how far the upper part is gone. */
  open: number;
  /** 0 at the entrance, 1 where no daylight comes. */
  dark: number;
}
/** The upper part goes away in this time, and comes back so many metres farther out than it went. */
const OPEN_S = 0.5,
  BACK_M = 6,
  /** Metres behind the entrance to where it is dark. */
  DAYLIGHT_M = 85;

type Parts = Partial<Record<(typeof GIANT_PARTS)[number], Mesh>>;
interface Entry {
  seen: SeenGiant;
  shell: GiantShell;
  heart?: GiantHeart;
  root: TransformNode;
  parts: Parts;
  /** With its inside? */
  whole: boolean;
  /** While something is made. Its worker is its own: this takes seconds, and cuts of rocks do not wait. */
  builder?: RockBuilder;
  ordered: string;
  warming?: Mesh[];
}

export function createGiants(scene: Scene, parent: TransformNode) {
  const entries = new Map<string, Entry>();
  let paint: ReturnType<typeof createPaint> | undefined,
    inside: Entry | undefined,
    open = 0;
  function createPaint() {
    const stone = rockLookOf(scene).stone,
      within = rockMaterial(scene),
      /** Within, as seen from outside: only what shines is seen. */
      dim = rockMaterial(scene),
      lid = rockMaterial(scene),
      black = new StandardMaterial("giant-black", scene),
      /** Under everything, so that no star is seen through the rock. */
      night = setMeshRole(
        CreateDisc("giant-night", { radius: 1400, tessellation: 24 }, scene),
        "environment",
      );
    dim.albedoColor = new Color3(0.07, 0.07, 0.08);
    black.disableLighting = true;
    black.emissiveColor = Color3.Black();
    black.backFaceCulling = false;
    for (const material of [dim, lid, black]) fadeableMaterial(material);
    night.material = black;
    night.rotation.x = Math.PI / 2;
    night.position.y = -70;
    night.isPickable = false;
    night.parent = parent;
    return {
      ...{ within, dim, lid, black, night },
      light: stone.environmentIntensity,
      dispose() {
        night.dispose();
        for (const material of [within, dim, lid, black]) material.dispose();
      },
    };
  }
  function drop(entry: Entry) {
    entry.builder?.dispose();
    entry.root.dispose();
    entries.delete(entry.seen.id);
    if (inside === entry) inside = undefined;
  }
  /** Build the rough interior as soon as it is authorised. Crossing the threshold
   * must never cancel and restart a worker that is already drawing it. */
  function order(entry: Entry) {
    const { seen, shell, heart } = entry,
      key = seen.shellJson + seen.heartJson;
    if (entry.ordered === key) return;
    // Whatever it was busy with is out of date.
    entry.builder?.dispose();
    entry.ordered = key;
    const builder = (entry.builder = createRockBuilder()),
      build = (rough: boolean) =>
        builder.build(
          { kind: "giant", plan: giantPlan(shell, heart), rough },
          () => 0,
          (rocks) => {
            if (rocks.length === GIANT_PARTS.length) {
              take(entry, rocks);
              // These materials are hidden on approach. Start their real shader
              // variants now, before the first frame of the opening.
              const { cut, behind } = entry.parts;
              entry.warming = [
                ...(cut ? [cut] : []),
                ...(behind ? [behind] : []),
                paint!.night,
              ];
              entry.whole = !!heart;
              if (rough) return void build(false);
            }
            builder.dispose();
            entry.builder = undefined;
          },
        );
    build(true);
  }
  function take(
    { parts, root }: Entry,
    rocks: readonly (PackedRock | undefined)[],
  ) {
    const { within, lid, dim, black } = (paint ??= createPaint());
    GIANT_PARTS.forEach((name, i) => {
      parts[name]?.dispose();
      delete parts[name];
      const rock = rocks[i];
      if (!rock?.indices.length) return;
      const mesh = rockMesh(
        rock,
        {
          ...{ lower: lid, upper: lid, ceiling: dim },
          ...{ inside: within, cut: within },
          behind: within,
        }[name],
      );
      if (name === "behind") mesh.material = black;
      mesh.parent = root;
      parts[name] = mesh;
    });
  }
  function show(entry: Entry, off: number) {
    const { lower, upper, ceiling, inside: walls, cut, behind } = entry.parts;
    for (const mesh of [lower, upper, ceiling]) {
      if (!mesh) continue;
      mesh.visibility = 1 - off;
      mesh.setEnabled(off < 1);
    }
    if (walls) walls.material = off ? paint!.within : paint!.dim;
    cut?.setEnabled(off > 0);
    behind?.setEnabled(off > 0);
    if (behind) behind.visibility = off;
  }
  return {
    /** `at`: the middle of the picture, where the player or their ship is. Undefined for who is outside. */
    update(
      giants: readonly SeenGiant[],
      at: { x: number; y: number },
      dt: number,
    ): GiantInside | undefined {
      if (!giants.length && !entries.size) return;
      const left = new Set(entries.keys());
      for (const seen of giants) {
        left.delete(seen.id);
        let entry = entries.get(seen.id);
        if (entry && entry.seen.shellJson !== seen.shellJson) {
          drop(entry);
          entry = undefined;
        }
        if (!entry) {
          entry = {
            // Its inside is read below, also when it is told from the start.
            seen: { ...seen, heartJson: "" },
            shell: JSON.parse(seen.shellJson) as GiantShell,
            root: answersPing(
              new TransformNode("giant-asteroid", scene),
              "rock",
              { clearOnly: true },
            ),
            ...{ parts: {}, whole: false, ordered: "" },
          };
          entry.root.parent = parent;
          entries.set(seen.id, entry);
        }
        // Who has seen the inside knows it, also when they are out again.
        if (seen.heartJson && seen.heartJson !== entry.seen.heartJson) {
          entry.heart = JSON.parse(seen.heartJson) as GiantHeart;
          entry.seen = seen;
        } else
          entry.seen = {
            ...seen,
            heartJson: seen.heartJson || entry.seen.heartJson,
          };
        order(entry);
        if (entry.warming?.length)
          entry.warming = entry.warming.filter((mesh) => !mesh.isReady(true));
        entry.root.position.set(seen.x - at.x, 0, at.y - seen.y);
      }
      for (const id of left) drop(entries.get(id)!);

      let now: Entry | undefined;
      for (const entry of entries.values()) {
        const { shell, heart, seen, whole } = entry,
          own = { x: at.x - seen.x, y: at.y - seen.y };
        if (
          whole &&
          heart &&
          (inHeart(shell, heart, own) ||
            // An angled camera can be behind the lip before the helm crosses
            // the threshold. Start the dots in the last open stretch.
            (seen.heartJson &&
              shell.mouth
                .slice(-2)
                .some(
                  (p) =>
                    Math.hypot(own.x - p.x, own.y - p.y) <
                    p.r + (inside === entry ? BACK_M : 0),
                )) ||
            (inside === entry &&
              Math.abs(behindMouth(shell, own)) <
                BACK_M + shell.mouth.at(-1)!.r &&
              behindMouth(shell, own) > -BACK_M))
        )
          now = entry;
      }
      if (now) inside = now;
      const step = Math.min(dt / OPEN_S, 0.25);
      open = Math.min(1, Math.max(0, open + (now ? step : -step)));
      if (!open) inside = undefined;
      for (const entry of entries.values())
        if (paint) show(entry, entry === inside ? open : 0);
      if (paint) {
        paint.night.setEnabled(open > 0);
        paint.night.visibility = open;
      }
      if (!inside) return;
      const { shell, seen } = inside,
        from = { x: at.x - seen.x, y: at.y - seen.y },
        dark = open * smooth(0, DAYLIGHT_M, behindMouth(shell, from));
      paint!.within.environmentIntensity = paint!.light * (1 - 0.88 * dark);
      return {
        ...{ open, dark },
      };
    },
    /** Nothing is being made any more. */
    get idle() {
      return [...entries.values()].every(({ builder }) => !builder);
    },
    dispose() {
      for (const entry of [...entries.values()]) drop(entry);
      paint?.dispose();
    },
  };
}
export type Giants = ReturnType<typeof createGiants>;
