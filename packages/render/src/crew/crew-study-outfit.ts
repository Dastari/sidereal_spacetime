import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import {
  fitStudyHair,
  fitStudyPack,
  type PackFit,
  flightlinePaint,
  flightlineUrl,
  loadFlightlinePart,
} from "./crew-flightline";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  CREW_STUDY,
  crewStudyEquipment,
  crewStudyHair,
  crewStudyPartFile,
  crewStudyUrl,
  type StudyPartRequest,
} from "@sidereal/content/crew-study";
import { ARSENAL_PARTS } from "@sidereal/content/crew-arsenal";
import { flowingHair } from "./crew-hair-motion";
import { createArmorMotion } from "./crew-armor-motion";
import { paintCheckBand } from "./crew-check-band";
import {
  acceptsBones,
  createVisorMotion,
  fitBehindVisor,
  type VisorEvent,
} from "./crew-visor";
import type { CrewAppearance } from "./appearance";
import { resolveCrewAppearance, schemeColours } from "./appearance";
import type { createVoxelCrewVisual } from "./voxel-crew";
import { lateFiles } from "../late-files";
import { cutToRegions, partitionCrewTriangles } from "./voxel-crew-regions";
import { studyCrewPalette, studyMaterials } from "./crew-study-materials";
import {
  composeCrewFace,
  hexToRgb255,
  loadCrewFaceAtlas,
} from "./crew-study-face";
import { fitNeckwear, neckwearWidth } from "./crew-neckwear";
import { toneCrewEmissive } from "./voxel-crew-outfit";
import { framePassed } from "../mesh-readiness";
import { getWebGPUPipelinePrewarm } from "../webgpu-pipeline-prewarm";
import {
  crewWardrobeItem,
  isPlainClothing,
} from "@sidereal/content/crew-wardrobe";

/** These packs rise behind the head, where a hanging tail has no way out. */
const HIGH_PACKS = new Set(["back.eva_jetpack"]);
const highPack = (id: string) =>
  HIGH_PACKS.has(id) || !!ARSENAL_PARTS[id]?.highPack;
// The sculpted styles have no trimmed cut. Their voxel twin supplies it.
const TRIMMED_TWIN: Record<string, string> = {
  "groom.high_ponytail": "hair.high_ponytail",
  "groom.twin_tails": "hair.twin_tails",
};

/**
 * What shows at the joints of armour worn without a uniform. Armour that names its own cloth also
 * shows it over basic clothing, which every player starts in.
 */
function underSuit(
  slot: "chest" | "legs",
  id: string | undefined,
  uniform: "none" | "plain" | "own",
) {
  if (!id || uniform === "own") return;
  const arsenal = ARSENAL_PARTS[id];
  if (arsenal?.under) return arsenal.under;
  if (uniform === "plain") return;
  if (arsenal) return "uniform.civilian";
  if (!id.startsWith(`armor.${slot}.`)) return;
  return id === `armor.${slot}.t3` ? "uniform.marine" : "uniform.civilian";
}

type Crew = Awaited<ReturnType<typeof createVoxelCrewVisual>>;
type Attachment = {
  id: string;
  covers: string[];
  recolor(): void;
  stow(on: boolean): void;
  visor?: ReturnType<typeof createVisorMotion>;
  motion?: ReturnType<typeof createArmorMotion>;
  pack?: PackFit;
  fitHair?: ReturnType<typeof fitStudyHair>;
  widen?: ReturnType<typeof fitNeckwear>;
  occlude(regions: ReadonlySet<string>): void;
  dispose(): void;
};
type Wanted = StudyPartRequest & {
  mode?: string;
  state?: string;
  /** Cut to the opening of a helmet with its visor open. */
  behindVisor?: boolean;
  /** Colours in place of the part's own: the cloth under a set. */
  palette?: Readonly<Record<string, string>>;
};

// Dedicated eyewear uses the helmet slot. The recon helmet also has its
// own pair of night-vision lenses in the authored mesh.
function coversVisor(helmet?: string, visor?: string) {
  const shell = helmet && CREW_STUDY.parts[helmet];
  return (
    helmet?.startsWith("visor.") ||
    (shell && shell.hair_mode === "hidden" && !!shell.palette.visor) ||
    (helmet === "headwear.nv_helmet" && visor === "visor.nv_goggles")
  );
}

