import { drawReticle, reticleTone, type Reticle } from "./targeting";
import { drawButton } from "./kit/display/button";
import { drawPlate, drawValueTag } from "./kit/display/hud";
import { drawText, textWidth, nameText } from "./kit/display/text";
import type { Rect } from "./layout";
import type { LinePen } from "./line-pen";
import { palette, type CanvasUI } from "./toolkit";

export type BatterySlot = { number: number; guns: number; missiles: number };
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
    key(f.pointer),
    f.arc,
    f.range,
    f.inside,
    f.bearing?.count,
    Math.round(f.distance),
    Math.round(f.damage * 100),
    ...f.contacts.map(
      (t) => t.id + key(t) + Math.round(t.distance) + (t.refusal ?? ""),
    ),
  ].join("/");
}

const meets = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** Put the aim readout beside the pointer, clear of what is already there: up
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

/** Captions move out of the way of the target frames in `framed`. The readout
 * also keeps clear of `occupied`: the panels and marks painted over this. With
 * `readout` false only the reticle shows. */
export function drawEnvelope(
  ui: CanvasUI,
  overlay: FireOverlay,
  missile: FireControl["missile"],
  framed: readonly Rect[] = [],
  occupied: readonly Rect[] = [],
  readout = true,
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
  const taken: Rect[] = [...occupied];
  for (const r of small)
    taken.push({ x: r.x - 4, y: r.y - 20, w: r.w + 8, h: r.h + 46 });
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
    taken.push(
      { x: at.x, y: tag.top, w: at.w, h: tag.bottom - tag.top },
      { x: tag.x - half, y: tag.bottom - 2, w: half * 2, h: 24 },
    );
  }
  if (f.pointer && f.distance > 1) {
    drawReticle(ui, x(f.pointer), y(f.pointer), 14, "aim", tone);
  }
  if (readout && f.pointer && f.distance > 1) {
    const label =
      Math.round(f.distance) +
      " m · " +
      (!f.inside
        ? "Out of arc"
        : f.distance > f.range
          ? "Out of range"
          : Math.round(100 * f.damage) + "% damage");
    // Some guns of the group bear and some do not: say how many can fire.
    const some = f.bearing && f.bearing.count && f.bearing.count < f.bearing.of;
    const reach =
      (some ? f.bearing!.count + " of " + f.bearing!.of + " can fire · " : "") +
      Math.round(f.effective) +
      " m full · " +
      Math.round(f.range) +
      " m max";
    const width = Math.max(textWidth(ui, label, 15), textWidth(ui, reach, 13));
    const box = placeReadout(
      { x: x(f.pointer), y: y(f.pointer) },
      { w: width + 24, h: 48 },
      taken,
      w,
      h,
    );
    if (box) {
      drawPlate(ui, box, { accent: tone, passive: true });
      drawText(ui, label, box.x + 12, box.y + 7, { size: 15, color: tone });
      drawText(ui, reach, box.x + 12, box.y + 27, {
        size: 13,
        color: palette.muted,
      });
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

export const payloadHeight = (width: number) => (width < 518 ? 80 : 44);
const warheads = [
  ["he", "HE", "High explosive · concentrated blast"],
  ["emp", "EMP", "Electromagnetic pulse · drains shields and disrupts systems"],
  ["cluster", "Cluster", "Cluster · wide fragmentation blast"],
] as const;
const payloads = [
  ["standard", "Standard", "Std", " · free", "Standard · manual fire"],
  ["seeker", "Seeker", "Seek", " · 0.8s", "Seeker · long effective range"],
  [
    "breaker",
    "Breaker",
    "Brk",
    " · 1.8s",
    "Breaker · shorter range, 165% damage",
  ],
] as const;
/** Missile type and lock in one row, warhead in the next, or beside it. */
export function drawPayload(
  ui: CanvasUI,
  r: Rect,
  s: NonNullable<FireControl["missile"]>,
  actions: FireActions,
  frame?: FireOverlay,
) {
  drawPlate(ui, r);
  const target = s.target ?? nearestContact(frame, ui.width, ui.height);
  const refusal = s.target
    ? undefined
    : frame?.contacts.find((t) => t.id === target)?.refusal;
  const narrow = r.w < 518;
  const gap = 4,
    pad = 8,
    h = 32;
  const room = r.w - pad * 2;
  const head = narrow ? room : Math.round((room - 12) * 0.62);
  const tail = narrow ? room : room - 12 - head;
  const w = (head - 3 * gap) / 4,
    each = (tail - 2 * gap) / 3;
  const slot = (i: number) => ({
    x: r.x + pad + (gap + w) * i,
    y: r.y + 6,
    w,
    h,
  });
  const micro = w < 65,
    fontSize = 14;
  warheads.forEach(([id, label, description], i) =>
    drawButton(
      ui,
      "warhead-" + id,
      label,
      {
        x: r.x + pad + (narrow ? 0 : head + 12) + i * (each + gap),
        y: r.y + (narrow ? 42 : 6),
        w: each,
        h,
      },
      () => actions.warhead?.(id),
      { selected: (s.warhead ?? "he") === id, fontSize, description },
    ),
  );
  payloads.forEach(([id, label, short, time, description], i) =>
    drawButton(
      ui,
      "missile-" + id,
      micro ? short : w < 118 ? label : label + time,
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
  const [label, short] = s.target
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
  drawButton(
    ui,
    "missile-lock",
    micro ? short : label,
    slot(3),
    () => actions.lock?.(s.target ? "" : target!),
    {
      disabled: s.variant === "standard" || !target || !!refusal,
      a11y: { label },
      selected: !!s.ready,
      hint:
        s.variant !== "standard" && target && !refusal && !micro
          ? { action: "lock" }
          : undefined,
      align: "center",
      fontSize,
      description: s.target ? "Release " + s.name : "Lock highlighted ship",
    },
  );
}
