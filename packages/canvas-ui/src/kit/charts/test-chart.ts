import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { kitFixture } from "../test-fixture";

/** One component in a box at 20, 20, with the text of the last frame. */
export function chartFixture(
  create: (ui: CanvasUI) => (r: Rect) => unknown,
  w = 480,
  h = 280,
) {
  const f = kitFixture(w + 40, h + 40);
  const texts: { text: string; x: number; y: number; align: string }[] = [];
  const bad: string[] = [];
  const ctx = f.ui.ctx as unknown as Record<string, unknown>;
  ctx.fillText = (text: string, x: number, y: number) => {
    texts.push({ text, x, y, align: String(ctx.textAlign ?? "left") });
    if (!Number.isFinite(x + y)) bad.push(`text ${text}`);
  };
  // The stub canvas keeps no state stack, so alignment would leak out of a
  // button and make every later position wrong.
  const kept: unknown[] = [];
  ctx.save = () => void kept.push(ctx.textAlign);
  ctx.restore = () => {
    ctx.textAlign = kept.pop() ?? "left";
  };
  // NaN geometry draws nothing in a browser, so it would go unnoticed.
  for (const name of ["fillRect", "moveTo", "lineTo", "arc", "strokeRect"])
    ctx[name] = (...a: number[]) => {
      if (
        a.slice(0, 5).some((v) => typeof v === "number" && !Number.isFinite(v))
      )
        bad.push(`${name}(${a.join(", ")})`);
    };
  const box = { x: 20, y: 20, w, h };
  const draw = create(f.ui);
  let used: unknown;
  f.ui.modal = true;
  f.ui.draw = () => {
    texts.length = 0;
    used = draw(box);
  };
  f.paint();
  const words = () => texts.map((t) => t.text);
  return {
    ...f,
    box,
    texts,
    bad,
    words,
    used: () => used,
    says: (text: string) => words().includes(text),
    /** Move the pointer to a fraction of a control. */
    hover(id: string, fx: number, fy = 0.5) {
      const r = f.find(id).rect;
      f.pointer("pointermove", r.x + r.w * fx, r.y + r.h * fy);
      f.paint();
    },
    /** Tab until a control has focus. */
    tabTo(id: string) {
      for (let i = 0; i < 60; i++) {
        f.key("Tab");
        if (f.ui.focus === id) return;
      }
      throw new Error(`Tab never reached ${id}`);
    },
    spoken: (id: string) => f.find(id).a11y?.valueText,
  };
}
