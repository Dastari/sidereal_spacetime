import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import {
  crewWardrobeItem,
  EVA_SUIT_NAMES,
  evaSuitCheck,
  isMaglockBoots,
} from "@sidereal/content/crew-wardrobe";
import type { DbConnection } from "@sidereal/net";
import {
  EVA_SUIT_RESOURCES as capacity,
  evaExposureKind,
} from "@sidereal/sim/eva-suit";
import { activeCharacter } from "./character-roster";
import { createOperationId } from "./operation-id";

type Suit = {
  revision: bigint;
  oxygenLitres: number;
  powerJ: number;
  propellantKg: number;
  helmetSealed: boolean;
  sealIntegrity: number;
  maglockActive: boolean;
  maglockRequested: boolean;
};
type Command = "service" | "seal" | "boots";
const percent = (value: number) => Math.round(100 * value) + "%";

// The suit telemetry is initialised even for characters wearing civilian clothes.
// Only equipped items count. Nearby cargo is a hint, never proof of protection.
function readEquipment(db: DbConnection["db"]) {
  const state = [...db.ownInventoryState.iter()][0];
  if (!state) return;
  const items = [...db.ownInventoryItems.iter()];
  const worn = items
    .filter((i) => i.equipmentSlot)
    .map((i) => ({ slot: i.equipmentSlot, id: i.definitionId }));
  const check = evaSuitCheck(worn);
  const boots = worn.some((i) => i.slot === "boots" && isMaglockBoots(i.id));
  const sources = new Set<string>();
  if (!check.ready) {
    const needed = (definitionId: string) => {
      const part = crewWardrobeItem(definitionId)?.eva;
      return part && part !== "boots" && check.missing.includes(part);
    };
    const stored = new Set(
      items
        .filter((i) => !i.equipmentSlot && needed(i.definitionId))
        .map((i) => i.containerId),
    );
    for (const c of db.ownInventoryContainers.iter())
      if (stored.has(c.id))
        sources.add(c.carried ? "Carried inventory" : c.name);
    const nearby = new Set(
      [...db.ownReachableCargoItems.iter()]
        .filter((i) => needed(i.definitionId))
        .map((i) => i.containerId),
    );
    for (const c of db.ownReachableCargoContainers.iter())
      if (nearby.has(c.id)) sources.add(c.name);
  }
  return {
    ...check,
    boots,
    sources: [...sources],
    revision: state.revision,
    pocketsId: state.pocketsId,
  };
}

export function suitRows(
  suit: Suit,
  outside: boolean,
  pending: boolean,
  send: (command: Command) => void,
  equipment: ReturnType<typeof readEquipment>,
): ServiceRow[] {
  const rows: ServiceRow[] = [];
  const hasHelmet = equipment && !equipment.missing.includes("helmet");
  if (!equipment) {
    rows.push({
      kind: "callout",
      id: "suit-protection",
      title: "Protection unverified",
      detail: "Your equipment list is unavailable.",
      tone: "warning",
    });
  } else {
    const exposure = evaExposureKind({ ...suit, suitReady: equipment.ready });
    const advice = [
      equipment.ready
        ? exposure === "hypoxia" && "Check oxygen and battery."
        : "Equip " +
          equipment.missing.map((part) => EVA_SUIT_NAMES[part]).join(", ") +
          ".",
      !equipment.ready &&
        (equipment.sources.length
          ? "In reach: " + equipment.sources.join(" · ")
          : outside
            ? "Return to a pressurised compartment."
            : "Check a suit locker for missing gear."),
    ];
    rows.push({
      kind: "callout",
      id: "suit-protection",
      title:
        exposure === "none"
          ? "Vacuum protection active"
          : exposure === "hypoxia"
            ? "Life support offline"
            : "No vacuum protection",
      detail: advice.filter(Boolean).join("\n") || undefined,
      tone: exposure === "none" ? "success" : outside ? "danger" : "warning",
    });
  }
  const leak = suit.sealIntegrity < capacity.minSealIntegrity;
  if (leak)
    rows.push({
      kind: "callout",
      id: "suit-leak",
      tone: "danger",
      title: "Seal compromised",
      detail: "Service the suit in a powered, pressurised room.",
    });
  const levels = [
    ["Oxygen", suit.oxygenLitres, capacity.maxOxygenLitres, "L", "oxygen"],
    ["Battery", suit.powerJ / 1000, capacity.maxPowerJ / 1000, "kJ", "bolt"],
    ["Propellant", suit.propellantKg, capacity.maxPropellantKg, "kg", "flame"],
  ] as const;
  rows.push(
    { kind: "heading", text: "Reserves" },
    {
      kind: "meters",
      meters: levels.map(([label, value, max, unit, icon]) => ({
        label,
        value,
        max,
        icon,
        valueText: `${value.toFixed(1)} / ${max} ${unit}`,
        warnAt: 0.2,
        direction: "low-bad",
      })),
    },
  );
  if (hasHelmet) {
    rows.push(
      {
        kind: "heading",
        text: "Helmet",
        trailing: suit.helmetSealed ? "Sealed" : "Open",
      },
      {
        kind: "meters",
        meters: [
          {
            label: "Seal integrity",
            value: suit.sealIntegrity,
            max: 1,
            icon: "shield",
            valueText: percent(suit.sealIntegrity),
            dangerAt: capacity.minSealIntegrity,
            direction: "low-bad",
          },
        ],
      },
    );
    if (!suit.helmetSealed || !outside)
      rows.push({
        kind: "button",
        id: "suit-seal",
        text: suit.helmetSealed ? "Open helmet" : "Seal helmet",
        icon: suit.helmetSealed ? "unlock" : "lock",
        primary: !suit.helmetSealed,
        disabled: pending,
        run: () => send("seal"),
      });
  }
  if (!outside && equipment) {
    rows.push({ kind: "heading", text: "Mag boots" });
    if (equipment.boots)
      rows.push({
        kind: "switch",
        id: "suit-boots",
        label: "Deck grip",
        description: suit.maglockActive
          ? "Engaged"
          : suit.maglockRequested
            ? "Ready in zero gravity"
            : "Off",
        on: suit.maglockRequested,
        disabled: pending,
        change: () => send("boots"),
      });
    else
      rows.push({
        kind: "text",
        tone: "muted",
        text: "Optional. Equip mag boots to grip the deck in zero gravity.",
      });
  }
  rows.push(
    { kind: "heading", text: "Service" },
    {
      kind: "text",
      text: outside
        ? "Only aboard a powered, pressurised ship."
        : "Refills oxygen, battery and propellant and repairs the seal.",
    },
    {
      kind: "button",
      id: "suit-service",
      text: "Service suit",
      icon: "wrench",
      disabled: pending || outside,
      reason: outside ? "Only aboard a powered, pressurised ship." : undefined,
      run: () => send("service"),
    },
  );
  return rows;
}

