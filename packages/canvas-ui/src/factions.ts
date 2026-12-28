import { nameText } from "./kit/display/text";
import { GUN_PLATFORM_NAME } from "@sidereal/content/display-names";
import { drawBalance } from "./kit/charts/meters";
import { drawSlider, sliderHeight } from "./kit/choices/sliders";
import { drawListRow } from "./kit/data/list-row";
import { createScrollArea } from "./kit/data/scroll-area";
import {
  drawBadge,
  drawButton,
  drawCallout,
  drawIcon,
  drawSectionHeading,
  drawSeparator,
  drawText,
} from "./kit/display";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";
import { createSelect } from "./kit/choices/select";
import { createWindowManager } from "./window-manager";

export type FactionRow = {
  id: string;
  name: string;
  theirs: number;
  yours: number;
  /** Server verdict for the saved state. Drafts always evaluate the proposed change. */
  hostile?: boolean;
  theirWar: boolean;
  yourWar: boolean;
};
export type Factions = {
  rows: readonly FactionRow[];
  sentinel?: { factionId: string; distanceM: number; x: number; y: number };
};
export type FactionActions = {
  setStanding?: (factionId: string, standing: number) => void;
  setWar?: (factionId: string, atWar: boolean) => void;
  sentinelWaypoint?: () => void;
};

/** At or below this standing either side opens fire. */
const HOSTILE = -75;
const signed = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v);
export function hostile(row: FactionRow) {
  return (
    row.theirWar || row.yourWar || Math.min(row.theirs, row.yours) <= HOSTILE
  );
}
const stateOf = (row: FactionRow) =>
  row.theirWar || row.yourWar
    ? "At war"
    : (row.hostile ?? hostile(row))
      ? "Hostile"
      : "At peace";

const metres = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const kilometres = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const distance = (m: number) =>
  m < 10000 ? metres.format(m) + " m" : kilometres.format(m / 1000) + " km";

type Row = Pick<Rect, "x" | "y" | "w">;
const LIST = 214;

/** Shared between the helm and gallery. Only Apply dispatches a slider edit.
 * A server change to the edited value invalidates its local draft. */