function fabricPalette(
  appearance: CrewAppearance,
  id: string,
  own?: Wanted["palette"],
) {
  const gear = appearance.equippedComponents;
  const plain = [gear?.uniform, gear?.boots].some(
    (item) =>
      isPlainClothing(item) && crewWardrobeItem(item!)?.study?.id === id,
  );
  // The starter pack always takes its owner's colours, as in the bag and on the floor (`looseLook`).
  const scheme = plain || id === "back.field";
  return studyCrewPalette(
    scheme ? { ...appearance, ...schemeColours(appearance) } : appearance,
    { ...CREW_STUDY.parts[id].palette, ...own },
  );
}
/** Colours of one worn part on this wearer: its own ones, where the wearer chose none. */
export function garmentPalette(
  appearance: CrewAppearance,
  id: string,
  own?: Wanted["palette"],
) {
  const palette = fabricPalette(appearance, id, own);
  // Vacuum gear reuses the pilot cut and heavy boots. Match by the actual
  // item, so mixed loadouts retain the other role's paint.
  const gear = appearance.equippedComponents;
  const helmet =
    id === "headwear.eva_helmet" && gear?.helmet === "wardrobe-suit-helmet";
  const pack = id === "back.eva_jetpack";
  const suit = id === "uniform.pilot" && gear?.uniform === "wardrobe-suit-body";
  const boots = id === "boots.heavy" && gear?.boots === "wardrobe-suit-boots";
  const gloves =
    id === "gloves.flight" && gear?.uniform === "wardrobe-suit-body";
  if (helmet || pack || suit || boots || gloves) {
    palette.suit_primary = appearance.suit ?? "#edf4ff";
    palette.suit_secondary = appearance.trim ?? "#304577";
    palette.accent = appearance.insignia ?? "#ff9425";
    palette.dark = appearance.accent ?? "#171c36";
    palette.signal = appearance.light ?? "#43deff";
  }
  if (helmet) {
    palette.visor = appearance.visor ?? "#0c3067";
    palette.emit = appearance.light ?? "#ff9425";
  }
  if (pack) {
    palette.metal = appearance.suit ?? "#cfddf8";
    palette.emit = appearance.light ?? "#12bfff";
    palette.emit_b = appearance.light ?? "#ff9425";
  }
  if (id === "headwear.medic_helmet") {
    palette.emit = appearance.light ?? "#3376ad";
  }
  // An issued uniform says who somebody works for, so the wearer's own colours do not reach it.
  if (ARSENAL_PARTS[id]?.issue)
    Object.assign(palette, ARSENAL_PARTS[id].palette);
  if (CREW_STUDY.parts[id]?.ownGlow) {
    const { emit, emit_b } = CREW_STUDY.parts[id].palette;
    if (emit) palette.emit = emit;
    if (emit_b) palette.emit_b = emit_b;
  }
  // T1 is a shared asymmetric pair. Pick up the matching sleeve/trim swatches
  // from the actual department garment when available.
  if (id === "armor.shoulders.t1") {
    const owned = appearance.equippedComponents;
    const role = owned?.chest && crewStudyEquipment("chest", owned.chest)?.id;
    const uniform =
      owned?.uniform && crewStudyEquipment("uniform", owned.uniform)?.id;
    const layer = role?.startsWith("uniform.") ? role : uniform;
    if (layer && layer.startsWith("uniform.")) {
      const fabric = fabricPalette(appearance, layer);
      palette.suit_primary = fabric.suit_primary;
      palette.suit_secondary = fabric.suit_secondary;
    }
  }
  return palette;
}

