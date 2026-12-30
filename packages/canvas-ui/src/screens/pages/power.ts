/** The engineering console of a ship: power as one bar, every engine as a switch,
 * and fuel, repair and jump fuel as pages of their own. */
import { fuelOffers } from "@sidereal/content/ship-fuel";
import { quantumTankRefusal } from "../../quantum-tank";
import {
  formatFuelLitres,
  shipFuelRefusal,
  shipTankNeedL,
} from "../../ship-refuel";
import type {
  createShipSystemsWindow,
  ShipReading,
  ShipSystemsState,
} from "../../ship-systems";
import {
  creditsText,
  NO_REPAIR_OFFER,
  repairQuote,
  lastJob,
} from "../../station-repair";
import type {
  ScreenKeyButton,
  ScreenSheet,
  ScreenTile,
  ScreenTone,
} from "../sheet";
import type { RoomPage } from "../room";
import type { ScreenSource } from "../sheet-view";
import { createTrend, TREND_WAKE_MS } from "../trend";

/** Keep the fitting name on each line so a page break cannot separate it from its value. */
function inlineLabel(name: string, label: string) {
  if (label === "Engine heat") return name + " heat";
  if (label === "Air delivered") return name + " flow";
  if (label === "Net drain") return name + " out";
  if (label === "Net filling") return name + " in";
  if (label === "Regulator") return name + " flow";
  if (name.startsWith(label + " ")) return name;
  if (label === "Engine feed") return name + " feed";
  return name + " " + label.toLowerCase();
}

type Actions = Parameters<typeof createShipSystemsWindow>[1];

