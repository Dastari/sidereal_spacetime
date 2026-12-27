/**
 * Changing the world from developer mode (#876). The server tries every change out first; what
 * takes something away from somebody is shown as a list and agreed to, the rest happens at once.
 * Everything can be taken back.
 */
import {
  createDeveloperHistory,
  createDeveloperNameDialog,
  createDeveloperReview,
  drawDeveloperGhost,
  drawDeveloperPlacing,
  type DeveloperStep,
} from "@sidereal/canvas-ui/developer";
import {
  createToasts,
  iconPainter,
  nameText,
  type PaletteCommand,
  type ToolbarItem,
} from "@sidereal/canvas-ui/kit";
import {
  CREDITS,
  CURRENCIES,
  type CurrencyInfo,
} from "@sidereal/content/currencies";
import {
  STATION_STAGE_NAMES,
  undoAndRedo,
  MONEY_MOST,
  VESSEL_NAME_MOST,
  type DeveloperChange,
  type DeveloperDone,
  type DeveloperPlan,
  type SpacePlace,
  type StationStage,
  type VesselKind,
} from "@sidereal/sim/developer-change";
import {
  carriedWords,
  floorPlace,
  heldAt,
  shipOutline,
  stationOutline,
  toWorld,
  turned,
  machineAt,
  machineOutline,
  quarters,
  type Carried,
} from "./carry";
import type { InventoryDefinition } from "@sidereal/content/inventory";
import { HAND_MACHINES, handMachineName } from "@sidereal/sim/hand-machines";
import { machineTechnology } from "@sidereal/content/factory";
import { technologyLimit, type Technology } from "@sidereal/content/technology";
import type { Facility } from "@sidereal/content/industry-core";
import type { DeveloperKind } from "./answers";

type Ui = Parameters<typeof createDeveloperReview>[0];
type Rect = Parameters<typeof drawDeveloperPlacing>[2];
export interface DeveloperEditCalls {
  plan(args: { changeJson: string }): Promise<string>;
  change(args: {
    operationId: string;
    changeJson: string;
    basis: string;
  }): Promise<unknown>;
  history(): Promise<string>;
  designs(): Promise<string>;
  shops(): Promise<string>;
  economy(): Promise<string>;
}
/** A whole number that was typed, in the range that one change may have. */
const amountOf = (value: string) => {
  const amount = Number(value.replace(/[\s,]/g, "") || NaN);
  return Number.isInteger(amount) && amount && Math.abs(amount) <= MONEY_MOST
    ? amount
    : undefined;
};
export interface EditedThing {
  readonly kind: DeveloperKind;
  readonly id: string;
  readonly name: string;
}
interface Design {
  readonly id: string;
  readonly name: string;
  readonly detail: string;
}
export interface DeveloperEditorHost {
  /** Asks the server; undefined when the tool was closed meanwhile. */
  readonly ask: <T>(
    question: (calls: DeveloperEditCalls) => Promise<string>,
  ) => Promise<T | undefined>;
  readonly systemId: () => string;
  /** The star systems of the world. */
  readonly systems: () => readonly {
    readonly id: string;
    readonly name: string;
  }[];
  /** Looks at another star system. */
  readonly openSystem: (id: string) => void;
  /** Where a vessel is now, and what it is built from. */
  readonly vessel: (
    kind: VesselKind,
    id: string,
  ) =>
    | (SpacePlace & {
        readonly name: string;
        readonly design: string;
        readonly stage?: string;
        readonly revision?: number;
      })
    | undefined;
  /** The vessel whose rooms are open, and the deck that is shown. */
  readonly floor: () =>
    | {
        readonly id: string;
        readonly x: number;
        readonly y: number;
        readonly heading: number;
        readonly deck: number;
      }
    | undefined;
  readonly person: (id: string) => { x: number; y: number } | undefined;
  readonly middle: () => { x: number; y: number };
  readonly project: (
    x: number,
    y: number,
  ) => { x: number; y: number } | undefined;
  /** Lets somebody pick one of these with the search box. */
  readonly choose: (
    placeholder: string,
    commands: readonly PaletteCommand[],
  ) => void;
  /** Goes to the room where a published design or definition was made. */
  readonly openMade?: (kind: string, id: string) => void;
  /** The world has changed: read it again. */
  readonly changed: (done: DeveloperDone | undefined) => void;
}
const words = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^(SenderError|Error): /,
    "",
  );
