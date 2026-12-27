import {
  SenderError,
  table,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  CONTACTS,
  STORIES,
  STARTER_GEAR,
  type BackgroundChoice,
  type Biography,
} from "@sidereal/content/backgrounds";
import { shipName } from "@sidereal/content/display-names";
import { prefabById } from "@sidereal/content/prefabs";
import { startingCredits } from "@sidereal/content/currencies";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  FIRST_CONTACT,
  PROGRESSION_REVISION,
} from "@sidereal/content/progression";
import { SHARED_SYSTEM_SEED } from "@sidereal/content/shared-system";
import { NELCYNDA_PLAN } from "@sidereal/content/station-plan";
import { basePrice } from "@sidereal/content/station-shops";
import { talentRefusal } from "@sidereal/sim/progression";
import type world from "./index";
import { activeCharacterFor, activeCharacterIdFor } from "./active-character";
import { readEconomy } from "./developer-economy";
import { introduceCharacter } from "./faction-relations";
import { learnTalent } from "./progression";
import { prefabShipSpawner } from "./ship-assign";
import { SHIP_POLICY_ID } from "./ship-policy";
import { returnPort } from "./port-recovery";
import { FIRST_SHIP } from "@sidereal/content/ship-starts";
import { stationStructureFor } from "./station-plans";
import { stationEvacuated } from "./station-state";
import { stationComputerOnline } from "./station-power";
import { stationKnownTo } from "./station-near";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

export const characterBackground = table(
  { name: "character_background" },
  {
    characterId: t.string().primaryKey(),
    story: t.string(),
    faction: t.string(),
    operationId: t.string(),
    perk: t.string(),
    offer: t.string(),
    pirateStart: t.bool().default(false),
    watchCleared: t.bool().default(false),
    lastPort: t.string().default(""),
  },
);

export const backgroundProjection = t.row("CharacterBackgroundStatus", {
  characterId: t.string().primaryKey(),
  story: t.string(),
  faction: t.string(),
  offer: t.string(),
  place: t.string(),
  starterShip: t.string(),
  standing: t.u32(),
  credits: t.f64(),
  prices: t.array(t.f64()),
  watchCheck: t.bool(),
  returnPort: t.string(),
  returnStationId: t.string(),
  pirateOffer: t.string(),
});

