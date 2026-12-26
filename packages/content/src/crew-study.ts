/** Immutable catalogue revision; provisional, not owner-approved. Existing inventory identities remain authoritative. */
import { OPEN_TECHNOLOGY } from "./technology-open";
import { GUN_LAMP_URL } from "./gun-lamp-model";
import raw from "./crew-study.catalog.json";
import refit from "./crew-refit.catalog.json";
import anims from "./crew-anims.catalog.json";
import firstGuns from "./first-guns.catalog.json";
import guns from "./military-guns.catalog.json";
import guns2 from "./military-guns-r002.catalog.json";
import legends from "./legendary-guns.catalog.json";
import looks from "./gun-looks.catalog.json";
import { PLAIN_MARK, readGunLook } from "./gun-looks";
import uniques from "./faction-uniques.catalog.json";
import type { WeaponLights } from "./weapon-lights";
import packs from "./crew-packs.catalog.json";
import fieldItems from "./field-items.catalog.json";
import { characterComponent } from "./character-components";
import { crewWardrobeItem, EVA_SUIT_SET } from "./crew-wardrobe";
import { ROLE_HELMETS, type VisorContract } from "./eva-rating";
import visors from "./crew-visors.catalog.json";
import medical from "./crew-medical.catalog.json";
import medicalCap from "./crew-medical-cap.catalog.json";
import { ARSENAL_PARTS, arsenalPackUrl } from "./crew-arsenal";

/** A model file. Its checksum and size stand beside its name in the catalogues, for tests and tools:
 * the program a player downloads leaves them out (`scripts/lean-catalogues.ts`). */
export type StudyFile = { file: string };
/** A file as the catalogue on disk lists it. */
export type PinnedStudyFile = StudyFile & { sha256: string; bytes: number };
export type StudyPart = {
  slot: string;
  palette: Record<string, string>;
  families?: Record<string, string>;
  covers: string[];
  covers_by_mode?: Record<string, string[]>;
  hair_mode?: string | null;
  files: Record<string, StudyFile>;
  /** A helmet whose visor opens (`crew-visors.catalog.json`). */
  visor?: VisorContract;
  /** Its lights keep their own colour, whatever light colour the wearer chose. */
  ownGlow?: boolean;
};
export type StudyClip = {
  loop: boolean;
  frames: number;
  fps: number;
  nominalSpeed?: number;
  expressionTrack?: [number, string][];
  grabFrame?: number;
  supportIK?: [number, number][];
  supportTarget?: {
    axisPointItemVox: [number, number, number];
    axisDirItem: [number, number, number];
    rollDeg: number;
    slideVox: number;
  };
  sight?: string;
};
export type StudyItem = {
  class?: string;
  two_handed?: boolean;
  holster?: string;
  files: Record<string, StudyFile>;
  palette: Record<string, string>;
  families?: Record<string, string>;
  /** Size in the hand and on the back; the held-item default when absent. */
  handScale?: number;
  /** The original contact shape still decides where a new weapon fit rides. */
  technology?: number;
  /** Lamps that change with what the gun does. */
  lights?: WeaponLights;
  /** Its magazine or shell goes with the hand that loads it, however long its own clip is. */
  handReload?: boolean;
  /** Fit at the hip: raised to clear the floor, and a blade slanted down and back from upright. */
  hip?: { liftM: number; slantDeg?: number };
};
/** Game-owned items beside the pinned study. One with a study name takes its place. */
export const FIELD_ITEMS = fieldItems;
/** Game-owned guns beside the pinned study, drawn and held the same way. */
export const MILITARY_GUN_CATALOG = {
  items: { ...guns.items, ...guns2.items },
};
export const LEGENDARY_GUN_CATALOG = legends;
/** Colours and light keys are listed once in the file: a faction shares the first, a weapon class the second. */
export const FACTION_UNIQUE_CATALOG = {
  revision: uniques.revision,
  items: Object.fromEntries(
    Object.entries(uniques.items).map(([id, item]) => [
      id,
      {
        ...item,
        families: uniques.families,
        palette:
          uniques.palettes[item.palette as keyof typeof uniques.palettes],
        lights: uniques.lights[item.lights] as unknown as WeaponLights,
      },
    ]),
  ),
};
/** Game-owned parts beside the pinned study, each with a revision of its own. Provisional.
 * The packs of the first sets, the starter pack and the EVA jetpack: narrow, with a flat side for a gun. */