export interface ScreenPower {
  readonly madeKw: number;
  readonly usedKw: number;
  readonly ratedKw?: number;
  readonly brownout?: boolean;
}
/** The room and busy pictures never include the reader's private figures. */
export const powerRoomPage: RoomPage = {
  ...{ title: "Power", icon: "bolt", tone: "good" },
};
export function createPowerSource(
  read: () => ShipSystemsState,
  power: () => ScreenPower | undefined,
  actions: Pick<
    Actions,
    "power" | "refuel" | "buyFuel" | "buyRepair" | "fillQuantum"
  >,
  options: {
    readonly window?: () => void;
    readonly change: () => void;
    /** Another memory of how the power went, for a sample. */
    readonly trend?: ReturnType<typeof createTrend>;
  },
): ScreenSource {
  let at: "home" | "fuel" | "repair" | "quantum" | "readings" = "home";
  let selected = "";
  const trend = options.trend ?? createTrend();
  const go = (next: typeof at) => {
    at = next;
    options.change();
  };
  const back = () => {
    if (at === "home") return false;
    if (selected) {
      selected = "";
      options.change();
      return true;
    }
    go("home");
    return true;
  };
  const key = (
    s: ShipSystemsState,
    k: Omit<ScreenKeyButton, "pending">,
  ): ScreenKeyButton => ({ ...k, pending: !!s.pending });

  function home(s: ShipSystemsState): ScreenSheet {
    const p = power(),
      share = p?.ratedKw ? p.usedKw / p.ratedKw : undefined,
      tone: ScreenTone = !p
        ? "quiet"
        : p.brownout
          ? "danger"
          : (share ?? 0) > 0.9
            ? "warning"
            : "good",
      // Use the same short name on a switch and its meter. The full
      // location stays in the description and the Ship systems window.
      names = new Map(s.instruments?.map((part) => [part.mountId, part.name])),
      tiles: ScreenTile[] = s.engines.map(
        ({ id, label, connected, enabled }, i) => ({
          id,
          label: names.get("mount:" + id) ?? "Engine " + (i + 1),
          description: label + (connected ? ", On" : ", Off"),
          value: connected ? "On" : "Off",
          tone: connected ? "good" : "quiet",
          ...{ on: connected, disabled: !enabled || !!s.pending },
          run: () => actions.power(id, !connected),
        }),
      );
    if (s.ready && s.readings?.length)
      tiles.unshift({
        id: "readings",
        label: "Readings",
        art: "gauge",
        run: () => go("readings"),
      });
    if (s.fuel?.hasTank) {
      const left = s.fuel.remainingL / Math.max(1, s.fuel.capacityL);
      tiles.push({
        ...{ id: "fuel", label: "Fuel", art: "fuel" },
        value: Math.round(left * 100) + "%",
        tone: left < 0.1 ? "danger" : left < 0.3 ? "warning" : "good",
        run: () => go("fuel"),
      });
    }
    if (s.repair || s.repairProgress || s.repairReport)
      tiles.push({
        ...{ id: "repair", label: "Repair", art: "repair", tone: "warning" },
        value: s.repair
          ? String(s.repair.repairs)
          : s.repairProgress
            ? "Queue"
            : "Last job",
        run: () => go("repair"),
      });
    if (s.quantum)
      tiles.push({
        ...{ id: "quantum", label: "Jump fuel", art: "bolt" },
        value: Math.round(s.quantum.fuelL) + " L",
        run: () => go("quantum"),
      });
    const used = share === undefined ? undefined : trend(share);
    return {
      ...{ id: "power", title: "Power", icon: "bolt", tiles },
      figure: p
        ? {
            ...{
              art: "bolt",
              value: `${Math.round(p.usedKw).toLocaleString("en-US")} kW`,
              ...{ tone, share, trend: used },
            },
            label: p.ratedKw
              ? `of ${Math.round(p.ratedKw).toLocaleString("en-US")} kW`
              : `${Math.round(p.madeKw).toLocaleString("en-US")} kW made`,
          }
        : { art: "bolt", value: s.ready ? "No data" : "Wait", tone },
      text: s.error || s.powerIssue,
      keys: options.window
        ? [
            {
              id: "window",
              label: "Full window",
              icon: "expand",
              run: options.window,
            },
          ]
        : [],
    };
  }
  function readings(s: ShipSystemsState): ScreenSheet {
    // Recheck both views on each change. Never keep a copy of a previous
    // fitting's figures after a refit, a closed door or a lost crew grant.
    if (!s.ready || !s.readings?.length) {
      selected = "";
      at = "home";
      return home(s);
    }
    const part = s.instruments?.find(
      (p) => p.id === selected && p.figures.length >= 3,
    );
    if (!part) selected = "";
    const facts = (rows: readonly ShipReading[]): ScreenTile[] =>
      rows.map(({ label, value, short, meter }) => ({
        id: label,
        label,
        value: short ?? value,
        share: meter,
      }));
    if (part)
      return {
        id: "meter-" + part.id,
        title: part.name,
        icon: "gauge",
        back,
        tiles: facts(part.figures),
      };
    return {
      id: "readings",
      title: "Readings",
      icon: "gauge",
      back,
      tiles: [
        ...facts(s.readings),
        ...(s.instruments ?? []).flatMap(
          ({ id, name, warning, figures }): ScreenTile[] => {
            const tone = warning ? "warning" : undefined;
            if (figures.length < 3)
              return facts(figures).map((fact) => ({
                ...fact,
                id: "meter-" + id + "-" + fact.id,
                tone,
                label: inlineLabel(name, fact.label),
              }));
            return [
              {
                id: "meter-" + id,
                label: name,
                tone,
                art: warning ? "warning" : "chevron-right",
                run: () => {
                  selected = id;
                  options.change();
                },
              },
            ];
          },
        ),
      ],
    };
  }
  function fuel(s: ShipSystemsState): ScreenSheet {
    const f = s.fuel;
    if (!f) return home(s);
    const left = f.remainingL / Math.max(1, f.capacityL),
      offers = f.sale
        ? fuelOffers(
            f.capacityL,
            shipTankNeedL(f),
            f.sale.credits,
            f.sale.litres,
          )
        : [],
      can = f.canister,
      refusal = shipFuelRefusal(f);
    return {
      ...{ id: "fuel", title: "Fuel", icon: "fuel", back },
      figure: {
        ...{ art: "fuel", value: Math.round(left * 100) + "%", share: left },
        tone: left < 0.1 ? "danger" : left < 0.3 ? "warning" : "good",
        label: formatFuelLitres(f.remainingL),
      },
      text: offers.length || can ? undefined : refusal,
      keys: [
        ...(can && !refusal
          ? [
              key(s, {
                ...{ id: "pour", label: "Pour canister", icon: "fuel" },
                run: () => actions.refuel?.(can.containerId, can.amountLitres),
              }),
            ]
          : []),
        ...offers.slice(-2).map((offer, i, all) =>
          key(s, {
            id: "buy-" + i,
            label: `${Math.round(offer.litres)} L, ${creditsText(offer.credits)}`,
            variant: i === all.length - 1 ? "primary" : "secondary",
            run: () => actions.buyFuel?.(offer.litres, offer.credits),
          }),
        ),
      ],
    };
  }
  function repair(s: ShipSystemsState): ScreenSheet {
    const r = s.repair;
    if (!r)
      return {
        ...{ id: "repair-status", title: "Repair", icon: "repair", back },
        figure: {
          art: "repair",
          value: s.repairProgress ? "Drones" : NO_REPAIR_OFFER,
          tone: "quiet",
        },
        text:
          s.repairProgress ??
          (s.repairReport ? lastJob(s.repairReport) : s.error),
      };
    return {
      ...{ id: "repair", title: "Repair", icon: "repair", back },
      ...repairQuote(r, s.repairReport),
      keys: [
        key(s, {
          ...{
            id: "mend",
            label: "Repair",
            icon: "repair",
            variant: "primary",
          },
          disabled: !r.affordable || !s.ready,
          run: () => actions.buyRepair?.(r.credits),
        }),
      ],
    };
  }
  function quantum(s: ShipSystemsState): ScreenSheet {
    const q = s.quantum;
    if (!q) return home(s);
    const refusal = quantumTankRefusal(q);
    return {
      ...{ id: "quantum", title: "Jump fuel", icon: "bolt", back },
      figure: {
        ...{ art: "bolt", value: `${Math.round(q.fuelL)} L` },
        label: `of ${Math.round(q.capacityL)} L`,
        share: q.fuelL / Math.max(1, q.capacityL),
      },
      text: refusal,
      keys: [
        key(s, {
          ...{ id: "fill", label: "Pour canister", variant: "primary" },
          disabled: !!refusal,
          run: () => q.canisterId && actions.fillQuantum?.(q.canisterId),
        }),
      ],
    };
  }
  return {
    back,
    sheet() {
      const s = read();
      if (at === "readings") return readings(s);
      return at === "fuel"
        ? fuel(s)
        : at === "repair"
          ? repair(s)
          : at === "quantum"
            ? quantum(s)
            : home(s);
    },
    room: () => powerRoomPage,
    // The graph goes on while nothing else changes on the ship.
    wake: () => (at === "home" && power() ? TREND_WAKE_MS : undefined),
  };
}
