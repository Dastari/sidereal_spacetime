import { QUANTUM_CANISTER_ID } from "@sidereal/content/quantum-canister";
import {
  batchSeconds,
  machineNumbers,
} from "@sidereal/content/machine-numbers";
import { CARGO_CONTAINER_SPECS } from "@sidereal/content/cargo-containers";
import { orderChoice } from "@sidereal/content/material-grades";
/** The one window for every factory machine. Differences between a smelter, a
 * refinery and a fabricator come from the view, never from a separate layout. */
import { uiTheme } from "@sidereal/ui/theme";
import { besideProduct, type Product } from "@sidereal/content/industry-core";
import { drawStepper } from "../glass-controls";
import { drawSearchField, drawStackBadge } from "../inventory-controls";
import type { Rect } from "../layout";
import { drawTransferSlot, heldStack, type SlotStack } from "../slot-grid";
import { palette, type CanvasUI } from "../toolkit";
import { createSelect } from "../kit/choices/select";
import { drawSparkline } from "../kit/charts/spark";
import { createScrollArea } from "../kit/data/scroll-area";
import { createVirtualList } from "../kit/data/virtual-list";
import { drawItemSurface } from "../kit/data/paint";
import {
  buttonWidth,
  drawButton,
  drawIconButton,
  drawToggleButton,
} from "../kit/display/button";
import { drawSurface } from "../kit/display/card";
import { drawFlowLine, type FlowLineState } from "../kit/display/flow-line";
import { drawIcon, type KitIcon } from "../kit/display/icon";
import { controlHeight, inset, place, row } from "../kit/display/layout";
import {
  clampLines,
  drawText,
  nameLines,
  nameText,
  textWidth,
} from "../kit/display/text";
import {
  drawHave,
  drawItemArt,
  drawItemTile,
  drawMachineArt,
  drawPanelTitle,
  drawServiceCell,
  drawServiceRow,
  drawStateStrip,
  SERVICE_ROW,
  type MachineArt,
  type StateStripProps,
  type StripAction,
} from "./parts";
import {
  inSentence,
  lengthText,
  lineWord,
  MACHINE_STATES,
  number,
  rateText,
} from "./status";
import { drawLanes, type MachineLanes } from "./lanes";
import {
  connectionLimit,
  handFed,
  linkFor,
  machineProgress,
  madeLastMinute,
  PRODUCT_GROUPS,
  productGroup,
  productName,
  type LinkState,
  type MachineActions,
  type MachineLink,
  type MachineStock,
  type MachineView,
} from "./view";

type Mode = "wide" | "short" | "tall";
const { colors, space } = uiTheme;
const GAP = space.md;
/** A ship takes dozens of parts. More than this are listed in short rows. */
const ROOMY = 5;
const PART_ROW = 32;

/** Outer window size: room for the lanes on a desktop, the whole screen on a phone.
 * It depends on what the machine can make, so choosing a recipe never resizes it. */
export function machineWindowSize(
  v: Pick<MachineView, "size" | "ports" | "recipes">,
  width: number,
  height: number,
) {
  const lanes = Math.max(
    ...(["in", "out"] as const).map(
      (d) => v.ports.filter((p) => p.direction === d).length,
    ),
  );
  const parts = Math.max(
    1,
    ...v.recipes.map((p) => Object.keys(p.recipe?.inputs ?? {}).length),
  );
  const extra =
    parts > ROOMY
      ? 140
      : v.size === "sm"
        ? (parts - 1) * 28
        : Math.max(0, lanes - 3, (parts - 3) * 1.5) * 40;
  return {
    w: Math.min(width - 12, 920),
    // Above the picture a larger machine has a row for its lanes.
    h: Math.min(
      height - 12,
      width < 700 ? height : 676 + extra + (v.size === "sm" ? 0 : 62),
    ),
  };
}

/** More recipes than this are also sorted into kinds. */
const GROUPED_FROM = 40;
const LAST_BATCH = "The last batch is not finished yet.";

/** What a small machine has laid aside of a recipe with several parts. */
const asideText = (v: MachineView) => {
  const n = Math.min(
    ...v.inputs.map((i) => Math.floor((i.count + i.staged) / i.batch)),
  );
  return n
    ? `Goods for ${number(n)} ${n === 1 ? "batch" : "batches"}`
    : "Goods for part of a batch";
};

/** Whether the goods for one batch are at hand, for the recipe list. */
export function recipeReady(v: MachineView, p: Product) {
  if (connectionLimit(v, p)) return false;
  return Object.entries(p.recipe?.inputs ?? {}).every(
    ([id, n]) => atHand(v, id) >= n || arrives(v, id),
  );
}
const atHand = (v: MachineView, id: string) =>
  (v.loaded?.item.id === id ? v.loaded.count : 0) +
  (v.size === "sm"
    ? (v.inputs.find((i) => i.item.id === id)?.staged ?? 0)
    : (v.inputs.find((i) => i.item.id === id)?.count ?? 0)) +
  (v.bag ?? []).reduce(
    (sum, s) => sum + (s.definitionId === id ? (s.quantity ?? 1) : 0),
    0,
  );
const arrives = (v: MachineView, id: string) =>
  linkFor(v, "in", id) !== undefined;

const LINK_LINE: Readonly<Record<LinkState, FlowLineState>> = {
  moving: "moving",
  empty: "idle",
  held: "held",
  broken: "broken",
};

