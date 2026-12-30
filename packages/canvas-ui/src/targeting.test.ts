import { expect, it, vi } from "vitest";
import {
  aimReading,
  drawEnvelope,
  drawFireLines,
  drawPayload,
  payloadHeight,
  fireLineRevision,
  lockTarget,
  placeReadout,
  overlayRevision,
  type FireOverlay,
  type FireControl,
} from "./fire-control";
import { LINE_STRIDE, LineStrips } from "./line-pen";
import { drawReticle } from "./targeting";
import { serviceTestUi } from "./kit/test-ui";

const overlay: FireOverlay = {
  origin: { x: 0.5, y: 0.5 },
  pointer: { x: 0.7, y: 0.3 },
  arc: 1,
  range: 180,
  effective: 120,
  distance: 100,
  damage: 1,
  inside: true,
  edges: [],
  inner: [],
  outer: [],
  contacts: [
    { x: 0.65, y: 0.34, id: "a", name: "Nearest", distance: 110 },
    { x: 0.42, y: 0.6, id: "b", name: "Tracked", distance: 90 },
  ],
};
function sample(missile?: FireControl["missile"], frame = overlay) {
  const ctx = new Proxy(
    {
      save: vi.fn(),
      restore: vi.fn(),
      arc: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      measureText: (text: string) => ({ width: text.length * 7 }),
    },
    {
      get: (obj, key) =>
        Reflect.get(obj, key) ??
        (/^create.*Gradient$/.test(String(key))
          ? () => ({ addColorStop() {} })
          : vi.fn()),
    },
  );
  const text = vi.fn();
  const ui = Object.assign(
    serviceTestUi({ text }, { width: 640, height: 480 }),
    { ctx },
  );
  drawEnvelope(ui, frame, missile);
  expect(ui.hits).toHaveLength(0);
  expect(ui.panels).toHaveLength(0);
  expect(ctx.restore.mock.calls.length).toBe(ctx.save.mock.calls.length);
  return { ctx, ui, labels: text.mock.calls.map(([label]) => label) };
}
it("a nearest contact stays a lock prompt, never a confirmed lock", () => {
  const { labels } = sample({ variant: "seeker", ready: true });
  expect(labels).toContain("L · Lock");
  expect(labels).toContain("NEAREST · 110 m");
  expect(labels).not.toContain("Locked");
});
it("only an acknowledged tracked contact gets hard brackets", () => {
  const pending = sample({ variant: "breaker", target: "b", ready: false });
  const locked = sample({ variant: "breaker", target: "b", ready: true });
  expect(pending.labels).toContain("Acquiring");
  expect(locked.labels).toContain("Locked");
  expect(locked.labels).toContain("TRACKED · 90 m");
  expect(locked.ctx.stroke.mock.calls.length).toBeGreaterThan(
    pending.ctx.stroke.mock.calls.length,
  );
  expect(
    sample({ variant: "seeker", target: "gone", ready: true }).labels,
  ).not.toContain("Locked");
});
it("manual aim remains independent from locks and invalid projections are ignored", () => {
  const { ui, ctx, labels } = sample({ variant: "standard" });
  // Nothing is written over what one aims at.
  expect(labels).toEqual([]);
  expect(ctx.arc).toHaveBeenCalledOnce();
  ctx.stroke.mockClear();
  drawReticle(ui, NaN, 5, 10, "locked");
  expect(ctx.stroke).not.toHaveBeenCalled();
});

it("short missile captions retain their accessible names and actions", () => {
  const button = vi.fn(),
    payload = vi.fn();
  const ui = serviceTestUi({ button });
  drawPayload(
    ui,
    { x: 0, y: 0, w: 204, h: 78 },
    { variant: "seeker" },
    { payload },
  );
  const missiles = button.mock.calls.slice(3);
  expect(missiles.map(([, text]) => text)).toEqual([
    "Std",
    "Seek",
    "Brk",
    "None",
  ]);
  expect(missiles.map((args) => args[4].a11y.label)).toEqual([
    "Standard",
    "Seeker",
    "Breaker",
    "No target",
  ]);
  missiles[2][3]();
  expect(payload).toHaveBeenCalledWith("breaker");
});

