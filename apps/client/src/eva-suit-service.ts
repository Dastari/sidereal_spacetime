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
      kind: "text",
      text: "Equipment unavailable · Protection unverified",
      tone: "warning",
    });
  } else {
    const exposure = evaExposureKind({ ...suit, suitReady: equipment.ready });
    rows.push({
      kind: "text",
      text:
        exposure === "none"
          ? "Vacuum protection active"
          : exposure === "hypoxia"
            ? "Life support offline · Check oxygen and battery"
            : "No vacuum protection",
      tone: exposure === "none" ? "normal" : outside ? "error" : "warning",
    });
    if (!equipment.ready) {
      rows.push({
        kind: "text",
        tone: "normal",
        text:
          "Equip " +
          equipment.missing.map((part) => EVA_SUIT_NAMES[part]).join(", "),
      });
      rows.push({
        kind: "text",
        tone: "muted",
        text: equipment.sources.length
          ? "Gear in reach · " + equipment.sources.join(" · ")
          : outside
            ? "Return to a pressurised compartment."
            : "Check a suit locker for missing gear.",
      });
      if (!hasHelmet)
        rows.push({
          kind: "text",
          tone: "warning",
          text: "EVA helmet not equipped",
        });
    }
  }
  const leak = suit.sealIntegrity < capacity.minSealIntegrity;
  if (hasHelmet) {
    rows.push({
      kind: "text",
      text: `Helmet ${suit.helmetSealed ? "sealed" : "open"}   ·   Seal integrity ${percent(suit.sealIntegrity)}`,
      tone: leak || !suit.helmetSealed ? "warning" : "normal",
    });
    if (!suit.helmetSealed || !outside)
      rows.push({
        kind: "button",
        id: "suit-seal",
        text: suit.helmetSealed ? "Open helmet" : "Seal helmet",
        primary: !suit.helmetSealed,
        disabled: pending,
        run: () => send("seal"),
      });
  }
  if (leak)
    rows.push({
      kind: "text",
      tone: "error",
      text: "Seal compromised. Service the suit in a powered, pressurised room.",
    });
  const levels = [
    ["Oxygen", suit.oxygenLitres, capacity.maxOxygenLitres, "L"],
    ["Battery", suit.powerJ / 1000, capacity.maxPowerJ / 1000, "kJ"],
    ["Propellant", suit.propellantKg, capacity.maxPropellantKg, "kg"],
  ] as const;
  for (const [name, value, max, unit] of levels)
    rows.push({
      kind: "text",
      text: `${name}   ${value.toFixed(1)} / ${max} ${unit}   ·   ${percent(value / max)}`,
      tone: value <= max * 0.2 ? "warning" : "normal",
    });
  if (!outside && equipment?.boots) {
    rows.push(
      {
        kind: "text",
        text: `Mag boots   ·   ${suit.maglockActive ? "Engaged" : suit.maglockRequested ? "Ready in zero gravity" : "Off"}`,
      },
      {
        kind: "button",
        id: "suit-boots",
        text: suit.maglockRequested ? "Disable mag boots" : "Enable mag boots",
        disabled: pending,
        run: () => send("boots"),
      },
    );
  } else if (!outside && equipment)
    rows.push({
      kind: "text",
      tone: "muted",
      text: "Optional · Equip mag boots for zero-gravity deck grip.",
    });
  rows.push(
    {
      kind: "text",
      text: "Refill oxygen, battery and propellant and repair the seal aboard a powered, pressurised ship.",
    },
    {
      kind: "button",
      id: "suit-service",
      text: "Service suit",
      disabled: pending || outside,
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
    const title = "EVA suit";
    if (!suit || !c.isActive)
      return {
        title,
        rows: [{ kind: "text", text: "Waiting for suit telemetry…" }],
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
      rows.push({
        kind: "text",
        text: message,
        tone: failed ? "error" : "normal",
      });
    return { title, rows, pending };
  }, close);
  return {
    display,
    dispose() {
      disposed = true;
    },
  };
}
