import { SHOP_TERMS } from "@sidereal/content/shop-economy";
import { gameAudio } from "./game-audio";
import type { InventoryState } from "@sidereal/canvas-ui";
import {
  createFreightWindow,
  type FreightView,
} from "@sidereal/canvas-ui/shop-freight";
import { nameText } from "@sidereal/canvas-ui/kit";
import { itemDetails } from "@sidereal/canvas-ui/item-details";
import { createKioskWindow } from "@sidereal/canvas-ui/shop-kiosk";
import {
  shopIcon,
  type ShopFront,
  type ShopView,
} from "@sidereal/canvas-ui/shop-parts";
import { createShopWindow } from "@sidereal/canvas-ui/shop-window";
import { LAW } from "@sidereal/content/contraband";
import {
  CHIT_FACTIONS,
  CREDITS,
  moneyText,
} from "@sidereal/content/currencies";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { inventoryDefinition } from "@sidereal/content/inventory";
import {
  createShopSource,
  createTradeSource,
  type RoomGood,
} from "@sidereal/canvas-ui/screens";
import type { PageOptions } from "./page-screens";
import {
  itemDefinitionOf,
  itemRollOf,
} from "@sidereal/content/item-presentation";
import type { ItemQuality } from "@sidereal/content/item-rolls";
import {
  freightShopName,
  SHOP_BUY_LIMIT,
  shopCurrency,
  type ShopOffer,
  shopOffers,
  showroomOffers,
  wareKey,
  type StationShop,
  STATION_SHOPS,
  stationShop,
} from "@sidereal/content/station-shops";
import { shopLayout } from "@sidereal/content/station-shop-layout";
import { lackAt } from "@sidereal/content/station-trade";
import { STATION_WORKS } from "@sidereal/content/shop-works";
import { shipName } from "@sidereal/content/display-names";
import { LEVELS, SKILL_RANKS, SKILLS } from "@sidereal/content/progression";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import {
  jobWages,
  stationJob,
  STATION_JOBS,
} from "@sidereal/content/station-jobs";
import { shipPictureFile } from "@sidereal/content/ship-pictures";
import { YARD_SHIPS } from "@sidereal/content/yard-ships";
import { STAR_SYSTEMS } from "@sidereal/content/star-systems";
import type { OwnStationView } from "@sidereal/canvas-ui/shop-own-station";
import { GUN_SKIN_NAMES } from "@sidereal/content/gun-looks";
import { shopDroneBays } from "./shop-drone-bays";
import { checkGunFit } from "./shop-gun-fit";
import { shipPartSize } from "@sidereal/content/ship-part-items";
import type { DbConnection } from "@sidereal/net";
import {
  type CrewAppearance,
  resolveCrewAppearance,
} from "@sidereal/render/crew/appearance";
import { readServerAnswer } from "@sidereal/sim/server-answer";
import { yardShip } from "@sidereal/sim/station-yard";
import {
  HULL_PLANS_TESTER_ONLY_ABOVE_S,
  hullPlanProgress,
  type HullPlanStatus,
} from "@sidereal/sim/hull-plans";
import { levelProgress, skillProgress } from "@sidereal/sim/progression";
import { shipFactsAndLine } from "@sidereal/sim/ship-facts";
import { SHIP_BUILD_SHOP_ID } from "@sidereal/sim/ship-build-quote";
import {
  askPrice,
  askMany,
  mostBought,
  mostTaken,
  payMany,
  payPrice,
  purseAfterSale,
  shelfNow,
  takesMore,
} from "@sidereal/sim/station-economy";
import { HAUL_QUEST } from "@sidereal/content/station-hauls";
import { ORDER_QUEST } from "@sidereal/content/station-orders";
import {
  bulkOffers,
  bulkWorth,
  canReachShop,
  shopTakesBack,
} from "@sidereal/sim/station-shops";
import {
  stationPowerAnswers,
  type StationSectionState,
} from "@sidereal/sim/station-sections";
import {
  hostedStation,
  stationToWing,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { activeCharacter } from "./character-roster";
import { createOperationId } from "./operation-id";
import { pictureOfExterior } from "./ship-picture";
import { tradeOf } from "./shop-trade";
import { atJobBoard } from "@sidereal/content/station-job-boards";
import { jobsOf } from "./station-jobs";
import { haulsOf, ordersOf } from "./station-orders";
import type { StationSpot } from "./component-control-station";
import { atWarWith, purse } from "./wallet-service";

/** The service-panel name of a shop, and back. */
export const shopPanel = (shopId: string, definitionId = "") =>
  `shop:${shopId}${definitionId && `:${definitionId}`}`;
export function shopOfPanel(panel: string) {
  const [kind, shopId, definitionId] = panel.split(":");
  return kind === "shop" && shopId ? { shopId, definitionId } : undefined;
}

/** Shops the server says this player can be served at now. */
export function shopsInReach(connection: DbConnection | null) {
  if (!connection) return [];
  return [...connection.db.visibleStationShops.iter()].flatMap((row) => {
    const shop = stationShop(row.shopId, row.planId);
    return shop ? [{ id: shopPanel(shop.id), label: shop.name }] : [];
  });
}

function ownStationsOf({ db }: DbConnection): OwnStationView[] {
  const offers = [...(db.ownStationOffers?.iter() ?? [])].filter(
    (offer) => !!offer.ownId,
  );
  const many = offers.length > 1;
  return offers
    .flatMap((offer) => {
      const own = db.visibleOwnStations.shipId.find(offer.ownId);
      if (!own) return [];
      const system = many
        ? STAR_SYSTEMS.find((s) => s.id === own.systemId)?.name
        : undefined;
      return [
        {
          id: offer.ownId,
          name: own.name,
          pays: Number(offer.pays),
          ...(system ? { system } : {}),
          refusal:
            offer.saleRefusal ||
            (offer.pays ? undefined : "The shops here have no money left"),
        },
      ];
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
/** What is left of each offer now. Until the server's rows are here: a full shelf. */
function shelvesOf(connection: DbConnection, shop: StationShop, now: number) {
  const rows = new Map(
    [...connection.db.visibleShopShelves.iter()]
      .filter((r) => r.shopId === shop.id)
      .map((r) => [wareKey(r), r]),
  );
  const micros = BigInt(Math.floor(now * 1000));
  return (offer: ShopOffer) =>
    shelfNow(rows.get(wareKey(offer)), { shop, offer }, micros, SHOP_TERMS)
      .quantity;
}

/** Why the server serves nobody at this shop now. */
function shutText(
  { db }: DbConnection,
  row: { stationId: string; open: boolean },
  shop: StationShop,
): string | undefined {
  if (shop.faction && atWarWith({ db }, shop.faction))
    return "No trade while you are at war";
  if (row.open) return undefined;
  const host = [...db.visibleStations.iter()].find(
    (s) => s.stationId === row.stationId,
  );
  const station = host && hostedStation(host);
  const [room] = (station && shopLayout(station, shop)?.rooms) ?? [];
  const dark = [...db.visibleStationSections.iter()].filter(
    (s) => s.stationId === row.stationId,
  );
  const power =
    station &&
    room &&
    stationPowerAnswers(station.plan, (id) => {
      const section = dark.find((s) => s.sectionId === id);
      return section as StationSectionState | undefined;
    }).room(room);
  return power && power.level !== "mains" ? "No power" : "Closed";
}

/** What a counter or a shelf of a shop offers (#864). */
export interface ShopThing {
  panel: string;
  label: string;
  object?: string;
  detail?: string;
  spoken?: string;
  refusal?: string;
}
export interface ShopThings {
  counter(shop: StationShop): ShopThing & { trade?: string };
  /** One item on show: the plainest quality of it that is not sold out. */
  ware(shop: StationShop, definitionId: string): ShopThing | undefined;
}
/** Read when asked, and each shop only once: made anew for every picture. */
export function shopThings(
  connection: DbConnection,
  now = Date.now(),
): ShopThings {
  const known = new Map<
    string,
    {
      shut?: string;
      offers: readonly ShopOffer[];
      left: (offer: ShopOffer) => number;
      earned: number;
    }
  >();
  const read = (shop: StationShop) => {
    let of = known.get(shop.id);
    if (!of) {
      const row = [...connection.db.visibleStationShops.iter()].find(
        ({ shopId }) => shopId === shop.id,
      );
      of = {
        shut: row && shutText(connection, row, shop),
        offers: shopOffers(shop),
        left: shelvesOf(connection, shop, now),
        earned: purse(connection, shopCurrency(shop))?.earned ?? 0,
      };
      known.set(shop.id, of);
    }
    return of;
  };
  return {
    counter: (shop) => ({
      panel: shopPanel(shop.id),
      label: "Shop",
      object: shop.name,
      spoken: `Shop at ${shop.name}`,
      refusal: read(shop).shut,
      trade:
        shop.planId === "nelcynda"
          ? [...connection.db.ownContrabandOffers.iter()][0]?.place
          : undefined,
    }),
    ware(shop, definitionId) {
      const { shut, offers, left, earned } = read(shop),
        ware = offers.filter((o) => o.definitionId === definitionId),
        offer = ware.find((o) => left(o) > 0 && earned >= (o.opensAt ?? 0));
      const model = inventoryDefinition(definitionId)?.name,
        size = shipPartSize(definitionId);
      if (!ware.length || !model) return undefined;
      const price = offer
        ? moneyText(
            shopCurrency(shop),
            askPrice({ shop, offer }, left(offer), SHOP_TERMS),
          )
        : undefined;
      const detail =
        size && price
          ? `(${size.tiles}, ${size.metres}) · ${price}`
          : size
            ? `(${size.tiles}, ${size.metres})`
            : price
              ? `· ${price}`
              : undefined;
      return {
        panel: shopPanel(shop.id, definitionId),
        label: "Buy",
        object: model,
        ...(detail && { detail }),
        spoken: `Buy ${model}${size ? ` (${size.tiles}, ${size.metres})` : ""}${price ? `, ${price}` : ""}`,
        refusal:
          shut ??
          (offer
            ? undefined
            : ware.some((o) => left(o) > 0)
              ? "Not sold to you yet"
              : "Sold out"),
      };
    },
  };
}

/** What is left on the shelves, for the goods on show: every quality of a model together. */
export function shopStock(connection: DbConnection, now = Date.now()) {
  const shops = new Set(
    [...connection.db.visibleShopShelves.iter()].map((r) => r.shopId),
  );
  return [...shops].flatMap((shopId) => {
    const shop = STATION_SHOPS.find(({ id }) => id === shopId);
    if (!shop) return [];
    const left = shelvesOf(connection, shop, now);
    const models = new Map<string, number>();
    for (const offer of shopOffers(shop))
      models.set(
        offer.definitionId,
        (models.get(offer.definitionId) ?? 0) + left(offer),
      );
    return [...models].map(([definitionId, units]) => ({
      shopId,
      definitionId,
      left: units,
    }));
  });
}

/** What the terminal of a shop shows to the room: what is on its shelves, at the price
 * of the counter. Prices only while the server sends this player the shelves. */
export function goodsOnShow(
  connection: DbConnection | undefined,
  shopId: string,
  now = Date.now(),
): RoomGood[] {
  const shop = STATION_SHOPS.find(({ id }) => id === shopId);
  if (!shop) return [];
  const near =
      !!connection &&
      [...connection.db.visibleShopShelves.iter()].some(
        (r) => r.shopId === shopId,
      ),
    left = near ? shelvesOf(connection, shop, now) : undefined;
  return shopOffers(shop).flatMap((offer) => {
    const definition = inventoryDefinition(offer.definitionId);
    if (!definition) return [];
    const units = left?.(offer);
    return {
      ...{ definition, section: offer.section },
      ...(units !== undefined && {
        left: units,
        asks: moneyText(
          shopCurrency(shop),
          askPrice({ shop, offer }, units, SHOP_TERMS),
        ),
      }),
    };
  });
}

/** Marks a line of the Sell page that stands for all of one kind. */
const BULK = "bulk:";
const kg = (n: number) => `${n.toLocaleString("en-AU")} kg`;
const reason = (e: unknown) => {
  const text = (e instanceof Error ? e.message : String(e)).trim();
  return text ? text[0]!.toUpperCase() + text.slice(1) : "The order failed";
};

interface ShopHost {
  close(): void;
  /** Set while a talk with whoever serves here waits behind the goods. */
  talk?(): (() => void) | undefined;
  /** What this counter does besides selling. */
  service?(shopId: string):
    | {
        label: string;
        short: string;
        /** Why not is said in the window, like a refused order. */
        run(): Promise<unknown>;
      }
    | undefined;
  invalidate(): void;
  /** The server took the order: something was bought here. */
  bought?(shopId: string): void;
  now?(): number;
}
/** What the front of any counter shows, from the server's rows. */
function frontOf(
  connection: DbConnection,
  shop: StationShop,
  host?: Pick<ShopHost, "talk">,
  stationId?: string,
): Omit<ShopFront, "pending" | "notice"> & {
  row?: { stationId: string; open: boolean; testCredits: boolean };
} {
  const { db } = connection;
  const row = [...db.visibleStationShops.iter()].find(
    (r) =>
      r.shopId === shop.id &&
      (stationId === undefined || r.stationId === stationId),
  );
  const actor = activeCharacter(db);
  return {
    row,
    name: shop.name,
    icon: shopIcon(shop.neon.icon),
    accent: shop.neon.color,
    currency: shopCurrency(shop),
    balance: purse(connection, shopCurrency(shop))?.balance,
    closed:
      shop.closed ??
      ([...db.ownLawCase.iter()].some((c) => c.stationId === row?.stationId)
        ? `Answer the ${LAW.name} first`
        : undefined) ??
      (row ? shutText(connection, row, shop) : "Too far from the counter"),
    connected: connection.isActive && !!actor?.connected,
    talk: host?.talk?.(),
  };
}
/** One order at a time, and what came of the last one. */
export function createOrders(
  connection: DbConnection,
  host: Pick<ShopHost, "invalidate">,
) {
  let pending = false,
    disposed = false;
  let notice: ShopFront["notice"];
  return {
    state: () => ({ pending, notice }),
    clear() {
      notice = undefined;
    },
    async send(
      done: string | (() => string),
      send: () => Promise<unknown>,
      cue?:
        | "buy"
        | "sell"
        | "loader-seat"
        | "console"
        | "builder-clamp"
        | "batch-done"
        | "pickup",
    ) {
      if (disposed || pending || !connection.isActive) return;
      pending = true;
      notice = undefined;
      host.invalidate();
      try {
        await send();
        if (cue && !disposed && connection.isActive)
          gameAudio.play(cue, cue === "loader-seat" ? 0.65 : 0.6);
        const text = typeof done === "string" ? done : done();
        notice = text ? { text, tone: "success" } : undefined;
      } catch (e) {
        notice = { text: reason(e), tone: "danger" };
      } finally {
        pending = false;
        if (!disposed) host.invalidate();
      }
    },
    dispose() {
      disposed = true;
    },
  };
}

/** A quote is for one whole order. The server also checks the displayed ship at payment. */
function deliveryAt(
  connection: DbConnection,
  shopId: string,
  host: Pick<ShopHost, "invalidate">,
  orders: ReturnType<typeof createOrders>,
) {
  type Quote = {
    stationId: string;
    selectedShipId: string;
    chosenShipId: string;
    ships: { id: string; name: string; full: boolean; loadable?: string[] }[];
  };
  const fit = checkGunFit(connection.db, () => host.invalidate());
  let current: { key: string; quote?: Quote; error?: string } | undefined;
  const clear = () => {
    current = undefined;
    fit.clear();
  };
  return {
    clear,
    read(definitionId = "", quantity = 1, bulk = false) {
      const args = { shopId, definitionId, quantity, bulk };
      const key = JSON.stringify(args);
      if (current?.key !== key) {
        const entry: NonNullable<typeof current> = { key };
        fit.clear();
        current = entry;
        void connection.procedures
          .shopDelivery(args)
          .then((text) => {
            entry.quote = readServerAnswer<Quote>(text);
          })
          .catch((error) => {
            entry.error = reason(error);
          })
          .finally(() => {
            if (current === entry) host.invalidate();
          });
      }
      const { quote, error } = current;
      if (!quote)
        return {
          label: error ?? "Checking delivery…",
          blocked: true,
          retry: error
            ? () => {
                clear();
                host.invalidate();
              }
            : undefined,
        };
      const { stationId, selectedShipId, chosenShipId, ships } = quote;
      const selected = ships.find((s) => s.id === selectedShipId);
      const chosen = ships.find((s) => s.id === chosenShipId);
      return {
        label: selected
          ? nameText(selected.name)
          : bulk
            ? "Choose a ship"
            : "Station freight",
        shipId: selectedShipId,
        gunFit: fit.read(definitionId, selectedShipId),
        chosenShipId,
        loadable: chosen?.loadable,
        explanation: chosen?.full
          ? "No room aboard " + nameText(chosen.name)
          : undefined,
        choices: ships.map((s) => ({
          value: s.id,
          label: nameText(s.name),
          disabled: s.full,
          reason: s.full
            ? definitionId
              ? "No room for this order"
              : "No room aboard " + nameText(s.name)
            : undefined,
          chosen: s.id === chosenShipId,
        })),
        choose:
          ships.length > 1 || chosen?.full
            ? (shipId: string) => {
                if (
                  shipId === chosenShipId ||
                  !ships.some((s) => s.id === shipId && !s.full)
                )
                  return;
                void orders.send("", async () => {
                  try {
                    await connection.reducers.chooseStationShip({
                      stationId,
                      shipId,
                    });
                  } finally {
                    clear();
                  }
                });
              }
            : undefined,
        blocked: (bulk || !definitionId) && !selected,
      };
    },
  };
}

/** The Freight exchange: heavy goods that were paid for, and the player's ship
 * at a berth here to load them into. */
function openFreight(
  connection: DbConnection,
  shop: StationShop,
  host: ShopHost,
) {
  const { db } = connection;
  const orders = createOrders(connection, host);
  const destinations = deliveryAt(connection, shop.id, host, orders);
  const shipName = (id: string) =>
    [...db.ownShips.iter()].find((s) => s.id === id)?.name || "your ship";
  const waiting = (stationId?: string) =>
    [...db.ownStationFreight.iter()].filter((g) => g.stationId === stationId);
  const read = (): FreightView => {
    const { row, ...front } = frontOf(connection, shop, host);
    const destination = destinations.read();
    const shipId = destination.chosenShipId;
    return {
      ...front,
      ...orders.state(),
      goods: waiting(row?.stationId).flatMap(
        ({ id, definitionId, quantity, grade }) => {
          const definition = inventoryDefinition(definitionId);
          return definition
            ? [
                {
                  id,
                  definition,
                  quantity,
                  grade,
                  noRoom:
                    destination.loadable && !destination.loadable.includes(id),
                },
              ]
            : [];
        },
      ),
      hauls: haulsOf(connection, (host.now ?? Date.now)(), shipId),
      ship: shipId && shipName(shipId),
      delivery: destination,
    };
  };
  const display = createFreightWindow(read, {
    load(freightId) {
      const { row } = frontOf(connection, shop);
      const { shipId, loadable } = destinations.read();
      if (loadable && !loadable.includes(freightId)) return;
      const before = waiting(row?.stationId).find((g) => g.id === freightId);
      if (!shipId || !before) return;
      const { name } = inventoryDefinition(before.definitionId)!;
      void orders.send(
        () => {
          const left =
            waiting(before.stationId).find((g) => g.id === freightId)
              ?.quantity ?? 0;
          return (
            `Loaded ${name} into ${shipName(shipId)}.` +
            (left ? ` ${left} did not fit, its crates are full.` : "")
          );
        },
        () =>
          connection.reducers
            .loadStationFreight({
              freightId,
              shipId,
              operationId: createOperationId(),
            })
            .finally(destinations.clear),
        "loader-seat",
      );
    },
    hauls: {
      take: (haulId) =>
        void orders.send(
          "The crate is on your ship. It stands in your quest log.",
          () =>
            connection.reducers.takeStationHaul({
              haulId,
              operationId: createOperationId(),
            }),
          "loader-seat",
        ),
      deliver(haulId, byHand) {
        const row = [...db.visibleStationHauls.iter()].find(
          (h) => h.id === haulId,
        );
        void orders.send(
          row
            ? `Delivered. Reward +${moneyText(CREDITS, Number(row.credits))} · Deposit returned ${moneyText(CREDITS, Number(row.deposit))}`
            : "Handed over.",
          () => {
            const request = { haulId, operationId: createOperationId() };
            return byHand
              ? connection.reducers.handOverStationHaul(request)
              : connection.reducers.deliverStationHaul(request);
          },
          "loader-seat",
        );
      },
      drop: (haulId) =>
        void orders.send("Crate given up", () =>
          connection.reducers.abandonQuest({ questId: HAUL_QUEST + haulId }),
        ),
    },
    close: host.close,
  });
  return {
    display,
    dispose() {
      orders.dispose();
      display.dispose();
    },
  };
}

/** The models on show in the room of a full shop. Smaller places have never shown
 * all they sell, so nothing is said there. */
function shownIn(
  station: NonNullable<ReturnType<typeof hostedStation>>,
  shop: StationShop,
) {
  const layout = shop.kind === "full" ? shopLayout(station, shop) : undefined;
  return layout && new Set(layout.displays.map((d) => d.definitionId));
}
/** What the server serves this customer with where they stand (#1241): everything at the counter, at a
 * shelf only what is on it. Without a place nothing is known, and the server answers. */
function servesHere(
  station: ReturnType<typeof hostedStation>,
  shop: StationShop,
  spot: StationSpot | undefined,
): (definitionId?: string) => boolean {
  const layout = station && shopLayout(station, shop),
    room = spot && station?.roomAt(spot.deck, spot.x, spot.y),
    wing = station?.plan.wings.find((w) => w.id === room?.wing);
  if (!layout || !spot || !room || !wing) return () => true;
  const visitor = {
    room: room.id,
    at: stationToWing(wing, [spot.x, spot.y]),
  };
  return (definitionId) => canReachShop(layout, visitor, definitionId);
}
/** One open shop. What it sells and asks is content; the server sends only the
 * shelves that are not full, and checks the price again when it sells. */
export function openStationShopService(
  connection: DbConnection,
  shopId: string,
  host: ShopHost & {
    inventory(): InventoryState;
    /** Saved look of the player, for trying clothes on. */
    look(): CrewAppearance;
    reducedMotion(): boolean;
    /** Show this good first. */
    definitionId?: string;
    /** Where the customer stands: a shelf serves only what is on it. */
    spot?(): StationSpot | undefined;
  },
) {
  // Different stations can use the same shop id. Keep this window tied
  // to the counter where it opened, even if its row leaves the view.
  const counter = [...connection.db.visibleStationShops.iter()].find(
    (row) => row.shopId === shopId,
  );
  const stationId = counter?.stationId;
  const shop = stationShop(shopId, counter?.planId);
  if (!shop) return undefined;
  if (shop.service === "freight") {
    gameAudio.prepare("loader-seat");
    return openFreight(connection, shop, host);
  }
  gameAudio.prepare("buy", "sell");
  const freightAt = freightShopName(shop.planId);
  const named = (list: readonly ShopOffer[]) =>
    list.flatMap((offer) => {
      const definition = inventoryDefinition(offer.definitionId);
      return definition ? [{ offer, definition }] : [];
    });
  // What a hand cannot use yet stands last: the window opens on the first thing.
  const waits = ({ definition }: { definition: InventoryDefinition }) =>
    !!definition.category && !itemDetails(definition).usable;
  const offers = named(shopOffers(shop)).sort(
    (a, b) => Number(waits(a)) - Number(waits(b)),
  );
  const hall = showroomOffers(shop);
  const elsewhere = named(hall?.offers ?? []);
  const cosmetics = {
    presets: [],
    select: () => {},
    label: (id: string) => id,
    appearance: host.look,
    selected: () => resolveCrewAppearance(host.look()).outfit,
    reducedMotion: host.reducedMotion,
  };
  const orders = createOrders(connection, host);
  const order = orders.send;
  const destinations = deliveryAt(connection, shopId, host, orders);
  const droneBays = shopDroneBays(
    connection,
    shopId,
    () => host.invalidate(),
    stationShop(SHIP_BUILD_SHOP_ID, shop.planId)?.name,
  );
  const service = host.service?.(shop.id);
  const directions = () => {
    const spot = host.spot?.(),
      here = [...connection.db.visibleStations.iter()].find(
        (s) => s.stationId === stationId,
      ),
      station = here && hostedStation(here),
      layout = station && shopLayout(station, shop!),
      wing = station?.plan.wings.find((w) => w.id === layout?.wing);
    if (!spot || !layout || !wing || spot.deck !== layout.deck) return;
    let nearest = Infinity,
      way = "";
    for (const desk of layout.desks) {
      if (desk.service !== "shop") continue;
      const [x, y] = wingToStation(wing, desk.at),
        dx = x - spot.x,
        dy = y - spot.y,
        distance = Math.hypot(dx, dy);
      if (distance >= nearest) continue;
      nearest = distance;
      const turn = Math.round((Math.atan2(dx, dy) * 4) / Math.PI);
      way = [
        "north",
        "north-east",
        "east",
        "south-east",
        "south",
        "south-west",
        "west",
        "north-west",
      ][(turn + 8) % 8]!;
    }
    if (way && nearest >= 1)
      return `Go to the counter, ${Math.round(nearest)} m ${way}.`;
  };

  /** The player's ships at this station, the newest last. */
  const moored = (stationId?: string) =>
    [...connection.db.ownStationBerth.iter()]
      .filter((b) => b.phase === "docked" && b.stationId === stationId)
      .sort((a, b) => Number(a.phaseMicros - b.phaseMicros))
      .map(({ shipId, berthId }) => {
        const name = [...connection.db.ownShips.iter()].find(
          ({ id }) => id === shipId,
        )?.name;
        return { name: name ? nameText(name) : "Your ship", berthId };
      });

  /** Where a player who cannot pay for a ship yet gets credits at this station. */
  function earnings(): string[] {
    const here = STATION_SHOPS.filter(
        (s) => s.planId === shop!.planId && !s.closed,
      ),
      asking = here.filter((s) => bulkOffers(s).length).map((s) => s.name),
      patrol = STATION_JOBS.find((job) =>
        here.some((s) => s.id === job.shopId),
      );
    return [
      ...(asking.length
        ? [`These shops pay for goods that they order: ${asking.join(", ")}.`]
        : []),
      ...(patrol
        ? [
            `A patrol for the ${here.find((s) => s.id === patrol.shopId)!.name} pays ${moneyText(CREDITS, jobWages(patrol).credits)} every ${patrol.waitMs / 60_000} minutes.`,
          ]
        : []),
      "Every shop also buys what you find or make, if it sells the same.",
    ];
  }

  /** The hull plans as the server sees them, or those that everybody begins with. */
  function plansOf(): HullPlanStatus {
    const row = [...(connection.db.ownHullPlans?.iter() ?? [])][0];
    if (row?.summaryJson)
      try {
        return JSON.parse(row.summaryJson) as HullPlanStatus;
      } catch {
        // Those of a beginner below.
      }
    return hullPlanProgress({
      highestPlan: "S",
      xpSinceUnlock: 0,
      trialDeliveredKg: 0,
      researchDelivered: 0,
      skillRanks: [],
      canUseAboveS: !HULL_PLANS_TESTER_ONLY_ABOVE_S,
    });
  }

  function read(): ShopView {
    const { db } = connection;
    const { row, ...front } = frontOf(connection, shop!, host, stationId);
    const left = shelvesOf(connection, shop!, (host.now ?? Date.now)());
    const progress = [...db.ownProgress.iter()][0];
    const hullPlans = shopId === SHIP_BUILD_SHOP_ID ? plansOf() : undefined;
    const hosted = [...db.visibleStations.iter()].find(
        (s) => s.stationId === row?.stationId,
      ),
      station = hosted && hostedStation(hosted),
      shown = station && shownIn(station, shop!),
      hallAt = station && hall && shopLayout(station, hall.shop),
      serves = servesHere(station, shop!, host.spot?.()),
      atShelf = serves() ? undefined : "Only at the counter";
    const { items } = host.inventory();
    const carried = new Map(items.map((i) => [i.id, i]));
    const trade = tradeOf(connection, shop!, left, (host.now ?? Date.now)());
    const bulletin =
      row && front.connected && !front.closed && !atShelf ? trade : undefined;
    const spot = host.spot?.(),
      room = spot && station?.roomAt(spot.deck, spot.x, spot.y)?.id,
      /** A board on the wall has the jobs, not the goods. */
      atBoard =
        !!room && atJobBoard(shop!.planId, shopId, room, [spot.x, spot.y]);
    /** What this shop gives for one now, and why not. */
    const pays = (
      worth: bigint,
      definition: InventoryDefinition,
      quality: string,
    ) => {
      const shelf = offers.find(
        ({ offer }) =>
          offer.definitionId === definition.id && offer.quality === quality,
      )?.offer;
      const quantity = shelf && left(shelf);
      const credits = Number(
        payPrice(worth, shelf && { ...shelf, quantity: quantity! }, SHOP_TERMS),
      );
      return {
        credits,
        refusal:
          shelf && !takesMore(quantity!, shelf.full, SHOP_TERMS)
            ? "It has enough of these"
            : credits > (trade.view.purse ?? Infinity)
              ? "Not enough money left here"
              : atShelf,
      };
    };
    const crateRoom = new Map(
      [...(db.ownBulkOffers?.iter() ?? [])].map((r) => [
        r.definitionId,
        r.room,
      ]),
    );
    const bulkBuy = (shop: StationShop, offer: ShopOffer, stock: number) => {
      const room = crateRoom.get(offer.definitionId) ?? 0,
        shelf = { shop, offer };
      return {
        room,
        most: mostBought(
          shelf,
          stock,
          room,
          purse(connection, CREDITS)?.balance ?? 0,
          SHOP_TERMS,
        ),
        credits: (units: number) => askMany(shelf, stock, units, SHOP_TERMS),
      };
    };
    const taken = new Map(bulkOffers(shop!).map((o) => [o.definitionId, o]));
    /** Ore and metal by the kilogram (#924). */
    const bulk = [...(db.ownBulkOffers?.iter() ?? [])].flatMap(
      ({ definitionId, quantity: have, refusal }) => {
        const offer = taken.get(definitionId),
          definition = inventoryDefinition(definitionId),
          worth = definition && bulkWorth(definition, shop);
        if (!offer || !worth || !(have || refusal)) return [];
        const shelf = { ...offer, quantity: left(offer) },
          purse = trade.view.purse;
        const room = mostTaken(worth, shelf, have, 1n << 60n, SHOP_TERMS),
          most =
            purse === undefined
              ? room
              : mostTaken(worth, shelf, room, BigInt(purse), SHOP_TERMS);
        const credits = (units: number) =>
          Number(payMany(worth, shelf, Math.min(units, most), SHOP_TERMS));
        const made = STATION_WORKS.find((w) => w.from === definitionId)?.to;
        return [
          {
            itemId: BULK + definitionId,
            definition,
            credits: credits(most),
            refusal: refusal
              ? "Not on the cargo grid"
              : !room
                ? "It has enough of these"
                : credits(most) >= 1
                  ? atShelf
                  : most < room
                    ? "Not enough money left here"
                    : "Too little for one credit",
            cargo:
              refusal ||
              [
                `${kg(have)} on the cargo grid and on you.`,
                lackAt(shop!.planId, definitionId) &&
                  "This station lacks it and pays more than others.",
                most < have &&
                  most &&
                  (most < room
                    ? `There is money for ${kg(most)} now.`
                    : `There is room for ${kg(most)} now.`),
                made &&
                  `The station makes ${nameOf(inventoryDefinition(made)).toLowerCase()} for its shops out of it.`,
              ]
                .filter(Boolean)
                .join(" "),
            bulk: { have, most, credits },
          },
        ];
      },
    );
    const { pending, notice } = orders.state();
    const way =
      service &&
      notice?.text.includes("Go to the counter first") &&
      directions();
    return {
      ...front,
      pending,
      delivery: destinations.read,
      droneAdvice: droneBays.read,
      notice: way ? { text: way, tone: "danger" } : notice,
      service: service && {
        ...service,
        run: () => void order("", service.run),
      },
      buysOre: shop!.wants?.includes("iron-ore"),
      goods: [
        ...offers.map(({ offer, definition }) => ({
          definition,
          quality: offer.quality,
          section: offer.section,
          price: askPrice({ shop: shop!, offer }, left(offer), SHOP_TERMS),
          usual: offer.price,
          coming: bulletin?.coming(offer),
          origin: left(offer) === 0 ? bulletin?.origin(offer) : undefined,
          news: bulletin?.news(definition.id),
          left: left(offer),
          level: offer.level,
          opensAt: offer.opensAt,
          ...{ freight: offer.freight, freightAt },
          unshown: shown && !shown.has(definition.id),
          counterOnly: !serves(definition.id),
          ...(taken.has(definition.id) && {
            bulk: bulkBuy(shop!, offer, left(offer)),
          }),
        })),
        // What is too big for this shop: to be seen, and where to go for it.
        ...elsewhere.map(({ offer, definition }) => ({
          definition,
          quality: offer.quality,
          section: offer.section,
          price: offer.price,
          left: offer.full,
          ...{ freight: offer.freight, freightAt },
          soldAt: `${hall!.shop.name}${hallAt ? `, deck ${hallAt.deck}` : ""}`,
        })),
      ],
      faction: shop!.faction && {
        name: CHIT_FACTIONS[shop!.faction].name,
        earned: purse(connection, shopCurrency(shop!))?.earned ?? 0,
      },
      jobs:
        bulletin || (row && front.connected && !front.closed && atBoard)
          ? jobsOf(connection, shopId, (host.now ?? Date.now)())
          : [],
      ...(bulkOffers(shop!).length && {
        orders: ordersOf(connection, shopId, (host.now ?? Date.now)(), atShelf),
      }),
      atShelf,
      used: [...(db.visibleSecondHand?.iter() ?? [])]
        .filter((row) => row.shopId === shopId)
        .sort((a, b) => Number(b.soldMicros - a.soldMicros))
        .flatMap(({ itemId, definitionId, credits }) => {
          const definition = itemDefinitionOf({ id: itemId, definitionId }) as
            InventoryDefinition | undefined;
          return definition
            ? [{ itemId, definition, credits: Number(credits) }]
            : [];
        }),
      // The server lists what any shop would take.
      resale: [
        ...bulk,
        ...[...db.ownResaleOffers.iter()].flatMap((r) => {
          const item = carried.get(r.itemId);
          const definition = itemDefinitionOf(item) as
            InventoryDefinition | undefined;
          if (!definition || !shopTakesBack(shop!, definition)) return [];
          const { credits, refusal } = pays(
            r.credits,
            definition,
            itemRollOf(item)?.quality ?? "common",
          );
          return [{ itemId: r.itemId, definition, credits, refusal }];
        }),
        // Then what is in the ship: first what can be sold from there.
        ...[...(db.ownCargoResaleOffers?.iter() ?? [])]
          .sort((a, b) => +!!a.refusal - +!!b.refusal)
          .flatMap((r) => {
            const definition = inventoryDefinition(r.definitionId);
            if (!definition || !shopTakesBack(shop!, definition)) return [];
            const { credits, refusal } = pays(r.credits, definition, r.quality);
            return [
              {
                itemId: r.itemId,
                definition,
                credits,
                refusal: r.refusal ? "Not on the cargo grid" : refusal,
                cargo: r.refusal || `In ${r.containerName} on the cargo grid`,
              },
            ];
          }),
      ],
      trade: bulletin?.view,
      ...(shopId === SHIP_BUILD_SHOP_ID
        ? {
            ownShips: [...(db.ownYardOffers?.iter() ?? [])]
              .sort((a, b) => a.berthId.localeCompare(b.berthId))
              .map((o) => {
                const berthed = hullPlans?.berthedShips?.find(
                    (s) => s.shipId === o.shipId,
                  ),
                  facts = berthed?.facts,
                  worth = Number(o.credits),
                  // Rounded down, because the clock here can be ahead of the server's.
                  purse = Math.floor((trade.view.purse ?? 0) / 10) * 10;
                return {
                  ...{ id: o.shipId, name: o.name, berth: o.berthId },
                  ...{ damaged: o.damaged, crates: o.crates },
                  facts,
                  picture:
                    facts &&
                    berthed?.exterior &&
                    pictureOfExterior(
                      berthed.exterior.asset,
                      berthed.exterior.revision,
                      facts,
                    ),
                  credits: Math.min(worth, purse),
                  worth: worth > purse ? worth : undefined,
                  refusal:
                    o.refusal ||
                    (purse ? undefined : "The shops here have no money left"),
                };
              }),
            yard: YARD_SHIPS.flatMap((id) => {
              const row = [...(db.visibleYardShips?.iter() ?? [])].find(
                  (r) => r.prefabId === id,
                ),
                ship = yardShip(id);
              return row && ship
                ? [
                    {
                      ...{ id, name: shipName(ship.prefab), price: ship.price },
                      about: `${ship.prefab.role}, ${ship.lengthM} × ${ship.beamM} m, ${GUN_SKIN_NAMES[ship.prefab.theme as keyof typeof GUN_SKIN_NAMES] ?? ship.prefab.faction}${ship.crate ? ", with an empty crate" : ""}`,
                      facts: shipFactsAndLine(
                        ship.prefab,
                        defaultPrefabComponentCatalog(),
                      ),
                      picture: shipPictureFile(id),
                      stock: row.stock,
                      thenPays: Number(
                        purseAfterSale(
                          {
                            credits: BigInt(trade.view.purse ?? 0),
                            sinceMicros: 0n,
                          },
                          BigInt(ship.price),
                          SHOP_TERMS,
                        ),
                      ),
                      built: row.doneKg / ship.massKg,
                      waitsFor: (
                        JSON.parse(row.waitsForJson) as string[]
                      ).flatMap((g) => inventoryDefinition(g)?.name ?? []),
                    },
                  ]
                : [];
            }),
            ownStations: ownStationsOf(connection),
            earn: earnings(),
            skills: [...(db.ownSkills?.iter() ?? [])]
              .flatMap(({ skill, experience }) => {
                const name = SKILLS.find(({ id }) => id === skill)?.name,
                  { rank } = skillProgress(Number(experience), SKILL_RANKS);
                return name && rank ? [{ name, rank }] : [];
              })
              .sort((a, b) => b.rank - a.rank),
            hullPlans,
          }
        : {}),
      buyLimit: SHOP_BUY_LIMIT,
      level:
        progress && levelProgress(Number(progress.experience), LEVELS).level,
      items,
      cosmetics,
      allowance: !!row?.testCredits,
    };
  }
  const expectedRevision = () => BigInt(host.inventory().revision);
  const nameOf = (d: InventoryDefinition | undefined) =>
    nameText(d?.name ?? "item");
  const actions = {
    buy: (
      definitionId: string,
      quantity: number,
      price: number,
      quality: ItemQuality,
    ) => {
      const heavy = offers.some(
        (o) => o.offer.freight && o.definition.id === definitionId,
      );
      const delivery = heavy
        ? destinations.read(definitionId, quantity)
        : undefined;
      if (delivery?.blocked) return;
      const sent = delivery
        ? delivery.shipId
          ? ". Loaded into " + delivery.label
          : ". Collect it at the " + freightAt
        : "";
      const args = {
        shopId,
        definitionId,
        quality,
        quantity,
        expectedUnitPrice: BigInt(price),
        expectedRevision: expectedRevision(),
        operationId: createOperationId(),
      };
      void order(
        () => (
          host.bought?.(shopId),
          `Bought ${quantity > 1 ? `${quantity} × ` : ""}${nameOf(inventoryDefinition(definitionId))}${sent}`
        ),
        () =>
          delivery?.shipId !== undefined
            ? connection.reducers
                .buyShopFreight({ ...args, expectedShipId: delivery.shipId })
                .finally(destinations.clear)
            : connection.reducers.buyShopItem(args),
        "buy",
      );
    },
    buyUsed: (itemId: string, credits: number) => {
      const row = [...(connection.db.visibleSecondHand?.iter() ?? [])].find(
        (p) => p.itemId === itemId,
      );
      void order(
        () => (
          host.bought?.(shopId),
          `Bought ${nameOf(inventoryDefinition(row?.definitionId ?? ""))}`
        ),
        () =>
          connection.reducers.buySecondHand({
            shopId,
            itemId,
            expectedCredits: BigInt(credits),
            expectedRevision: expectedRevision(),
            operationId: createOperationId(),
          }),
        "buy",
      );
    },
    buyBulk: (definitionId: string, units: number, credits: number) => {
      const delivery = destinations.read(definitionId, units, true);
      const expectedShipId = delivery.shipId;
      if (!expectedShipId) return;
      void order(
        () => (
          host.bought?.(shopId),
          `Bought ${kg(units)} of ${nameOf(inventoryDefinition(definitionId)).toLowerCase()}, now aboard ${delivery.label}`
        ),
        () =>
          connection.reducers
            .buyBulkDelivery({
              expectedShipId,
              shopId,
              definitionId,
              quantity: units,
              expectedCredits: BigInt(credits),
              operationId: createOperationId(),
            })
            .finally(destinations.clear),
        "buy",
      );
    },
    sell: (itemId: string, credits: number, units = 1) => {
      // The server guarantees a minimum, but can pay more if prices moved.
      // A wallet balance difference could include unrelated income or spending.
      const payments = () =>
        [...connection.db.ownCurrencyChanges.iter()].filter(
          (row) =>
            row.currency === CREDITS &&
            row.reason === "shop-sell" &&
            row.delta > 0n,
        );
      const previous = new Set(payments().map((row) => row.id));
      const receipt = (sold: string) => () => {
        const fresh = payments().filter((row) => !previous.has(row.id));
        const paid = fresh.length === 1 ? fresh[0]?.delta : undefined;
        const amount =
          paid !== undefined && paid >= BigInt(credits)
            ? moneyText(CREDITS, Number(paid))
            : `at least ${moneyText(CREDITS, credits)}`;
        return `${sold} for ${amount}`;
      };
      if (itemId.startsWith(BULK)) {
        const definitionId = itemId.slice(BULK.length);
        return void order(
          receipt(
            `Sold ${kg(units)} of ${nameOf(inventoryDefinition(definitionId)).toLowerCase()}`,
          ),
          () =>
            connection.reducers.sellBulkGoods({
              shopId,
              definitionId,
              quantity: units,
              expectedCredits: BigInt(credits),
              operationId: createOperationId(),
            }),
          "sell",
        );
      }
      const stored = [
        ...(connection.db.ownCargoResaleOffers?.iter() ?? []),
      ].find((r) => r.itemId === itemId);
      const sale = {
        shopId,
        itemId,
        expectedCredits: BigInt(credits),
        operationId: createOperationId(),
      };
      order(
        receipt(
          stored
            ? `Sold ${nameOf(inventoryDefinition(stored.definitionId))} out of your ship`
            : `Sold ${nameOf(
                itemDefinitionOf(
                  host.inventory().items.find((i) => i.id === itemId),
                ) as InventoryDefinition | undefined,
              )}`,
        ),
        () =>
          stored
            ? connection.reducers.sellShipCargo(sale)
            : connection.reducers.sellShopItem({
                ...sale,
                expectedRevision: expectedRevision(),
              }),
        "sell",
      );
    },
    orders: {
      take: (orderId: string) =>
        void order("The order is yours. It stands in your quest log.", () =>
          connection.reducers.takeStationOrder({
            orderId,
            operationId: createOperationId(),
          }),
        ),
      deliver: (orderId: string) => {
        const row = [...connection.db.visibleStationOrders.iter()].find(
          (o) => o.id === orderId,
        );
        void order(
          row
            ? `Handed over. You were paid ${moneyText(CREDITS, Number(row.credits))}.`
            : "Handed over.",
          () =>
            connection.reducers.deliverStationOrder({
              orderId,
              operationId: createOperationId(),
            }),
          "sell",
        );
      },
      drop: (orderId: string) =>
        void order("Order given up", () =>
          connection.reducers.abandonQuest({ questId: ORDER_QUEST + orderId }),
        ),
    },
    jobs: {
      take: (jobId: string) =>
        void order(
          stationJob(jobId)?.kind === "escort"
            ? "Escort taken. Meet the ship at the marker."
            : "Patrol taken. The marker shows the first point.",
          () =>
            connection.reducers.takeStationJob({
              jobId,
              operationId: createOperationId(),
            }),
        ),
      claim: (jobId: string) =>
        void order(
          stationJob(jobId)?.kind === "escort"
            ? "Paid. Thank you for the escort."
            : "Paid. Thank you for the patrol.",
          () =>
            connection.reducers.claimStationJob({
              jobId,
              operationId: createOperationId(),
            }),
        ),
      drop: (jobId: string) =>
        void order(
          stationJob(jobId)?.kind === "escort"
            ? "Escort given up"
            : "Patrol given up",
          () => connection.reducers.dropStationJob({ jobId }),
        ),
    },
    ...(shopId === SHIP_BUILD_SHOP_ID
      ? {
          buyShip: (id: string, price: number) => {
            const ship = yardShip(id);
            void order(
              () => {
                const at = moored(
                  frontOf(connection, shop!, host, stationId).row?.stationId,
                ).at(-1);
                return `The ${ship ? nameText(shipName(ship.prefab)) : "ship"} is yours${at ? `, at berth ${at.berthId}` : ""}.`;
              },
              () =>
                connection.reducers.buyYardShip({
                  prefabId: id,
                  expectedCredits: BigInt(price),
                  operationId: createOperationId(),
                }),
              "buy",
            );
          },
          sellShip: (shipId: string, credits: number) => {
            const name = [...(connection.db.ownYardOffers?.iter() ?? [])].find(
              (o) => o.shipId === shipId,
            )?.name;
            void order(
              `Sold ${name ? nameText(name) : "the ship"} to the yard`,
              () =>
                connection.reducers.sellShipToYard({
                  shipId,
                  expectedCredits: BigInt(credits),
                  operationId: createOperationId(),
                }),
              "sell",
            );
          },
          ownStation: {
            sell: (shipId: string, credits: number) => {
              const name =
                connection.db.visibleOwnStations.shipId.find(shipId)?.name;
              void order(
                `The yard has taken ${name ? nameText(name) : "your station"} apart. What was in it waits at the Freight exchange.`,
                () =>
                  connection.reducers.sellOwnStation({
                    shipId,
                    expectedCredits: BigInt(credits),
                    operationId: createOperationId(),
                  }),
                "sell",
              );
            },
          },
          hullPlans: {
            claim: () =>
              void order("Hull plan licence unlocked.", () =>
                connection.reducers.claimHullPlan({
                  operationId: createOperationId(),
                }),
              ),
            deliverTrial: (definitionId: string, quantity: number) =>
              void order(
                `Delivered ${quantity.toLocaleString("en-US")} kg ${nameOf(inventoryDefinition(definitionId))} to shipyard trial.`,
                () =>
                  connection.reducers.deliverHullPlanTrial({
                    definitionId,
                    quantity,
                    operationId: createOperationId(),
                  }),
              ),
            resizeShip: (
              shipId: string,
              expectedInstanceRevision: string,
              targetSizeClass: string,
            ) =>
              void order(`Ship hull plan changed to ${targetSizeClass}.`, () =>
                connection.reducers.resizeShipPlan({
                  shipId,
                  expectedInstanceRevision: BigInt(expectedInstanceRevision),
                  targetSizeClass,
                  operationId: createOperationId(),
                }),
              ),
          },
        }
      : {}),
    callShip: () => {
      const { route, stationId } = tradeOf(
        connection,
        shop,
        () => 0,
        Date.now(),
      );
      if (route && stationId)
        void order("The ship is on its way: two minutes", () =>
          connection.reducers.callStationDelivery({ stationId, route }),
        );
    },
    allowance: () =>
      void order("Test credits received", () =>
        connection.reducers.claimTestAllowance({
          operationId: createOperationId(),
        }),
      ),
    close: host.close,
  };
  const page = ({ jobsOnly, window, change }: PageOptions) =>
    // The board has the jobs alone, the desk everything the counter sells and takes.
    jobsOnly
      ? createShopSource(read, actions, { jobsOnly, window, change })
      : createTradeSource(read, actions, { window, change });
  const display =
    shop.kind === "kiosk"
      ? createKioskWindow(read, actions)
      : createShopWindow(read, actions, { definitionId: host.definitionId });
  return {
    ...{ display, page },
    dispose() {
      destinations.clear();
      droneBays.close();
      orders.dispose();
      display.dispose();
    },
  };
}
