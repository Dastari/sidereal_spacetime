import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { inventoryDefinition } from "@sidereal/content/inventory";
import { CAPTAIN_RULES as rules } from "@sidereal/content/shop-economy";
import { SPACE_DISCOVERY_RADIUS_METERS as eyes } from "@sidereal/sim/spatial-cells";
import type { Dialogue } from "@sidereal/scripting/rules";
import { budgetNow } from "./captain-accounts";
import { stationKnownTo } from "./station-near";
import { masterOf, memory } from "./captain-memory";

type Context = ReducerCtx<InferSchema<typeof world>>;
const lines: Record<string, string> = {
  Redwing:
    "I count the spare seals twice. Once before I leave, once when I start to worry.",
  Barnegat: "Give me a crowded market and one empty shelf. That's all I need.",
  Okracoke: "Last through the gate buys the first round. Want to race?",
  Varne: "I'd sooner lose a day's pay than try my luck on a bad route.",
  Gigir:
    "Nobody tells me what they paid for the cargo. Funny how they all ask me.",
  Iwami: "The worse the crossing, the shorter the queue at the pump.",
};
export function captainTalk(ctx: Context, npcId: string, who: string) {
  const master = masterOf(npcId);
  if (!master) return;
  const row = ctx.db.merchantCaptain.id.find(npcId);
  if (!row) return;
  const port = (id: string) => {
    const host = id && ctx.db.stationPlanHost.stationId.find(id);
    return host && stationKnownTo(ctx.db, host, ctx.sender) ? host.name : "";
  };
  const old = memory(ctx, npcId, who),
    ref = npcId + "@" + row.since;
  const from = port(row.from),
    home = port(row.home);
  const last = row.item
    ? (from ? "I came from " + from + ". " : "") +
      "My last load was " +
      inventoryDefinition(row.item).name.toLowerCase() +
      "."
    : row.small
      ? "Lost my ship. I'm starting again with a smaller hold."
      : "I'm waiting for a price worth the fuel.";
  const faction = ctx.db.stationPlanHost.stationId.find(
    row.stationId,
  )?.factionId;
  const budget = faction && ctx.db.factionPurse.id.find(faction);
  const news =
    budget &&
    budgetNow(budget, ctx.timestamp.microsSinceUnixEpoch) < rules.normal
      ? " The local watch is running below budget."
      : "";
  const greeting =
    old?.event === "attacker"
      ? "I saw you fire on my ship. Find somebody else to fly with."
      : old?.event === "rescue"
        ? "That patch kit got me home. Thanks for stopping."
        : old?.event === "escort"
          ? "Good to see you. I remember you flying cover for me."
          : old?.event === "rival"
            ? "The clerk told me you beat me to that sale. Fair enough."
            : lines[master.ship]!;
  const bye = {
    id: "bye",
    go: "end",
    kind: "leave" as const,
    text: "Safe trip.",
  };
  const rule: Dialogue = {
    name: master.ship,
    people: [npcId],
    entries: [{ go: "hello" }],
    nodes: {
      hello: {
        text: greeting,
        choices: [
          {
            id: "route",
            kind: "ask",
            text: "Where have you been?",
            go: "route",
          },
          ...(old?.event === "attacker"
            ? []
            : [
                {
                  id: "work",
                  kind: "ask" as const,
                  text: "Need an escort?",
                  go: "work",
                },
              ]),
          bye,
        ],
      },
      route: {
        text: (home ? "I call " + home + " home. " : "") + last + news,
        choices: [
          { id: "back", kind: "say", text: "One more thing.", go: "hello" },
          bye,
        ],
      },
      work: {
        text:
          "Watch the shop news for " +
          master.ship +
          ". On approach, pilot within " +
          eyes +
          " m for " +
          rules.cover +
          " seconds. First escort gets " +
          rules.guard +
          " credits when I land. " +
          (old?.volunteer ? "You're on my list." : "Interested?"),
        choices: [
          ...(old?.volunteer
            ? []
            : [
                {
                  id: "offer",
                  kind: "say" as const,
                  text: "Count me in.",
                  go: "agreed",
                },
              ]),
          bye,
        ],
      },
      agreed: {
        text: "I'll watch for you on the way in. Stay close all the way to the berth.",
        choices: [bye],
      },
    },
  };
  return { ref, rule };
}