/** Successful loaded parts own coverage. Requests retain old visibility until they settle. */
export function createStudyCrewOutfit(
  scene: Scene,
  crew: Crew,
  options: {
    onChange?: () => void;
    load?: (url: string) => Promise<AssetContainer>;
    face?: false;
    /** Called on every frame of a visor move, for views that sleep between changes. */
    onFrame?: () => void;
    /** A visor starts to open or close. The sound follows this. */
    onVisor?: (event: VisorEvent) => void;
    /** Skip WebGPU prewarm and readiness probes for hidden temporary fitting rigs. */
    skipPrewarm?: boolean;
  } = {},
) {
  let disposed = false;
  let pending = 0;
  let appearance: CrewAppearance = {};
  let paletteKey = "";
  let hairState = "stand";
  const isGone = () =>
    disposed || scene.isDisposed || crew.root.isDisposed() || !!crew.disposed;
  /** The helmet whose wearer's face has been seen. Its hair stays loaded, for the next time. */
  let opened: string | undefined;
  let seated = false;
  let visorOpen = false;
  let faceKey = "";
  // Edits to marks, expression and colour share the current face sheets.
  let sheets:
    | { variant: string; pending: ReturnType<typeof loadCrewFaceAtlas> }
    | undefined;
  let faceGeneration = 0;
  const wanted = new Map<string, string>();
  const generations = new Map<string, number>();
  const active = new Map<string, Attachment>();
  const prewarmCancels = new Map<string, () => void>();
  const PREWARM_WAIT_FRAMES = 20;
  const PREWARM_WAIT_MS = 500;
  const cancelSlotPrewarm = (slot: string) => {
    const cancel = prewarmCancels.get(slot);
    if (cancel) {
      prewarmCancels.delete(slot);
      cancel();
    }
  };
  const rests = ["hair.1", "hair.2"].map((name) => {
    const joint = crew.joints.get(name);
    return {
      joint,
      q: joint?.rotationQuaternion?.clone(),
      p: joint?.position.clone(),
    };
  });
  const fitHeadwear = () => {
    // Only stow the visor once the outer mesh loads. It remains available
    // immediately when the helmet is removed.
    const visor = active.get("visor");
    const helmet = active.get("helmet")?.id;
    const integrated = coversVisor(helmet, visor?.id);
    visor?.stow(integrated);
    const neck = active.get("neck");
    if (neck) {
      const width = neckwearWidth(
        neck.id,
        [...active.values()].map((part) => part.id),
      );
      neck.stow(width === null);
      neck.widen?.(width ?? 0);
    }
    const hair = active.get("hair");
    const pack = active.get("back")?.pack;
    const loose = !seated && hairState === "stand" && !pack?.tall;
    const packed = !!pack && loose;
    hair?.fitHair?.(packed ? pack : undefined);
    crew.setHairMotion(
      hair?.fitHair && flowingHair(hair.id) && loose ? hair.id : undefined,
      packed,
    );
  };
  /** Hair stays until the helmet that hides it is there: nobody is bald in between. */
  const leaving = new Set<string>();
  let covering = false;
  const changed = () => {
    if (isGone()) return;
    fitHeadwear();
    // Owned clothing stays intact until covering equipment has actually loaded.
    active
      .get("uniform")
      ?.occlude(
        new Set(
          [...active]
            .filter(
              ([slot]) =>
                slot !== "uniform" && slot !== "hair" && slot !== "facial",
            )
            .flatMap(([, part]) => part.covers),
        ),
      );
    const covers = new Set([...active.values()].flatMap((part) => part.covers));
    const visor = active.get("helmet")?.visor;
    if (visor?.faceShown) covers.delete("head");
    crew.setHeadCut(!!visor?.faceShown);
    // Hair can load while the visored helmet it replaces is still worn, so an
    // open hat has to bring it back.
    for (const slot of ["hair", "facial"])
      active.get(slot)?.stow(!!visor && !visor.faceShown);
    crew.setStudyCoverage(covers);
    crew.setHiddenRegions(
      [...covers].filter(
        (region) =>
          region === "head" || region === "hands" || region === "hair",
      ) as ("head" | "hands" | "hair")[],
    );
    toneCrewEmissive(crew.root.getChildMeshes());
    options.onChange?.();
  };
  const load = (file: string) =>
    options.load
      ? options.load(crewStudyUrl(file))
      : loadFlightlinePart(scene, file);
  function sync(
    slot: string,
    request: Wanted | undefined,
    female: boolean,
    recolor: boolean,
  ) {
    const file =
      request &&
      crewStudyPartFile(request.id, female, request.mode, request.state);
    const key =
      request && file
        ? JSON.stringify([
            file.file,
            request.id,
            request.regions,
            request.mode,
            female,
            request.behindVisor,
            request.palette,
          ])
        : "";
    if ((wanted.get(slot) ?? "") === key) {
      if (recolor) active.get(slot)?.recolor();
      return;
    }
    wanted.set(slot, key);
    const generation = (generations.get(slot) ?? 0) + 1;
    generations.set(slot, generation);
    cancelSlotPrewarm(slot);
    leaving.delete(slot);
    if (!file || !request) {
      if (covering && active.has(slot) && /^(hair|facial)$/.test(slot)) {
        leaving.add(slot);
        return;
      }
      active.get(slot)?.dispose();
      active.delete(slot);
      changed();
      return;
    }
    pending++;
    void load(file.file)
      .then(async (container) => {
        if (isGone() || generations.get(slot) !== generation) {
          container.dispose();
          return;
        }
        const meshes = container.meshes.filter(
          (mesh) => mesh.getTotalVertices() > 0,
        );
        if (
          !meshes.length ||
          container.skeletons.length !== 1 ||
          !acceptsBones(
            container.skeletons[0],
            crew.joints,
            CREW_STUDY.parts[request.id].visor,
          )
        ) {
          container.dispose();
          throw new Error(`Incompatible study part ${request.id}`);
        }
        if (request.regions && !cutToRegions(meshes, request.regions)) {
          container.dispose();
          throw new Error(`Empty study regions for ${request.id}`);
        }
        if (request.behindVisor) fitBehindVisor(meshes);
        const part = CREW_STUDY.parts[request.id];
        const swatches = meshes.flatMap((mesh) => {
          const apply = mesh instanceof Mesh && flightlinePaint(mesh);
          return apply ? [apply] : [];
        });
        const repaint = (palette: Record<string, string>) =>
          swatches.forEach((paint) => paint(palette));
        const initialPaletteKey = paletteKey;
        const initial = garmentPalette(appearance, request.id, request.palette);
        repaint(initial);
        paintCheckBand(request.id, meshes);
        if (isGone() || generations.get(slot) !== generation) {
          container.dispose();
          return;
        }
        const unattach = crew.attachPart(container);
        let committed = false;
        try {
          const registry = studyMaterials(
            container.materials,
            initial,
            part.families,
          );
          const covers = request.regions
            ? part.covers.filter((region) => request.regions!.includes(region))
            : [...part.covers];
          covers.push(...(part.covers_by_mode?.[request.mode ?? "full"] ?? []));
          // Staged crew can be hidden until entry completes. Preserve only each part’s own flag.
          const enabled = meshes.map((mesh) => mesh.isEnabled(false));
          const prewarm = options.skipPrewarm
            ? undefined
            : getWebGPUPipelinePrewarm(scene);
          if (prewarm?.supported && scene.getFrameId() > 0) {
            // Keep the previous part visible while WebGPU compiles the new part's
            // main-pass and shadow-map pipelines asynchronously (e.g. @seated hair at helm).
            for (const mesh of meshes) mesh.setEnabled(false);
            options.onChange?.();
            for (const mesh of meshes) mesh.isReady(true);
            prewarm.enqueueShadowCasters(meshes, "eva");
            const deadline = performance.now() + PREWARM_WAIT_MS;
            for (let wait = 0; wait < PREWARM_WAIT_FRAMES; wait++) {
              const mainReady = prewarm.ensureMeshReady(meshes, "eva");
              const shadowsSettled = prewarm.pendingForTag("eva").total === 0;
              const remainingMs = deadline - performance.now();
              if ((mainReady && shadowsSettled) || remainingMs <= 0) break;
              await new Promise<void>((resolve) => {
                let done = false;
                const finish = () => {
                  if (done) return;
                  done = true;
                  clearTimeout(timer);
                  if (prewarmCancels.get(slot) === finish) {
                    prewarmCancels.delete(slot);
                  }
                  resolve();
                };
                const timer = setTimeout(finish, remainingMs);
                prewarmCancels.set(slot, finish);
                void framePassed(scene).then(finish);
              });
              if (isGone() || generations.get(slot) !== generation) {
                unattach();
                return;
              }
              if (performance.now() >= deadline) break;
            }
            if (isGone() || generations.get(slot) !== generation) {
              unattach();
              return;
            }
            for (let i = 0; i < meshes.length; i++) {
              meshes[i]!.setEnabled(enabled[i]!);
            }
          }
          if (isGone() || generations.get(slot) !== generation) {
            unattach();
            return;
          }
          if (paletteKey !== initialPaletteKey) {
            const latest = garmentPalette(
              appearance,
              request.id,
              request.palette,
            );
            registry.setPalette(latest);
            repaint(latest);
          }
          active.get(slot)?.dispose();
          const garmentRegions =
            slot === "uniform"
              ? meshes.map((mesh) =>
                  mesh instanceof Mesh
                    ? partitionCrewTriangles(mesh, true)
                    : undefined,
                )
              : [];
          let occlusionKey = "";
          const visor =
            part.visor &&
            createVisorMotion(scene, container.skeletons[0], part.visor, {
              onFrame: options.onFrame,
              onSettled: changed,
            });
          // Put on, or come into view: shown as it is, without a move.
          visor?.set(!!appearance.visorOpen, true);
          const attachment = {
            visor,
            motion: createArmorMotion(container),
            id: request.id,
            covers,
            pack: slot === "back" ? fitStudyPack(meshes) : undefined,
            fitHair:
              slot === "hair" &&
              (request.mode === "full" || request.mode === "cap")
                ? fitStudyHair(meshes, request.id)
                : undefined,
            widen: slot === "neck" ? fitNeckwear(meshes) : undefined,
            recolor() {
              const palette = garmentPalette(
                appearance,
                request.id,
                request.palette,
              );
              registry.setPalette(palette);
              repaint(palette);
            },
            stow(on: boolean) {
              meshes.forEach((mesh, i) => mesh.setEnabled(!on && enabled[i]));
            },
            occlude(regions: ReadonlySet<string>) {
              const key = [...regions].sort().join(",");
              if (key === occlusionKey) return;
              occlusionKey = key;
              meshes.forEach((mesh, i) => {
                const buckets = garmentRegions[i];
                if (!(mesh instanceof Mesh) || !buckets) return;
                mesh.makeGeometryUnique();
                const indices = [...buckets]
                  .filter(([region]) => !regions.has(region))
                  .flatMap(([, bucket]) => bucket);
                mesh.setIndices(indices);
                mesh.setEnabled(enabled[i] && indices.length > 0);
              });
            },
            dispose() {
              visor?.dispose();
              unattach();
            },
          };
          // Equipped back gear stays loaded and authoritative while its visual is
          // stowed against a chair. A late load must honor the current seat state.
          if (slot === "back") attachment.stow(seated);
          active.set(slot, attachment);
          committed = true;
          if (slot === "helmet") {
            for (const under of leaving) {
              active.get(under)?.dispose();
              active.delete(under);
            }
            leaving.clear();
          }
          changed();
          attachment.motion?.captureLights();
          attachment.motion?.play("equip");
        } catch (error) {
          if (!committed) unattach();
          throw error;
        }
      })
      .catch((error) => {
        if (isGone() || generations.get(slot) !== generation) return;
        // An obsolete old outfit must not survive a rejected new request or hide base fallback.
        active.get(slot)?.dispose();
        active.delete(slot);
        changed();
        console.warn(`Crew study part ${request.id} unavailable`, error);
        if (options.load) return;
        lateFiles.ask(
          flightlineUrl(file.file) ?? crewStudyUrl(file.file),
          () => {
            if (isGone() || generations.get(slot) !== generation) return;
            wanted.delete(slot);
            sync(slot, request, female, false);
          },
        );
      })
      .finally(() => {
        pending--;
      });
  }
  function apply(next: CrewAppearance) {
    if (isGone()) return;
    // The first known state is no move.
    const visorMoves =
      appearance.visorOpen !== undefined &&
      next.visorOpen !== undefined &&
      !crew.reducedMotion;
    // Somebody who comes into view is dressed already; what changes after that is put on.
    const worn = appearance.equippedComponents ?? {},
      puts = next.equippedComponents ?? {};
    if (Object.values(worn).some(Boolean)) {
      const on = (slot: "uniform" | "chest" | "helmet") =>
        !!puts[slot] && puts[slot] !== worn[slot];
      if (on("uniform") || on("chest")) crew.reachOwn("suit");
      if (on("helmet")) crew.reachOwn("helmet");
    }
    appearance = next;
    const look = resolveCrewAppearance(next);
    const female = look.bodyType === "female";
    const requests = new Map<string, Wanted>();
    const chestId = next.equippedComponents?.chest;
    const wearerRole =
      chestId &&
      crewStudyEquipment("chest", chestId)?.id === "uniform.scientist"
        ? "scientist"
        : undefined;
    for (const [slot, id] of Object.entries(next.equippedComponents ?? {})) {
      if (!id) continue;
      const part = crewStudyEquipment(slot, id, female, wearerRole);
      const palette = next.dyes?.[slot];
      if (part) requests.set(slot, palette ? { ...part, palette } : part);
    }
    // The sealed body item includes its pressure gloves. A separately equipped
    // glove item may replace that presentation; no inventory slot or grant is added.
    if (
      next.equippedComponents?.uniform === "wardrobe-suit-body" &&
      !requests.has("gloves")
    )
      requests.set("gloves", { id: "gloves.flight" });
    // A full uniform owns garment regions already represented by a role chest or legs.
    // Basic clothing gives way to them instead.
    const plain = isPlainClothing(next.equippedComponents?.uniform);
    if (requests.has("uniform") && !plain)
      for (const slot of ["chest", "legs"]) {
        if (
          requests.get(slot)?.id.startsWith("uniform.") &&
          !crewWardrobeItem(
            next.equippedComponents?.[slot as "chest" | "legs"] ?? "",
          )?.set
        )
          requests.delete(slot);
      }
    // Existing armor items own their authored underlayers without granting a uniform item.
    const uniform = !requests.has("uniform") ? "none" : plain ? "plain" : "own";
    const underColours = (slot: string) =>
      ARSENAL_PARTS[requests.get(slot)!.id]?.underPalette;
    const chest = underSuit("chest", requests.get("chest")?.id, uniform);
    if (chest)
      requests.set("chest-cloth", {
        id: chest,
        regions: ["torso", "upperArms", "forearms"],
        palette: underColours("chest"),
      });
    const legs = underSuit("legs", requests.get("legs")?.id, uniform);
    if (legs)
      requests.set("legs-cloth", {
        id: legs,
        regions: ["hips", "legs"],
        palette: underColours("legs"),
      });
    // The body study includes an anatomy layer for rig review. The game uses
    // civilian clothing where no equipped garment owns the region. Both
    // pieces are presentation only, with no armour or pressure coverage.
    if (next.civilianBase) {
      if (!requests.has("uniform")) {
        const regions = [];
        if (!requests.has("chest"))
          regions.push("torso", "upperArms", "forearms");
        if (!requests.has("legs")) regions.push("hips", "legs");
        if (regions.length)
          requests.set("base-cloth", {
            id: "uniform.civilian",
            regions: regions.length === 5 ? undefined : regions,
          });
      }
      if (!requests.has("boots"))
        requests.set("base-shoes", { id: "boots.dress" });
    }
    const ranking = ["full", "cap", "fringe", "hidden"];
    let mode = "full";
    for (const [slot, request] of requests) {
      if (
        slot === "visor" &&
        coversVisor(requests.get("helmet")?.id, request.id)
      )
        continue;
      const part = CREW_STUDY.parts[request.id];
      const candidate = part.hair_mode ?? "full";
      if (ranking.indexOf(candidate) > ranking.indexOf(mode)) mode = candidate;
    }
    const rolePart =
      (plain ? undefined : requests.get("uniform")?.id) ??
      requests.get("chest")?.id;
    const defaultRole =
      appearance.hairStyle === undefined
        ? rolePart === "uniform.scientist"
          ? "scientist"
          : rolePart === "armor.chest.t3"
            ? "marine"
            : undefined
        : undefined;
    const hair = crewStudyHair(look.hairStyle, female, defaultRole);
    // The engineer's hard hat has flaps over the ears and neck. The other open
    // hats show the hair below their rim.
    const hardhat = requests.get("helmet")?.id === "headwear.hardhat_lamp";
    if (hair && mode !== "hidden" && !hardhat) {
      // Under a high pack, long hair is worn tucked in. The seated cut is
      // already trimmed clear of a chair back at the same height.
      const tuck =
        hairState === "stand" &&
        flowingHair(hair) &&
        highPack(requests.get("back")?.id ?? "");
      requests.set("hair", {
        id: tuck ? (TRIMMED_TWIN[hair] ?? hair) : hair,
        mode,
        state: tuck ? "seated" : hairState,
      });
    }
    // An open visor shows the front of the hair, cut to the opening.
    const visored = requests.get("helmet")?.id;
    if (!visored || !CREW_STUDY.parts[visored].visor) opened = undefined;
    else if (next.visorOpen) opened = visored;
    const behindVisor = opened !== undefined && opened === visored;
    if (hair && behindVisor)
      requests.set("hair", {
        id: TRIMMED_TWIN[hair] ?? hair,
        mode: "fringe",
        behindVisor,
      });
    const facial = look.facialHair;
    if ((mode !== "hidden" || behindVisor) && facial && facial !== "none") {
      const id = `facial.${facial === "moustache" ? "moustache" : facial}`;
      if (CREW_STUDY.parts[id])
        requests.set("facial", { id, mode: "full", behindVisor });
    }
    // Omitted and explicit role-default values differ: clearing a custom
    // swatch restores each part's palette, even when the swatch matched the role.
    const nextPaletteKey = JSON.stringify([
      next.outfit,
      next.equippedComponents?.chest,
      next.equippedComponents?.uniform,
      next.equippedComponents?.helmet,
      next.equippedComponents?.boots,
      next.equippedComponents?.back,
      next.suit,
      next.trim,
      next.insignia,
      next.accent,
      next.light,
      next.visor,
      next.skin,
      next.hair,
      next.eyes,
    ]);
    const recolor = paletteKey !== nextPaletteKey;
    paletteKey = nextPaletteKey;
    const helmetId = requests.get("helmet")?.id;
    covering = !!helmetId && helmetId !== active.get("helmet")?.id;
    for (const slot of new Set([...wanted.keys(), ...requests.keys()]))
      sync(slot, requests.get(slot), female, recolor);
    const helmet = active.get("helmet");
    const visor = helmet?.visor;
    const open = !!next.visorOpen;
    if (visor && open !== visorOpen) {
      // A helmet on its way out does not move for the one that replaces it.
      const seconds = visor.set(open, !visorMoves || helmet.id !== visored);
      changed();
      if (seconds) {
        crew.reachOwn(open ? "visor-up" : "visor");
        options.onVisor?.({ open, seconds });
      }
    } else if (recolor) options.onChange?.();
    visorOpen = open;
    if (options.face !== false) {
      const variant = look.faceVariant;
      const key = JSON.stringify([
        look.bodyType,
        variant,
        look.skin,
        look.hair,
        look.eyes,
        look.faceAge,
        look.faceDetail,
        look.expression,
      ]);
      if (key !== faceKey) {
        faceKey = key;
        const generation = ++faceGeneration;
        const face = CREW_STUDY.face[variant];
        pending++;
        if (sheets?.variant !== variant) {
          sheets = {
            variant,
            pending: loadCrewFaceAtlas(
              crewStudyUrl(face.json),
              crewStudyUrl(face.png),
            ),
          };
        }
        void sheets.pending
          .then(({ atlas, image }) => {
            if (isGone() || generation !== faceGeneration) return;
            // Full and low scalp meshes share a face material per body.
            // A saved face shape is independent of the head it sits on.
            const material = crew.root
              .getChildMeshes()
              .filter((mesh) =>
                mesh.name.startsWith("GEO-crew-head-" + look.bodyType),
              )
              .map((mesh) => mesh.material)
              .find(
                (m): m is PBRMaterial =>
                  m instanceof PBRMaterial && /^crew\.face/.test(m.name),
              );
            if (!material) return;
            crew.face.setComposer(material, (state) =>
              composeCrewFace(
                atlas,
                image,
                {
                  ...state,
                  // Authored reactions still take precedence over the resting look.
                  expression:
                    !state.expression || state.expression === "neutral"
                      ? look.expression
                      : state.expression,
                  detail: look.faceDetail,
                  age:
                    look.faceAge === "mature"
                      ? "lines"
                      : look.faceAge === "elder"
                        ? "older"
                        : "none",
                },
                {
                  skin: hexToRgb255(look.skin),
                  hair: hexToRgb255(look.hair),
                  eye: hexToRgb255(look.eyes),
                },
              ),
            );
            // A reduced-motion portrait may already be asleep by this point.
            options.onChange?.();
          })
          .catch((error) => {
            if (isGone() || generation !== faceGeneration) return;
            faceKey = "";
            sheets = undefined;
            console.warn("Crew study face unavailable", error);
          })
          .finally(() => {
            pending--;
          });
      }
    }
  }
  // The live mapper supplies seated/dead/downed states. Clip bone attitude also covers lying poses.
  let candidateState = "stand";
  let heldFor = 0;
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (isGone() || !crew.root.isEnabled() || crew.posePaused) return;
    const clips = crew.activeClips;
    const dt = Math.min(0.1, scene.getEngine().getDeltaTime() / 1000);
    for (const { motion } of active.values())
      motion?.update(clips, dt, crew.reducedMotion);
    const nextSeated =
      !crew.openSeat && clips.some((clip) => /sit|pilot_/.test(clip));
    if (nextSeated !== seated) {
      seated = nextSeated;
      active.get("back")?.stow(seated);
      fitHeadwear();
    }
    let nextState = nextSeated ? "seated" : "stand";
    const chest = crew.joints.get("chest");
    if (
      nextState === "stand" &&
      chest &&
      clips.some((clip) => /death|knocked_out|sleep|lying/.test(clip))
    ) {
      const world = chest.computeWorldMatrix(true);
      const up = Vector3.TransformNormal(Vector3.Up(), world).normalize();
      const forward = Vector3.TransformNormal(
        new Vector3(0, 0, -1),
        world,
      ).normalize();
      if (Math.abs(up.y) < 0.35)
        nextState =
          Math.abs(forward.y) > 0.6
            ? "lying"
            : forward.x > 0
              ? "lying_r"
              : "lying_l";
    }
    if (nextState !== candidateState) {
      candidateState = nextState;
      heldFor = 0;
    } else heldFor += Math.min(0.1, scene.getEngine().getDeltaTime() / 1000);
    if (nextState !== hairState && heldFor >= 0.1) {
      hairState = nextState;
      apply(appearance);
    }
  });
  const hairObserver = scene.onAfterAnimationsObservable.add(() => {
    if (
      isGone() ||
      hairState === "stand" ||
      !crew.root.isEnabled() ||
      crew.posePaused
    )
      return;
    for (const { joint, q, p } of rests)
      if (joint) {
        joint.rotationQuaternion = q?.clone() ?? Quaternion.Identity();
        if (p) joint.position.copyFrom(p);
      }
  });
  // A body that is gone already calls `dispose` at once, before these are given.
  let offCrewDispose: (() => void) | undefined;
  let rootDisposeObserver: ReturnType<
    typeof crew.root.onDisposeObservable.addOnce
  > = null;
  function dispose() {
    if (disposed) return;
    disposed = true;
    offCrewDispose?.();
    if (!crew.root.isDisposed()) {
      crew.root.onDisposeObservable.remove(rootDisposeObserver);
    }
    for (const [slot, gen] of generations) generations.set(slot, gen + 1);
    for (const cancel of [...prewarmCancels.values()]) cancel();
    prewarmCancels.clear();
    faceGeneration++;
    if (!scene.isDisposed) {
      scene.onBeforeRenderObservable.remove(observer);
      scene.onAfterAnimationsObservable.remove(hairObserver);
    }
    for (const part of active.values()) part.dispose();
    active.clear();
    wanted.clear();
    leaving.clear();
    if (!scene.isDisposed && !crew.root.isDisposed() && !crew.disposed) {
      crew.setHairMotion(undefined, false);
      crew.setStudyCoverage([]);
      crew.setHeadCut(false);
      crew.setHiddenRegions([]);
    }
  }
  offCrewDispose = crew.onDispose?.(dispose);
  if (!disposed)
    rootDisposeObserver = crew.root.onDisposeObservable.addOnce(dispose);
  return {
    apply,
    get pending() {
      return pending;
    },
    /** The regions of the body that clothes hide now. */
    get covers() {
      return [...new Set([...active.values()].flatMap((part) => part.covers))];
    },
    get armour() {
      return Object.fromEntries(
        [...active]
          .filter(
            ([slot]) =>
              !["hair", "facial", "base-cloth", "base-shoes"].includes(slot),
          )
          .map(([slot, part]) => [slot, part.id]),
      );
    },
    get headArtStatus() {
      return { revision: CREW_STUDY.revision, error: undefined };
    },
    get hairState() {
      return hairState;
    },
    dispose,
  };
}
