import { drawSegmented } from "./kit/choices/toggles";
import type { BarBadge } from "./bar";
import { drawMeterBar } from "./kit/charts/meters";
import { drawReticle, reticleTone, type Reticle } from "./targeting";
import { drawButton } from "./kit/display/button";
import { drawPlate, drawValueTag, onPicture } from "./kit/display/hud";
import type { RingTimer } from "./kit/display/ring-timer";
import {
  drawStripCell,
  drawStripRule,
  stripWidths,
  type StripCell,
} from "./kit/display/strip";
import { drawText, textWidth, nameText } from "./kit/display/text";
import type { Rect } from "./layout";
import type { LinePen } from "./line-pen";
import { palette, type CanvasUI } from "./toolkit";

export const groupModes = ["Together", "Alternate", "Round robin"] as const;
export type GroupMode = (typeof groupModes)[number];

export function drawGroupMode(
  ui: CanvasUI,
  r: Rect,
  group: number,
  value: GroupMode,
  change: (mode: GroupMode) => void,
) {
  drawSegmented(ui, "group-mode-" + group, r, {
    label: "Group " + group + " firing mode",
    value,
    change,
    options: groupModes.map((mode) => ({ value: mode, label: mode })),
  });
}

export type BatterySlot = {
  mode?: GroupMode;
  number: number;
  guns: number;
  missiles: number;
  /** Compact readout on the button (loaded rounds, tubes ready/total, capacitor %, ∞). */
  badge?: BarBadge;
  /** Funding for the next turn, separate from magazine and cooldown. */
  warning?: BarBadge;
  /** Server-derived recharge / reload span until the next weapon in the group can fire. */
  timer?: RingTimer;
  /** Full group summary for the tooltip (loaded, spares aboard, multi-weapon timers). */
  detail?: string;
};
type P = { x: number; y: number };
export type FireCone = {
  origin: P;
  range: number;
  effective: number;
  distance: number;
  inside: boolean;
  edges: P[];
  outer: (P | undefined)[];
  inner: (P | undefined)[];
};
export type FireOverlay = {
  /** What the guns would hit: a part of the ship or station `of`. */
  part?: { name: string; percent: number; of?: string };
  origin: P;
  pointer?: P;
  arc: number;
  range: number;
  effective: number;
  distance: number;
  damage: number;
  inside: boolean;
  edges: P[];
  outer: (P | undefined)[];
  inner: (P | undefined)[];
  /** Further selected mounts, each with its own pivot and limits. */
  others?: FireCone[];
  /** Mounts of the group that can fire at the cursor, and all of them. */
  bearing?: { count: number; of: number };
  contacts: (P & {
    name: string;
    distance: number;
    id: string;
    /** Why no selected launcher can lock this ship. */
    refusal?: string;
  })[];
};
export type Warhead = "he" | "emp" | "cluster";
export type Payload = "standard" | "seeker" | "breaker";
export type FireControl = {
  number: number;
  groups: BatterySlot[];
  active: { count: number; blocked?: string };
  missile?: {
    variant: Payload;
    warhead?: Warhead;
    target?: string;
    ready?: boolean;
    name?: string;
    /** No gun fires with the group, so a held lock does all the aiming. */
    alone?: boolean;
  };
};
export type FireActions = {
  selectGroup?: (id: number) => void;
  warhead?: (id: Warhead) => void;
  payload?: (variant: Payload) => void;
  lock?: (id: string) => void;
  readOverlay?: () => FireOverlay | undefined;
};
export function nearestContact(
  frame: FireOverlay | undefined,
  width: number,
  height: number,
) {
  if (!frame) return;
  const p = frame.pointer;
  let best = Infinity,
    id: string | undefined;
  for (const t of frame.contacts) {
    const d = p
      ? Math.hypot((t.x - p.x) * width, (t.y - p.y) * height)
      : t.distance;
    if (d < best) {
      best = d;
      id = t.id;
    }
  }
  return id;
}