export function createDiplomacy(
  ui: CanvasUI,
  actions: FactionActions,
  onWaypointSet?: () => void,
) {
  let selected = "";
  let draft: { value: number; from: number } | undefined;
  const page = createScrollArea(ui, "faction-page", { label: "faction" });
  const list = createScrollArea(ui, "faction-list", { label: "factions" });
  function reset() {
    draft = undefined;
    selected = "";
    page.scrollTo({ y: 0 });
    list.scrollTo({ y: 0 });
  }
  const picker = createSelect(ui, "faction-choice");
  const choose = (id: string) => {
    selected = id;
    draft = undefined;
    page.scrollTo({ y: 0 });
    ui.invalidate();
  };

  function drawChoice(r: Row, rows: readonly FactionRow[], row: FactionRow) {
    const gap = 6,
      h = ui.pointerType === "touch" ? 44 : 38;
    const each = (r.w - gap * (rows.length - 1)) / rows.length;
    if (each < 118)
      picker.draw(
        { ...r, h },
        {
          label: "Faction",
          options: rows.map((f) => ({ value: f.id, label: f.name })),
          value: row.id,
          change: choose,
        },
      );
    else
      rows.forEach((f, i) =>
        drawButton(
          ui,
          "faction-" + f.id,
          f.name,
          { x: r.x + i * (each + gap), y: r.y, w: each, h },
          () => choose(f.id),
          { selected: f.id === row.id, fontSize: 15, description: stateOf(f) },
        ),
      );
    return h + 14;
  }

  /** What the saved or edited stance means for fire. */
  function verdict(row: FactionRow, changed: boolean, willFire: boolean) {
    const risk = row.hostile ?? hostile(row);
    if (changed && willFire !== risk)
      return willFire
        ? "Apply to enter hostile standing"
        : "Apply to end hostility";
    if (row.theirWar) return "They declared war and can still fire";
    if (row.yourWar)
      return hostile({ ...row, yourWar: false })
        ? "Hostile even after a ceasefire"
        : "You declared war · Expect fire";
    return risk ? "Hostile standing · Expect fire" : "No active hostility";
  }

  function drawSentinel(
    r: Row,
    sentinel: NonNullable<Factions["sentinel"]>,
    base: FactionRow,
    pending: boolean,
  ) {
    const hot = base.hostile ?? hostile(base);
    let y =
      r.y +
      drawSectionHeading(ui, { ...r, h: 20 }, GUN_PLATFORM_NAME, {
        trailing: distance(sentinel.distanceM),
      }) +
      10;
    y +=
      drawCallout(
        ui,
        "sentinel-state",
        { ...r, y, h: 0 },
        {
          tone: hot ? "danger" : "primary",
          icon: "crosshair",
          title:
            base.name + (hot ? " · Will fire in range" : " · Holding fire"),
          detail:
            "Hits can damage hull through shields. The waypoint stops 140 m short, inside firing range.",
        },
      ) + 10;
    const w = Math.min(r.w, 220),
      h = ui.pointerType === "touch" ? 44 : 38;
    drawButton(
      ui,
      "sentinel-waypoint",
      "Set waypoint",
      { x: r.x, y, w, h },
      () => {
        actions.sentinelWaypoint?.();
        onWaypointSet?.();
      },
      {
        icon: "waypoint",
        variant: hot ? "warning" : "secondary",
        disabled: pending || !actions.sentinelWaypoint,
      },
    );
    return y + h - r.y;
  }

  function drawStance(r: Row, row: FactionRow, pending: boolean) {
    const current = draft?.value ?? row.yours;
    const changed = current !== row.yours;
    const willFire = hostile({ ...row, yours: current });
    let y = r.y;
    y +=
      drawCallout(
        ui,
        "faction-status",
        { ...r, y, h: 0 },
        {
          tone: (changed ? willFire : stateOf(row) !== "At peace")
            ? "danger"
            : "success",
          title: verdict(row, changed, willFire),
          detail:
            "Either side can trigger fire by declaring war or reaching −75 or below.",
        },
      ) + 18;
    y +=
      drawBalance(
        ui,
        { ...r, y, h: 0 },
        {
          id: "faction-theirs",
          label: row.name + " → You" + (row.theirWar ? " · At war" : ""),
          value: row.theirs,
          dangerAt: HOSTILE,
        },
      ) + 18;
    const slider = {
      label: "You → " + row.name + (row.yourWar ? " · At war" : ""),
      value: current,
      min: -100,
      max: 100,
      step: 1,
      origin: 0,
      actual: changed ? row.yours : undefined,
      tone: current <= HOSTILE ? ("danger" as const) : undefined,
      format: signed,
      marks: [
        { value: -100, label: r.w < 260 ? "−100" : "−100 Hostile" },
        { value: HOSTILE },
        { value: 0, label: "Neutral" },
        { value: 100, label: r.w < 260 ? "+100" : "+100 Friendly" },
      ],
      disabled: pending || !actions.setStanding,
      change: (value: number) => {
        draft = { value, from: row.yours };
        ui.invalidate();
      },
    };
    y +=
      drawSlider(
        ui,
        "stance-" + row.id,
        { ...r, y, h: sliderHeight(ui, slider) },
        slider,
      ) + 16;
    const w = (r.w - 8) / 2,
      h = ui.pointerType === "touch" ? 44 : 40;
    drawButton(
      ui,
      "stance-apply-" + row.id,
      changed ? "Apply " + signed(current) : "Apply stance",
      { x: r.x, y, w, h },
      () => {
        draft = undefined;
        actions.setStanding?.(row.id, current);
      },
      {
        disabled: !changed || !actions.setStanding || pending,
        pending: pending && changed,
        variant: changed && willFire ? "warning" : "primary",
        fontSize: 16,
        confirmation:
          row.yours > HOSTILE && current <= HOSTILE
            ? {
                title: "Set a hostile stance?",
                message:
                  row.name +
                  " can fire at −75 or below. Hits can damage hull through shields.",
                accept: "Apply " + signed(current),
              }
            : undefined,
      },
    );
    drawButton(
      ui,
      (row.yourWar ? "cease-" : "declare-") + row.id,
      row.yourWar ? "Ceasefire" : "Declare war",
      { x: r.x + w + 8, y, w, h },
      () => actions.setWar?.(row.id, !row.yourWar),
      {
        disabled: !actions.setWar || pending,
        variant: row.yourWar ? "success" : "danger",
        fontSize: 16,
        description: row.yourWar
          ? "End your declaration of war"
          : "Declare war on " + row.name,
        confirmation: row.yourWar
          ? undefined
          : {
              title: "Declare war on " + row.name + "?",
              message:
                "Hits can damage your hull through shields. A ceasefire may not stop their fire.",
              accept: "Declare war",
            },
      },
    );
    return y + h - r.y;
  }

  function draw(r: Rect, state: Factions, pending = false, error = "") {
    // Names stand in capitals here as everywhere else.
    const rows = state.rows.map((f) => ({ ...f, name: nameText(f.name) })),
      { sentinel } = state;
    const base = rows.find((row) => row.id === sentinel?.factionId);
    const row = rows.find((row) => row.id === selected) ?? base ?? rows[0];
    if (!row) return;
    if (row.id !== selected || draft?.from !== row.yours) draft = undefined;
    selected = row.id;
    const beside = rows.length > 1 && r.w >= 600;
    if (beside) {
      list.draw({ ...r, w: LIST }, ({ x, y, w }) => {
        rows.forEach((f, i) => {
          const state = stateOf(f);
          drawListRow(
            ui,
            "faction-" + f.id,
            { x, y: y + i * 60, w, h: 54 },
            {
              title: f.name,
              detail: state,
              meta: signed(f.theirs),
              metaDetail: "You " + signed(f.yours),
              tone: state === "At peace" ? undefined : "danger",
              card: true,
              selected: f.id === row.id,
              onPress: () => choose(f.id),
            },
          );
        });
        return rows.length * 60;
      });
      drawSeparator(
        ui,
        { x: r.x + LIST + 11, y: r.y, w: 1, h: r.h },
        { vertical: true },
      );
    }
    const side = beside ? LIST + 24 : 0;
    page.draw({ ...r, x: r.x + side, w: r.w - side }, (view) => {
      const box = { x: view.x + 2, y: view.y, w: view.w - 6 };
      if (!beside && rows.length > 1) box.y += drawChoice(box, rows, row);
      if (error)
        box.y +=
          drawCallout(
            ui,
            "faction-error",
            { ...box, h: 0 },
            { tone: "danger", title: error },
          ) + 14;
      const state = stateOf(row);
      const badge = drawBadge(ui, box.x + box.w, box.y + 2, state, {
        tone: state === "At peace" ? "success" : "danger",
        align: "right",
        solid: state === "At war",
      });
      drawIcon(ui, { x: box.x, y: box.y, w: 24, h: 24 }, "flag", {
        color: state === "At peace" ? palette.blue : palette.red,
      });
      drawText(ui, row.name, box.x + 34, box.y + 1, {
        name: true,
        size: 22,
        width: box.w - badge - 44,
      });
      box.y += 38;
      box.y += drawStance(box, row, pending);
      if (sentinel && base) {
        box.y += 24;
        box.y += drawSentinel(box, sentinel, base, pending);
      }
      return box.y + 4 - view.y;
    });
  }
  return {
    draw,
    scroll: (delta: number) => void page.scrollBy(0, delta),
    reset,
  };
}