export function openEvaSuitService(
  c: DbConnection,
  close: () => void,
  invalidate: () => void,
) {
  let disposed = false,
    pending = false,
    message = "",
    failed = false;
  const read = () => {
    const actor = activeCharacter(c.db);
    const suit = [...c.db.ownEvaSuit.iter()].find(
      (row) => row.characterId === actor?.id,
    );
    const outside = [...c.db.ownEvaBody.iter()].some(
      (row) => row.characterId === actor?.id,
    );
    return {
      suit,
      outside,
      equipment: suit && c.isActive ? readEquipment(c.db) : undefined,
    };
  };
  const display = createServiceWindow(() => {
    const { suit, outside, equipment } = read();
    const title = "EVA suit",
      icon = "suit" as const;
    if (!suit || !c.isActive)
      return {
        title,
        icon,
        rows: [{ kind: "loading", text: "Waiting for suit telemetry…" }],
        pending,
      };
    const send = async (command: Command) => {
      if (pending || disposed || !c.isActive) return;
      const current = read();
      if (
        current.suit?.characterId !== suit.characterId ||
        current.suit.revision !== suit.revision ||
        current.equipment?.pocketsId !== equipment?.pocketsId ||
        current.equipment?.revision !== equipment?.revision ||
        current.outside !== outside
      ) {
        message = "Suit status changed. Check the readings and try again.";
        failed = true;
        invalidate();
        return;
      }
      if (outside && (command !== "seal" || suit.helmetSealed)) return;
      pending = true;
      message = "";
      invalidate();
      try {
        const intent = {
          expectedRevision: suit.revision,
          operationId: createOperationId(),
        };
        if (command === "service") await c.reducers.evaServiceSuit(intent);
        else if (command === "seal")
          await c.reducers.evaSetHelmetSeal({
            ...intent,
            sealed: !suit.helmetSealed,
          });
        else await c.reducers.evaToggleMaglock({});
        message =
          command === "service" ? "Suit serviced." : "Suit settings updated.";
        failed = false;
      } catch (error) {
        message =
          error instanceof Error ? error.message : "Suit command failed.";
        failed = true;
      } finally {
        pending = false;
        if (!disposed) invalidate();
      }
    };
    const rows = suitRows(suit, outside, pending, send, equipment);
    if (message)
      rows.unshift({
        kind: "callout",
        id: "suit-message",
        title: message,
        tone: failed ? "danger" : "success",
      });
    return { title, icon, rows, pending };
  }, close);
  return {
    display,
    dispose() {
      disposed = true;
    },
  };
}