export const CREW_PACKS = packs;
/** The same helmets with a visor that opens. */
export const CREW_VISORS = visors;
/** The medic pieces with Sidereal's own medical mark in place of the study's crosses. */
export const CREW_MEDICAL = medical;
/** The medic cap at the width of the head, worn over cut hair. It takes the place of the small one. */
export const CREW_MEDICAL_CAP = medicalCap;
const additions: readonly { revision: string; packs: object }[] = [
  visors,
  medical,
  medicalCap,
  packs,
];
/** The revision of an added part's file; undefined for the pinned study. */
export const crewAdditionRevision = (file: string) =>
  additions.find((a) => Object.hasOwn(a.packs, file))?.revision;
export const CREW_STUDY = {
  ...raw,
  items: {
    ...raw.items,
    ...firstGuns.items,
    ...guns.items,
    ...guns2.items,
    ...legends.items,
    ...FACTION_UNIQUE_CATALOG.items,
    ...fieldItems.items,
  },
  parts: {
    ...raw.parts,
    ...visors.parts,
    ...medical.parts,
    ...medicalCap.parts,
    ...packs.parts,
    ...ARSENAL_PARTS,
  },
} as unknown as {
  revision: string;
  sourceCommit: string;
  manifestSha256: string;
  body: StudyFile;
  animation: StudyFile;
  parts: Record<string, StudyPart>;
  items: Record<string, StudyItem>;
  face: Record<string, { png: string; json: string; sha256: string }>;
  clips: Record<string, StudyClip>;
  holsters: Record<
    string,
    {
      socket: string;
      offsetM: number[];
      itemForward: number[];
      itemUp: number[];
    }
  >;
};
export const CREW_STUDY_SCALE = 0.9;
/** Sit-idle pelvis underside in unscaled source metres, verified against both pinned bodies. */
export const CREW_STUDY_SEATED_PELVIS_UNDERSIDE_M = 0.28369;
export const CREW_STUDY_SEATED_PELVIS_REAR_M = 0.24133;
/** Pinned native pilot-chair geometry, not the external study's experimental station hardware. */
export const CREW_STUDY_PILOT_CHAIR = {
  piece: "prop.props_bridge.pilot_chair",
  sha256: "9dc2f7b54152816516b8a992597af5194895b2c7c22a124c61ea33e4c0b8887e",
  width: 0.844,
  depth: 0.7988,
  height: 1.3796,
  cushionTop: 0.515,
  // Flat rear seat-pan vertices + source bounds-centre displacement along glTF Z.
  cushionRear: 0.0531 + 0.0086,
  footBaseTop: 0.08325,
  footBaseForward: 0.295,
} as const;
export const CREW_STUDY_BASE = `/assets/crew/${CREW_STUDY.revision}/`;
/** Game-owned Blender refit; the imported study snapshots remain byte-exact. Provisional. */
export const CREW_REFIT = refit;
/** The same animations without the tracks that never move (`crew-clip-rest.ts`). */
export const CREW_ANIMS = anims;
/** Only the clips a body can need in its first picture; the whole file follows. */
export const CREW_FIRST_ANIMS_URL = `/assets/crew/${anims.first.revision}/${anims.first.file}`;
const GUN_CATALOGS: readonly {
  revision: string;
  items: Record<string, { files: Record<string, StudyFile> }>;
}[] = [firstGuns, guns, guns2, legends, uniques];
const LOOK_MODELS: Readonly<
  Record<string, Readonly<Record<string, Record<string, StudyFile>>>>
> = looks.models;
const LOOK_SKINS: Readonly<Record<string, Readonly<Record<string, string>>>> =
  looks.skins;
const GUN_FILES = new Map([
  ...Object.values(LOOK_MODELS)
    .flatMap((marks) => Object.values(marks))
    .flatMap((files) => Object.values(files))
    .map((f) => [f.file, looks.revision] as const),
  ...GUN_CATALOGS.flatMap(({ revision, items }) =>
    Object.values(items).flatMap(({ files }) =>
      Object.values(files).map((f) => [f.file, revision] as const),
    ),
  ),
]);
/** The part library has one stable revision. Each fit shares the fixed geometry and clips
 * at its distance with the other three, and only the selected fit has to be loaded. */
const handFile = (name: string, level: number, far: boolean) =>
  `items/tech/${name}.t${level}${far ? ".lod1" : ""}.glb`;