/** Steps of 15° for one press. */
const stepsOf = ({ kind }: Carried) => (kind === "machine" ? 6 : 1);
interface Looking {
  readonly title: string;
  readonly accept: string;
  change: DeveloperChange;
  plan?: DeveloperPlan;
  pending?: boolean;
}
export function createDeveloperEditor(ui: Ui, host: DeveloperEditorHost) {
  const review = createDeveloperReview(ui, "developer-review"),
    naming = createDeveloperNameDialog(ui, "developer-name"),
    log = createDeveloperHistory(ui, "developer-history"),
    toasts = createToasts(ui, "developer-toast");
  let history: readonly DeveloperDone[] = [],
    historyTrouble = "",
    designs: Readonly<Record<VesselKind, readonly Design[]>> | undefined;
  /** The change that is being looked at. */
  let looking: Looking | undefined;
  let named:
    | {
        title: string;
        label?: string;
        accept: string;
        value: string;
        good?: (value: string) => boolean;
        then: (v: string) => void;
      }
    | undefined;
  let carried: Carried | undefined,
    pointer: { x: number; y: number } | undefined,
    free = false;

  const readHistory = async () => {
    try {
      const got = await host.ask<DeveloperDone[]>((c) => c.history());
      if (got) history = got;
      historyTrouble = "";
    } catch (error) {
      historyTrouble = words(error);
    }
    ui.invalidate();
  };
  const failed = (title: string, error: unknown) =>
    toasts.push({
      id: "failed",
      title,
      detail: words(error),
      tone: "danger",
      icon: "warning",
      duration: 9000,
    });
  const perform = async (change: DeveloperChange, plan: DeveloperPlan) => {
    // One ID for as long as it is asked, so a lost answer never does it twice.
    const operationId = `dev-${crypto.randomUUID()}`;
    await host.ask<unknown>(async (c) => {
      await c.change({
        ...{ operationId, basis: plan.basis },
        changeJson: JSON.stringify(change),
      });
      return "null";
    });
    await readHistory();
    const done = history.find((h) => h.operationId === operationId);
    host.changed(done);
    const text = plan.lines[0] ?? "Done";
    if (change.do === "undo" || !done)
      toasts.push({ id: "done", title: text, tone: "success", icon: "check" });
    else {
      toasts.dismiss("done");
      toasts.push({
        ...{ id: "done", title: text, icon: "check" as const },
        tone: "success",
        action: { label: "Undo", run: () => takeBack(done) },
      });
    }
  };
  const tryOut = (change: DeveloperChange) =>
    host.ask<DeveloperPlan>((c) =>
      c.plan({ changeJson: JSON.stringify(change) }),
    );
  /** The one way to every change. */
  const begin = async (
    change: DeveloperChange,
    title: string,
    accept: string,
    always = false,
    /** Shows a refusal in another way than as a list. */
    refused?: (why: string) => void,
  ) => {
    if (looking) return;
    const mine: Looking = { title, accept, change };
    looking = mine;
    if (always) review.open();
    try {
      const plan = await tryOut(change);
      if (looking !== mine || !plan) return;
      if (!always && !plan.blocked && !plan.warnings.length && !plan.sure) {
        await perform(change, plan);
        looking = undefined;
        return;
      }
      if (plan.blocked && refused) {
        looking = undefined;
        refused(plan.blocked);
        return;
      }
      mine.plan = plan;
      if (!always) review.open();
    } catch (error) {
      if (looking === mine) {
        looking = undefined;
        review.close();
      }
      failed("It has not been changed", error);
    } finally {
      ui.invalidate();
    }
  };
  const agree = async () => {
    const mine = looking;
    if (!mine?.plan || mine.pending) return;
    mine.pending = true;
    ui.invalidate();
    try {
      await perform(mine.change, mine.plan);
      looking = undefined;
      review.close();
    } catch (error) {
      // Somebody was faster, or it is no longer possible: the list says so.
      mine.pending = false;
      mine.plan = { ...mine.plan, blocked: words(error) };
    }
    ui.invalidate();
  };
  const again = async () => {
    const mine = looking;
    if (!mine) return;
    mine.plan = undefined;
    ui.invalidate();
    try {
      const plan = await tryOut(mine.change);
      if (plan && looking === mine) mine.plan = plan;
    } catch (error) {
      mine.plan = { lines: [], warnings: [], basis: "", blocked: words(error) };
    }
    ui.invalidate();
  };
  const takeBack = (done: DeveloperDone) =>
    void begin(
      { do: "undo", operationId: done.operationId },
      `Take back: ${done.lines[0] ?? "a change"}?`,
      "Take it back",
    );
  const step = (done?: DeveloperDone): DeveloperStep | undefined =>
    done && { label: done.lines[0] ?? "", run: () => takeBack(done) };
  const steps = () => {
    const { undo, redo } = undoAndRedo(history);
    // The words of an undo say what it did; doing it again is about the change before it.
    const before = redo && history.find((h) => h.operationId === redo.undoes);
    return {
      undo: step(undo),
      redo: redo && { ...step(redo)!, label: before?.lines[0] ?? "" },
    };
  };

  // ---------------------------------------------------------------- placing
  const drop = () => {
    carried = undefined;
    ui.invalidate();
  };
  const carry = (next: Carried) => {
    carried = next;
    pointer = undefined;
    ui.invalidate();
  };
  const heldPlace = (c: Carried) => {
    const at =
      pointer ?? (c.from ? toWorld(c.from, c.outline.middle) : host.middle());
    if (c.kind === "machine") {
      const floor = host.floor(),
        on = floor && host.vessel("station", floor.id),
        stands = on && machineAt(floor, on.design, c.facility, at, c.heading);
      if (stands) return stands;
    }
    return heldAt(
      at,
      c.heading,
      c.outline,
      free || c.kind === "person" || c.kind === "machine",
    );
  };
  const put = () => {
    const c = carried;
    if (!c) return;
    const at = heldPlace(c);
    const change =
      c.kind === "person" || c.kind === "machine"
        ? c.change(at)
        : c.change({ ...at, systemId: c.systemId });
    const held = c,
      where = pointer;
    drop();
    if (change)
      void begin(
        change,
        `${c.title}?`,
        (c.kind === "person" && c.accept) || "Put it there",
        false,
        (why) => {
          // Still in the hand, so the next click can be a better place.
          if (!carried) {
            carry(held);
            pointer = where;
          }
          failed(
            c.kind === "person" && c.accept
              ? "This stays"
              : "It does not fit there",
            why,
          );
        },
      );
    else
      failed(
        "There is no floor there",
        "Open the rooms of a ship or station first",
      );
  };
  const move = (thing: EditedThing) => {
    if (thing.kind === "person")
      return carry({
        kind: "person",
        title: `Moving ${thing.name}`,
        outline: { shapes: [], middle: [0, 0] },
        systemId: host.systemId(),
        heading: 0,
        from: (() => {
          const at = host.person(thing.id);
          return at && { ...at, heading: 0 };
        })(),
        change: (p) => {
          const floor = host.floor();
          return (
            floor && {
              ...{ do: "stand" as const, id: thing.id },
              to: floorPlace(floor, floor.deck, p),
            }
          );
        },
      });
    const kind = thing.kind as VesselKind,
      at = host.vessel(kind, thing.id);
    if (!at) return;
    carry({
      kind,
      ...{ title: `Moving ${at.name}`, systemId: at.systemId },
      outline: (kind === "ship" ? shipOutline : stationOutline)(at.design),
      ...{ heading: at.heading, from: at },
      change: (to) => ({ do: "move", kind, id: thing.id, to }),
    });
  };
  /** The rooms of this station have to be open: machines stand on its floor. */
  const floorOf = (id: string) => {
    const floor = host.floor();
    if (floor?.id === id) return floor;
    failed("Look inside first", "Open the rooms of this station, then add");
    return undefined;
  };
  let tooling: Technology = 1;
  const selectedLevel = (facility: Facility) =>
    machineTechnology(facility, tooling <= technologyLimit() ? tooling : 1);
  const placeMachine = (id: string, facility: Facility) => {
    const technology = selectedLevel(facility);
    const floor = floorOf(id);
    if (floor)
      carry({
        kind: "machine",
        ...{ facility, systemId: host.systemId() },
        title: `Placing a T${technology} ${handMachineName(facility).toLowerCase()}`,
        ...{ outline: machineOutline(facility), heading: floor.heading },
        change: (to) => {
          const on = host.floor();
          return on?.id === id
            ? {
                ...{ do: "machine" as const, id, facility, technology },
                at: floorPlace(on, on.deck, to),
                turns: quarters(to.heading, on),
              }
            : undefined;
        },
      });
  };
  const takeMachine = (id: string) => {
    if (floorOf(id))
      carry({
        kind: "person",
        ...{ title: "Taking a machine away", heading: 0 },
        ...{
          outline: { shapes: [], middle: [0, 0] },
          systemId: host.systemId(),
        },
        ...{ hint: "Click on the machine. Esc stops.", accept: "Take it away" },
        change: (p) => {
          const on = host.floor();
          return on?.id === id
            ? { do: "no-machine", id, at: floorPlace(on, on.deck, p) }
            : undefined;
        },
      });
  };
  /** The ship is in the hand, and the other star system is on the screen. */
  const moveToSystem = (thing: EditedThing) => {
    const at = host.vessel("ship", thing.id);
    if (!at) return;
    host.choose(
      `Another star system for ${at.name}`,
      host
        .systems()
        .filter(({ id }) => id !== at.systemId)
        .map(({ id, name }) => ({
          ...{ id: `system-${id}`, label: nameText(name) },
          group: "Star systems",
          icon: iconPainter("station"),
          run: () => {
            host.openSystem(id);
            carry({
              kind: "ship",
              ...{ title: `Taking ${at.name} to ${name}`, systemId: id },
              ...{ outline: shipOutline(at.design), heading: at.heading },
              change: (to) => ({ do: "move", kind: "ship", id: thing.id, to }),
            });
          },
        })),
    );
  };
  const askName = (
    title: string,
    value: string,
    accept: string,
    then: (name: string) => void,
  ) => {
    named = { title, accept, then, value: value.slice(0, VESSEL_NAME_MOST) };
    naming.open();
  };
  const askGift = async ({ id, name }: EditedThing) => {
    try {
      const fresh = await host.ask<{
        items: Pick<
          InventoryDefinition,
          "id" | "name" | "massKg" | "maxStack"
        >[];
      }>((c) => c.designs());
      if (!fresh) return;
      host.choose(
        "Find an item to test with " + nameText(name),
        fresh.items.map((d) => {
          const limit = d.maxStack ?? 1;
          const give = (quantity: number) =>
            void begin(
              { do: "gift", id, definitionId: d.id, quantity },
              "Give a test item to " + nameText(name) + "?",
              "Give test item",
              true,
            );
          return {
            id: "give-" + d.id,
            label: nameText(d.name),
            detail: d.massKg + " kg · " + d.id,
            keywords: d.id,
            group: "Test items",
            run: () => {
              if (limit === 1) return give(1);
              named = {
                title: "How many " + nameText(d.name) + "?",
                label: "One stack, 1 to " + limit,
                value: "1",
                accept: "Review",
                good: (s) => {
                  const n = amountOf(s);
                  return !!n && n > 0 && n <= limit;
                },
                then: (s) => give(amountOf(s)!),
              };
              naming.open();
            },
          };
        }),
      );
    } catch (error) {
      failed("The item list cannot be read", error);
    }
  };
  const askMoney = ({ id, name }: EditedThing, currency: CurrencyInfo) => {
    named = {
      title: `How many ${currency.id === CREDITS ? "credits" : currency.name} for ${name}?`,
      label: "Amount, with a minus to take them away",
      ...{ accept: "See what it does", value: "" },
      good: (value) => !!amountOf(value),
      then: (value) =>
        void begin(
          { do: "money", id, currency: currency.id, amount: amountOf(value)! },
          `Change the money of ${name}?`,
          "Change it",
          true,
        ),
    };
    naming.open();
  };
  const place = (kind: VesselKind, design: Design) =>
    askName("What is it called?", design.name, "Choose a place", (name) =>
      carry({
        kind,
        ...{ title: `Placing ${name}`, systemId: host.systemId() },
        outline: (kind === "ship" ? shipOutline : stationOutline)(design.id),
        heading: 0,
        change: (to) => ({ do: "make", kind, design: design.id, name, to }),
      }),
    );
  const copy = (kind: VesselKind, id: string) => {
    const at = host.vessel(kind, id);
    if (at)
      askName(
        "What is the copy called?",
        `${at.name} 2`,
        "Choose a place",
        (name) =>
          carry({
            kind,
            ...{ title: `Placing ${name}`, systemId: at.systemId },
            outline: (kind === "ship" ? shipOutline : stationOutline)(
              at.design,
            ),
            heading: at.heading,
            change: (to) => ({ do: "copy", kind, id, name, to }),
          }),
      );
  };
  const KINDS = [
    ["ship", "Ships", "freighter"],
    ["station", "Stations", "station"],
  ] as const;
  /** Every design of these kinds, to run something with it. */
  const pickDesign = async (
    placeholder: string,
    kinds: readonly VesselKind[],
    run: (kind: VesselKind, design: Design) => void,
  ) => {
    try {
      const fresh = await host.ask<
        Readonly<Record<VesselKind, readonly Design[]>>
      >((c) => c.designs());
      if (fresh) designs = fresh;
      const known = designs;
      if (!known) return;
      host.choose(
        placeholder,
        KINDS.filter(([kind]) => kinds.includes(kind)).flatMap(
          ([kind, group, icon]) =>
            known[kind].map((d) => ({
              id: `${kind}-${d.id}`,
              ...{ label: nameText(d.name), detail: d.detail, group },
              icon: iconPainter(icon),
              run: () => run(kind, d),
            })),
        ),
      );
    } catch (error) {
      failed("The designs cannot be read", error);
    }
  };
  const placeNew = () =>
    void pickDesign("Place a new ship or station", ["ship", "station"], place);
  const showHistory = () => {
    log.open();
    void readHistory();
  };

  /** What can be done with the selected thing. */
  const tools = (thing: EditedThing): ToolbarItem[] => {
    const { kind, id } = thing;
    const moveTool: ToolbarItem = {
      id: "move",
      label: "Move",
      icon: iconPainter("move"),
      shortcut: "M",
      priority: 4,
      action: () => move(thing),
    };
    if (kind === "person")
      return [
        { kind: "separator", id: "edit" },
        moveTool,
        {
          id: "gift",
          label: "Give test item",
          icon: iconPainter("cargo"),
          priority: 3,
          action: () => askGift(thing),
        },
        {
          kind: "menu",
          id: "money",
          label: "Money",
          icon: iconPainter("credits"),
          priority: 3,
          entries: CURRENCIES.map((currency) => ({
            id: `money-${currency.id}`,
            label: `${currency.name}…`,
            action: () => askMoney(thing, currency),
          })),
        },
      ];
    if (kind !== "ship" && kind !== "station") return [];
    const at = host.vessel(kind, id);
    if (!at) return [];
    return [
      { kind: "separator", id: "edit" },
      moveTool,
      ...(kind === "ship" && host.systems().some((s) => s.id !== at.systemId)
        ? [
            {
              ...{ id: "move-system", label: "To another star system" },
              icon: iconPainter("galaxy"),
              priority: 2,
              action: () => moveToSystem(thing),
            },
          ]
        : []),
      {
        id: "design",
        label:
          kind === "station" ? "Apply station revision" : "Change the design",
        icon: iconPainter("wrench"),
        priority: 3,
        action: () =>
          void pickDesign(
            kind === "station"
              ? `Station revision for ${at.name}`
              : `Another design for ${at.name}`,
            [kind],
            (_, d) =>
              void begin(
                {
                  do: "design",
                  kind,
                  id,
                  design: d.id,
                  ...(at.revision && at.revision > 0
                    ? { expectedRevision: at.revision }
                    : {}),
                },
                kind === "station"
                  ? `Apply ${d.name} to ${at.name}?`
                  : `Change ${at.name} to ${d.name}?`,
                kind === "station" ? "Apply revision" : "Change the design",
                true,
              ),
          ),
      },
      {
        id: "rename",
        label: "Rename",
        icon: iconPainter("edit"),
        priority: 2,
        action: () =>
          askName(
            "What is it called?",
            at.name,
            "Save the name",
            (name) =>
              void begin(
                { do: "name", kind, id, name },
                `Rename ${at.name}?`,
                "Rename it",
              ),
          ),
      },
      {
        id: "duplicate",
        label: "Place a copy",
        icon: iconPainter("add"),
        priority: 2,
        action: () => copy(kind, id),
      },
      ...(kind === "ship"
        ? [
            {
              kind: "menu" as const,
              id: "jump-drive",
              label: "Jump drive",
              icon: iconPainter("wrench"),
              priority: 2,
              entries: [
                {
                  id: "jump-drive-large",
                  label: "Fit with large tank (280 l)",
                  action: () =>
                    void begin(
                      {
                        do: "jump-drive",
                        id,
                        installed: true,
                        tank: "large",
                        fuelL: 280,
                      },
                      `Fit tester jump drive on ${at.name}?`,
                      "Fit drive",
                    ),
                },
                {
                  id: "jump-drive-medium",
                  label: "Fit with medium tank (140 l)",
                  action: () =>
                    void begin(
                      {
                        do: "jump-drive",
                        id,
                        installed: true,
                        tank: "medium",
                        fuelL: 140,
                      },
                      `Fit tester jump drive on ${at.name}?`,
                      "Fit drive",
                    ),
                },
                {
                  id: "jump-drive-remove",
                  label: "Remove jump drive",
                  action: () =>
                    void begin(
                      { do: "jump-drive", id, installed: false },
                      `Remove jump drive from ${at.name}?`,
                      "Remove drive",
                    ),
                },
              ],
            },
          ]
        : []),
      ...(kind === "station"
        ? [
            {
              kind: "menu" as const,
              id: "machines",
              label: "Machines",
              icon: iconPainter("wrench"),
              priority: 2,
              entries: [
                {
                  id: "machine-technology",
                  label:
                    "Technology T" +
                    (tooling <= technologyLimit() ? tooling : 1) +
                    " · change",
                  action: () => {
                    tooling = (
                      tooling >= technologyLimit() ? 1 : tooling + 1
                    ) as Technology;
                  },
                },
                ...HAND_MACHINES.map((facility) => ({
                  id: `machine-${facility}`,
                  label: `Place a T${selectedLevel(facility)} ${handMachineName(facility).toLowerCase()}`,
                  action: () => placeMachine(id, facility),
                })),
                {
                  id: "machine-away",
                  label: "Take one away",
                  action: () => takeMachine(id),
                },
              ],
            },
            {
              kind: "menu" as const,
              id: "stage",
              label: "Who can see it",
              icon: iconPainter("eye"),
              priority: 3,
              entries: Object.entries(STATION_STAGE_NAMES).map(
                ([stage, label]) => ({
                  kind: "radio" as const,
                  ...{ id: `stage-${stage}`, label },
                  checked: at.stage === stage,
                  change: () =>
                    void begin(
                      { do: "stage", id, stage: stage as StationStage },
                      `Show ${at.name} to ${label.toLowerCase()}?`,
                      "Change it",
                    ),
                }),
              ),
            },
            {
              kind: "menu" as const,
              id: "station-state",
              label: "State of the station",
              icon: iconPainter("warning"),
              priority: 3,
              entries: (
                [
                  ["normal", "All clear"],
                  ["alert", "Alert"],
                  ["evacuation", "Everybody out"],
                ] as const
              ).map(([level, label]) => ({
                ...{ id: `station-state-${level}`, label },
                action: () =>
                  void begin(
                    { do: "station-state", id, level },
                    `${label} on ${at.name}?`,
                    label,
                  ),
              })),
            },
          ]
        : []),
      {
        id: "remove",
        label: "Remove",
        icon: iconPainter("trash"),
        danger: true,
        priority: 3,
        action: () => remove(thing),
      },
    ];
  };
  const remove = (thing: EditedThing) => {
    const { kind, id, name } = thing;
    if (kind === "ship" || kind === "station")
      void begin(
        { do: "remove", kind, id },
        `Remove ${name}?`,
        `Remove the ${kind}`,
        true,
      );
  };
  void readHistory();
  return {
    tools,
    placeNew,
    /** Tries a change out and asks; for the other rooms. */
    begin,
    steps,
    showHistory,
    readHistory,
    carrying: () => !!carried,
    /** The pointer is over this spot of the world. */
    point(at: { x: number; y: number } | undefined, grid: boolean) {
      if (!carried) return;
      if (at) pointer = at;
      free = !grid;
      ui.invalidate();
    },
    put,
    /** True: there was something to stop. */
    stop() {
      if (!carried) return false;
      drop();
      return true;
    },
    /** True: the key was for this. */
    key(e: KeyboardEvent, thing: EditedThing | undefined): boolean {
      const { undo, redo } = steps();
      if (e.ctrlKey || e.metaKey) {
        const next =
          e.code === "KeyY" || (e.code === "KeyZ" && e.shiftKey)
            ? redo
            : e.code === "KeyZ"
              ? undo
              : undefined;
        if (next) next.run();
        return e.code === "KeyZ" || e.code === "KeyY";
      }
      if (e.altKey && !carried) return false;
      if (carried) {
        if (e.code === "KeyR" && carried.kind !== "person") {
          carried.heading = turned(
            carried.heading,
            (e.shiftKey ? 1 : -1) * stepsOf(carried),
          );
          ui.invalidate();
          return true;
        }
        if (e.code === "Enter") {
          put();
          return true;
        }
        return false;
      }
      if (!thing) return false;
      if (e.code === "KeyM") move(thing);
      else if (e.code === "Delete") remove(thing);
      else return false;
      return true;
    },
    commands: (): PaletteCommand[] => [
      {
        id: "place-new",
        label: "Place a new ship or station",
        group: "Commands",
        icon: iconPainter("add"),
        run: placeNew,
      },
      {
        id: "changes",
        label: "Show what was changed",
        group: "Commands",
        icon: iconPainter("clock"),
        run: showHistory,
      },
    ],
    /** Over the names of the world, and under the panels. */
    drawWorld() {
      const c = carried;
      if (!c) return;
      const at = heldPlace(c),
        middle = toWorld(at, c.outline.middle),
        on = host.project(middle.x, middle.y);
      if (!on) return;
      const shapes = c.outline.shapes.map((shape) =>
          shape.flatMap((p) => {
            const w = toWorld(at, p);
            return host.project(w.x, w.y) ?? [];
          }),
        ),
        ahead = toWorld({ ...middle, heading: at.heading }, [
          c.kind === "machine" ? 2 : 10,
          0,
        ]),
        from = c.from && toWorld(c.from, c.outline.middle);
      drawDeveloperGhost(ui, {
        ...{ at: on, outlines: shapes },
        front: c.kind === "person" ? undefined : host.project(ahead.x, ahead.y),
        from: from && host.project(from.x, from.y),
        label: carriedWords(c, at) || c.title,
      });
    },
    drawTop(area: Rect) {
      if (carried) {
        const c = carried;
        drawDeveloperPlacing(ui, "developer-placing", area, {
          title: c.title,
          hint:
            c.kind === "person"
              ? (c.hint ?? "Click on the floor. Esc stops.")
              : c.kind === "machine"
                ? "Click on the floor. R turns it, Esc stops."
                : "Click where it goes. R turns it, Alt leaves the 1 m grid, Esc stops.",
          turn:
            c.kind === "person"
              ? undefined
              : (n) => {
                  c.heading = turned(c.heading, n * stepsOf(c));
                  ui.invalidate();
                },
          stop: drop,
        });
      }
      if (looking)
        review.draw({
          title: looking.title,
          acceptLabel: looking.accept,
          removes: looking.change.do === "remove",
          ...{ plan: looking.plan, pending: looking.pending },
          placements:
            looking.change.do === "design"
              ? looking.change.placements
              : undefined,
          onPickPlacement:
            looking.change.do === "design"
              ? (key, value) => {
                  if (!looking || looking.change.do !== "design") return;
                  looking.change = {
                    ...looking.change,
                    placements: {
                      ...looking.change.placements,
                      [key]: value as
                        "move-to-spawn" | "move-to-storage" | "remove",
                    },
                  };
                  void again();
                }
              : undefined,
          accept: () => void agree(),
          again: () => void again(),
          closed: () => {
            if (!looking?.pending) looking = undefined;
          },
        });
      if (named) {
        const n = named;
        naming.draw({
          ...{ title: n.title, value: n.value, max: VESSEL_NAME_MOST },
          label: n.label,
          good: n.good?.(n.value),
          acceptLabel: n.accept,
          change: (value) => {
            n.value = value;
            ui.invalidate();
          },
          accept: () => n.then(n.value.trim()),
          closed: () => {},
        });
      }
      log.draw({
        events: history.map((h) => ({
          id: h.operationId,
          text: h.lines.join(". "),
          detail: `${h.mine ? "You" : h.by || "Somebody"}${h.undone ? " · taken back" : ""}`,
          at: Number(BigInt(h.micros) / 1000n),
          icon: iconPainter(
            h.published ? "upload" : h.undoes ? "undo" : "edit",
          ),
          takeBack: h.undone || h.published ? undefined : () => takeBack(h),
          openIt:
            h.published && h.kind && h.id && host.openMade
              ? () => host.openMade!(h.kind!, h.id!)
              : undefined,
        })),
        status: historyTrouble
          ? {
              kind: "error",
              title: "The changes cannot be read",
              detail: historyTrouble,
            }
          : undefined,
        closed: () => {},
      });
      toasts.draw(area);
    },
  };
}
export type DeveloperEditor = ReturnType<typeof createDeveloperEditor>;
