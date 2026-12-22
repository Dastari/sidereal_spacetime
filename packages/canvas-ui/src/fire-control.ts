import { drawReticle, reticleTone, type Reticle } from "./targeting";
import { drawButton } from "./kit/display/button";
import { drawPlate, drawValueTag } from "./kit/display/hud";
import { drawText, textWidth } from "./kit/display/text";
import type { Rect } from "./layout";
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

const coneTone = (f: FireCone) =>
  !f.inside || f.distance > f.range
    ? palette.red
    : f.distance > f.effective
      ? palette.gold
      : palette.blue;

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
    ...(f.others ?? []).flatMap((o) => [
      key(o.origin),
      ...o.edges.map(key),
      key(o.inner[0]),
      o.range,
      coneTone(o),
    ]),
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
  const tone = coneTone(f);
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
  function cone(f: FireCone, strength: number) {
    const tone = coneTone(f);
    c.setLineDash([]);
    if (f.edges.length) {
      c.globalAlpha = 0.06 * strength;
      c.fillStyle = tone;
      c.beginPath();
      c.moveTo(x(f.origin), y(f.origin));
      for (const p of f.outer) if (p) c.lineTo(x(p), y(p));
      c.closePath();
      c.fill();
      for (const edge of f.edges)
        stroke([f.origin, edge], tone, 0.72 * strength);
    }
    stroke(f.outer, palette.gold, 0.7 * strength);
    c.setLineDash([6, 5]);
    stroke(f.inner, palette.blue, 0.64 * strength);
  }
  for (const other of f.others ?? []) cone(other, 0.62);
  cone(f, 1);
  if (f.pointer && f.distance > 1) {
    stroke([f.origin, f.pointer], tone, 0.56);
    c.setLineDash([]);
    c.globalAlpha = 1;
    drawReticle(ui, x(f.pointer), y(f.pointer), 14, "aim", tone);
    const label =
      Math.round(f.distance) +
      " m · " +
      (!f.inside
        ? "Out of arc"
        : f.distance > f.range
          ? "Out of range"
          : Math.round(100 * f.damage) + "% damage");
    const reach =
      Math.round(f.effective) + " m full · " + Math.round(f.range) + " m max";
    // Give the lock brackets and their two labels room when aiming
    // directly at a contact. Flip the readout at the viewport edges.
    const lockable = missile && missile.variant !== "standard";
    const offset = lockable ? 44 : 18;
    const width = Math.max(textWidth(ui, label, 15), textWidth(ui, reach, 13));
    const box = {
      x: Math.max(
        8,
        x(f.pointer) + offset + width + 32 > w
          ? x(f.pointer) - width - 24 - offset
          : x(f.pointer) + offset,
      ),
      y: Math.max(8, Math.min(h - 56, y(f.pointer) - (lockable ? 24 : 53))),
      w: width + 24,
      h: 48,
    };
    drawPlate(ui, box, { accent: tone, passive: true });
    drawText(ui, label, box.x + 12, box.y + 7, { size: 15, color: tone });
    drawText(ui, reach, box.x + 12, box.y + 27, {
      size: 13,
      color: palette.muted,
    });
  }
  c.setLineDash([]);
  c.globalAlpha = 1;
  if (missile && missile.variant !== "standard") {
    const candidate = missile.target ?? nearestContact(f, w, h);
    for (const t of f.contacts) {
      const hot = t.id === candidate;
      const kind: Reticle = !hot
        ? "contact"
        : !missile.target
          ? "candidate"
          : missile.ready
            ? "locked"
            : "acquiring";
      const color = reticleTone[kind];
      drawReticle(ui, x(t), y(t), hot ? 30 : 17, kind);
      if (hot) {
        const caption =
          kind === "locked"
            ? "Locked"
            : kind === "acquiring"
              ? "Acquiring"
              : "L · Lock";
        const name = t.name + " · " + Math.round(t.distance) + " m";
        const half = textWidth(ui, name, 14) / 2 + 12;
        const center = Math.min(w - half, Math.max(half, x(t)));
        drawValueTag(ui, caption, center, Math.max(5, y(t) - 54), color);
        drawValueTag(
          ui,
          name,
          center,
          Math.min(h - 22, y(t) + 36),
          palette.text,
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
      disabled: s.variant === "standard" || !target,
      a11y: { label },
      selected: !!s.ready,
      hint: s.variant !== "standard" && target && !micro ? "L" : undefined,
      align: "center",
      fontSize,
      description: s.target ? "Release " + s.name : "Lock highlighted ship",
    },
  );
}