const handModelsById = new Set([
  "stockade-ballistic",
  "escarp-ballistic",
  "abutment-ballistic",
  "cairn-ballistic",
  "palisade-ballistic",
  "parapet-ballistic",
  "merlon-ballistic",
  "embrasure-ballistic",

  "bulkhead-ballistic",
  "sluice-ballistic",
  "portcullis-ballistic",
  "buttress-ballistic",
  "barbican-ballistic",

  "bastion-ballistic",
  "redoubt-ballistic",
  "glacis-ballistic",
  "casemate-ballistic",

  "medgun",
  "stun-gun",
  "grapple",
  "multi-tool",
  "welder",
  "scanner",
  "sample-scanner",

  "drover-ballistic",
  "turnstile-ballistic",
  "outrider-ballistic",
  "sally-ballistic",
  "culvert-ballistic",
  "traverse-ballistic",

  "postern-ballistic",
  "hasp-ballistic",
  "mandrel-ballistic",
  "wicket-ballistic",
  "tenon-ballistic",
  "gantry-ballistic",

  "rifle",
  "beam-rifle",
  "shotgun",
  "pistol",
  "heavy-gun",
  "vantage-ballistic",
  "rail-rifle",
  "revet-ballistic",
  "baton",
  "mining-drill",
  "utility-cutter",
  "repair-tool",
  "smg",
  "compact-carbine",
]);
export function handTechnology(
  id: string,
  key?: string,
  open: number = OPEN_TECHNOLOGY,
) {
  const t = readGunLook(key).technology;
  if (t && t > 1 && t <= open && handModelsById.has(id)) return t;
}
const handModels = () =>
  [...handModelsById].flatMap((id) =>
    [2, 3, 4, 5].flatMap((t) =>
      [false, true].map((far) =>
        crewStudyUrl(handFile(id.replaceAll("-", "_"), t, far)),
      ),
    ),
  );
// Reassign existing faces to their near colour where T1 lost the muzzle or stock accent.
const fittedColours = new Map(
  ["rifle", "pistol", "shotgun"].map((id) => [
    "items/" + id + ".lod1.glb",
    handFile(id, 1, true),
  ]),
);
// The original heavy retains its geometry. Only the spinning tubes take barrel heat.
for (const far of [false, true])
  fittedColours.set(
    "items/heavy_gun" + (far ? ".lod1" : "") + ".glb",
    handFile("heavy_gun", 1, far),
  );
/** Encode filename fragments (#/@) as path data, never browser URL fragments. */
export const crewStudyUrl = (file: string) => {
  if (OPEN_TECHNOLOGY > 1) file = fittedColours.get(file) ?? file;
  const pack = arsenalPackUrl(file);
  if (pack) return pack;
  const revision = Object.hasOwn(CREW_ANIMS.packs, file)
    ? CREW_ANIMS.revision
    : Object.hasOwn(CREW_REFIT.files, file)
      ? CREW_REFIT.revision
      : file.startsWith("items/tech/")
        ? firstGuns.revision
        : (GUN_FILES.get(file) ??
          (file.startsWith("field/")
            ? FIELD_ITEMS.revision
            : crewAdditionRevision(file)));
  return (
    (revision ? `/assets/crew/${revision}/` : CREW_STUDY_BASE) +
    file.split("/").map(encodeURIComponent).join("/")
  );
};
export const FLIGHTLINE_REVISION = "flightline-r005";

/** Same study identity and rest rig. Keep the lying hair cuts and facial
 * accessories on their original, immutable exports. */
export function flightlineUrl(file: string) {
  const arsenal = arsenalPackUrl(file);
  if (arsenal) return arsenal;
  if (
    !/^parts\/[a-z]+\/(armor|uniform|gloves|boots|belt|headwear|back|visor|hair|groom)\.[a-z0-9_.]+@(all|wide|narrow)(#(full|cap|fringe)(@seated)?)?\.glb$/.test(
      file,
    )
  )
    return;
  const revision = crewAdditionRevision(file) ?? FLIGHTLINE_REVISION;
  return `/assets/crew/${revision}/${file.replace(/[@#]/g, "-")}.pack`;
}
/** Every crew model the game can ask for. Only these are published (#759). */
export const crewModelUrls = () => [
  ...new Set([
    ...Object.values(CREW_STUDY.parts).flatMap(({ files }) =>
      Object.values(files).map(
        ({ file }) => flightlineUrl(file) ?? crewStudyUrl(file),
      ),
    ),
    ...Object.values(CREW_STUDY.items).flatMap(({ files }) =>
      Object.values(files).map(({ file }) => crewStudyUrl(file)),
    ),
    ...[...GUN_FILES.keys()].map(crewStudyUrl),
    ...handModels(),
    ...[...fittedColours.values()].map(crewStudyUrl),
    GUN_LAMP_URL,
  ]),
];
/** Catalogue key of a crew item's model. */
export const studyItemKey = (crewItemId: string) =>
  `item.${crewItemId === "medkit" ? "med_kit" : crewItemId.replace(/-/g, "_")}`;