export function createMachineWindow(
  ui: CanvasUI,
  id: string,
  options: { readonly art?: MachineArt } = {},
) {
  const art = options.art ?? {};
  const main = createScrollArea(ui, `${id}-main`, { label: "Machine" });
  const side = createScrollArea(ui, `${id}-side`, {
    label: "Supplies and production",
  });
  const partList = createScrollArea(ui, `${id}-parts`, { label: "Parts" });
  const recipeInfo = createScrollArea(ui, `${id}-recipe`, { label: "Recipe" });
  const groups = createSelect(ui, `${id}-group`);
  const recipes = createVirtualList<Product>(ui, `${id}-recipes`, {
    label: "Recipes",
  });
  /** What is being typed as the number of batches, which may be nothing yet. */
  let typed: string | undefined,
    of = "";
  let phonePage = "Run";
  let picking = false,
    query = "",
    readyOnly = false,
    looking = "";
  let listed: { key: string; items: readonly Product[] } | undefined;
  let group = "",
    sorted:
      | {
          of: string;
          kind: ReadonlyMap<string, string>;
          counts: ReadonlyMap<string, number>;
        }
      | undefined;
  const pick = (open: boolean) => {
    picking = open;
    query = "";
    looking = "";
    ui.invalidate();
  };

  function header(r: Rect, v: MachineView, a: MachineActions, mode: Mode) {
    const size = ui.phone ? 48 : mode === "short" ? 42 : 50;
    const box = { x: r.x, y: r.y, w: size, h: size };
    drawItemTile(ui, box, v.output.item, art);
    let right = r.x + r.w;
    if (picking || (a.choose && v.recipes.length > 1)) {
      const h = ui.phone ? 48 : controlHeight(ui, "md");
      const label = picking
        ? "Back"
        : mode === "tall"
          ? "Recipe"
          : "Change recipe";
      const icon: KitIcon = picking ? "chevron-left" : "list-ordered";
      const w = buttonWidth(ui, label, { icon });
      const ordered = !!a.stop && !!v.order?.active;
      const busy =
        ordered ||
        v.remainingMs !== undefined ||
        v.inputs.some((i) => i.staged > 0);
      drawButton(
        ui,
        `${id}-change`,
        label,
        { x: right - w, y: r.y + (size - h) / 2, w, h },
        () => pick(!picking),
        {
          icon,
          disabled: !picking && (busy || !!v.pending),
          reason: ordered
            ? "Stop its order first."
            : a.stop && busy
              ? v.remainingMs === undefined
                ? "Take the goods out of the machine first."
                : LAST_BATCH
              : busy
                ? "Finish or cancel the current batch first."
                : undefined,
        },
      );
      right -= w + 10;
    }
    for (const [name, label, icon, run] of [
      ["line", "Production line", "split", a.showLine],
      ["storage", "Storage", "package", a.openStorage],
    ] as const) {
      if (!run || picking) continue;
      const h = ui.phone ? 48 : controlHeight(ui, "md");
      const y = r.y + (size - h) / 2;
      const w = mode === "wide" ? buttonWidth(ui, label, { icon }) : h;
      const box = { x: right - w, y, w, h };
      if (mode === "wide")
        drawButton(ui, `${id}-${name}`, label, box, run, { icon });
      else drawIconButton(ui, `${id}-${name}`, icon, label, box, run);
      right -= w + 10;
    }
    const x = r.x + size + 12;
    drawText(ui, v.output.item.name, x, r.y + (mode === "short" ? 2 : 4), {
      name: true,
      size: 21,
      least: 16,
      width: right - x,
    });
    const cadence = lengthText(v.seconds);
    const detail = v.deposit
      ? `${number(v.deposit.remaining)} left in the deposit`
      : `Makes ${v.output.batch} every ${cadence}`;
    drawText(
      ui,
      textWidth(ui, detail, 14) <= right - x
        ? detail
        : v.deposit
          ? number(v.deposit.remaining) + " left"
          : v.output.batch + " / " + cadence,
      x,
      r.y + (mode === "short" ? 25 : 30),
      { size: 14, color: palette.muted, width: right - x },
    );
    return size;
  }

  // A sealed canister is carried in both hands. A bag can be empty
  // and still refuse a single one. Storage offers equip and transfer.
  function fuelStorage(v: MachineView, a: MachineActions) {
    return v.aboard &&
      (v.leftover ?? v.output).item.id === QUANTUM_CANISTER_ID &&
      a.collect
      ? a.openStorage
      : undefined;
  }

  /** The state of the machine, and for a guest what they may do about it. */
  function strip(v: MachineView, a: MachineActions): StateStripProps {
    const now = stateOf(v, a);
    if (!v.guest || v.pending) return now;
    // No advice that only somebody else can follow.
    const others = !!v.stop?.action && !now.action;
    return {
      ...now,
      text: [others ? undefined : now.text, v.guest].filter(Boolean).join(" "),
    };
  }
  function stateOf(v: MachineView, a: MachineActions): StateStripProps {
    const look = MACHINE_STATES[v.state];
    const o = v.order;
    const batch = !o
      ? undefined
      : !o.active
        ? "The last batch. Then the machine waits for an order."
        : !o.endless
          ? `Batch ${number(Math.min(o.batches, o.done + 1))} of ${number(o.batches)}`
          : o.done
            ? `Batch ${number(o.done + 1)}. It goes on until somebody stops it.`
            : undefined;
    const progress =
      v.remainingMs === undefined ? undefined : machineProgress(v);
    if (v.pending)
      return {
        icon: "clock",
        tone: "primary",
        title: v.pending,
        text: "Waiting for the server.",
        progress,
        pending: true,
      };
    if (o?.grid) {
      const { reason, seconds, running } = o.grid;
      const left = Math.max(0, o.batches - o.done);
      const remaining =
        left * seconds -
        (running && v.remainingMs !== undefined
          ? Math.max(0, seconds - v.remainingMs / 1000)
          : 0);
      return {
        icon: reason ? "clock" : "gear",
        tone: reason ? "neutral" : "success",
        title: reason || "Making from grid crates",
        text:
          number(o.done) +
          " of " +
          number(o.batches) +
          " done · " +
          lengthText(remaining) +
          " work left",
        progress: running ? progress : undefined,
      };
    }
    if (v.stop) {
      const storage = fuelStorage(v, a);
      const run = {
        refuel: a.refuel,
        load: a.load && firstCarried(v) && (() => a.load!(firstCarried(v)!)),
        unload: a.unload,
        collect: storage ?? a.collect,
      };
      const names = {
        refuel: ["Fill tank", "flame"],
        load: ["Load", "package"],
        unload: ["Take out", "backpack"],
        collect: storage
          ? (["Open storage", "package"] as const)
          : (["Collect", "backpack"] as const),
      } as const;
      const kind = v.stop.action;
      const press = kind && run[kind];
      return {
        icon: look.icon,
        tone: v.stop.tone,
        title: v.stop.title,
        text: v.stop.advice,
        progress,
        action: press
          ? {
              id: kind,
              label: names[kind][0],
              icon: names[kind][1],
              run: press,
            }
          : undefined,
      };
    }
    if (v.state === "working") {
      return {
        icon: "gear",
        tone: "success",
        title: v.deposit
          ? `Extracting ${inSentence(v.output.item.name)}`
          : `Making ${v.output.batch} × ${inSentence(v.output.item.name)}`,
        text: batch ?? "The next batch starts by itself.",
        value: lengthText((v.remainingMs ?? 0) / 1000),
        // The rules rest for one second between two batches.
        progress: progress ?? 1,
      };
    }
    if (
      v.output.item.id === "item:station-core" &&
      v.output.count &&
      !v.leftover &&
      a.collect
    ) {
      return {
        icon: "package",
        tone: "success",
        title: "Station core ready",
        text:
          a.toGrid && v.exchange && v.crates
            ? "Choose To cargo grid with an empty large crate on your docked ship or in station storage. Place the core from the helm."
            : a.toGrid
              ? "Put an empty large crate on this station’s cargo grid. Choose To cargo grid."
              : v.exchange
                ? "Choose To freight. Load an empty large crate on your ship’s cargo grid at the Freight exchange. Place the core from the helm."
                : "Dock at a station and choose To freight. Load the core into an empty large crate on your ship’s cargo grid. Place it from the helm.",
      };
    }
    const name = inSentence(v.output.item.name);
    const missing = v.inputs
      .filter((i) => i.count + i.staged < i.batch && !arrives(v, i.item.id))
      .map((i) => inSentence(i.item.name));
    if (a.start && o && v.inputs.length > 2 && !o.active) {
      const short = v.inputs.filter((i) => i.count + i.staged < i.batch).length;
      return {
        icon: "clock",
        tone: "neutral",
        title: short ? "Parts needed" : "Ready to start",
        text: short
          ? `${short} of ${v.inputs.length} parts ${short === 1 ? "is" : "are"} missing`
          : "Press Start.",
        progress,
      };
    }
    const recipe = v.product.recipe;
    if (o && a.start && recipe?.id.startsWith("workshop/")) {
      const n = o.endless ? 1 : o.batches;
      const needed = v.inputs
        .map((i) => {
          const left = Math.max(0, i.batch * n - i.count - i.staged);
          return (
            i.batch * n +
            " " +
            i.item.name +
            (left ? " (" + left + " short)" : "")
          );
        })
        .join(", ");
      const slag = (recipe.waste?.slag ?? 0) * n;
      return {
        icon: "clock",
        tone: "neutral",
        title:
          (o.endless ? "Per batch" : n + " × " + batchSeconds(recipe) + " s") +
          " · " +
          machineNumbers(recipe.facility).powerKw +
          " kW",
        text:
          needed +
          " → " +
          recipe.output * n +
          " " +
          name +
          (slag ? " · " + slag + " kg slag" : ""),
        progress,
      };
    }
    const made = o?.done
      ? `Made ${number(o.done * v.output.batch)} × ${name}. `
      : "";
    return {
      icon: "clock",
      tone: "neutral",
      title: made ? "The order is done" : "Ready",
      text:
        v.gradeHint ??
        (a.start && o
          ? `${made}${a.load && missing.length ? `Put in ${missing.join(" and ")}, then press` : "Press"} Start to make ${o.endless ? "" : number(v.output.batch * o.batches) + " × "}${name}${o.endless ? " until you stop it" : ""}.`
          : o && !o.active
            ? `${made}The machine waits for an order.`
            : "Everything for the next batch is here."),
      progress,
    };
  }
  /** The carried stack for the ingredient that is missing, else any that fits. */
  function firstCarried(v: MachineView): SlotStack | undefined {
    const missing = v.inputs.find((i) => i.count + i.staged < i.batch);
    return v.carried?.find((s) => s.definitionId === missing?.item.id);
  }

  /** Name and count beside a slot. A long name takes two lines there. */
  function slotLabel(
    { x, y, w }: Omit<Rect, "h">,
    stock: MachineStock | undefined,
    used: number,
    v: MachineView,
    freightOutput = false,
  ) {
    if (freightOutput && !stock?.count) return;
    const name = stock
      ? nameText(stock.item.name)
      : used
        ? asideText(v)
        : "Empty";
    const long = textWidth(ui, name, 16) > w;
    const { lines, size } = long
      ? nameLines(ui, name, w, 2, 14)
      : { lines: [name], size: 16 };
    lines.forEach((line, i) =>
      drawText(ui, line, x, y + (long ? i * 16 : 4), {
        size,
        color: used ? palette.text : palette.muted,
      }),
    );
    drawText(
      ui,
      freightOutput
        ? number(used)
        : `${number(used)} of ${number(v.buffer.capacity)}`,
      x,
      y + (lines.length > 1 ? 35 : 26),
      { size: 14, color: palette.muted, width: w },
    );
  }

  const many = (v: MachineView) => v.inputs.length > ROOMY;
  /** Every part of a long recipe, in a list of its own. Returns its height. */
  function manyParts(r: Rect, v: MachineView) {
    const have = v.inputs.filter((i) => i.count + i.staged >= i.batch).length;
    drawText(ui, `${have} of ${v.inputs.length} parts are here`, r.x, r.y, {
      size: 13,
      color: palette.muted,
      width: r.w,
    });
    const h = Math.min(
      Math.max(PART_ROW * 3, r.h - 28),
      v.inputs.length * PART_ROW,
    );
    partList.draw({ x: r.x, y: r.y + 20, w: r.w, h }, (view) => {
      v.inputs.forEach((i, n) => {
        const y = view.y + n * PART_ROW;
        if (y + PART_ROW < view.viewport.y || y > view.viewport.y + h) return;
        const count = i.count + i.staged;
        drawItemArt(ui, { x: view.x, y: y + 3, w: 24, h: 24 }, i.item, art);
        const used =
          count < i.batch
            ? drawHave(ui, view.x + view.w, y + 8, count, i.batch)
            : drawText(ui, number(i.batch), view.x + view.w - 19, y + 8, {
                size: 14,
                align: "right",
              }) + 19;
        if (count >= i.batch)
          drawIcon(
            ui,
            { x: view.x + view.w - 14, y: y + 9, w: 14, h: 14 },
            "check",
            { color: colors.success },
          );
        const { lines, size } = nameLines(
          ui,
          i.item.name,
          view.w - used - 36,
          2,
          14,
        );
        lines.forEach((line, k) =>
          drawText(
            ui,
            line,
            view.x + 30,
            y + (lines.length === 1 ? 8 : k * 15),
            { size },
          ),
        );
      });
      return { h: v.inputs.length * PART_ROW };
    });
    return h + 28;
  }

  /** The belt of a small machine, under the slot it shares its goods with. */
  function beltRow(
    r: Rect,
    y: number,
    v: MachineView,
    direction: "in" | "out",
    short: boolean,
  ) {
    const link = v.ports.find((p) => p.direction === direction && p.link)?.link;
    if (!link) return 0;
    const out = direction === "out";
    const bad =
      link.state === "broken" ||
      (out
        ? link.state === "held" && v.state === "full"
        : link.state === "empty" && v.state === "starved");
    if (short && !bad) return 0;
    drawIcon(ui, { x: r.x, y, w: 16, h: 16 }, bad ? "warning" : "arrow-right", {
      color: bad ? colors.warning : palette.blue,
    });
    drawText(ui, linkText(link, out, v, r.w), r.x + 22, y + 1, {
      size: 14,
      least: 12,
      color: bad ? colors.warning : palette.text,
      width: r.w - 22,
    });
    return 26;
  }

  /** Load goods, or first ask when that would break something up. */
  function putIn(v: MachineView, a: MachineActions, { id }: SlotStack) {
    const stack = v.carried?.find((s) => s.id === id);
    if (!stack || !a.load) return;
    const { load } = a;
    if (!stack.scrap) return load(stack);
    const { units, id: scrap } = stack.scrap;
    ui.openDialog({
      id: "scrap-item",
      title: `Scrap ${stack.name ?? v.itemOf(stack.definitionId).name}?`,
      message: `You get ${number(units)} ${inSentence(v.itemOf(scrap).name)}. The rest of it is gone for good.`,
      acceptLabel: "Scrap it",
      onAccept: () => load(stack),
    });
  }

  function handInput(
    r: Rect,
    v: MachineView,
    a: MachineActions,
    mode: Mode,
    room: number,
  ) {
    const inner = mode !== "tall";
    let y = r.y + drawPanelTitle(ui, r, "Input");
    const size = r.w < 200 ? 60 : 72;
    const roomFor = (id: string) =>
      v.inputs.find((i) => i.item.id === id)?.room ?? 0;
    // Goods of several parts leave the slot at once and wait inside.
    const inside = v.aside ? v.inputs.find((i) => i.staged > 0) : undefined;
    const busy = !!v.pending;
    const scraps = new Map(
      v.carried?.flatMap(({ definitionId, scrap }) =>
        scrap ? [[definitionId, scrap.id]] : [],
      ),
    );
    // Beside the machine, the slot touches the line that leads to it.
    const slot = { x: inner ? r.x + r.w - size : r.x, y, w: size, h: size };
    const names = v.inputs.map((i) => inSentence(i.item.name)).join(" or ");
    drawTransferSlot(
      ui,
      slot,
      {
        id: `${id}-input`,
        label: v.loaded
          ? `Input slot, ${v.loaded.count} ${v.loaded.item.name}`
          : inside
            ? `Input slot. ${asideText(v)}`
            : `Input slot, empty. Takes ${many(v) ? `${v.inputs.length} parts` : names}`,
        stack: v.loaded
          ? {
              id: `${id}-input`,
              definitionId: v.loaded.item.id,
              quantity: v.loaded.count,
            }
          : undefined,
        disabled: busy || !a.load,
        allow: [...v.inputs.map((i) => i.item.id), ...scraps.keys()],
        reason: (s) =>
          roomFor(scraps.get(s.definitionId) ?? s.definitionId)
            ? undefined
            : "The input slot is full",
        receive: (stack) => putIn(v, a, stack),
        draggable: !!v.loaded && !!a.unload,
        activate: v.loaded || inside ? a.unload : undefined,
      },
      (b) => {
        if (v.loaded) {
          drawItemArt(ui, inset(b, 5), v.loaded.item, art);
          drawStackBadge(ui, b, v.loaded.count);
        } else if (inside) drawItemArt(ui, inset(b, 5), inside.item, art);
        else if (v.inputs[0])
          // A ghost of what belongs here.
          drawItemArt(ui, inset(b, 10), v.inputs[0].item, art, true);
      },
    );
    const x = inner ? r.x : r.x + size + 10,
      w = r.w - size - 10;
    slotLabel({ x, y, w }, v.loaded, v.buffer.input, v);
    y += size + 12;
    y += beltRow(r, y, v, "in", mode === "short");
    // A phone on its side has room for the list but not for its caption.
    if (mode !== "short" && !many(v)) {
      drawText(ui, "One batch needs", r.x, y, {
        size: 13,
        color: palette.muted,
        width: r.w,
      });
      y += 20;
    }
    if (many(v) && mode !== "tall")
      y += manyParts({ x: r.x, y, w: r.w, h: r.y + room - y - 126 }, v);
    for (const i of many(v) ? [] : v.inputs) {
      const have = i.count + i.staged;
      const used = drawHave(ui, r.x + r.w, y + 4, have, i.batch);
      drawItemArt(ui, { x: r.x, y, w: 24, h: 24 }, i.item, art);
      const { lines, size } = nameLines(
        ui,
        i.item.name,
        r.w - 36 - used,
        2,
        14,
      );
      lines.forEach((line, n) =>
        drawText(ui, line, r.x + 30, y + 4 + n * 16, { size }),
      );
      y += 12 + lines.length * 16;
    }
    if (v.carried && a.load) {
      y += 6;
      drawText(
        ui,
        v.exchange && v.crates
          ? "Grid crates, bag and freight"
          : v.crates
            ? "In your bag and crates here"
            : v.exchange
              ? "In your bag and at the Freight exchange"
              : "In your bag",
        r.x,
        y,
        {
          size: 13,
          color: palette.muted,
          width: r.w,
        },
      );
      y += 20;
      if (!v.carried.length) {
        drawText(
          ui,
          v.inputs.length > 1 ? "None of these goods" : `No ${names}`,
          r.x,
          y + 4,
          {
            size: 14,
            color: palette.muted,
            width: r.w,
          },
        );
        y += 26;
      }
      const cell = ui.phone ? 48 : controlHeight(ui, "lg");
      const columns = Math.max(1, Math.floor((r.w + 6) / (cell + 6)));
      // What the batch still needs comes first when not everything fits here.
      const lacking = new Set(
        v.inputs.flatMap((i) =>
          i.count + i.staged < i.batch ? [i.item.id] : [],
        ),
      );
      // A recycler takes most of what is in a bag.
      const shown = columns * (scraps.size ? 5 : 2);
      const stacks =
        v.carried.length > columns * 2
          ? [...v.carried].sort(
              (p, q) =>
                Number(lacking.has(q.definitionId)) -
                Number(lacking.has(p.definitionId)),
            )
          : v.carried;
      stacks.slice(0, shown).forEach((stack, i) => {
        const item = v.itemOf(stack.definitionId);
        const fits =
          roomFor(stack.scrap?.id ?? stack.definitionId) > 0 && !busy;
        drawTransferSlot(
          ui,
          {
            x: r.x + (i % columns) * (cell + 6),
            y: y + Math.floor(i / columns) * (cell + 6),
            w: cell,
            h: cell,
          },
          {
            id: `${id}-carried-${i}`,
            label: stack.scrap
              ? `Scrap ${stack.name ?? item.name}`
              : `Load ${stack.quantity ?? 1} ${item.name}${stack.exchange ? " from the Freight exchange" : ""}`,
            stack,
            draggable: true,
            disabled: !fits,
            activate: () => putIn(v, a, stack),
          },
          (b) => {
            drawItemArt(ui, inset(b, 3), item, art, !fits);
            drawStackBadge(ui, b, stack.quantity);
            if (stack.exchange)
              drawIcon(ui, { x: b.x + 4, y: b.y + 4, w: 14, h: 14 }, "crate", {
                color: palette.blue,
              });
          },
        );
      });
      y += Math.ceil(Math.min(v.carried.length, shown) / columns) * (cell + 6);
    }
    return { used: y - r.y, at: [slot.y + size / 2] };
  }

  function gridButton(
    r: Rect,
    y: number,
    h: number,
    kept: MachineStock,
    v: MachineView,
    send: () => void,
  ) {
    const box = CARGO_CONTAINER_SPECS["ship-part-box"];
    drawButton(
      ui,
      `${id}-take`,
      "To cargo grid",
      { x: r.x, y, w: Math.min(r.w, 158), h },
      send,
      {
        icon: "crate",
        disabled: !kept.count || !!v.pending,
        description:
          v.exchange && v.crates
            ? "Load your docked ship’s grid crates, then your crates in station storage."
            : `Store it on this station’s cargo grid. Oversized parts need ${box.footprintCellsX} × ${box.footprintCellsY} m of clear floor.`,
      },
    );
  }

  function handOutput(r: Rect, v: MachineView, a: MachineActions, mode: Mode) {
    let y = r.y + drawPanelTitle(ui, r, "Output");
    const size = r.w < 200 ? 60 : 72;
    const kept: MachineStock = v.leftover ?? v.output;
    const storage = fuelStorage(v, a);
    const slot = { x: r.x, y, w: size, h: size };
    drawTransferSlot(
      ui,
      slot,
      {
        id: `${id}-output`,
        label: kept.count
          ? `Output slot, ${kept.count} ${kept.item.name}. ${storage ? "Open storage" : "Collect"}`
          : "Output slot, empty",
        stack: kept.count
          ? {
              id: `${id}-output`,
              definitionId: kept.item.id,
              quantity: kept.count,
            }
          : undefined,
        // Goods only ever leave this slot, so it has no `receive`.
        disabled: !!v.pending || !a.collect,
        draggable: kept.count > 0,
        activate: kept.count
          ? storage || (kept.item.freight && a.toGrid) || a.collect
          : undefined,
      },
      (b) => {
        drawItemArt(
          ui,
          inset(b, kept.count ? 5 : 10),
          kept.item,
          art,
          !kept.count,
        );
        drawStackBadge(ui, b, kept.count);
      },
    );
    const x = r.x + size + 10,
      w = r.w - size - 10;
    slotLabel(
      { x, y, w },
      kept.count ? kept : undefined,
      v.buffer.output,
      v,
      kept.item.freight,
    );
    y += size + 12;
    y += beltRow(r, y, v, "out", mode === "short");
    if (a.collect) {
      const h = ui.phone ? 48 : controlHeight(ui, "md");
      const part = kept.item.freight;
      if (a.toGrid && (part || (v.exchange && v.crates && a.toExchange)))
        gridButton(r, y, h, kept, v, a.toGrid);
      else
        drawButton(
          ui,
          `${id}-take`,
          storage ? "Open storage" : part ? "To freight" : "Collect",
          { x: r.x, y, w: Math.min(r.w, 150), h },
          storage ?? a.collect,
          {
            icon: storage ? "package" : part ? "crate" : "backpack",
            disabled: !kept.count || !!v.pending,
            description: part
              ? "It goes to the freight counter of the station where the ship is docked"
              : undefined,
          },
        );
      y += h + 8;
      if (v.exchange && v.crates && a.toGrid && !part && a.toExchange) {
        drawButton(
          ui,
          `${id}-bag`,
          "Collect in bag",
          { x: r.x, y, w: Math.min(r.w, 158), h },
          a.collect,
          { icon: "backpack", disabled: !kept.count || !!v.pending },
        );
        y += h + 8;
      }
      if (a.toExchange && (!part || a.toGrid)) {
        drawButton(
          ui,
          `${id}-to-exchange`,
          "To freight",
          { x: r.x, y, w: Math.min(r.w, 150), h },
          a.toExchange,
          {
            icon: "crate",
            disabled: !kept.count || !!v.pending,
            description:
              "All of it goes to the Freight exchange here and waits for you. Ships and the Ship Hall use it from there",
          },
        );
        y += h + 8;
      }
      const hint = storage ? "Use both hands or a nearby crate." : v.keeps;
      if (hint && (storage || mode !== "short"))
        for (const line of clampLines(ui, hint, storage ? r.w - 12 : r.w, 4, 12)
          .lines) {
          drawText(ui, line, r.x, y, { size: 12, color: palette.muted });
          y += 16;
        }
    }
    return { used: y - r.y, at: [slot.y + size / 2] };
  }

  /** Where goods come from or go to. A next machine with no room is only a
   * problem once this one is full too. */
  function linkText(
    link: MachineLink,
    out: boolean,
    v: MachineView,
    w: number,
  ) {
    const { name } = link.other;
    if (link.state === "broken") return "Broken line";
    if (out && link.state === "held" && v.state === "full")
      return w < 200 ? name : `${name} is full`;
    if (!out && link.state === "empty" && v.state === "starved")
      return "None arriving";
    return w < 200 ? name : `${out ? "to" : "from"} ${name}`;
  }
  function free(v: MachineView, direction: "in" | "out") {
    const open = v.ports.filter((p) => p.direction === direction && !p.link);
    const parts = (["solid", "fluid"] as const).flatMap((kind) => {
      const n = open.filter((p) => p.kind === kind).length;
      const word = kind === "solid" ? "belt" : "pipe";
      return n ? [`${n} ${word}`] : [];
    });
    if (!parts.length) return "";
    const noun = direction === "in" ? "input" : "output";
    const many = open.length > 1 ? "s" : "";
    return `${v.linked ? "Free: " : ""}${parts.join(", ")} ${noun}${many}`;
  }
  type Wired = {
    used: number;
    /** Where each line meets its row, for the belts and pipes. */
    lines: {
      y: number;
      kind: "belt" | "pipe";
      state: FlowLineState;
      port?: string;
    }[];
  };
  function portRow(
    r: Rect,
    stock: MachineStock,
    detail: string,
    bad: boolean,
    /** Low stock is normal while a batch runs, so it is not flagged then. */
    calm: boolean,
    /** Two lines: a phone on its side names the source only when it is at fault. */
    short: boolean,
  ) {
    drawSurface(ui, r, { tone: bad ? "warning" : undefined, cut: 7 });
    const narrow = r.w < 200;
    const size = short ? 28 : narrow ? 34 : 40;
    const box = { x: r.x + 7, y: r.y + (r.h - size) / 2, w: size, h: size };
    drawItemArt(ui, box, stock.item, art);
    const x = box.x + size + 8,
      right = r.x + r.w - 10;
    const count = drawHave(
      ui,
      right,
      r.y + (short ? 23 : narrow ? 27 : 9),
      stock.count,
      stock.batch,
      { size: 14, calm, left: narrow ? x : undefined },
    );
    drawText(ui, stock.item.name, x, r.y + (short ? 5 : 8), {
      name: true,
      size: 15,
      least: 13,
      width: right - x - (narrow ? 0 : count + 8),
    });
    if (short && bad)
      drawText(ui, detail, x + count + 6, r.y + 23, {
        size: 13,
        color: colors.warning,
        width: right - x - count - 6,
      });
    if (short) return;
    drawText(ui, detail, x, r.y + (narrow ? 46 : 29), {
      size: 13,
      least: 12,
      color: bad ? colors.warning : palette.muted,
      width: right - x,
    });
  }
  function wiredInput(
    r: Rect,
    v: MachineView,
    mode: Mode,
    room: number,
  ): Wired {
    let y = r.y + drawPanelTitle(ui, r, "Input");
    const lines: Wired["lines"] = [];
    if (many(v)) {
      const top = y;
      if (mode !== "tall")
        y += manyParts({ ...r, y, h: r.y + room - y - 24 }, v);
      const wired = v.ports.filter((p) => p.direction === "in" && p.link);
      wired.forEach((p, i) => {
        const { state } = p.link!;
        lines.push({
          y: top + ((i + 0.5) * (Math.max(y, top + 60) - top)) / wired.length,
          port: p.name,
          kind: p.kind === "fluid" ? "pipe" : "belt",
          state: state === "held" ? "idle" : LINK_LINE[state],
        });
      });
      if (mode === "tall") {
        const names = [...new Set(wired.map((p) => p.link!.other.name))];
        for (const name of names) {
          drawText(ui, `from ${nameText(name)}`, r.x, y, {
            size: 13,
            width: r.w,
          });
          y += 20;
        }
      }
    }
    const short = mode === "short";
    const h = short ? 44 : r.w < 200 ? 68 : 54;
    for (const stock of many(v) ? [] : v.inputs) {
      const link = linkFor(v, "in", stock.item.id);
      const word = lineWord(stock.item);
      const lacking = v.state === "starved" && stock.count < stock.batch;
      const bad =
        (v.linked && !link) ||
        link?.state === "broken" ||
        (lacking && link?.state !== "moving");
      portRow(
        { x: r.x, y, w: r.w, h },
        stock,
        link
          ? linkText(link, false, v, r.w)
          : v.linked
            ? `No ${word} connected`
            : `By ${word}`,
        bad,
        v.state !== "starved",
        short,
      );
      if (link || !v.linked)
        lines.push({
          y: y + h / 2,
          port: link?.port,
          kind: word === "pipe" ? "pipe" : "belt",
          // A full input is the normal rest between two batches, not a jam.
          state: !link
            ? v.state === "working"
              ? "moving"
              : "idle"
            : link.state === "held"
              ? "idle"
              : LINK_LINE[link.state],
        });
      y += h + (short ? 5 : 8);
    }
    const open = free(v, "in");
    if (open) {
      drawText(ui, open, r.x + 2, y + 2, {
        size: 13,
        color: palette.muted,
        width: r.w,
      });
      y += 22;
    }
    return { used: y - r.y, lines };
  }
  function wiredOutput(
    r: Rect,
    v: MachineView,
    a: MachineActions,
    mode: Mode,
  ): Wired {
    let y = r.y + drawPanelTitle(ui, r, "Output");
    const lines: Wired["lines"] = [];
    const kept = v.leftover ?? v.output;
    const head = { x: r.x, y, w: r.w, h: 62 };
    const full = v.state === "full";
    drawSurface(ui, head, { tone: full ? "warning" : undefined, cut: 7 });
    drawItemArt(ui, { x: r.x + 7, y: y + 8, w: 40, h: 40 }, kept.item, art);
    const x = r.x + 55,
      right = r.x + r.w - 10;
    drawText(ui, kept.item.name, x, y + 8, {
      name: true,
      size: 15,
      least: 13,
      width: right - x,
    });
    drawText(
      ui,
      // With a second good in the same tank the bar is the tank, the number this good.
      v.beside.length
        ? `${number(v.output.count)} stored`
        : `${number(v.buffer.output)} of ${number(v.buffer.capacity)} stored`,
      x,
      y + 28,
      {
        size: 13,
        color: full ? colors.warning : palette.muted,
        width: right - x,
      },
    );
    ui.bar(
      { x, y: y + 48, w: right - x, h: 5 },
      v.buffer.output / v.buffer.capacity,
      full ? colors.warning : palette.blue,
    );
    // Belts cannot carry ship parts, even when they supplied the ingredients.
    if (kept.item.freight && a.toGrid) {
      const h = ui.phone ? 48 : controlHeight(ui, "md");
      gridButton(r, y + head.h + 8, h, kept, v, a.toGrid);
      return { used: y - r.y + head.h + 8 + h, lines };
    }
    const word = lineWord(kept.item);
    const kind = word === "pipe" ? ("pipe" as const) : ("belt" as const);
    const links = v.ports.flatMap((p) =>
      p.direction === "out" && p.link ? [p.link] : [],
    );
    lines.push({
      y: y + 31,
      kind,
      state: links.some((l) => l.state === "moving")
        ? "moving"
        : links.length
          ? links[0].state === "held" && !full
            ? "idle"
            : LINK_LINE[links[0].state]
          : v.linked
            ? "held"
            : v.state === "working"
              ? "moving"
              : "idle",
    });
    if (v.linked && !links.length) lines.pop();
    y += head.h + 8;
    for (const { item, count } of v.beside) {
      drawText(ui, `Also ${number(count)} ${item.name}`, r.x + 2, y, {
        size: 13,
        color: palette.muted,
        width: r.w,
      });
      y += 22;
    }
    const shown =
      mode === "short" && links.length > 3 ? links.slice(0, 2) : links;
    for (const link of shown) {
      const bad = link.state === "broken" || (full && link.state === "held");
      const line = { x: r.x, y, w: r.w, h: 34 };
      drawSurface(ui, line, {
        kind: "inset",
        tone: bad ? "warning" : undefined,
        cut: 6,
      });
      drawIcon(
        ui,
        { x: r.x + 9, y: y + 9, w: 16, h: 16 },
        bad ? "warning" : "arrow-right",
        { color: bad ? colors.warning : palette.blue },
      );
      drawText(ui, linkText(link, true, v, r.w), r.x + 33, y + 9, {
        size: 14,
        least: 12,
        width: r.w - 42,
        color: bad ? colors.warning : palette.text,
      });
      y += 40;
    }
    if (shown.length < links.length) {
      drawText(ui, `and ${links.length - shown.length} more`, r.x + 33, y, {
        size: 14,
        color: palette.muted,
        width: r.w - 42,
      });
      y += 22;
    }
    if (v.linked && !links.length) {
      const line = { x: r.x, y, w: r.w, h: 34 };
      drawSurface(ui, line, { kind: "dashed", cut: 6 });
      drawText(ui, `No ${word} connected`, r.x + 12, y + 9, {
        size: 14,
        color: palette.muted,
        width: r.w - 24,
      });
      y += 40;
    }
    const open = free(v, "out");
    if (open) {
      drawText(ui, open, r.x + 2, y + 2, {
        size: 13,
        color: palette.muted,
        width: r.w,
      });
      y += 22;
    }
    return { used: y - r.y, lines };
  }

  /** Input on the left, the machine in the middle, output on the right. A narrow
   * column puts the machine above the pair. Returns the height used. */
  function flow(
    r: Rect,
    v: MachineView,
    a: MachineActions,
    mode: Mode,
    minimum: number,
  ) {
    // A small machine keeps its slots while somebody can use them. Its belts
    // show as lines; without hands they are all there is.
    const byHand = {
      in: v.size === "sm" && (handFed(v, "in") || !!a.load),
      out: v.size === "sm" && (handFed(v, "out") || !!a.collect),
    };
    const lineOf = (direction: "in" | "out") => {
      const link = v.ports.find((p) => p.direction === direction && p.link);
      return link
        ? { kind: "belt" as const, state: LINK_LINE[link.link!.state] }
        : {
            kind: "hand" as const,
            state: (v.state === "working" ? "moving" : "idle") as FlowLineState,
          };
    };
    const tall = mode === "tall";
    const stage = tall ? 118 : 0;
    const col = tall
      ? (r.w - GAP) / 2
      : Math.max(150, Math.min(mode === "wide" ? 262 : 196, r.w * 0.32));
    const top = r.y + (stage ? stage + 10 : 0);
    const a1 = { x: r.x, y: top, w: col, h: 0 };
    const b1 = { x: r.x + r.w - col, y: top, w: col, h: 0 };
    // The panels report where their lines start, so they are drawn first.
    const input = v.inputs.length
      ? byHand.in
        ? handInput(a1, v, a, mode, minimum)
        : wiredInput(a1, v, mode, minimum)
      : undefined;
    const output = byHand.out
      ? handOutput(b1, v, a, mode)
      : wiredOutput(b1, v, a, mode);
    let used = Math.max(input?.used ?? 0, output.used);
    // Beside the output a phone has no room for so many names and numbers.
    if (tall && many(v))
      used += manyParts({ x: r.x, y: top + used + 6, w: r.w, h: 200 }, v) + 6;
    const h = tall ? stage + 10 + used : Math.max(used, minimum);
    const mid = tall
      ? { x: r.x, y: r.y, w: r.w, h: stage }
      : { x: a1.x + col, y: r.y, w: r.w - col * 2, h: Math.min(h, 300) };
    const caption = mode === "wide" ? 26 : tall ? 0 : 20;
    const picture = place(
      { ...mid, h: mid.h - caption },
      Math.min(
        mid.w - (tall ? 130 : mode === "wide" ? 72 : 44),
        (mid.h - caption) * 1.3,
      ),
      mid.h - caption,
    );
    const working = v.state === "working";
    const side = (
      from: { x: number; y: number },
      to: { x: number; y: number },
      kind: "belt" | "pipe" | "hand",
      state: FlowLineState,
    ) =>
      drawFlowLine(ui, {
        from,
        to,
        kind,
        state,
        width: mode === "wide" ? 18 : 14,
      });
    // Machine pictures are square; the frame around one can be wider or taller.
    const shape = place(
      picture,
      Math.min(picture.w, picture.h),
      Math.min(picture.w, picture.h),
    );
    const cy = shape.y + shape.h * 0.56;
    // More lanes make a longer machine, which rises from front left to back right.
    const rise =
      shape.h *
      { sm: 0, md: 0.03, lg: 0.12, xl: 0.18 }[v.size] *
      (tall ? 0 : 1);
    // Lines run in under the picture, so a long machine still meets them.
    const edge = shape.x - picture.x + shape.w * 0.3;
    if (tall) {
      // Beside the picture there is room for one line each way.
      const kindOf = (x: typeof input) =>
        x && "lines" in x && x.lines[0] ? x.lines[0].kind : "belt";
      const stateOf = (x: typeof input): FlowLineState =>
        x && "lines" in x
          ? ((x.lines.find((l) => l.state === "moving") ?? x.lines[0])?.state ??
            "idle")
          : working
            ? "moving"
            : "idle";
      if (input)
        side(
          { x: r.x + 14, y: cy },
          { x: picture.x + edge, y: cy },
          byHand.in ? lineOf("in").kind : kindOf(input),
          byHand.in ? lineOf("in").state : stateOf(input),
        );
      side(
        { x: picture.x + picture.w - edge, y: cy },
        { x: r.x + r.w - 14, y: cy },
        byHand.out ? lineOf("out").kind : kindOf(output as typeof input),
        byHand.out ? lineOf("out").state : stateOf(output as typeof input),
      );
    } else {
      const ends = (n: number, i: number) =>
        (i - (n - 1) / 2) * Math.min(26, (shape.h * 0.4) / Math.max(1, n));
      // Mixed goods share a belt, so their lines meet at the same port.
      const doors =
        input && "lines" in input
          ? [...new Set(input.lines.map((l, i) => l.port ?? `${i}`))]
          : [];
      if (input && "lines" in input)
        input.lines.forEach((l, i) =>
          side(
            { x: a1.x + col + 5, y: l.y },
            {
              x: picture.x + edge,
              y:
                cy + rise + ends(doors.length, doors.indexOf(l.port ?? `${i}`)),
            },
            l.kind,
            l.state,
          ),
        );
      else if (input)
        side(
          { x: a1.x + col + 5, y: input.at[0] },
          { x: picture.x + edge, y: cy },
          lineOf("in").kind,
          lineOf("in").state,
        );
      if ("lines" in output)
        output.lines.forEach((l, i) =>
          side(
            {
              x: picture.x + picture.w - edge,
              y: cy - rise + ends(output.lines.length, i),
            },
            { x: b1.x - 5, y: l.y },
            l.kind,
            l.state,
          ),
        );
      else
        side(
          { x: picture.x + picture.w - edge, y: cy },
          { x: b1.x - 5, y: output.at[0] },
          lineOf("out").kind,
          lineOf("out").state,
        );
    }
    drawMachineArt(ui, picture, v, art);
    if (caption)
      drawText(ui, v.process, mid.x + mid.w / 2, mid.y + mid.h - caption + 4, {
        size: 14,
        color: palette.muted,
        align: "center",
        width: mid.w - 20,
      });
    return h;
  }

  const supplyHeight = (v: MachineView) =>
    43 + v.services.length * SERVICE_ROW + (v.fuelSource ? 22 : 0);
  function drawFuelSource(r: Rect, v: MachineView, y: number) {
    if (v.fuelSource)
      drawText(ui, v.fuelSource, r.x, y, {
        width: r.w,
        size: 14,
        least: 11,
        color: palette.muted,
      });
  }
  function supplies(r: Rect, v: MachineView, minimum = 0) {
    const h = Math.max(minimum, supplyHeight(v));
    drawSurface(ui, { ...r, h }, { kind: "inset" });
    const box = inset(r, 14, 12);
    let y = box.y + drawPanelTitle(ui, box, "Supplies");
    for (const s of v.services) {
      drawServiceRow(ui, { ...box, y, h: SERVICE_ROW }, s);
      y += SERVICE_ROW;
    }
    drawFuelSource(box, v, y);
    return h;
  }
  function production(r: Rect, v: MachineView, minimum = 0) {
    const h = Math.max(minimum, v.history ? 136 : 70);
    drawSurface(ui, { ...r, h }, { kind: "inset" });
    const box = inset(r, 14, 12);
    let y = box.y + drawPanelTitle(ui, box, "Production");
    const facts = [["At full speed", rateText(v.output.batch, v.seconds)]];
    if (v.history?.length) {
      const made = madeLastMinute(v);
      facts.push([
        "Last minute",
        made === undefined ? "Not recorded" : `${made}`,
      ]);
    }
    for (const [label, value] of facts) {
      const used = drawText(ui, value, box.x + box.w, y, {
        size: 15,
        align: "right",
      });
      drawText(ui, label, box.x, y, {
        size: 14,
        color: palette.muted,
        width: box.w - used - 8,
      });
      y += 21;
    }
    if (v.history?.length) {
      const plot = { x: box.x, y: y + 4, w: box.w, h: r.y + h - 12 - y - 4 };
      // Newest at the right edge; the start of a record stays empty.
      const data = Array.from({ length: 60 }, (_, i) =>
        v.history!.length >= 60 - i
          ? v.history![v.history!.length - 60 + i].made
          : null,
      );
      drawSparkline(ui, plot, data as number[], {
        bars: true,
        color: colors.success,
        domain: [0, v.output.batch],
      });
      ui.ctx.fillStyle = palette.line;
      ui.ctx.fillRect(plot.x, plot.y + plot.h, plot.w, 1);
    }
    return h;
  }

  /** Supplies and production in one small panel, for a phone on its side, where
   * two full panels would be below the edge of the screen. */
  function digest(r: Rect, v: MachineView) {
    const h = v.fuelSource ? 118 : 96;
    drawSurface(ui, { ...r, h }, { kind: "inset" });
    const box = inset({ ...r, h }, 12, 10);
    drawFuelSource(box, v, box.y + 81);
    row(
      { ...box, h: 34 },
      v.services.map(() => ({ grow: 1 })),
      10,
    ).forEach((cell, i) => drawServiceCell(ui, cell, v.services[i]));
    ui.ctx.fillStyle = palette.line;
    ui.ctx.fillRect(box.x, box.y + 39, box.w, 1);
    const made = v.history?.length ? madeLastMinute(v) : undefined;
    const facts: [string, string][] = [
      ["At full speed", rateText(v.output.batch, v.seconds)],
    ];
    if (v.history?.length)
      facts.push([
        "Last minute",
        made === undefined ? "Not recorded" : `${made}`,
      ]);
    facts.forEach(([label, value], i) => {
      const y = box.y + 44 + i * 18;
      const used = drawText(ui, value, box.x + box.w, y, {
        size: 14,
        align: "right",
      });
      drawText(ui, label, box.x, y, {
        size: 14,
        color: palette.muted,
        width: box.w - used - 8,
      });
    });
    return h;
  }

  /** These two actions use the selected count or the whole runs available
   * now. A queued customer can choose a count while the machine is busy. */
  function gridButtons(r: Rect, v: MachineView, a: MachineActions) {
    const grid = a.grid;
    if (!grid || (!v.order?.active && v.order?.endless)) return 0;
    const h = ui.phone ? 48 : controlHeight(ui, "md");
    const busy = !!v.pending;
    const separate = !!v.order?.active && !!a.setBatches;
    const narrow = separate && r.w < 478;
    const w = separate && !narrow ? 156 : 0;
    const left = w ? w + 8 : 0;
    if (separate)
      drawStepper(
        ui,
        id + "-queue-count",
        { x: r.x, y: r.y, w: w || r.w, h },
        grid.batches,
        1,
        grid.limit,
        a.setBatches!,
        {
          disabled: busy,
          label: "grid batches",
          input: {
            value: typed ?? String(grid.batches),
            change: (text) => {
              typed = text.replace(/\D/g, "");
              const n = Number(typed);
              if (n >= 1 && n <= grid.limit) a.setBatches!(n);
              ui.invalidate();
            },
            maxLength: String(grid.limit).length,
          },
        },
      );
    const y = r.y + (narrow ? h + 8 : 0);
    const [few, all] = row(
      { x: r.x + left, y, w: r.w - left, h },
      [{ grow: 1 }, { grow: 1 }],
      6,
    );
    const count = number(grid.batches);
    drawButton(
      ui,
      id + "-from-grid",
      (few.w >= 140 ? "From grid × " : "Grid × ") + count,
      few,
      () => grid.start(false),
      {
        disabled: busy || grid.batches > grid.limit,
        reason:
          grid.batches > grid.limit
            ? "At most " + number(grid.limit) + " runs"
            : undefined,
        description:
          "Take one run at a time from your grid crates and put the results back.",
      },
    );
    drawButton(
      ui,
      id + "-grid-all",
      "All from grid",
      all,
      () => grid.start(true),
      {
        disabled: busy,
        description:
          "Make as many as your grid crates allow, up to " +
          number(grid.limit) +
          " runs.",
      },
    );
    return y - r.y + h;
  }
  function dock(
    r: Rect,
    v: MachineView,
    a: MachineActions,
    /** The way out of a stop, when the strip has no room for its button. */
    way?: StripAction,
  ) {
    const h = ui.phone ? 48 : controlHeight(ui, "lg");
    const o = v.order;
    const busy = !!v.pending || v.state === "locked" || v.state === "damaged";
    let x = r.x,
      right = r.x + r.w;
    const end = (
      key: string,
      label: string,
      icon: KitIcon,
      run: () => void,
      opts: Parameters<typeof drawButton>[5] = {},
      minimum = 0,
    ) => {
      const w = Math.max(minimum, buttonWidth(ui, label, { icon, size: "lg" }));
      right -= w;
      drawButton(ui, `${id}-${key}`, label, { x: right, y: r.y, w, h }, run, {
        icon,
        ...opts,
      });
      right -= 8;
    };
    if (a.setOn && v.on !== undefined) {
      const label = v.on ? "Turn off" : "Turn on";
      const w = buttonWidth(ui, "Turn off", { icon: "power", size: "lg" });
      drawButton(
        ui,
        `${id}-power`,
        label,
        { x, y: r.y, w, h },
        () => a.setOn!(!v.on),
        {
          icon: "power",
          disabled: busy,
          variant: v.on ? "secondary" : "primary",
        },
      );
      x += w + 10;
    }
    if (way) {
      const w = buttonWidth(ui, way.label, { icon: way.icon, size: "lg" });
      drawButton(
        ui,
        `${id}-${way.id}`,
        way.label,
        { x, y: r.y, w, h },
        way.run,
        { icon: way.icon, disabled: way.disabled, variant: "primary" },
      );
      x += w + 10;
    }
    if (o?.active) {
      if (a.pause)
        end(
          "pause",
          o.paused ? "Resume" : "Pause",
          o.paused ? "play" : "pause",
          () => a.pause!(!o.paused),
          { disabled: busy, variant: "primary" },
          112,
        );
      if (a.cancel)
        end("cancel", "Cancel", "close", a.cancel, {
          disabled: o.grid ? !!v.pending : busy,
          description: o.grid
            ? "The current run finishes here. Unused goods stay in your crates."
            : undefined,
          reason: o.grid
            ? undefined
            : "Returns the materials of the current batch.",
        });
      if (a.stop)
        end("stop", "Stop", "close", a.stop, {
          disabled: !!v.pending || v.state === "locked",
          description: "Finishes the batch in the machine first",
        });
    } else if (o && a.start) {
      const limit = o.limit ?? o.batches;
      const last = !!a.stop && v.remainingMs !== undefined;
      const none = limit < 1 && !o.endless;
      const blocked = busy || none || last;
      const start = {
        icon: "play",
        disabled:
          blocked || (!o.endless && !(o.batches >= 1 && o.batches <= limit)),
        variant: "primary",
        reason: last ? LAST_BATCH : none ? v.stop?.title : undefined,
      } as const;
      const { y } = r;
      if (r.h > h) {
        // A narrow window: how much above, Start across the whole width below.
        drawButton(
          ui,
          `${id}-start`,
          "Start",
          { x, y: r.y + r.h - h, w: right - x, h },
          a.start,
          start,
        );
      } else end("start", "Start", "play", a.start, start, 112);
      if (a.setBatches && !o.endless) {
        const w = Math.min(ui.phone ? 174 : 154, right - x);
        // Hundreds of batches are typed; a few are stepped.
        const typing = limit > 20;
        drawStepper(
          ui,
          `${id}-batches`,
          { x: right - w, y, w, h },
          o.batches,
          1,
          Math.max(1, limit),
          (n) => {
            typed = undefined;
            a.setBatches!(n);
          },
          {
            label: "batches",
            disabled: blocked,
            input: typing
              ? {
                  value: typed ?? String(o.batches),
                  change: (text) => {
                    typed = text.replace(/\D/g, "");
                    const n = Number(typed);
                    if (n >= 1 && n <= limit) a.setBatches!(n);
                    ui.invalidate();
                  },
                  maxLength: String(limit).length,
                }
              : undefined,
          },
        );
        right -= w + 10;
        const label = "Batches";
        if (right - x > textWidth(ui, label, 15) + (a.setEndless ? 160 : 4)) {
          drawText(ui, label, right, y + (h - 16) / 2, {
            size: 15,
            color: palette.muted,
            align: "right",
          });
          right -= textWidth(ui, label, 15) + 14;
        }
      }
      if (a.setEndless) {
        const label = "Until stopped";
        const w = Math.min(
          right - x,
          buttonWidth(ui, label, { icon: "repeat", size: "lg" }),
        );
        drawToggleButton(
          ui,
          `${id}-endless`,
          label,
          !!o.endless,
          { x: right - w, y, w, h },
          a.setEndless,
          {
            icon: "repeat",
            disabled: blocked && !none,
            description: "Goes on for as long as goods arrive",
          },
        );
      }
    }
  }

  function ingredients(r: Rect, v: MachineView, p: Product) {
    let y = r.y;
    for (const [part, n] of Object.entries(p.recipe?.inputs ?? {})) {
      const item = v.itemOf(part);
      drawItemArt(ui, { x: r.x, y, w: 34, h: 34 }, item, art);
      const wired = !handFed(v, "in") && v.linked;
      const known = handFed(v, "in") ? !!v.carried : wired;
      const come = wired && arrives(v, part);
      let used = 0;
      if (come) {
        const text = `${n}, on a ${lineWord(item)}`;
        used =
          drawText(ui, text, r.x + r.w - 20, y + 9, {
            size: 14,
            align: "right",
          }) + 20;
        drawIcon(ui, { x: r.x + r.w - 15, y: y + 10, w: 15, h: 15 }, "check", {
          color: colors.success,
        });
      } else if (known)
        used = drawHave(ui, r.x + r.w, y + 9, atHand(v, part), n);
      else
        used = drawText(ui, `${n}`, r.x + r.w, y + 9, {
          size: 15,
          align: "right",
        });
      drawText(ui, item.name, r.x + 42, y + 9, {
        name: true,
        size: 15,
        width: r.w - 50 - used,
      });
      y += 40;
    }
    return y - r.y;
  }
  function picker(r: Rect, v: MachineView, a: MachineActions) {
    const split = r.w >= 620;
    const left = split ? Math.min(360, r.w * 0.46) : r.w;
    const h = ui.phone ? 48 : controlHeight(ui, "md");
    const ready = buttonWidth(ui, "Ready", { icon: "check" });
    drawSearchField(
      ui,
      `${id}-search`,
      "Search recipes",
      query,
      { x: r.x, y: r.y, w: left - ready - 8, h },
      (value) => {
        query = value;
        ui.invalidate();
      },
    );
    drawToggleButton(
      ui,
      `${id}-ready`,
      "Ready",
      readyOnly,
      { x: r.x + left - ready, y: r.y, w: ready, h },
      (value) => {
        readyOnly = value;
        ui.invalidate();
      },
      { icon: "check", description: "Only recipes with everything at hand" },
    );
    const all = `${v.facility}|${v.recipes.length}`;
    if (sorted?.of !== all) {
      const kind = new Map(v.recipes.map((p) => [p.id, productGroup(p)]));
      const counts = new Map<string, number>();
      for (const name of kind.values())
        counts.set(name, (counts.get(name) ?? 0) + 1);
      sorted = { of: all, kind, counts };
      if (!counts.has(group)) group = "";
    }
    // A short list is read at a glance.
    const grouped =
      v.recipes.length > GROUPED_FROM && sorted.counts.size > 1 ? sorted : null;
    if (grouped)
      groups.draw(
        { x: r.x, y: r.y + h + 8, w: left, h },
        {
          label: "Kind",
          value: group,
          options: [
            { value: "", label: "Everything", count: v.recipes.length },
            ...PRODUCT_GROUPS.flatMap((name) => {
              const count = grouped.counts.get(name);
              return count ? [{ value: name, label: name, count }] : [];
            }),
          ],
          change: (value) => {
            group = value;
            ui.invalidate();
          },
        },
      );
    // Search covers ingredients, so "iron" also finds steel.
    const key = [query, group, readyOnly, all].join("|");
    if (readyOnly || listed?.key !== key) {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const items = v.recipes.filter((p) => {
        const text = [
          p.name,
          ...Object.keys(p.recipe?.inputs ?? {}).map((x) => v.itemOf(x).name),
        ]
          .join(" ")
          .toLowerCase();
        return (
          (!grouped || !group || grouped.kind.get(p.id) === group) &&
          words.every((word) => text.includes(word)) &&
          (!readyOnly || recipeReady(v, p))
        );
      });
      if (
        listed?.key !== key ||
        items.length !== listed.items.length ||
        items.some((p, i) => p !== listed!.items[i])
      )
        listed = { key, items };
    }
    const items = listed!.items;
    const shown =
      items.find((p) => orderChoice(p) === looking) ??
      items.find((p) => orderChoice(p) === orderChoice(v.product)) ??
      items[0];
    const choose = (p: Product) => {
      if (orderChoice(p) !== orderChoice(v.product)) {
        const choose = () => a.choose?.(orderChoice(p));
        if (p.recipe?.id.startsWith("workshop/accept/"))
          ui.openDialog({
            id: "better-stock",
            title: "Use better stock?",
            message:
              "For one batch: " +
              Object.entries(p.recipe.inputs)
                .map(([id, n]) => n + " × " + v.itemOf(id).name)
                .join(", ") +
              ". No extra output.",
            acceptLabel: "Use better stock",
            onAccept: choose,
          });
        else choose();
      }
      pick(false);
    };
    const top = (h + 8) * (grouped ? 2 : 1);
    const list = { x: r.x, y: r.y + top, w: left, h: r.h - top };
    recipes.draw(list, {
      items,
      keyOf: orderChoice,
      labelOf: (p) =>
        `${productName(p, v.makerLevel)}${recipeReady(v, p) ? ", ready" : ""}`,
      rowHeight: 56,
      gap: ui.phone ? 8 : 4,
      activateOnClick: true,
      onActivate: (p) => {
        if (split) {
          looking = orderChoice(p);
          ui.invalidate();
        } else choose(p);
      },
      status: items.length
        ? undefined
        : {
            kind: "empty",
            title: readyOnly ? "Nothing is ready to make" : "No recipe found",
            detail: readyOnly
              ? "Turn off Ready to see every recipe."
              : "Try another name or ingredient.",
          },
      render: (p, box, state) => {
        const on = split && p === shown;
        drawItemSurface(ui, box, { ...state, selected: on }, { card: true });
        drawItemArt(
          ui,
          { x: box.x + 7, y: box.y + 8, w: 40, h: 40 },
          v.itemOf(p.id),
          art,
        );
        const ok = recipeReady(v, p);
        const x = box.x + 55,
          right = box.x + box.w - 10;
        drawIcon(
          ui,
          { x: right - 16, y: box.y + 10, w: 16, h: 16 },
          orderChoice(p) === orderChoice(v.product)
            ? "play"
            : ok
              ? "check"
              : "warning",
          {
            color:
              orderChoice(p) === orderChoice(v.product)
                ? palette.blue
                : ok
                  ? colors.success
                  : colors.warning,
          },
        );
        drawText(ui, productName(p, v.makerLevel), x, box.y + 8, {
          name: true,
          size: 16,
          width: right - x - 24,
        });
        drawText(
          ui,
          Object.entries(p.recipe?.inputs ?? {})
            .map(([part, n]) => `${n} ${inSentence(v.itemOf(part).name)}`)
            .join(", ") ||
            (p.source ?? ""),
          x,
          box.y + 31,
          { size: 13, color: palette.muted, width: right - x },
        );
      },
    });
    if (!split || !shown) return;
    const pane = { x: r.x + left + GAP, y: r.y, w: r.w - left - GAP, h: r.h };
    drawSurface(ui, pane, { kind: "inset" });
    const box = inset(pane, 16, 14);
    const bh = ui.phone ? 48 : controlHeight(ui, "lg");
    const limit = connectionLimit(v, shown);
    recipeInfo.draw({ ...box, h: box.h - bh - 10 }, (view) => {
      const { x, w } = view;
      let y = view.y;
      drawItemTile(ui, { x, y, w: 64, h: 64 }, v.itemOf(shown.id), art);
      drawText(ui, productName(shown, v.makerLevel), x + 76, y + 8, {
        name: true,
        size: 20,
        width: w - 76,
      });
      drawText(
        ui,
        shown.recipe
          ? `Makes ${[
              shown.recipe.output,
              ...besideProduct(shown.recipe, v.size).map(
                ([id, n]) => `${n} ${v.itemOf(id).name}`,
              ),
            ].join(" and ")} in ${lengthText(batchSeconds(shown.recipe))}`
          : "From a deposit",
        x + 76,
        y + 35,
        { size: 14, color: palette.muted, width: w - 76 },
      );
      y += 80;
      y += drawPanelTitle(ui, { x, y, w, h: 0 }, "Ingredients");
      y += ingredients({ x, y: y + 2, w, h: 0 }, v, shown) + 2;
      if (limit) {
        const { lines } = clampLines(ui, limit, w - 26, 3, 14);
        drawIcon(ui, { x, y: y + 5, w: 17, h: 17 }, "warning", {
          color: colors.warning,
        });
        lines.forEach((line, i) =>
          drawText(ui, line, x + 26, y + 5 + i * 19, {
            size: 14,
            face: "body",
            color: colors.warning,
          }),
        );
        y += 12 + lines.length * 19;
      }
      return { h: y - view.y };
    });
    const current = orderChoice(shown) === orderChoice(v.product);
    drawButton(
      ui,
      `${id}-make`,
      current ? "Current recipe" : "Make this",
      { x: box.x, y: box.y + box.h - bh, w: box.w, h: bh },
      () => choose(shown),
      {
        variant: "primary",
        icon: current ? undefined : "check",
        disabled: current,
      },
    );
  }

  /** The stack under the pointer, raised so a finger does not cover it. */
  function drawDragged(v: MachineView) {
    const stack = heldStack(ui);
    // Another window on this canvas draws its own.
    const mine =
      stack &&
      (stack.id === `${id}-input` ||
        stack.id === `${id}-output` ||
        v.carried?.some((s) => s.id === stack.id));
    if (!mine) return;
    const { x, y } = ui.pointerPosition();
    const box = {
      x: x - 24,
      y: y - (ui.pointerType === "touch" ? 62 : 30),
      w: 48,
      h: 48,
    };
    drawItemArt(ui, box, v.itemOf(stack.definitionId), art);
    drawStackBadge(ui, box, stack.quantity);
  }

  return {
    get picking() {
      return picking;
    },
    openRecipes: () => pick(true),
    /** Leave the recipe list first; the window closes on the next Escape. */
    back() {
      if (!picking) {
        if (ui.phone && phonePage !== "Run") {
          phonePage = "Run";
          ui.invalidate();
          return true;
        }
        return false;
      }
      pick(false);
      return true;
    },
    /** `lanes`: of a machine that has more than one, with `v` as the one shown. */
    draw(
      rect: Rect,
      v: MachineView,
      a: MachineActions = {},
      lanes?: MachineLanes,
    ) {
      if (of !== v.id) typed = undefined;
      of = v.id;
      const mode: Mode =
        rect.w < 540
          ? "tall"
          : rect.w >= 680 && rect.h >= 420
            ? "wide"
            : "short";
      if (ui.phone) {
        if (picking && a.choose) {
          picker(rect, v, a);
          return;
        }
        const controls = !!(
          (a.setOn && v.on !== undefined) ||
          (v.order &&
            (v.order.active ? a.pause || a.cancel || a.stop : a.start))
        );
        const run = phonePage === "Run";
        const {
          page,
          dock: bar,
          tall,
        } = ui.phone.workshopLayout(
          rect,
          run && controls,
          !!(
            rect.w < 540 &&
            a.start &&
            !v.order?.active &&
            (a.setEndless || a.setBatches)
          ),
        );
        ui.phone.pageLinks(
          ui,
          id + "-page",
          rect,
          ["Run", "Materials", "Status"],
          phonePage,
          (key) => {
            phonePage = key;
            main.scrollTo({ y: 0 });
          },
        );
        if (run && controls) dock(bar, v, a);
        main.draw(page, (view) => {
          const r = { x: view.x, y: view.y, w: view.w - 4, h: 0 };
          let used = 0;
          if (lanes && lanes.views.length > 1)
            used += drawLanes(ui, id, r, lanes, true, art) + 10;
          if (run) {
            used +=
              header({ ...r, y: r.y + used }, v, a, tall ? "tall" : "short") +
              10;
            used +=
              drawStateStrip(
                ui,
                id,
                { ...r, y: r.y + used },
                v.refused
                  ? {
                      icon: "close",
                      tone: "danger",
                      title: "Order refused",
                      text: v.refused,
                      action: a.dismissRefusal && {
                        id: "dismiss",
                        label: "OK",
                        variant: "secondary",
                        run: a.dismissRefusal,
                      },
                    }
                  : strip(v, a),
              ) + 10;
            const add = gridButtons({ ...r, y: r.y + used }, v, a);
            if (add) used += add + 10;
            used += digest({ ...r, y: r.y + used }, v);
          } else if (phonePage === "Materials")
            used += flow(
              { ...r, y: r.y + used },
              v,
              a,
              tall ? "tall" : "short",
              0,
            );
          else {
            used += supplies({ ...r, y: r.y + used }, v) + 10;
            used += production({ ...r, y: r.y + used }, v);
          }
          return { h: used };
        });
        drawDragged(v);
        return;
      }
      const gap = mode === "wide" ? GAP : 9;
      let y = rect.y + header({ ...rect }, v, a, mode) + gap;
      if (picking && a.choose) {
        picker({ x: rect.x, y, w: rect.w, h: rect.y + rect.h - y }, v, a);
        return;
      }
      if (lanes && lanes.views.length > 1)
        y +=
          drawLanes(
            ui,
            id,
            { x: rect.x, y, w: rect.w },
            lanes,
            mode === "short",
            art,
          ) + gap;
      const beside =
        rect.w >= 848 && !v.order?.active && !a.setOn && !strip(v, a).action;
      if (!beside) {
        const add = gridButtons({ ...rect, w: Math.min(rect.w, 510), y }, v, a);
        if (add) y += add + gap;
      }
      const controls = !!(
        (a.setOn && v.on !== undefined) ||
        (v.order && (v.order.active ? a.pause || a.cancel || a.stop : a.start))
      );
      const rows =
        mode === "tall" && a.setEndless && a.start && !v.order?.active ? 2 : 1;
      const dockH = controls
        ? controlHeight(ui, "lg") * rows + 8 * (rows - 1)
        : 0;
      const bottom = rect.y + rect.h - (dockH ? dockH + gap : 0);
      const says = strip(v, a);
      const lower = mode === "short" && controls && !v.refused;
      if (beside) gridButtons({ ...rect, y: bottom + gap + 3, w: 300 }, v, a);
      if (controls)
        dock(
          { x: rect.x, y: bottom + gap, w: rect.w, h: dockH },
          v,
          a,
          lower ? says.action : undefined,
        );
      // A refusal takes the strip until it is read, so nothing below it moves.
      const notices = (r: Rect) =>
        drawStateStrip(
          ui,
          id,
          r,
          v.refused
            ? {
                icon: "close",
                tone: "danger",
                title: "The server refused that",
                text: v.refused,
                action: a.dismissRefusal && {
                  id: "dismiss",
                  label: "OK",
                  variant: "secondary",
                  run: a.dismissRefusal,
                },
              }
            : lower
              ? { ...says, action: undefined }
              : says,
        );
      const room = { x: rect.x, y, w: rect.w, h: Math.max(0, bottom - y) };
      if (mode === "wide") {
        const used = notices(room);
        const area = { ...room, y: y + used + gap, h: room.h - used - gap };
        const cards = Math.max(v.history ? 136 : 70, supplyHeight(v));
        main.draw(area, (view) => {
          const h = flow(
            { x: view.x, y: view.y, w: view.w, h: 0 },
            v,
            a,
            mode,
            area.h - cards - gap,
          );
          const [one, two] = row(
            { x: view.x, y: view.y + h + gap, w: view.w, h: cards },
            [{ grow: 1 }, { grow: 1 }],
            gap,
          );
          supplies(one, v, cards);
          production(two, v, cards);
          return { h: h + gap + cards };
        });
      } else if (mode === "short") {
        const w = Math.max(220, Math.min(280, rect.w * 0.33));
        main.draw({ ...room, w: rect.w - w - GAP }, (view) => ({
          h: flow(
            { x: view.x, y: view.y, w: view.w, h: 0 },
            v,
            a,
            mode,
            room.h - 2,
          ),
        }));
        side.draw({ ...room, x: rect.x + rect.w - w, w }, (view) => {
          const r = { x: view.x, y: view.y, w: view.w, h: 0 };
          const used = notices(r) + 9;
          return { h: used + digest({ ...r, y: r.y + used }, v) };
        });
      } else
        main.draw(room, (view) => {
          const r = { x: view.x, y: view.y, w: view.w, h: 0 };
          let used = notices(r) + 10;
          used += flow({ ...r, y: r.y + used }, v, a, mode, 0) + 12;
          used += supplies({ ...r, y: r.y + used }, v) + 10;
          used += production({ ...r, y: r.y + used }, v);
          return { h: used };
        });
      drawDragged(v);
    },
  };
}
export type MachineWindow = ReturnType<typeof createMachineWindow>;
