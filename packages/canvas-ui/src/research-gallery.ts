import { inventoryDefinition } from "@sidereal/content/inventory";
import { PLAN_STUDY } from "@sidereal/content/part-plans";
import {
  billNames,
  BLUEPRINTS,
  MAKE_MICROS,
  orderBill,
  orderLength,
  setLevel,
  STUDY_BILL,
  STUDY_MICROS,
} from "@sidereal/content/research";
import {
  orderChoices,
  type ResearchActions,
  type ResearchPlan,
  type ResearchView,
} from "./research-desk";
import type { CanvasUI } from "./toolkit";

/** Every state of a plan. Technologies are not open yet, so these are written here. */
const PLANS: readonly ResearchPlan[] = [
  ...([
    [
      "reactor",
      "Fusion reactor",
      2,
      { spare: "Fusion reactor SM in Cargo crate" },
    ],
    ["shield-generator", "Shield generator", 3, { barred: "Needs level 20" }],
    ["radiator", "Radiator panel", 2, { known: true }],
    ["ion-drive", "Ion drive", 2, {}],
  ] as const),
].map(([family, name, technology, state]) => {
  const { bill, micros } = PLAN_STUDY[technology];
  return {
    ...{ id: `${family}-${technology}`, known: false },
    name: `${name}, technology ${technology}`,
    picture: inventoryDefinition(`part.${family}.sm`),
    needs: billNames(bill).map(({ name, units }) => ({
      ...{ name, units, have: units },
    })),
    ...{
      takesMs: Number(micros) / 1000,
      bring: `Bring one of technology ${technology - 1}`,
    },
    ...state,
    spare: "spare" in state ? { partId: family, text: state.spare } : undefined,
  };
});
/** The desk with one known set, one spare piece, and work that ends after a moment. Nothing here
 * reaches the game. */
export function sampleResearch(ui: Pick<CanvasUI, "invalidate">) {
  const known = new Set([BLUEPRINTS[0]!.id]),
    takes = 8000;
  let job: { study?: string; make?: string; from: number } | undefined;
  const needs = (bill: Record<string, number>) =>
    billNames(bill).map(({ name, units }, n) => ({
      ...{ name, units },
      have: n > 1 ? 0 : 5,
    }));
  const view = (): ResearchView => {
    const doing = job?.study ?? job?.make,
      done = job ? Math.min(1, (performance.now() - job.from) / takes) : 0;
    if (job && done < 1) ui.invalidate();
    return {
      ...{ name: "Research desk", sign: "BLUEPRINTS", icon: "flask" },
      ...{ accent: "cyan", connected: true, pending: false, free: true },
      plans: PLANS,
      job:
        job && doing
          ? {
              text: job.study ? "Studying a set" : "Making a piece",
              definition: inventoryDefinition(
                job.make ?? `wardrobe-epic-${job.study}-chest`,
              ),
              ...{ done, leftMs: (1 - done) * takes },
            }
          : undefined,
      study: { needs: needs(STUDY_BILL), takesMs: Number(STUDY_MICROS) / 1000 },
      make: { takesMs: Number(MAKE_MICROS) / 1000 },
      level: 14,
      blueprints: BLUEPRINTS.map((b, n) => ({
        id: b.id,
        name: b.name,
        picture: inventoryDefinition(b.pieces[1]!.definitionId),
        known: known.has(b.id),
        studying: job?.study === b.id,
        makes: setLevel(b, 14),
        ...(n === 1 && {
          spare: {
            itemId: b.id,
            text: `${inventoryDefinition(b.pieces[6]!.definitionId).name}, level 12`,
          },
        }),
        pieces: b.pieces.map((p) => ({
          definition: inventoryDefinition(p.definitionId),
          needs: needs(p.bill),
          order: {
            stats: orderChoices(p.definitionId),
            count: orderLength(p.definitionId),
            needs: needs(orderBill(p.bill)).map((n) => ({ ...n, have: 9 })),
          },
        })),
      })),
    };
  };
  const start = (of: { study?: string; make?: string }) => {
    job = { ...of, from: performance.now() };
    ui.invalidate();
  };
  const actions: ResearchActions = {
    study: (study) => start({ study }),
    studyPlan: () => start({ study: BLUEPRINTS[1]!.id }),
    make: (make) => start({ make }),
    order: (make) => start({ make }),
    collect() {
      if (job?.study) known.add(job.study);
      job = undefined;
      ui.invalidate();
    },
    close: () => {},
  };
  return { view, actions };
}
