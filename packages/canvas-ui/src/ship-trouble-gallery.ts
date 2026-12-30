import { drawSpecimens, type KitPage } from "./kit/gallery-page";
import { drawShipTrouble, type ShipTroubleState } from "./ship-trouble";

const trouble: ShipTroubleState["items"] = [
  {
    id: "room:bridge",
    icon: "hull",
    title: "Bridge: 4 holes in the hull",
    detail: "Losing air, 71 kPa · port side · 1.8 m",
    danger: true,
    patch: "bridge-port",
  },
  {
    id: "mount:reactor",
    icon: "reactor",
    title: "Fusion reactor: broken",
    detail: "No power on the ship · stern · 9.4 m",
    danger: true,
  },
  {
    id: "mount:engine",
    icon: "thruster",
    title: "Main engine: broken",
    detail: "Less thrust · stern · 12 m",
    danger: false,
  },
  {
    id: "route:power",
    icon: "plug",
    title: "Power line: cut",
    detail: "Splice it in the ship systems",
    danger: false,
  },
];
/** The damage plate: worst first, a patch while somebody works on it, and how that ended. */
export const troublePage: KitPage = {
  id: "damage",
  title: "Ship damage",
  create(ui) {
    let items = trouble;
    let work: { id: string; startedAt: number; finishAt: number } | undefined;
    let ended: ShipTroubleState["ended"];
    let unfolded = false;
    return ({ area }) => {
      const now = performance.now();
      if (work && now >= work.finishAt) {
        items = items.filter((item) => item.patch !== work!.id);
        work = undefined;
        ended = { at: now, text: "Repair finished", good: true };
      }
      const running = work && { label: "Patching", ...work };
      return drawSpecimens(
        ui,
        area,
        [
          {
            label: "Several faults: patch the first one",
            height: 270,
            draw: (r) =>
              drawShipTrouble(
                ui,
                r,
                { items, work: running, ended },
                {
                  patch: (id) => {
                    const at = performance.now();
                    work = { id, startedAt: at, finishAt: at + 5000 };
                  },
                  cancel: () => {
                    work = undefined;
                    ended = {
                      at: performance.now(),
                      text: "Repair cancelled",
                      good: false,
                    };
                  },
                  open: () => (items = trouble),
                },
              ),
          },
          {
            label: "A narrow screen: one line, a tap opens the list",
            height: 270,
            draw: (r) =>
              drawShipTrouble(
                ui,
                r,
                { items: trouble },
                {
                  patch: () => {},
                  fold: { open: unfolded, set: (open) => (unfolded = open) },
                },
              ),
          },
          {
            label: "One lesser fault",
            height: 270,
            draw: (r) =>
              drawShipTrouble(
                ui,
                r,
                {
                  items: trouble.slice(2, 3),
                  drones: {
                    title: "Repair drones",
                    detail: "They use material from the hold",
                    order: "send",
                  },
                },
                { drones: () => {} },
              ),
          },
          {
            label: "At a berth: the station repairs for credits",
            height: 270,
            draw: (r) =>
              drawShipTrouble(
                ui,
                r,
                {
                  items: trouble.slice(1, 3),
                  drones: {
                    title: "Partial repair",
                    detail:
                      "33 of 35 repairs. 2 left out. 2 × Fusion reactor LG need copper cathode.",
                    order: "pay",
                    credits: 10281,
                  },
                },
                { drones: () => {} },
              ),
          },
          {
            label: "Little room: the worst stays",
            height: 270,
            draw: (r) =>
              drawShipTrouble(ui, { ...r, h: 130 }, { items: trouble }, {}),
          },
          {
            label: "Drones wait for material",
            height: 270,
            draw: (r) =>
              drawShipTrouble(
                ui,
                r,
                {
                  items: trouble.slice(1, 3),
                  drones: {
                    title: "Drones wait · 2 of 5",
                    detail:
                      "Waiting for 1124 Copper cathode and 4 more: sold at the metal exchange of the station.",
                    waiting: true,
                    order: "resume",
                  },
                },
                { drones: () => {} },
              ),
          },
        ],
        320,
      );
    };
  },
};