// The version covers the exact terms displayed in Review. No hidden location,
// private setting, operation id or history of skill purchases goes to the client.
function starterOffer({ db, sender }: Reader) {
  const policy = db.shipPolicy.id.find(SHIP_POLICY_ID);
  const spawner = policy?.starterPrefabId
    ? prefabShipSpawner(policy.starterPrefabId)
    : undefined;
  const prefab = spawner && prefabById(spawner.prefabId);
  const starterShip = prefab ? shipName(prefab) : "";
  const port = spawner && db.stationPlanHost.stationId.find("keystone");
  // An undiscovered host must produce exactly the same offer as no host.
  const visiblePort =
    port?.systemId === SHARED_SYSTEM_SEED.systemId &&
    port.planId === "keystone" &&
    stationKnownTo(db, port, sender)
      ? port
      : undefined;
  const place = !spawner ? "later" : visiblePort ? "keystone" : "space";
  const standing = FIRST_CONTACT.standing,
    credits = startingCredits();
  const prices = STARTER_GEAR.map((group) =>
    group.ids.reduce(
      (sum, id) =>
        sum + basePrice(inventoryDefinition(id)) * (group.count ?? 1),
      0,
    ),
  );
  const offer = JSON.stringify([
    2,
    PROGRESSION_REVISION,
    String(policy?.revision ?? 0n),
    starterShip,
    visiblePort ? [place, String(visiblePort.revision)] : place,
    standing,
    credits,
    prices,
  ]);
  const home =
    spawner?.prefabId === FIRST_SHIP &&
    db.stationPlanHost.stationId.find("nelcynda");
  let pirateOffer = "";
  if (
    home &&
    home.planId === "nelcynda" &&
    home.planRevision <= NELCYNDA_PLAN.revision &&
    home.factionId === "riftjack" &&
    home.systemId === SHARED_SYSTEM_SEED.systemId &&
    stationKnownTo(db, home, sender) &&
    !stationEvacuated({ db }, home.stationId) &&
    ["P1", "P2"].some(
      (id) => !db.stationBerthState.key.find(home.stationId + "/" + id)?.closed,
    )
  ) {
    const station = stationStructureFor(db, home);
    if (
      station &&
      (!db.stationPower.stationId.find(home.stationId) ||
        stationComputerOnline({ db }, station, home.stationId))
    )
      pirateOffer = JSON.stringify(["port", String(home.revision), offer]);
  }
  return { offer, pirateOffer, starterShip, place, standing, credits, prices };
}
export function ownBackground(ctx: Reader) {
  readEconomy(ctx.db);
  const characterId = activeCharacterIdFor(ctx.db, ctx.sender) ?? "";
  const saved = characterId
    ? ctx.db.characterBackground.characterId.find(characterId)
    : undefined;
  const home = saved?.pirateStart ? returnPort(ctx, characterId) : undefined;
  return [
    {
      characterId,
      returnPort: home?.name ?? "",
      returnStationId: home?.stationId ?? "",
      watchCheck: !!saved?.pirateStart && !saved.watchCleared,
      story: saved?.story ?? "",
      faction: saved?.faction ?? "",
      ...starterOffer(ctx),
    },
  ];
}
function validateBiography({ story, faction }: Biography) {
  if (!STORIES.some((s) => s.id === story) || !CONTACTS.has(faction))
    throw new SenderError("Choose a listed story and faction");
}
export function checkStart(ctx: Context, choice: BackgroundChoice) {
  validateBiography(choice);
  if (
    !STORIES.some((s) => s.perk === choice.perk) ||
    talentRefusal(choice.perk, new Set(), 1)
  )
    throw new SenderError("Choose a first perk");
  const { offer, place, pirateOffer } = starterOffer(ctx);
  if (pirateOffer && choice.offer === pirateOffer) return "nelcynda" as const;
  if (choice.offer !== offer)
    throw new SenderError(
      "Starting conditions changed. Review your choices again.",
    );
  return place === "keystone" ? ("keystone" as const) : undefined;
}

export function startBackground(
  ctx: Context,
  characterId: string,
  operationId: string,
  choice: BackgroundChoice,
  pirateStart = false,
) {
  const { story, faction, perk, offer } = choice;
  learnTalent(ctx, {
    node: perk,
    expectedRevision: 0n,
    operationId: characterId,
  });
  introduceCharacter(ctx, characterId, faction, FIRST_CONTACT.standing);
  ctx.db.characterBackground.insert({
    characterId,
    pirateStart,
    watchCleared: false,
    lastPort: "",
    operationId,
    story,
    faction,
    perk,
    offer,
  });
}

/** Absence is the only writable version. Existing characters add biography only. */
export function chooseBackground(
  ctx: Context,
  args: Biography & { characterId: string; operationId: string },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || actor.id !== args.characterId)
    throw new SenderError("Active character required");
  if (!/^[\w-]{8,80}$/.test(args.operationId))
    throw new SenderError("Invalid operation ID");
  validateBiography(args);
  const prior = ctx.db.characterBackground.characterId.find(actor.id);
  if (prior) {
    if (
      !prior.perk &&
      prior.operationId === args.operationId &&
      prior.story === args.story &&
      prior.faction === args.faction
    )
      return;
    throw new SenderError("This character already has a background");
  }
  ctx.db.characterBackground.insert({
    ...args,
    perk: "",
    offer: "",
    pirateStart: false,
    watchCleared: false,
    lastPort: "",
  });
}
