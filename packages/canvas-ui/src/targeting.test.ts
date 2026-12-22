import { expect, it, vi } from "vitest";
import {
  drawEnvelope,
  drawPayload,
  overlayRevision,
  type FireOverlay,
  type FireControl,
} from "./fire-control";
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
  expect(labels).toContain("Nearest · 110 m");
  expect(labels).not.toContain("Locked");
});
it("only an acknowledged tracked contact gets hard brackets", () => {
  const pending = sample({ variant: "breaker", target: "b", ready: false });
  const locked = sample({ variant: "breaker", target: "b", ready: true });
  expect(pending.labels).toContain("Acquiring");
  expect(locked.labels).toContain("Locked");
  expect(locked.labels).toContain("Tracked · 90 m");
  expect(locked.ctx.stroke.mock.calls.length).toBeGreaterThan(
    pending.ctx.stroke.mock.calls.length,
  );
  expect(
    sample({ variant: "seeker", target: "gone", ready: true }).labels,
  ).not.toContain("Locked");
});
it("manual aim remains independent from locks and invalid projections are ignored", () => {
  const { ui, ctx, labels } = sample({ variant: "standard" });
  expect(labels).toContain("100 m · 100% damage");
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

it("draws one cone per selected mount with a single cursor readout", () => {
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
    outer: [{ x: 0.4, y: 0.1 }],
    inner: [{ x: 0.4, y: 0.2 }],
  };
  const one = { ...overlay, ...cone, distance: 100 };
  const three = { ...one, others: [cone, { ...cone, inside: false }] };
  const single = sample(undefined, one),
    many = sample(undefined, three);
  const cones = (s: typeof single) => s.ctx.fill.mock.calls.length;
  expect(cones(many) - cones(single)).toBe(2);
  expect(many.labels).toEqual(single.labels);
  const turned = {
    ...three,
    others: [cone, { ...cone, inside: true }],
  };
  expect(overlayRevision(turned, 640, 480)).not.toBe(
    overlayRevision(three, 640, 480),
  );
});