it("missile, warhead and lock are one row for the pointer and two for thumbs", () => {
  expect(payloadHeight(460, true)).toBeLessThan(40);
  expect(payloadHeight(460)).toBe(80);
  expect(payloadHeight(300, true)).toBe(80);
  const row = (missile: NonNullable<FireControl["missile"]>) => {
    const actions = { payload: vi.fn(), warhead: vi.fn(), lock: vi.fn() },
      ui = serviceTestUi({});
    drawPayload(ui, { x: 0, y: 0, w: 460, h: 38 }, missile, actions, overlay);
    const hit = (id: string) => ui.hits.find((h) => h.id === id)!;
    return { ...{ actions, ui, hit }, lock: hit("missile-lock") };
  };
  const { ui, hit, actions, lock } = row({ variant: "seeker" });
  expect(ui.hits).toHaveLength(7);
  for (const [i, { rect }] of ui.hits.entries()) {
    expect(Math.min(rect.w, rect.h)).toBeGreaterThanOrEqual(32);
    const before = ui.hits[i - 1]?.rect;
    if (before) expect(rect.x).toBeGreaterThanOrEqual(before.x + before.w);
    expect(rect.x + rect.w).toBeLessThanOrEqual(460);
  }
  expect(hit("missile-seeker").label).toContain("active");
  expect(hit("warhead-he").label).toContain("active");
  hit("missile-breaker").action?.();
  hit("warhead-emp").action?.();
  lock.action?.();
  expect(actions.payload).toHaveBeenCalledWith("breaker");
  expect(actions.warhead).toHaveBeenCalledWith("emp");
  expect(actions.lock).toHaveBeenCalledWith("a");
  const held = row({ variant: "seeker", target: "a", name: "Nearest" });
  expect(held.lock.label).toContain("charging");
  held.lock.action?.();
  expect(held.actions.lock).toHaveBeenCalledWith("");
  expect(row({ variant: "standard" }).lock.disabled).toBe(true);
});

it("draws one cone per selected mount and a turn paints no canvas anew", () => {
  const cone = {
    origin: { x: 0.4, y: 0.5 },
    range: 180,
    effective: 120,
    distance: 90,
    inside: true,
    edges: [
      { x: 0.3, y: 0.2 },
      { x: 0.5, y: 0.2 },
    ],
    outer: [
      { x: 0.3, y: 0.2 },
      { x: 0.4, y: 0.1 },
      { x: 0.5, y: 0.2 },
    ],
    inner: [
      { x: 0.33, y: 0.3 },
      { x: 0.4, y: 0.2 },
      { x: 0.47, y: 0.3 },
    ],
  };
  const one = { ...overlay, ...cone, distance: 100 };
  const three = { ...one, others: [cone, { ...cone, inside: false }] };
  const drawn = (frame: FireOverlay) => {
    const pen = { fill: vi.fn(), stroke: vi.fn() };
    drawFireLines(pen, frame, undefined, 640, 480);
    return pen.fill.mock.calls.length;
  };
  expect(drawn(three) - drawn(one)).toBe(8);
  expect(sample(undefined, three).labels).toEqual(
    sample(undefined, one).labels,
  );
  const turned = {
    ...three,
    others: [cone, { ...cone, inside: true }],
  };
  const lines = (f: FireOverlay) => fireLineRevision(f, undefined, 640, 480);
  expect(lines(turned)).not.toBe(lines(three));
  // A turn moves the lines alone: no canvas has to be painted for it.
  const swung = {
    ...three,
    origin: { x: 0.45, y: 0.5 },
    edges: [cone.edges[0]!, { x: 0.6, y: 0.2 }],
  };
  expect(lines(swung)).not.toBe(lines(three));
  expect(overlayRevision(swung, 640, 480)).toBe(
    overlayRevision(three, 640, 480),
  );
});

it("lines bend without a gap or a darker corner, and a gap starts a new one", () => {
  const strips = new LineStrips();
  const style = { color: "#ff8000", alpha: 0.5 };
  strips.stroke(
    [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      undefined,
      { x: 50, y: 0 },
      { x: 60, y: 0 },
    ],
    style,
  );
  // Three pieces of two triangles; nothing joins the two lines.
  expect(strips.count).toBe(18);
  const corner = (i: number) => [
    ...strips.data.subarray(i * LINE_STRIDE, (i + 1) * LINE_STRIDE),
  ];
  // The first piece ends on the same slanted edge on which the second starts.
  expect(corner(5).slice(0, 4)).toEqual(corner(6).slice(0, 4));
  expect(corner(5).slice(2, 4).map(Math.abs)).toEqual([1, 1]);
  expect(corner(0).slice(7)).toEqual([1, Math.fround(128 / 255), 0, 0.5]);
});

