/** A shop and its job board on a screen: kinds of goods, then a few goods with
 * pictures, then one good with its price and the keys. The server decides every
 * purchase, as at the counter. */
import { chitsOf, moneyText } from "@sidereal/content/currencies";
import { drawInventoryIcon } from "../../inventory";
import { nameText } from "../../kit/display/text";
import type { ShopJob } from "../../shop-jobs";
import {
  affordable,
  buyBlock,
  creditText,
  priceText,
  type ShopActions,
  type ShopGood,
  type ShopResale,
  type ShopView,
} from "../../shop-parts";
import { goodsPicture } from "../pictures";
import type {
  ScreenArt,
  ScreenKeyButton,
  ScreenSheet,
  ScreenTile,
} from "../sheet";
import type { RoomPage } from "../room";
import type { ScreenSource } from "../sheet-view";

type Place =
  | { at: "home" }
  | { at: "kind"; section: string }
  | { at: "good"; id: string; quality?: string }
  | { at: "sell" }
  | { at: "owned"; itemId: string }
  | { at: "jobs" }
  | { at: "job"; id: string; sure?: boolean };

const picture =
  (definition: ShopGood["definition"]): ScreenArt =>
  (ui, r) =>
    drawInventoryIcon(ui, definition, r);
/** One tile for a thing; its qualities are chosen on its own page. */
function perThing(goods: readonly ShopGood[]) {
  const things = new Map<string, ShopGood[]>();
  for (const good of goods) {
    const { id } = good.definition;
    things.set(id, [...(things.get(id) ?? []), good]);
  }
  return [...things.values()];
}
const capital = (word: string) => word[0]!.toUpperCase() + word.slice(1);
const JOB_STATES = {
  free: { word: "To take", tone: undefined },
  waiting: { word: "Later", tone: "quiet" },
  active: { word: "Running", tone: "warning" },
  done: { word: "Done", tone: "good" },
} as const;