const looked = new Map<string, StudyItem>();
/** The model and colours of a crew item in the look it has (`gun-looks.ts`). */
export function crewStudyItem(item: {
  id: string;
  look?: string;
}): StudyItem | undefined {
  const key = studyItemKey(item.id),
    plain = CREW_STUDY.items[key];
  if (!plain || !item.look) return plain;
  const name = `${key}~${item.look}`;
  let found = looked.get(name);
  if (!found) {
    const { mark, skin } = readGunLook(item.look),
      files = mark === PLAIN_MARK ? undefined : LOOK_MODELS[key]?.[mark],
      paint = LOOK_SKINS[skin];
    const technology = handTechnology(item.id, item.look);
    const model = key.slice(5);
    found = {
      ...plain,
      ...(technology && { technology }),
      files: technology
        ? {
            lod0: { file: handFile(model, technology, false) },
            lod1: { file: handFile(model, technology, true) },
          }
        : (files ?? plain.files),
      palette: {
        ...plain.palette,
        ...(technology &&
          item.id === "vantage-ballistic" && { suit_primary: "#398257" }),
        ...paint,
      },
    };
    looked.set(name, found);
  }
  return found;
}
/** The bag picture of a gun with a look. */
export const gunLookIconUrl = (item: { id: string; look: string }) => {
  const { mark, skin } = readGunLook(item.look);
  return `/assets/crew/${looks.revision}/icons/${item.id}.mk${mark}${skin && `.${skin}`}.webp`;
};
export type StudyPartRequest = { id: string; regions?: string[] };

export function crewStudyPartFile(
  id: string,
  female: boolean,
  mode = "full",
  state = "stand",
) {
  const part = CREW_STUDY.parts[id];
  if (!part || mode === "hidden") return undefined;
  const fit = female ? "narrow" : "wide";
  const suffix =
    part.slot === "hair" || part.slot === "facial" ? `#${mode}` : "";
  const pose = state === "stand" ? "" : `@${state}`;
  return (
    part.files[fit + suffix + pose] ??
    part.files["all" + suffix + pose] ??
    part.files[fit + suffix] ??
    part.files["all" + suffix]
  );
}

/** Only known equipped items are mapped. A partial role chest does not visually grant trousers. */
/** Three items of the first crew. The helmets get shapes without a visor: a visor would make them
 * vacuum helmets (`eva-rating.ts`). */