/** The ship that the lock key takes: the highlighted one, if it can be locked. */
export function lockTarget(
  frame: FireOverlay | undefined,
  width: number,
  height: number,
) {
  const id = nearestContact(frame, width, height);
  return frame?.contacts.find((t) => t.id === id)?.refusal ? undefined : id;
}

const coneTone = (f: FireCone) =>
  !f.inside || f.distance > f.range
    ? palette.red
    : f.distance > f.effective
      ? palette.gold
      : palette.blue;

const aimedBy = (
  overlay: FireOverlay,
  missile: FireControl["missile"],
): FireOverlay =>
  // A held lock aims the missiles, so the pointer has no say.
  missile?.target && missile.alone
    ? { ...overlay, inside: true, distance: 0, pointer: undefined }
    : overlay;

/** What the weapon bar adds to "In arc", in steps, because the bar is drawn anew for each. */
export function aimReading(
  overlay: FireOverlay | undefined,
  missile: FireControl["missile"],
): string | undefined {
  const f = overlay && aimedBy(overlay, missile);
  if (!f?.pointer || f.distance <= 1 || !f.inside) return;
  if (f.distance > f.range) return "Out of range";
  // Some guns of the group bear and some do not: say how many can fire.
  const { count = 0, of = 0 } = f.bearing ?? {};
  if (count && count < of) return `${count} of ${of} can fire`;
  const percent = Math.max(10, Math.round(10 * f.damage) * 10);
  return percent === 100 ? undefined : `${percent}% damage`;
}

/** Changes when the lines of `drawFireLines` move or get another colour. */
export function fireLineRevision(
  overlay: FireOverlay | undefined,
  missile: FireControl["missile"],
  w: number,
  h: number,
) {
  if (!overlay) return "";
  const f = aimedBy(overlay, missile);
  const key = (p?: P) =>
    p ? Math.round(p.x * w) + "," + Math.round(p.y * h) : "-";
  return [f, ...(f.others ?? [])]
    .flatMap((o) => [
      key(o.origin),
      ...o.edges.map(key),
      key(o.inner[0]),
      key(o.inner[Math.floor(o.inner.length / 3)]),
      key(o.inner[Math.floor((o.inner.length * 2) / 3)]),
      o.range,
      coneTone(o),
    ])
    .concat(f.distance > 1 ? key(f.pointer) : "")
    .join("/");
}

/** The cones and ranges of the selected mounts and the line to the pointer. */
export function drawFireLines(
  pen: LinePen,
  overlay: FireOverlay,
  missile: FireControl["missile"],
  w: number,
  h: number,
) {
  const f = aimedBy(overlay, missile);
  const at = (p: P) => ({ x: p.x * w, y: p.y * h });
  const all = (points: readonly (P | undefined)[]) =>
    points.map((p) => p && at(p));
  function cone(f: FireCone, strength: number) {
    const color = coneTone(f),
      origin = at(f.origin),
      outer = all(f.outer);
    if (f.edges.length) {
      pen.fill([origin, ...outer.filter((p) => p !== undefined)], {
        color,
        alpha: 0.06 * strength,
      });
      for (const edge of f.edges)
        pen.stroke([origin, at(edge)], { color, alpha: 0.72 * strength });
    }
    pen.stroke(outer, { color: palette.gold, alpha: 0.7 * strength });
    pen.stroke(all(f.inner), {
      color: palette.blue,
      alpha: 0.64 * strength,
      dashed: true,
    });
  }
  for (const other of f.others ?? []) cone(other, 0.62);
  cone(f, 1);
  if (f.pointer && f.distance > 1)
    pen.stroke([at(f.origin), at(f.pointer)], {
      color: coneTone(f),
      alpha: 0.56,
      dashed: true,
    });
}