export function createShopSource(
  read: () => ShopView,
  actions: ShopActions,
  options: {
    /** The board shows the jobs and nothing else. */
    readonly jobsOnly?: boolean;
    /** Everything else opens in the window of today. */
    readonly window?: () => void;
    readonly change: () => void;
  },
): ScreenSource {
  const first: Place = { at: options.jobsOnly ? "jobs" : "home" };
  const way: Place[] = [first];
  const go = (place: Place) => {
    way.push(place);
    options.change();
  };
  const back = () => {
    if (way.length < 2) return false;
    way.pop();
    options.change();
    return true;
  };
  const inWindow: ScreenKeyButton[] = options.window
    ? [
        {
          id: "window",
          label: "Full window",
          icon: "expand",
          run: options.window,
        },
      ]
    : [];

  function home(view: ShopView): ScreenSheet {
    const kinds = new Map<string, ShopGood[]>();
    for (const good of view.goods)
      kinds.set(good.section, [...(kinds.get(good.section) ?? []), good]);
    const tiles: ScreenTile[] = [...kinds].map(([section, goods]) => ({
      ...{ id: "kind-" + section, label: section },
      value: String(goods.length),
      art: picture(goods[0]!.definition),
      run: () => go({ at: "kind", section }),
    }));
    if (view.resale.length)
      tiles.push({
        ...{ id: "sell", label: "Sell", art: "coins" },
        value: String(view.resale.length),
        run: () => go({ at: "sell" }),
      });
    if (view.jobs?.length)
      tiles.push({
        ...{ id: "jobs", label: "Jobs", art: "waypoint" },
        value: String(view.jobs.length),
        run: () => go({ at: "jobs" }),
      });
    return {
      ...{ id: "home", title: view.sign, icon: view.icon, tiles },
      ...(view.closed && {
        figure: { value: "Closed", tone: "quiet", art: "lock" },
        text: view.closed,
      }),
      note: purse(view),
      keys: inWindow,
    };
  }
  const purse = (view: ShopView) =>
    view.free || view.balance === undefined
      ? undefined
      : priceText(view, view.balance);

  const kind = (view: ShopView, section: string): ScreenSheet => ({
    ...{ id: "kind-" + section, title: section, icon: view.icon, back },
    note: purse(view),
    tiles: perThing(view.goods.filter((g) => g.section === section)).map(
      (all) => {
        const { definition } = all[0]!,
          open = all.filter((g) => !buyBlock(view, g)),
          price = Math.min(...(open.length ? open : all).map((g) => g.price));
        return {
          ...{ id: definition.id, label: nameText(definition.name) },
          value: all.some((g) => g.left) ? priceText(view, price) : "None",
          ...{ art: picture(definition) },
          ...(!open.length && { tone: "quiet" as const }),
          run: () => go({ at: "good", id: definition.id }),
        };
      },
    ),
  });

  function good(
    view: ShopView,
    at: Extract<Place, { at: "good" }>,
  ): ScreenSheet {
    const all = view.goods.filter((g) => g.definition.id === at.id),
      found =
        all.find((g) => g.quality === at.quality) ??
        all.find((g) => !buyBlock(view, g)) ??
        all[0];
    if (!found)
      return {
        ...{ id: "good-" + at.id, title: "Shop", icon: view.icon, back },
        figure: { art: view.icon, value: "Sold out", tone: "quiet" },
      };
    const { definition, quality, price, left } = found,
      block =
        view.notice?.tone === "danger"
          ? view.notice.text
          : buyBlock(view, found),
      most = affordable(view, found),
      buy = (n: number): ScreenKeyButton => ({
        ...{ id: "buy-" + n, label: `Buy ${n}`, icon: "cart" },
        ...{ variant: n === 1 ? "primary" : "secondary" },
        ...{ disabled: !!buyBlock(view, found, n), pending: view.pending },
        run: () => actions.buy(definition.id, n, price, quality),
      });
    return {
      ...{ id: "good-" + at.id, title: definition.name, icon: view.icon, back },
      figure: {
        ...{ art: picture(definition), value: priceText(view, price) },
        label: `${left} left`,
        ...(block && { tone: "quiet" as const }),
      },
      // Ore by the kilogram needs its slider.
      text: found.bulk ? "Sold by the kilogram in the window." : block,
      ...(all.length > 1 && {
        tiles: all.map((g) => ({
          ...{ id: "quality-" + g.quality, label: capital(g.quality) },
          ...{ value: priceText(view, g.price), chosen: g === found },
          run: () => {
            at.quality = g.quality;
            options.change();
          },
        })),
      }),
      note: purse(view),
      keys: found.bulk ? inWindow : [...(most >= 5 ? [buy(5)] : []), buy(1)],
    };
  }

  const sell = (view: ShopView): ScreenSheet => ({
    ...{ id: "sell", title: "Sell", icon: "coins", back, note: purse(view) },
    ...(!view.resale.length && {
      figure: { art: "coins", value: "Nothing to sell", tone: "quiet" },
    }),
    tiles: view.resale.map((r) => ({
      ...{ id: r.itemId, label: nameText(r.definition.name) },
      ...{ value: creditText(r.credits), art: picture(r.definition) },
      ...(r.refusal && { tone: "quiet" as const }),
      run: () => go({ at: "owned", itemId: r.itemId }),
    })),
  });
  function owned(view: ShopView, itemId: string): ScreenSheet {
    const r: ShopResale | undefined = view.resale.find(
      (x) => x.itemId === itemId,
    );
    if (!r) return { ...sell(view), id: "sold" };
    return {
      ...{
        id: "owned-" + itemId,
        title: r.definition.name,
        icon: "coins",
        back,
      },
      figure: {
        ...{ art: picture(r.definition), value: creditText(r.credits) },
        label: r.cargo ?? "The shop pays this",
        ...(r.refusal && { tone: "quiet" as const }),
      },
      text: r.refusal,
      keys: r.bulk
        ? inWindow
        : [
            {
              ...{
                id: "sell",
                label: "Sell",
                icon: "coins",
                variant: "primary",
              },
              disabled: !!r.refusal || !!view.closed || !view.connected,
              pending: view.pending,
              run: () => actions.sell(r.itemId, r.credits),
            },
          ],
    };
  }

  function jobs(view: ShopView): ScreenSheet {
    // One job needs no list.
    const only = options.jobsOnly && view.jobs?.length === 1 && view.jobs[0];
    if (only) {
      const at = way[0] as Place & { sure?: boolean };
      return job(view, Object.assign(at, { at: "job" as const, id: only.id }));
    }
    return jobList(view);
  }
  const jobList = (view: ShopView): ScreenSheet => ({
    ...{ id: "jobs", title: "Jobs", icon: "waypoint" },
    back: way.length > 1 ? back : undefined,
    ...(!view.jobs?.length && {
      figure: { art: "waypoint", value: "No jobs now", tone: "quiet" },
    }),
    tiles: (view.jobs ?? []).map((job) => ({
      ...{ id: job.id, label: job.name, value: creditText(job.credits) },
      ...{ art: jobIcon(job), tone: JOB_STATES[job.state].tone },
      run: () => go({ at: "job", id: job.id }),
    })),
  });
  function job(view: ShopView, at: Extract<Place, { at: "job" }>): ScreenSheet {
    const j = view.jobs?.find(({ id }) => id === at.id);
    if (!j) return { ...jobList(view), back };
    const { word, tone } = JOB_STATES[j.state],
      stopped = !!view.closed || !view.connected,
      key = (
        id: string,
        label: string,
        run: () => void,
        variant: ScreenKeyButton["variant"] = "primary",
      ): ScreenKeyButton => ({
        ...{ id, label, run, variant },
        ...{ disabled: stopped, pending: view.pending },
      });
    return {
      ...{ id: "job-" + j.id, title: j.name, icon: "waypoint" },
      back: way.length > 1 ? back : undefined,
      figure: {
        ...{ art: jobIcon(j), value: creditText(j.credits), tone },
        label:
          j.state === "active"
            ? `${j.pointsDone} of ${j.points} done`
            : j.state === "waiting"
              ? `Again in ${j.waitMin} min`
              : j.chits
                ? `and ${moneyText(chitsOf(j.faction), j.chits)}`
                : word,
        ...(j.state === "active" && { share: j.pointsDone / j.points }),
      },
      text: j.rule,
      keys:
        j.state === "free"
          ? [key("take", "Take it", () => actions.jobs?.take(j.id))]
          : j.state === "done"
            ? [key("claim", "Get paid", () => actions.jobs?.claim(j.id))]
            : j.state === "active"
              ? [
                  key(
                    "drop",
                    at.sure ? "Yes, give up" : "Give up",
                    () => {
                      if (at.sure) {
                        actions.jobs?.drop(j.id);
                        back();
                      } else {
                        at.sure = true;
                        options.change();
                      }
                    },
                    "danger",
                  ),
                ]
              : [],
    };
  }

  return {
    back,
    sheet() {
      const view = read(),
        at = way.at(-1)!;
      switch (at.at) {
        case "home":
          return home(view);
        case "kind":
          return kind(view, at.section);
        case "good":
          return good(view, at);
        case "sell":
          return sell(view);
        case "owned":
          return owned(view, at.itemId);
        case "jobs":
          return jobs(view);
        case "job":
          return job(view, at);
      }
    },
    room() {
      const view = read();
      return options.jobsOnly
        ? jobsRoomPage((view.jobs ?? []).length)
        : shopRoomPage(view.goods, view.closed);
    },
  };
}
/** Seen from the room: what there is, and none of a player's own figures. */
export const jobsRoomPage = (free: number): RoomPage => ({
  ...{ title: "Jobs", icon: "waypoint", value: String(free) },
  word: free === 1 ? "job" : "jobs",
});
export function shopRoomPage(
  goods: readonly Pick<ShopGood, "definition" | "section">[],
  closed?: string,
): RoomPage {
  // One of each kind, and not more than a glance takes in.
  const shown = [...new Map(goods.map((g) => [g.section, g])).values()].slice(
    0,
    5,
  );
  return {
    ...{ title: "Shop", icon: "store" },
    picture: goodsPicture(
      shown.map(({ definition }) => ({
        draw: (ui, r) => drawInventoryIcon(ui, definition, r),
      })),
    ),
    ...(closed
      ? { word: "Closed", tone: "quiet" as const }
      : { value: String(goods.length), word: "goods" }),
  };
}
const jobIcon = (job: ShopJob): ScreenArt =>
  job.state === "done"
    ? "check"
    : job.state === "active"
      ? "timer"
      : "waypoint";
