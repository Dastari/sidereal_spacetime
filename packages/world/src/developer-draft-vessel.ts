/** Drafts of vessels in developer mode (#876): what the draft store does with them. Every step runs
 * the shared editor core, so a draft is never a design that the rules would not allow. */
import { SenderError } from "spacetimedb/server";
import { HULL_ACCESS_SOURCE } from "@sidereal/content/hull-access-profile";
import {
  EDITABLE_PREFAB_SHIPS,
  SHIP_PLANS,
  WATCH_SHIPS,
} from "@sidereal/content/prefabs";
import {
  canonicalShipPrefabJson,
  parseShipPrefabJson,
  validateShipPrefabDraft,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import { vesselStepWords } from "@sidereal/sim/vessel-draft";
import {
  DEVELOPER_PROFILE,
  editVessel,
  readVesselCommands,
} from "@sidereal/sim/vessel-edit";
import { currentComponentCatalog } from "./component-catalog";
import type { DraftBook } from "./developer-drafts";

/** What a draft can begin with: every design with an inside of its own, and the plans that are not
 * issued yet. */
const DESIGNS: readonly ShipPrefabDocumentV1[] = [
  ...EDITABLE_PREFAB_SHIPS.filter((p) => p !== HULL_ACCESS_SOURCE),
  ...WATCH_SHIPS,
  ...SHIP_PLANS,
];

const fail = (why: string): never => {
  throw new SenderError(why);
};

export const VESSEL_DRAFTS: DraftBook<ShipPrefabDocumentV1> = {
  parse: parseShipPrefabJson,
  write: canonicalShipPrefabJson,
  start(ctx, from) {
    const document =
      "document" in from
        ? parseShipPrefabJson(JSON.stringify(from.document) ?? "null")
        : (DESIGNS.find(({ id }) => id === from.design) ??
          fail("The game does not have this ship design"));
    if (document.authoredGameplay)
      fail(`The inside of ${document.name} is fixed. Choose another design`);
    const wrong = validateShipPrefabDraft(
      document,
      currentComponentCatalog(ctx),
    ).find(({ severity }) => severity === "error");
    // A design of the game may have an old fault. A file has to be right.
    if (wrong && "document" in from) fail(wrong.message);
    return { document, source: "design" in from ? from.design : "" };
  },
  edit(ctx, before, given) {
    const commands = readVesselCommands(given),
      catalog = currentComponentCatalog(ctx),
      done = editVessel(before, commands, {
        catalog,
        profile: DEVELOPER_PROFILE,
      });
    if (!done.ok) return fail(done.problems.map(({ text }) => text).join("; "));
    return {
      ...{ document: done.document, commands, undo: done.undo },
      words: vesselStepWords(before, commands, catalog),
    };
  },
  designs: () =>
    DESIGNS.map((p) => ({
      ...{ id: p.id, name: p.name },
      detail: `${p.role} · size ${p.sizeClass}`,
      plan: SHIP_PLANS.includes(p),
    })),
  problems: (ctx, document) =>
    validateShipPrefabDraft(document, currentComponentCatalog(ctx)).map(
      (i) => ({
        ...{ code: i.code, text: i.message },
        ...("id" in i.ref ? { piece: i.ref.id } : {}),
      }),
    ),
};
