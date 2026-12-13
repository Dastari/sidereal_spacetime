import {
  createServiceWindow,
  type ServiceRow,
} from "@sidereal/canvas-ui/service-window";
import type { DbConnection } from "@sidereal/net";
import { EVA_SUIT_RESOURCES as capacity } from "@sidereal/sim/eva-suit";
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

export function suitRows(
  suit: Suit,
  outside: boolean,
  pending: boolean,
  send: (command: Command) => void,
): ServiceRow[] {
  const rows: ServiceRow[] = [];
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
  const leak = suit.sealIntegrity < capacity.minSealIntegrity;
  rows.push({
    kind: "text",
    text: `Helmet ${suit.helmetSealed ? "sealed" : "open"}   ·   Seal integrity ${percent(suit.sealIntegrity)}`,
    tone: leak || !suit.helmetSealed ? "warning" : "normal",
  });
  if (leak)
    rows.push({
      kind: "text",
      tone: "error",
      text: "Seal compromised. Service the suit in a powered, pressurised room.",
    });
  if (!suit.helmetSealed || !outside)
    rows.push({
      kind: "button",
      id: "suit-seal",
      text: suit.helmetSealed ? "Open helmet" : "Seal helmet",
      disabled: pending,
      run: () => send("seal"),
    });
  if (!outside) {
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
  }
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
    const actor = [...c.db.ownCharacters.iter()][0];
    const suit = [...c.db.ownEvaSuit.iter()].find(
      (row) => row.characterId === actor?.id,
    );
    const outside = [...c.db.ownEvaBody.iter()].some(
      (row) => row.characterId === actor?.id,
    );
    return { suit, outside };
  };
  const display = createServiceWindow(() => {
    const { suit, outside } = read();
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
    const rows = suitRows(suit, outside, pending, send);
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
