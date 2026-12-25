import { inventoryDefinition } from "@sidereal/content/inventory";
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
  type ResearchView,
} from "./research-desk";
import type { CanvasUI } from "./toolkit";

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