/** Changes when the marks of `drawEnvelope` do. */
export function overlayRevision(
  f: FireOverlay | undefined,
  w: number,
  h: number,
) {
  if (!f) return "";
  const key = (p?: P) =>
    p ? Math.round(p.x * w) + "," + Math.round(p.y * h) : "-";
  return [
    f.distance > 1 ? key(f.pointer) : "-",
    f.part?.name,
    f.part?.percent,
    coneTone(f),
    ...f.contacts.map(
      (t) => t.id + key(t) + Math.round(t.distance) + (t.refusal ?? ""),
    ),
  ].join("/");
}

const meets = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** A free place for a small box beside the pointer, clear of what is already there: up
 * and to the right, else up and to the left, else at the nearest free place.
 * Nothing when the view has no room for it. */
export function placeReadout(
  pointer: P,
  size: { w: number; h: number },
  taken: readonly Rect[],
  width: number,
  height: number,
): Rect | undefined {
  const near = 18,
    gap = 6;
  const { w, h } = size;
  // Hundreds of places are tried in a frame: numbers, not a box for each.
  const free = (x: number, y: number) => {
    if (x < 8 || y < 8 || x + w > width - 8 || y + h > height - 8) return false;
    for (const t of taken)
      if (x < t.x + t.w && t.x < x + w && y < t.y + t.h && t.y < y + h)
        return false;
    return true;
  };
  const above = pointer.y - h - gap;
  const right = { x: pointer.x + near, y: above, w, h },
    left = { ...right, x: pointer.x - near - w };
  if (free(right.x, above)) return right;
  if (free(left.x, above)) return left;
  const xs = [right.x, left.x],
    ys = [above, pointer.y - h / 2, pointer.y + near];
  for (const t of taken) {
    xs.push(t.x + t.w + gap, t.x - gap - w);
    ys.push(t.y + t.h + gap, t.y - gap - h);
  }
  let least = Infinity,
    bestX = 0,
    bestY = 0;
  const search = () => {
    for (const x of xs)
      for (const y of ys) {
        const far = Math.hypot(x + w / 2 - pointer.x, y + h / 2 - pointer.y);
        if (far < least && free(x, y)) {
          bestX = x;
          bestY = y;
          least = far;
        }
      }
  };
  search();
  if (least === Infinity) {
    // Along the edges of the view, as the last places.
    xs.push(8, width - w - 8);
    ys.push(8, height - h - 8);
    search();
  }
  return least < Infinity ? { x: bestX, y: bestY, w, h } : undefined;
}

/** Captions move out of the way of the target frames in `framed`. How the shot stands is told by the
 * colour of the reticle and by `aimReading` in the weapon bar: nothing covers what one aims at. */