const FIRST_CREW: Readonly<Record<string, StudyPartRequest>> = {
  "field-pack": { id: "back.field" },
  "legacy-armor-expedition-chest": { id: "armor.chest.t1" },
  "legacy-helmet-explorer-helmet": { id: "headwear.hardhat_lamp" },
  "legacy-helmet-standard-helmet": { id: "headwear.salvage_hardhat" },
};
export function crewStudyEquipment(
  slot: string,
  id: string,
  female = false,
  wearerRole?: "scientist",
): StudyPartRequest | undefined {
  const wardrobe = crewWardrobeItem(id);
  if (wardrobe && wardrobe.slot !== slot) return undefined;
  if (wardrobe?.study) return wardrobe.study;
  const key = id.replace(/^crew-/, "");
  const component = characterComponent(key);
  if (
    key === "field-pack"
      ? slot !== "back"
      : !wardrobe && component?.slot !== slot
  )
    return undefined;
  if (Object.hasOwn(FIRST_CREW, key)) return FIRST_CREW[key];
  const role =
    slot === "visor" && wearerRole === "scientist"
      ? "scientist"
      : key.split("-")[0] === "recon"
        ? "scout"
        : key.split("-")[0];
  if (wardrobe?.set === EVA_SUIT_SET) {
    const eva: Record<string, StudyPartRequest> = {
      uniform: { id: "uniform.pilot" },
      helmet: { id: "headwear.eva_helmet" },
      back: { id: "back.eva_jetpack" },
      boots: { id: "boots.heavy" },
    };
    return eva[slot];
  }
  if (wardrobe?.suit) {
    const department: Record<string, string> = {
      captain: "captain",
      medic: "medic",
      engineer: "engineer",
      security: "security",
    };
    return { id: `uniform.${department[wardrobe.colourway] ?? "civilian"}` };
  }
  const tier = wardrobe?.id.match(/^t([12])-/)?.[1];
  if (tier) {
    const pieces: Record<string, StudyPartRequest> = {
      chest: { id: `armor.chest.t${tier}` },
      shoulders: { id: `armor.shoulders.t${tier}` },
      back: { id: `armor.back.t${tier}` },
      gloves: { id: `gloves.guard_t${tier}` },
      boots: { id: `boots.guard_t${tier}` },
      belt: { id: "belt.utility" },
      legs: { id: `armor.legs.t${tier}` },
    };
    return pieces[slot];
  }
  const gloves: Record<string, string> = {
    captain: "white",
    engineer: "work",
    medic: "white",
    pilot: "flight",
    security: "tactical",
    marine: "heavy",
    salvage: "work",
    scout: "tactical",
    scientist: "white",
    mechanic: "work",
  };
  const boots: Record<string, string> = {
    captain: "dress",
    engineer: "work",
    medic: "white",
    pilot: "flight",
    security: "combat",
    marine: "heavy",
    salvage: "work",
    scout: "combat",
    scientist: "white",
    mechanic: "work",
  };
  const belts: Record<string, string> = {
    captain: "captain",
    engineer: "tool",
    medic: "medic",
    pilot: "plain",
    security: "utility",
    marine: "harness",
    salvage: "tool",
    scout: "utility",
    scientist: "plain",
    mechanic: "tool",
  };
  let request: StudyPartRequest | undefined;
  if (slot === "helmet" && ROLE_HELMETS[role])
    request = { id: ROLE_HELMETS[role] };
  if (slot === "visor")
    request = {
      id:
        role === "scientist"
          ? female
            ? "visor.glasses"
            : "visor.glasses_blue"
          : role === "scout"
            ? "visor.nv_goggles"
            : "visor.goggles_teal",
    };
  if (slot === "gloves" && gloves[role])
    request = { id: `gloves.${gloves[role]}` };
  if (slot === "boots" && boots[role]) request = { id: `boots.${boots[role]}` };
  if (slot === "belt" && belts[role]) request = { id: `belt.${belts[role]}` };
  if (slot === "back" && role === "marine") request = { id: "armor.back.t3" };
  else if (slot === "back")
    request = {
      id: `back.${role === "captain" ? "command" : role === "scientist" ? "science" : role}`,
    };
  if (slot === "shoulders")
    request = {
      id:
        role === "captain"
          ? "armor.shoulders.epaulettes"
          : `armor.shoulders.t${role === "marine" ? 3 : 1}`,
    };
  if (slot === "chest" && role === "marine") request = { id: "armor.chest.t3" };
  else if (slot === "chest")
    request = {
      id: `uniform.${role}`,
      regions: ["torso", "upperArms", "forearms"],
    };
  if (slot === "legs")
    request =
      role === "marine"
        ? { id: "armor.legs.t3" }
        : { id: `uniform.${role}`, regions: ["hips", "legs"] };
  return request && CREW_STUDY.parts[request.id] ? request : undefined;
}

export function crewStudyHair(
  style: string | undefined,
  female: boolean,
  defaultRole?: string,
) {
  const styles: Record<string, [string, string]> = {
    swept: ["swept", "long_wavy"],
    cropped: ["crop", "short_bob"],
    crest: ["crest", "pixie"],
    scientist: ["fluffy_curls", "twin_puffs"],
    bob: ["short_bob", "short_bob"],
    ponytail: ["high_ponytail", "long_ponytail"],
    bun: ["bun", "bun"],
    braids: ["braids", "braids"],
  };
  if (style === "none") return undefined;
  if (style?.startsWith("hair.") || style?.startsWith("groom.")) {
    if (!CREW_STUDY.parts[style])
      throw new Error(`Unknown crew hairstyle: ${style}`);
    return style;
  }
  if (style !== undefined && !Object.hasOwn(styles, style))
    throw new Error(`Unknown crew hairstyle: ${style}`);
  // Role defaults never replace an explicitly saved personal hairstyle.
  if (defaultRole === "scientist" || style === "scientist")
    return female ? "groom.twin_puffs" : "groom.fluffy_curls";
  if (female && defaultRole === "marine") return "groom.twin_tails";
  return `hair.${styles[style ?? "swept"][female ? 1 : 0]}`;
}