it("keeps a box at the pointer off the target, its labels and the bearing marks", () => {
  const size = { w: 160, h: 48 };
  const hits = (r: { x: number; y: number }, t: typeof target) =>
    r.x < t.x + t.w &&
    t.x < r.x + size.w &&
    r.y < t.y + t.h &&
    t.y < r.y + size.h;
  const target = { x: 370, y: 150, w: 120, h: 110 };
  // Aimed straight at the target, and with a mark in the usual place.
  for (const taken of [
    [target],
    [target, { x: 496, y: 140, w: 68, h: 46 }],
    [target, { x: 200, y: 140, w: 68, h: 46 }],
  ]) {
    const box = placeReadout({ x: 430, y: 200 }, size, taken, 844, 390)!;
    for (const t of taken) expect(hits(box, t)).toBe(false);
  }
  // A landscape phone: the ship panel covers both usual places.
  const panels = [
    { x: 11, y: 11, w: 432, h: 106 },
    { x: 15, y: 152, w: 246, h: 130 },
    { x: 272, y: 207, w: 392, h: 78 },
    { x: 596, y: 113, w: 80, h: 44 },
    { x: 466, y: 76, w: 114, h: 112 },
  ];
  const phone = placeReadout({ x: 506, y: 144 }, size, panels, 844, 390)!;
  for (const p of panels) expect(hits(phone, p)).toBe(false);
  // The free strip above the target is nearer than the one below the panel.
  expect(phone.y + size.h).toBeLessThan(76);
  // Nothing in the way: up and right, and flipped at the edge.
  expect(placeReadout({ x: 100, y: 200 }, size, [], 844, 390)!.x).toBe(118);
  const edge = placeReadout({ x: 830, y: 10 }, size, [], 844, 390)!;
  expect(edge.x + size.w).toBeLessThan(830);
  expect(edge.y).toBeGreaterThan(10);
  // No room anywhere: rather nothing than text under a panel.
  const all = { x: 20, y: 20, w: 804, h: 350 };
  expect(placeReadout({ x: 430, y: 200 }, size, [all], 844, 390)).toBe(
    undefined,
  );
});
it("the weapon bar says why a shot is less than full, in steps", () => {
  const says = (frame: Partial<FireOverlay>) =>
    aimReading({ ...overlay, ...frame }, undefined);
  expect(says({})).toBeUndefined();
  expect(says({ damage: 0.62 })).toBe("60% damage");
  expect(says({ damage: 0.01 })).toBe("10% damage");
  expect(says({ distance: 200 })).toBe("Out of range");
  expect(says({ bearing: { count: 1, of: 3 } })).toBe("1 of 3 can fire");
  expect(says({ bearing: { count: 3, of: 3 } })).toBeUndefined();
  // The bar itself says that they do not bear.
  expect(says({ inside: false })).toBeUndefined();
});

it("a ship that no launcher can reach is named as such, and its lock stays off", () => {
  const far = {
    ...overlay,
    contacts: [{ ...overlay.contacts[0], refusal: "Out of arc" }],
  };
  const { ui, labels } = sample({ variant: "seeker" }, far);
  expect(labels).toContain("Out of arc");
  expect(labels).not.toContain("L · Lock");
  expect(lockTarget(far, ui.width, ui.height)).toBeUndefined();
  expect(lockTarget(overlay, ui.width, ui.height)).toBe("a");
});
it("a held lock aims the missiles, so the pointer has no say", () => {
  const far = { ...overlay, distance: 200 };
  const lock = { variant: "seeker", target: "b", ready: true } as const;
  expect(aimReading(far, { ...lock, alone: true })).toBeUndefined();
  // Guns in the same group still follow the pointer.
  expect(aimReading(far, lock)).toBe("Out of range");
});
it("a stationary pointer updates when the aimed part loses health", () => {
  const frame = (percent: number) => ({
    ...overlay,
    part: { name: "Autocannon", percent },
  });
  expect(sample(undefined, frame(65)).labels).toContain("AUTOCANNON · 65%");
  expect(overlayRevision(frame(65), 640, 480)).not.toBe(
    overlayRevision(frame(55), 640, 480),
  );
});

it("interpolates each corner's opacity on GPU range fans", () => {
  const pen = new LineStrips();
  pen.fill(
    [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 1, y: 0 },
    ],
    { color: "#4080ff", alpha: 0.5 },
    [0, 0.5, 1],
  );
  expect([1, 2, 3].map((n) => pen.data[n * LINE_STRIDE - 1])).toEqual([
    0, 0.25, 0.5,
  ]);
});
it.each([
  "railgun",
  "laser-cannon",
  "autocannon",
  "plasma-turret",
  "missile-pod",
  "torpedo-launcher",
  "flak-cannon",
  "point-defense",
  "side-cannon",
])(
  "renders a bounded %s cue without connecting across projection gaps",
  (kind) => {
    const pen = new LineStrips();
    const rim = Array.from({ length: 15 }, (_, i) =>
      i === 3 ? undefined : { x: i / 16, y: 0.2 + (i * i) / 2000 },
    );
    const frame = {
      ...overlay,
      component: kind + ".md",
      charge: kind === "railgun" ? 0.5 : 0,
      arc: 80,
      aimFraction: 0.5,
      inner: rim,
      outer: rim,
    };
    drawFireLines(pen, frame, undefined, 800, 600);
    expect(pen.count).toBeGreaterThan(0);
    const data = pen.data.slice(0, pen.count * LINE_STRIDE);
    expect(data.every(Number.isFinite)).toBe(true);
    for (let i = LINE_STRIDE - 1; i < data.length; i += LINE_STRIDE)
      expect(data[i] >= 0 && data[i] <= 1).toBe(true);
    const count = pen.count;
    pen.clear();
    drawFireLines(
      pen,
      frame,
      { variant: "seeker", target: "locked", alone: true, ready: true },
      800,
      600,
    );
    expect(pen.count).toBeLessThan(count);
  },
);