export function drawEnvelope(
  ui: CanvasUI,
  overlay: FireOverlay,
  missile: FireControl["missile"],
  framed: readonly Rect[] = [],
  /** The card of the target names the part already. */
  named = false,
) {
  const c = ui.ctx,
    w = ui.width,
    h = ui.height;
  const f = aimedBy(overlay, missile);
  const tone = coneTone(f);
  const x = (p: P) => p.x * w,
    y = (p: P) => p.y * h;
  c.save();
  // The contact a missile would go for, with its caption and name.
  const seeks = !!missile && missile.variant !== "standard";
  const candidate = seeks
    ? (missile.target ?? nearestContact(f, w, h))
    : undefined;
  const hot = f.contacts.find((t) => t.id === candidate);
  // The marks round a large hull are far from its centre and leave room inside.
  const small = framed.filter((r) => r.h < 130);
  let tag: { name: string; x: number; top: number; bottom: number } | undefined;
  if (hot) {
    const at = { x: x(hot) - 34, y: y(hot) - 34, w: 68, h: 68 };
    // A target frame already tells how far the ship is.
    const name = small.some((r) => meets(at, r))
      ? nameText(hot.name)
      : nameText(hot.name) + " · " + Math.round(hot.distance) + " m";
    const half = textWidth(ui, name, 14) / 2 + 12;
    let top = y(hot) - 54,
      bottom = y(hot) + 36;
    for (const r of small)
      if (meets(at, r)) {
        top = Math.min(top, r.y - 38);
        bottom = Math.max(bottom, r.y + r.h + 26);
      }
    tag = {
      name,
      x: Math.min(w - half, Math.max(half, x(hot))),
      top: Math.max(5, top),
      bottom: Math.min(h - 22, bottom),
    };
  }
  if (f.pointer && f.distance > 1) {
    drawReticle(ui, x(f.pointer), y(f.pointer), 14, "aim", tone);
    if (f.part && !named) {
      const label = nameText(f.part.name) + " · " + f.part.percent + "%",
        width = textWidth(ui, label, 14) + 12,
        place = placeReadout(
          { x: x(f.pointer), y: y(f.pointer) },
          { w: width, h: 26 },
          small,
          w,
          h,
        ),
        cx = place
          ? place.x + width / 2
          : Math.max(width / 2, Math.min(w - width / 2, x(f.pointer))),
        top = place
          ? place.y + 2
          : y(f.pointer) > 66
            ? y(f.pointer) - 54
            : y(f.pointer) + 23,
        color = f.part.percent < 35 ? palette.gold : palette.text;
      drawValueTag(ui, label, cx, top, color);
      drawMeterBar(
        ui,
        { x: cx - width / 2, y: top + 18, w: width, h: 4 },
        f.part.percent / 100,
        color,
      );
    }
  }
  c.setLineDash([]);
  c.globalAlpha = 1;
  if (seeks) {
    for (const t of f.contacts) {
      const kind: Reticle =
        t !== hot
          ? "contact"
          : !missile.target
            ? "candidate"
            : missile.ready
              ? "locked"
              : "acquiring";
      const color = reticleTone[kind];
      drawReticle(ui, x(t), y(t), t === hot ? 30 : 17, kind);
      if (t === hot && tag) {
        const caption =
          kind === "locked"
            ? "Locked"
            : kind === "acquiring"
              ? "Acquiring"
              : (t.refusal ?? "L · Lock");
        drawValueTag(
          ui,
          caption,
          tag.x,
          tag.top,
          kind === "candidate" && t.refusal ? palette.gold : color,
        );
        drawValueTag(ui, tag.name, tag.x, tag.bottom, palette.text);
      }
    }
  }
  c.restore();
}

export function drawGroupPicker(
  ui: CanvasUI,
  r: Rect,
  group: number,
  change: (n: number) => void,
) {
  const gap = 5,
    size = (r.w - gap * 5) / 6;
  for (let i = 0; i < 6; i++)
    drawButton(
      ui,
      "assign-group-" + (i + 1),
      String(i + 1),
      { ...r, x: r.x + i * (gap + size), w: size },
      () => change(i + 1),
      {
        selected: group === i + 1,
        description: "Assign to fire group " + (i + 1),
      },
    );
}

/** One row for the pointer. Thumbs and narrow places get buttons in two. */
export const payloadHeight = (width: number, pointer = false) =>
  pointer && width >= 400 ? 38 : 80;
