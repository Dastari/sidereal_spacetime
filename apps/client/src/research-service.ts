import type { InventoryState } from "@sidereal/canvas-ui";
import { nameText } from "@sidereal/canvas-ui/kit";
import {
  createResearchDesk,
  orderChoices,
  type ResearchView,
} from "@sidereal/canvas-ui/research-desk";
import type { Bill } from "@sidereal/content/industry-core";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  billNames,
  blueprint,
  blueprintOf,
  BLUEPRINTS,
  canStudy,
  MAKE_MICROS,
  orderBill,
  orderLength,
  RESEARCH_LEVEL,
  setLevel,
  STUDY_BILL,
  STUDY_MICROS,
} from "@sidereal/content/research";
import type { DbConnection } from "@sidereal/net";
import { levelProgress } from "@sidereal/sim/progression";
import { activeCharacter } from "./character-roster";
import { createOperationId } from "./operation-id";
import { gameAudio } from "./game-audio";
import { createOrders } from "./station-shop-service";

/** The research desk of a station in the client (#465). The server checks every request again. */
export function openResearchService(
  connection: DbConnection,
  host: {
    close(): void;
    invalidate(): void;
    inventory(): InventoryState;
  },
) {
  const { db } = connection,
    orders = createOrders(connection, host);
  gameAudio.prepare("console", "builder-clamp", "batch-done", "pickup");
  const mine = () => [...db.ownResearch.iter()][0];
  const jobName = (kind: string, targetId: string) =>
    kind === "study"
      ? `the ${blueprint(targetId)?.name ?? ""} set`
      : nameText(inventoryDefinition(targetId).name);

  function read(): ResearchView {
    const { items } = host.inventory(),
      row = mine(),
      level = levelProgress(
        Number([...db.ownProgress.iter()][0]?.experience ?? 0n),
      ).level,
      loose = items.filter((i) => !i.equipmentSlot),
      custom = [...db.ownTalents.iter()].some((t) => t.node === "custom-order");
    const needs = (bill: Bill) =>
      billNames(bill).map(({ id, name, units }) => ({
        ...{ name, units },
        have: loose
          .filter((i) => i.definitionId === id)
          .reduce((n, i) => n + (i.quantity ?? 1), 0),
      }));
    const leftMs = row ? Number(row.readyMicros / 1000n) - Date.now() : 0,
      takesMs = row ? Number((row.readyMicros - row.startedMicros) / 1000n) : 1;
    return {
      ...{ name: "Research desk", sign: "BLUEPRINTS", icon: "flask" },
      accent: "cyan",
      free: true,
      connected: connection.isActive && !!activeCharacter(db)?.connected,
      ...orders.state(),
      ...(level < RESEARCH_LEVEL && {
        barred: `Research needs level ${RESEARCH_LEVEL}`,
      }),
      job: row?.kind
        ? {
            text: `${row.kind === "study" ? "Studying" : "Making"} ${jobName(row.kind, row.targetId)}`,
            definition: inventoryDefinition(
              row.kind === "study"
                ? blueprint(row.targetId)!.pieces[1]!.definitionId
                : row.targetId,
            ),
            done: Math.max(0, Math.min(1, 1 - leftMs / takesMs)),
            leftMs,
          }
        : undefined,
      study: { needs: needs(STUDY_BILL), takesMs: Number(STUDY_MICROS) / 1000 },
      make: { takesMs: Number(MAKE_MICROS) / 1000 },
      level,
      blueprints: BLUEPRINTS.map((b) => {
        // The weakest piece goes first.
        const [spare] = loose
          .filter(
            (i) =>
              canStudy(i.definitionId) && blueprintOf(i.definitionId) === b,
          )
          .map((i) => ({ i, level: rollLevel(i.id) }))
          .sort((x, y) => x.level - y.level);
        return {
          id: b.id,
          name: b.name,
          picture: inventoryDefinition(b.pieces[1]!.definitionId),
          known: !!row?.blueprints.includes(b.id),
          studying: row?.kind === "study" && row.targetId === b.id,
          makes: setLevel(b, level),
          ...(spare && {
            spare: {
              itemId: spare.i.id,
              text: `${nameText(inventoryDefinition(spare.i.definitionId).name)}${spare.level ? `, level ${spare.level}` : ""}`,
            },
          }),
          pieces: b.pieces.map((p) => ({
            definition: inventoryDefinition(p.definitionId),
            needs: needs(p.bill),
            ...(custom && {
              order: {
                stats: orderChoices(p.definitionId),
                count: orderLength(p.definitionId),
                needs: needs(orderBill(p.bill)),
              },
            }),
          })),
        };
      }),
    };
  }
  const rollLevel = (itemId: string) =>
    [...db.ownItemRolls.iter()].find((r) => r.itemId === itemId)?.itemLevel ??
    0;
  const order = () => ({
    expectedRevision: BigInt(host.inventory().revision),
    operationId: createOperationId(),
  });
  // The meter moves by itself while something is on the desk.
  const tick = setInterval(() => mine()?.kind && host.invalidate(), 1000);
  const display = createResearchDesk(read, {
    study: (itemId) =>
      void orders.send(
        "The study has begun",
        () => connection.reducers.startStudy({ itemId, ...order() }),
        "console",
      ),
    make: (definitionId) =>
      void orders.send(
        "The work has begun",
        () => connection.reducers.startMaking({ definitionId, ...order() }),
        "builder-clamp",
      ),
    order: (definitionId, stats) =>
      void orders.send(
        "The work has begun",
        () =>
          connection.reducers.startCustomOrder({
            definitionId,
            stats: [...stats],
            ...order(),
          }),
        "builder-clamp",
      ),
    collect() {
      const row = mine();
      if (!row?.kind) return;
      const name = jobName(row.kind, row.targetId);
      void orders.send(
        row.kind === "study"
          ? `You know how to make ${name} now`
          : `Collected ${name}`,
        () => connection.reducers.collectResearch(order()),
        row.kind === "study" ? "batch-done" : "pickup",
      );
    },
    close: host.close,
  });
  return {
    display,
    dispose() {
      clearInterval(tick);
      orders.dispose();
      display.dispose();
    },
  };
}
