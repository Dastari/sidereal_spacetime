import { clampWindow, flex, type Rect } from "./layout";
import { type CanvasUI, palette } from "./toolkit";
import { drawHudIcon } from "./hud-icons";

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

const signed = (v: number) => (v > 0 ? "+" : "") + v;
const level = (v: number) => (v + 100) / 200;
export function hostile(row: FactionRow) {
  return row.theirWar || row.yourWar || Math.min(row.theirs, row.yours) <= -75;
}

const metres = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const kilometres = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const distance = (m: number) =>
  m < 10000 ? metres.format(m) + " m" : kilometres.format(m / 1000) + " km";

/** Shared between the helm and gallery. Only Apply dispatches a slider edit.
 * A server change to the edited value invalidates its local draft. */
export function createDiplomacy(
  ui: CanvasUI,
  actions: FactionActions,
  onWaypointSet?: () => void,
) {
  let selected = "";
  let draft: { value: number; from: number } | undefined;
  let offset = 0,
    max = 0;
  const scroll = (delta: number) => {
    offset = Math.max(0, Math.min(max, offset + delta));
    ui.invalidate();
  };
  function reset() {
    draft = undefined;
    selected = "";
    offset = max = 0;
  }
  function draw(r: Rect, state: Factions, pending = false, error = "") {
    const { rows, sentinel } = state;
    const base = rows.find((row) => row.id === sentinel?.factionId);
    const row = rows.find((row) => row.id === selected) ?? base ?? rows[0];
    if (!row) return;
    if (row.id !== selected || draft?.from !== row.yours) draft = undefined;
    selected = row.id;
    const current = draft?.value ?? row.yours;
    const changed = current !== row.yours;
    const risk = row.hostile ?? hostile(row);
    const willFire = hostile({ ...row, yours: current });
    const stillHostile = hostile({ ...row, yourWar: false });
    const overview =
      rows.length > 1 && rows.length <= 5 && r.w >= 650 && r.h >= 370;
    const side = overview ? 204 : 0;
    const narrow = r.w - side < 417;
    const height =
      (narrow ? 326 : 297) +
      (sentinel && base ? (narrow ? 168 : 117) : 0) +
      (error ? 42 : 0);
    max = Math.max(0, height - r.h);
    offset = Math.min(max, offset);
    const x = r.x + side,
      y = r.y - offset,
      w = r.w - side - (max ? 32 : 0);
    const choose = (id: string) => {
      selected = id;
      draft = undefined;
      scroll(-offset);
    };
    if (overview) {
      ui.text(
        "Their stance  /  Your stance",
        r.x + 4,
        r.y + 5,
        14,
        palette.muted,
        side - 20,
      );
      const h = Math.min(76, (r.h - 33) / rows.length);
      rows.forEach((f, i) => {
        const box = { x: r.x, y: r.y + 33 + i * h, w: side - 20, h: 38 };
        const danger = f.hostile ?? hostile(f);
        const summary =
          [signed(f.theirs), signed(f.yours)].join("  /  ") +
          "    " +
          (f.theirWar || f.yourWar
            ? "AT WAR"
            : danger
              ? "Hostile"
              : "At peace");
        ui.button("faction-" + f.id, f.name, box, () => choose(f.id), {
          selected: f.id === row.id,
          variant: "secondary",
          description: f.name + " · " + summary,
        });
        ui.ctx.save();
        ui.ctx.textAlign = "center";
        ui.text(
          summary,
          box.x + box.w / 2,
          box.y + 46,
          14,
          danger ? palette.red : palette.muted,
          box.w,
        );
        ui.ctx.restore();
      });
    }
    ui.scrollRegion({ ...r, x, w }, () => {
      const list = { x, y, w, h: 36 };
      if (overview) {
        drawHudIcon(ui, { x, y: y + 4, w: 26, h: 26 }, "flag", {
          color: risk ? palette.red : palette.blue,
          glow: true,
        });
        ui.text(row.name, x + 37, y + 6, 23, palette.text, w - 40);
      } else if (rows.length * 130 > w) {
        ui.select(
          "faction-choice",
          "Faction",
          rows.map((r) => r.id),
          row.id,
          list,
          choose,
          { format: (id) => rows.find((r) => r.id === id)?.name ?? id },
        );
      } else {
        const buttons = flex(
          list,
          rows.map(() => 1),
          5,
        );
        rows.forEach((f, i) =>
          ui.button("faction-" + f.id, f.name, buttons[i], () => choose(f.id), {
            selected: f.id === row.id,
            variant: hostile(f) ? "danger" : "secondary",
          }),
        );
      }
      const c = ui.ctx;
      function right(label: string, top: number, color: string) {
        c.save();
        c.textAlign = "right";
        ui.text(label, x + w, top, 14, color, 103);
        c.restore();
      }
      ui.text(
        row.name + " → You",
        x,
        y + 54,
        16,
        palette.text,
        w - (row.theirWar ? 96 : 48),
      );
      right(
        (row.theirWar ? "At war · " : "") + signed(row.theirs),
        y + 55,
        row.theirWar || row.theirs <= -75 ? palette.red : palette.text,
      );
      ui.bar(
        { x: x + 10, y: y + 79, w: w - 20, h: 10 },
        level(row.theirs),
        row.theirs <= -75
          ? palette.red
          : row.theirs > 0
            ? palette.green
            : palette.muted,
      );
      ui.slider(
        "stance-" + row.id,
        "You → " + row.name + (row.yourWar ? " · At war" : ""),
        level(current),
        { x, y: y + 103, w, h: 53 },
        (value) => {
          draft = {
            value: Math.max(-100, Math.min(100, Math.round(value * 200) - 100)),
            from: row.yours,
          };
          ui.invalidate();
        },
        signed(current),
        { disabled: pending || !actions.setStanding },
      );
      c.save();
      for (const track of [y + 84, y + 138]) {
        c.fillStyle = palette.red;
        c.fillRect(x + 12 + (w - 24) * level(-75) - 1, track - 8, 2, 16);
      }
      ui.text(w < 245 ? "−100" : "−100 Hostile", x, y + 157, 13, palette.red);
      c.textAlign = "center";
      ui.text("0 Neutral", x + w / 2, y + 157, 13, palette.muted);
      c.restore();
      right(w < 245 ? "+100" : "+100 Friendly", y + 157, palette.green);
      const [apply, war] = flex({ x, y: y + 185, w, h: 37 }, [1, 1]);
      ui.button(
        "stance-apply-" + row.id,
        changed ? "Apply " + signed(current) : "Apply stance",
        apply,
        () => {
          draft = undefined;
          actions.setStanding?.(row.id, current);
        },
        {
          disabled: !changed || !actions.setStanding || pending,
          variant: changed && willFire ? "warning" : "primary",
          confirmation:
            row.yours > -75 && current <= -75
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
      ui.button(
        (row.yourWar ? "cease-" : "declare-") + row.id,
        row.yourWar ? "Ceasefire" : "AT WAR",
        war,
        () => {
          actions.setWar?.(row.id, !row.yourWar);
        },
        {
          disabled: !actions.setWar || pending,
          variant: row.yourWar ? "success" : "danger",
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
      const status =
        changed && willFire !== risk
          ? willFire
            ? "Apply to enter hostile standing"
            : "Apply to end hostility"
          : row.theirWar
            ? "They declared war and can still fire"
            : row.yourWar && stillHostile
              ? "Hostile even after a ceasefire"
              : row.yourWar
                ? "You declared war · Expect fire"
                : risk
                  ? "Hostile standing · Expect fire"
                  : "No active hostility";
      ui.text(
        status,
        x,
        y + 236,
        w < 264 ? 13 : 15,
        (changed ? willFire : risk) ? palette.red : palette.green,
        w,
      );
      ui.paragraph(
        "Either side can trigger fire by declaring war or reaching −75 or below.",
        { x, y: y + 258, w, h: 62 },
        13,
        palette.muted,
      );
      const bottom = y + (narrow ? 326 : 297);
      if (sentinel && base) {
        const hot = base.hostile ?? hostile(base);
        const color = hot ? palette.red : palette.blue;
        ui.panel({ x, y: bottom, w, h: narrow ? 162 : 112 });
        drawHudIcon(
          ui,
          { x: x + 12, y: bottom + 10, w: 22, h: 22 },
          "crosshair",
          { color, glow: true },
        );
        ui.text(
          "Sentinel · " + distance(sentinel.distanceM),
          x + 42,
          bottom + 13,
          16,
          palette.text,
          narrow ? w - 54 : w - 205,
        );
        ui.text(
          base.name + " · " + (hot ? "Will fire in range" : "Holding fire"),
          x + 13,
          bottom + 39,
          14,
          color,
          w - 25,
        );
        ui.paragraph(
          "Hits can damage hull through shields.",
          { x: x + 13, y: bottom + 61, w: w - 26, h: 38 },
          13,
          palette.gold,
        );
        const waypoint = narrow
          ? { x: x + 12, y: bottom + 116, w: w - 24, h: 36 }
          : { x: x + w - 154, y: bottom + 9, w: 142, h: 35 };
        ui.button(
          "sentinel-waypoint",
          "Set waypoint",
          waypoint,
          () => {
            actions.sentinelWaypoint?.();
            onWaypointSet?.();
          },
          {
            disabled: pending || !actions.sentinelWaypoint,
            variant: hot ? "warning" : "secondary",
          },
        );
        ui.text(
          narrow
            ? "Waypoint · 140 m, in range"
            : "Waypoint stops 140 m short, inside firing range.",
          x + 13,
          bottom + (narrow ? 94 : 84),
          13,
          palette.muted,
          w - 26,
        );
      }
      if (error)
        ui.paragraph(
          error,
          { x, y: y + height - 42, w, h: 42 },
          13,
          palette.red,
        );
    });
    if (max) {
      const rail = { x: r.x + r.w - 26, y: r.y, w: 26, h: 32 };
      ui.button("faction-up", "↑", rail, () => scroll(-125), {
        disabled: offset === 0,
      });
      ui.button(
        "faction-down",
        "↓",
        { ...rail, y: r.y + r.h - 32 },
        () => scroll(125),
        { disabled: offset >= max },
      );
    }
  }
  return { draw, scroll, reset };
}

export function createFactionWindow(ui: CanvasUI, actions: FactionActions) {
  const panel = createDiplomacy(ui, actions, close);
  let open = false,
    position: Rect | undefined;
  function close() {
    open = false;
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
      const w = ui.width >= 706 && state.rows.length > 1 ? 730 : 508,
        h =
          (ui.width < 473 ? 571 : 490) +
          (error ? 42 : 0) -
          (state.sentinel ? 0 : 115);
      const r = clampWindow(
        {
          x: position?.x ?? (ui.width - w) / 2,
          y: position?.y ?? (ui.height - h) / 2,
          w,
          h,
        },
        ui.width,
        ui.height,
      );
      ui.windowFrame(
        "diplomacy",
        "Factions",
        r,
        true,
        (dx, dy) => {
          position = clampWindow(
            { ...r, x: r.x + dx, y: r.y + dy },
            ui.width,
            ui.height,
          );
          ui.invalidate();
        },
        close,
      );
      panel.draw(
        { x: r.x + 16, y: r.y + 56, w: r.w - 32, h: r.h - 70 },
        state,
        pending,
        error,
      );
    },
  };
}