const warheads = [
  ["he", "HE", "High explosive · concentrated blast"],
  ["emp", "EMP", "Electromagnetic pulse · drains shields and disrupts systems"],
  ["cluster", "Cluster", "Cluster · wide fragmentation blast"],
] as const;
const payloads = [
  ["standard", "Standard", "Std", "Free, aimed by hand"],
  ["seeker", "Seeker", "Seek", "Locks in 0.8 s · long effective range"],
  ["breaker", "Breaker", "Brk", "Locks in 1.8 s · short range, 165% damage"],
] as const;
/** Missile type, warhead and lock: side by side in a strip, or in two rows of buttons. */
export function drawPayload(
  ui: CanvasUI,
  r: Rect,
  s: NonNullable<FireControl["missile"]>,
  actions: FireActions,
  frame?: FireOverlay,
  /** Straight on the picture, without a panel. */
  open = false,
): void {
  if (open)
    return onPicture(ui, r, () => drawRow(ui, r, s, actions, frame), 0.5);
  drawPlate(ui, r);
  drawRow(ui, r, s, actions, frame);
}
function drawRow(
  ui: CanvasUI,
  r: Rect,
  s: NonNullable<FireControl["missile"]>,
  actions: FireActions,
  frame?: FireOverlay,
) {
  const target = s.target ?? nearestContact(frame, ui.width, ui.height),
    refusal = s.target
      ? undefined
      : frame?.contacts.find((t) => t.id === target)?.refusal,
    dead = s.variant === "standard" || !target || !!refusal,
    lock = () => actions.lock?.(s.target ? "" : target!),
    note = s.target ? "Release " + s.name : "Lock highlighted ship",
    [label, short] = s.target
      ? s.ready
        ? ["Unlock", "Free"]
        : ["Cancel", "Stop"]
      : s.variant === "standard"
        ? ["Manual", "Man"]
        : refusal
          ? [refusal, "None"]
          : target
            ? ["Lock", "Lock"]
            : ["No target", "None"];
  if (r.h < 60) {
    const cells: StripCell[] = [
        ...payloads.map(([id, text, , note]) => ({
          ...{ id: "missile-" + id, label: text, text, note },
          quiet: ui.bare,
          state: s.variant === id ? ("on" as const) : ("off" as const),
          action: () => actions.payload?.(id),
        })),
        ...warheads.map(([id, text, note]) => ({
          ...{ id: "warhead-" + id, label: text, text, note },
          quiet: ui.bare,
          state:
            (s.warhead ?? "he") === id ? ("on" as const) : ("off" as const),
          action: () => actions.warhead?.(id),
        })),
        {
          ...{ id: "missile-lock", label, text: label, note },
          hint: dead ? undefined : { action: "lock" },
          state: dead
            ? "blocked"
            : s.ready
              ? "on"
              : s.target
                ? "charging"
                : "off",
          action: dead ? undefined : lock,
        },
      ],
      gap = 2,
      rule = 9,
      room = r.w - 16 - rule * 2,
      widths = stripWidths(ui, cells, 34, room, gap),
      spare =
        (room - gap * 6 - widths.reduce((a, b) => a + b, 0)) / cells.length;
    let x = r.x + 8;
    cells.forEach((cell, i) => {
      if (i === 3 || i === 6) {
        drawStripRule(ui, x + 3, r.y + r.h / 2 - 9, 18);
        x += rule;
      }
      const w = widths[i]! + spare;
      drawStripCell(ui, { x, y: r.y + 1, w, h: r.h - 2 }, cell);
      x += w + gap;
    });
    return;
  }
  const gap = 4,
    pad = 8,
    h = (r.h - 16) / 2,
    room = r.w - pad * 2,
    w = (room - 3 * gap) / 4,
    each = (room - 2 * gap) / 3;
  const slot = (i: number) => ({
    x: r.x + pad + (gap + w) * i,
    y: r.y + 6,
    w,
    h,
  });
  const micro = w < 72,
    fontSize = 14;
  warheads.forEach(([id, label, description], i) =>
    drawButton(
      ui,
      "warhead-" + id,
      label,
      { x: r.x + pad + i * (each + gap), y: r.y + 10 + h, w: each, h },
      () => actions.warhead?.(id),
      { selected: (s.warhead ?? "he") === id, fontSize, description },
    ),
  );
  payloads.forEach(([id, label, short, description], i) =>
    drawButton(
      ui,
      "missile-" + id,
      micro ? short : label,
      slot(i),
      () => actions.payload?.(id),
      {
        selected: s.variant === id,
        fontSize,
        a11y: { label },
        description,
      },
    ),
  );
  drawButton(ui, "missile-lock", micro ? short : label, slot(3), lock, {
    disabled: dead,
    a11y: { label },
    selected: !!s.ready,
    hint: dead || micro ? undefined : { action: "lock" },
    align: "center",
    fontSize,
    description: note,
  });
}
