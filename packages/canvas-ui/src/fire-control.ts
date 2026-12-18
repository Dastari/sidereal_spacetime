import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export type BatterySlot = { number: number; guns: number; missiles: number };
type P = { x: number; y: number };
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
  contacts: (P & { name: string; distance: number; id: string })[];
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

export function overlayRevision(
  f: FireOverlay | undefined,
  w: number,
  h: number,
) {
  if (!f) return "";
  const key = (p?: P) =>
    p ? Math.round(p.x * w) + "," + Math.round(p.y * h) : "-";
  return [
    key(f.origin),
    key(f.pointer),
    ...f.edges.map(key),
    key(f.inner[0]),
    key(f.inner[Math.floor(f.inner.length / 3)]),
    key(f.inner[Math.floor((f.inner.length * 2) / 3)]),
    f.arc,
    f.range,
    f.inside,
    Math.round(f.distance),
    Math.round(f.damage * 100),
    ...f.contacts.map((t) => t.id + key(t) + Math.round(t.distance)),
  ].join("/");
}

export function drawEnvelope(
  ui: CanvasUI,
  f: FireOverlay,
  missile: FireControl["missile"],
) {
  const c = ui.ctx,
    w = ui.width,
    h = ui.height;
  const tone =
    !f.inside || f.distance > f.range
      ? palette.red
      : f.distance > f.effective
        ? palette.gold
        : palette.blue;
  const x = (p: P) => p.x * w,
    y = (p: P) => p.y * h;
  c.save();
  c.lineWidth = 1.25;
  function stroke(
    points: readonly (P | undefined)[],
    color: string,
    alpha: number,
  ) {
    c.strokeStyle = color;
    c.globalAlpha = alpha;
    c.beginPath();
    let start = true;
    for (const p of points) {
      if (!p) {
        start = true;
        continue;
      }
      if (start) c.moveTo(x(p), y(p));
      else c.lineTo(x(p), y(p));
      start = false;
    }
    c.stroke();
  }
  if (f.edges.length) {
    c.globalAlpha = 0.06;
    c.fillStyle = tone;
    c.beginPath();
    c.moveTo(x(f.origin), y(f.origin));
    for (const p of f.outer) if (p) c.lineTo(x(p), y(p));
    c.closePath();
    c.fill();
    for (const edge of f.edges) stroke([f.origin, edge], tone, 0.72);
  }
  stroke(f.outer, palette.gold, 0.7);
  c.setLineDash([6, 5]);
  stroke(f.inner, palette.blue, 0.64);
  if (f.pointer && f.distance > 1) {
    stroke([f.origin, f.pointer], tone, 0.56);
    c.setLineDash([]);
    c.globalAlpha = 0.95;
    const label =
      Math.round(f.distance) +
      " m · " +
      (!f.inside
        ? "Out of arc"
        : f.distance > f.range
          ? "Out of range"
          : Math.round(100 * f.damage) + "% dmg");
    const px = Math.max(8, Math.min(w - 167, x(f.pointer) + 17)),
      py = Math.max(8, Math.min(h - 56, y(f.pointer) - 45));
    c.fillStyle = palette.well;
    c.fillRect(px, py, 157, 40);
    ui.text(label, px + 7, py + 4, 13, tone, 144);
    ui.text(
      Math.round(f.effective) + " m full · " + Math.round(f.range) + " m max",
      px + 7,
      py + 22,
      11,
      palette.muted,
      144,
    );
  }
  c.setLineDash([]);
  c.globalAlpha = 1;
  if (missile && missile.variant !== "standard") {
    const candidate = missile.target ?? nearestContact(f, w, h);
    for (const t of f.contacts) {
      const hot = t.id === candidate;
      const color = hot
        ? missile.ready
          ? palette.green
          : palette.gold
        : palette.blue;
      c.lineWidth = hot ? 2 : 1;
      c.strokeStyle = color;
      for (let i = 0; i < 4; i++) {
        c.beginPath();
        c.arc(
          x(t),
          y(t),
          hot ? 30 : 18,
          (0.09 + i / 2) * Math.PI,
          (0.41 + i / 2) * Math.PI,
        );
        c.stroke();
      }
      if (hot) {
        const name =
          (missile.target
            ? missile.ready
              ? "LOCKED"
              : "ACQUIRING"
            : "L · LOCK") +
          "   " +
          t.name +
          " · " +
          Math.round(t.distance) +
          " m";
        ui.text(
          name,
          Math.min(w - 198, Math.max(6, x(t) - 94)),
          y(t) + 34,
          13,
          color,
          193,
        );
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
    ui.button(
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

export const payloadHeight = (width: number) => (width < 518 ? 78 : 43);
export function drawPayload(
  ui: CanvasUI,
  r: Rect,
  s: NonNullable<FireControl["missile"]>,
  actions: FireActions,
  frame?: FireOverlay,
) {
  ui.panel(r, true);
  const target = s.target ?? nearestContact(frame, ui.width, ui.height);
  const narrow = r.w < 518;
  const gap = 4,
    headWidth = narrow ? r.w - 16 : Math.round((r.w - 28) * 0.62),
    w = (headWidth - 3 * gap) / 4;
  const tail = narrow ? r.w - 16 : r.w - 28 - headWidth,
    each = (tail - 2 * gap) / 3;
  for (const [i, id] of (["he", "emp", "cluster"] as const).entries()) {
    ui.button(
      "warhead-" + id,
      ["HE", "EMP", "Cluster"][i],
      {
        x: r.x + 8 + (narrow ? 0 : headWidth + 12) + i * (each + gap),
        y: r.y + (narrow ? 41 : 6),
        w: each,
        h: 31,
      },
      () => actions.warhead?.(id),
      {
        selected: (s.warhead ?? "he") === id,
        description: [
          "High explosive · concentrated blast",
          "Electromagnetic pulse · drains shields and disrupts systems",
          "Cluster · wide fragmentation blast",
        ][i],
      },
    );
  }
  const slot = (i: number) => ({
    x: r.x + 8 + (gap + w) * i,
    y: r.y + 6,
    w,
    h: 31,
  });
  const short = w < 104;
  for (const [i, id] of (
    ["standard", "seeker", "breaker"] as const
  ).entries()) {
    const label = ["Standard", "Seeker", "Breaker"][i];
    ui.button(
      "missile-" + id,
      short ? label : label + [" · free", " · 0.8 s", " · 1.8 s"][i],
      slot(i),
      () => actions.payload?.(id),
      {
        selected: s.variant === id,
        description: [
          "Standard · manual fire",
          "Seeker · long effective range",
          "Breaker · shorter range, 165% damage",
        ][i],
      },
    );
  }
  ui.button(
    "missile-lock",
    s.target
      ? s.ready
        ? "Unlock"
        : "Cancel"
      : s.variant === "standard"
        ? "Manual"
        : target
          ? "L · Lock"
          : "No target",
    slot(3),
    () => actions.lock?.(s.target ? "" : target!),
    {
      disabled: s.variant === "standard" || !target,
      selected: !!s.ready,
      description: s.target ? "Release " + s.name : "Lock highlighted ship",
    },
  );
}