const ID = "diplomacy";
export function createFactionWindow(ui: CanvasUI, actions: FactionActions) {
  const panel = createDiplomacy(ui, actions, close);
  const manager = createWindowManager(ui);
  let open = false;
  function close() {
    open = false;
    manager.close(ID, true);
    panel.reset();
    ui.focus = "";
    ui.keyboard = false;
    ui.invalidate();
  }
  return {
    get open() {
      return open;
    },
    show() {
      open = true;
      ui.focus = "";
      ui.invalidate();
    },
    close,
    scroll: panel.scroll,
    draw(state: Factions, pending: boolean, error: string) {
      ui.modal = true;
      ui.setWorldCursor("default");
      const w = state.rows.length > 1 && ui.width >= 760 ? 780 : 508;
      const h = Math.min(
        ui.height - 16,
        (state.sentinel ? 600 : 440) + (error ? 60 : 0),
      );
      const rect = {
        x: Math.max(8, (ui.width - w) / 2),
        y: Math.max(8, (ui.height - h) / 2),
        w,
        h,
      };
      if (!manager.isOpen(ID)) manager.open(ID, rect);
      manager.draw([
        {
          id: ID,
          title: "Factions",
          icon: (ui, r, color) => drawIcon(ui, r, "flag", { color }),
          rect,
          minimumWidth: 320,
          minimumHeight: 300,
          minimizable: false,
          onClose: () => open && close(),
          draw: ({ viewport }) => panel.draw(viewport, state, pending, error),
        },
      ]);
    },
  };
}
