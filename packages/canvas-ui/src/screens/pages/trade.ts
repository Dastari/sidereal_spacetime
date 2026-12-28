/** A trade desk: the goods on the left, the deal on the right, and one key. The server
 * decides every purchase, as at the counter. */
import { drawFirstPicture } from "../../inventory";
import { nameText } from "../../kit/display/text";
import {
  affordable,
  buyBlock,
  creditText,
  priceText,
  type ShopActions,
  type ShopGood,
  type ShopView,
} from "../../shop-parts";
import type {
  ScreenArt,
  ScreenKeyButton,
  ScreenSheet,
  ScreenTile,
} from "../sheet";
import type { ScreenSource } from "../sheet-view";
import { createShopSource, shopRoomPage } from "./shop";

const capital = (word: string) => word[0]!.toUpperCase() + word.slice(1);
export function createTradeSource(
  read: () => ShopView,
  actions: ShopActions,
  options: {
    /** Ore by the kilogram, ships and orders have only the window of today. */
    readonly window?: () => void;
    readonly change: () => void;
  },
): ScreenSource {
  const { change } = options,
    inWindow: ScreenKeyButton[] = options.window
      ? [
          {
            ...{ id: "window", label: "Full window", icon: "expand" },
            run: options.window,
          },
        ]
      : [],
    /** The work this counter hands out, as on its board. */
    jobs = createShopSource(read, actions, { jobsOnly: true, change });
  let working = false,
    /** Which ship a heavy thing goes to is being chosen. */
    choosing = false;
  let at: "buy" | "sell" = "buy",
    section: string | undefined,
    chosen: string | undefined,
    quality: string | undefined,
    count = 1,
    /** What was asked for, until another thing is chosen. */
    deal:
      | { label: string; total: string; before?: number; sold?: boolean }
      | undefined;
  const pick = (id: string | undefined) => {
    chosen = id;
    quality = undefined;
    count = 1;
    deal = undefined;
    choosing = false;
    change();
  };
  const tab = (next: typeof at) => {
    at = next;
    working = false;
    section = undefined;
    pick(undefined);
  };
  const picture =
    (...things: ShopGood["definition"][]): ScreenArt =>
    (ui, r) =>
      drawFirstPicture(ui, things, r);
  /** The shop took it when it says so, or when the money has moved. */
  const answerOf = (
    view: ShopView,
  ): NonNullable<ScreenSheet["deal"]>["answer"] =>
    !deal || view.pending
      ? undefined
      : view.notice?.tone === "danger"
        ? { word: "Refused", tone: "danger", lines: [view.notice.text] }
        : view.notice?.tone === "success" || view.balance !== deal.before
          ? {
              ...{ word: deal.sold ? "Sold" : "Bought", tone: "good" },
              lines: [deal.label],
              total: {
                label: deal.sold ? "You got" : "You paid",
                value: deal.total,
              },
            }
          : undefined;
  const again: ScreenKeyButton = {
    ...{ id: "again", label: "Go on", variant: "primary" },
    run: () => pick(chosen),
  };

  const work = (view: ShopView): ScreenTile[] =>
    view.jobs?.length
      ? [
          {
            ...{ id: "jobs", label: "Jobs", art: "waypoint" },
            value: String(view.jobs.length),
            run: () => {
              working = true;
              change();
            },
          },
        ]
      : [];
  function buy(view: ShopView): Partial<ScreenSheet> {
    const all = view.goods,
      kinds = [...new Set(all.map((g) => g.section))];
    // The key to the full window stands here, so a single kind has this page too.
    if (
      section === undefined &&
      (kinds.length > 1 ||
        view.jobs?.length ||
        (kinds.length && options.window))
    )
      return {
        id: "kinds",
        keys: inWindow,
        tiles: kinds
          .map((kind): ScreenTile => {
            const goods = all.filter((g) => g.section === kind);
            return {
              ...{ id: "kind-" + kind, label: kind },
              value: String(new Set(goods.map((g) => g.definition.id)).size),
              art: picture(...goods.map((g) => g.definition)),
              run: () => {
                section = kind;
                pick(undefined);
              },
            };
          })
          .concat(work(view)),
      };
    const goods = all.filter((g) => !section || g.section === section),
      // A thing has one line, whatever qualities of it there are.
      things = [...new Map(goods.map((g) => [g.definition.id, g])).keys()],
      thing = things.includes(chosen!) ? chosen : things[0],
      offers = goods.filter((g) => g.definition.id === thing),
      found =
        offers.find((g) => g.quality === quality) ??
        offers.find((g) => !buyBlock(view, g)) ??
        offers[0];
    if (!found)
      return {
        figure: { value: "Nothing here", tone: "quiet", art: "store" },
        keys: inWindow,
      };
    const { definition, price, left } = found,
      name = nameText(definition.name),
      delivery =
        found.freight && !found.bulk
          ? view.delivery?.(definition.id, count)
          : undefined,
      block =
        buyBlock(view, found, count) ??
        (found.freight && (!delivery || delivery.blocked)
          ? delivery?.explanation || "No ship for it here"
          : undefined),
      most = Math.max(1, affordable(view, found)),
      total = priceText(view, price * count),
      answer = answerOf(view);
    if (choosing && delivery?.choices)
      return {
        ...{ id: "delivery-" + definition.id, title: "Change ship" },
        ...{ icon: "ship", text: delivery.explanation },
        tiles: delivery.choices.map((o) => ({
          ...{ id: o.value, label: nameText(o.label), value: o.reason },
          ...{ chosen: o.chosen, disabled: o.disabled },
          run: () => {
            delivery.choose?.(o.value);
            choosing = false;
            change();
          },
        })),
      };
    return {
      table: {
        columns: [
          { label: "Goods", part: 5 },
          { label: "Price", part: 3, end: true },
        ],
        rows: things.map((id) => {
          const of = goods.filter((g) => g.definition.id === id),
            here = of.filter((g) => g.left);
          return {
            id,
            cells: [
              nameText(of[0]!.definition.name),
              here.length
                ? priceText(view, Math.min(...here.map((g) => g.price)))
                : "None",
            ],
            chosen: id === thing,
            run: () => pick(id),
          };
        }),
      },
      deal: {
        ...{ art: picture(definition), label: name, answer },
        facts: [
          {
            label: capital(found.quality),
            value: found.bulk ? "By the kilogram" : `${left} left`,
          },
          ...(delivery ? [{ label: "Goes to", value: delivery.label }] : []),
          // Why it cannot be bought now.
          ...(block && !found.bulk
            ? [{ label: block, value: "", tone: "warning" as const }]
            : []),
        ],
        ...(!found.bulk && {
          amount: {
            ...{ value: count, most, pending: view.pending },
            change(next) {
              count = next;
              change();
            },
          },
          total: { label: "Total", value: total },
        }),
      },
      keys: answer
        ? [again]
        : found.bulk
          ? inWindow
          : [
              ...(delivery?.choose || delivery?.retry
                ? [
                    {
                      ...{ id: "destination", label: "Change ship" },
                      run:
                        delivery.retry ??
                        (() => {
                          choosing = true;
                          change();
                        }),
                    },
                  ]
                : []),
              ...(offers.length > 1
                ? [
                    {
                      ...{ id: "quality", label: "Quality" },
                      run: () => {
                        quality =
                          offers[(offers.indexOf(found) + 1) % offers.length]!
                            .quality;
                        count = 1;
                        change();
                      },
                    },
                  ]
                : []),
              {
                ...{ id: "buy", label: `Buy ${count}`, variant: "primary" },
                ...{ icon: "cart", disabled: !!block, pending: view.pending },
                run: () => {
                  deal = {
                    ...{ label: `${count} × ${name}`, total },
                    before: view.balance,
                  };
                  actions.buy(definition.id, count, price, found.quality);
                },
              },
            ],
    };
  }
  function sell(view: ShopView): Partial<ScreenSheet> {
    const goods = view.resale,
      found = goods.find((r) => r.itemId === chosen) ?? goods[0];
    if (!found)
      return {
        figure: { value: "Nothing to sell", tone: "quiet", art: "coins" },
      };
    const name = nameText(found.definition.name),
      answer = answerOf(view);
    return {
      table: {
        columns: [
          { label: "Yours", part: 5 },
          { label: "Pays", part: 3, end: true },
        ],
        rows: goods.map((r) => ({
          id: r.itemId,
          cells: [nameText(r.definition.name), creditText(r.credits)],
          chosen: r === found,
          run: () => pick(r.itemId),
        })),
      },
      deal: {
        ...{ art: picture(found.definition), label: name, answer },
        facts: [found.cargo, found.refusal].flatMap((label) =>
          label ? [{ label, value: "" }] : [],
        ),
        total: { label: "The shop pays", value: creditText(found.credits) },
      },
      keys: answer
        ? [again]
        : found.bulk
          ? inWindow
          : [
              {
                ...{
                  id: "sell",
                  label: "Sell",
                  variant: "primary",
                  icon: "coins",
                },
                disabled: !!found.refusal || !!view.closed || !view.connected,
                pending: view.pending,
                run: () => {
                  deal = {
                    ...{ label: name, total: creditText(found.credits) },
                    ...{ before: view.balance, sold: true },
                  };
                  actions.sell(found.itemId, found.credits);
                },
              },
            ],
    };
  }
  const back = () => {
    if (working) {
      if (jobs.back?.()) return true;
      working = false;
      change();
    } else if (choosing) {
      choosing = false;
      change();
    } else if (deal) pick(chosen);
    else if (section !== undefined) {
      section = undefined;
      pick(undefined);
    } else return false;
    return true;
  };
  return {
    back,
    sheet() {
      const view = read();
      if (working) {
        return { ...jobs.sheet(), back };
      }
      return {
        ...{ id: at + (section ?? ""), title: view.name, icon: view.icon },
        purse:
          view.free || view.balance === undefined
            ? undefined
            : priceText(view, view.balance),
        // Its key stands on every page that lies behind another one.
        ...((choosing || (at === "buy" && section !== undefined && !deal)) && {
          back,
        }),
        // The counter of a faction takes nothing back.
        tabs: (
          ["buy", ...(view.faction ? [] : ["sell" as const])] as const
        ).map((id) => ({
          ...{ id, label: id === "buy" ? "Buy" : "Sell", chosen: id === at },
          run: () => tab(id),
        })),
        wait:
          deal && view.pending
            ? {
                art: "coins",
                title: `${deal.sold ? "Selling" : "Buying"} ${deal.label}`,
                text: deal.total,
              }
            : undefined,
        ...(view.closed
          ? {
              figure: { value: "Closed", tone: "quiet", art: "lock" } as const,
              ...{ text: view.closed, keys: inWindow, tiles: work(view) },
            }
          : at === "buy"
            ? buy(view)
            : sell(view)),
      };
    },
    room() {
      const view = read();
      return shopRoomPage(
        view.goods.map((g) => ({ ...g, asks: priceText(view, g.price) })),
        view.closed,
      );
    },
  };
}
