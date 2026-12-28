import { vi } from "vitest";
import { CanvasUI } from "../toolkit";

/** A CanvasUI on a stub canvas, driven through its real input listeners. */
export function kitFixture(width = 960, height = 640) {
  const onCanvas = new Map<string, (e: unknown) => void>();
  const onWindow = new Map<string, (e: unknown) => void>();
  const noop = () => {};
  const ctx = new Proxy({} as Record<PropertyKey, unknown>, {
    get: (target, key) =>
      Reflect.get(target, key) ??
      (key === "measureText"
        ? (value: string) => ({ width: value.length * 7 })
        : /^create.*Gradient$/.test(String(key))
          ? () => ({ addColorStop: noop })
          : noop),
    set: (target, key, value) => Reflect.set(target, key, value),
  });
  vi.stubGlobal("window", {
    devicePixelRatio: 1,
    addEventListener: (name: string, fn: (e: unknown) => void) =>
      onWindow.set(name, fn),
    removeEventListener: noop,
  });
  const canvas = {
    clientWidth: width,
    clientHeight: height,
    style: { cursor: "" },
    dataset: {},
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    focus: noop,
    setPointerCapture: noop,
    hasPointerCapture: () => true,
    releasePointerCapture: noop,
    getContext: () => ctx,
    setAttribute: noop,
    addEventListener: (name: string, fn: (e: unknown) => void) =>
      onCanvas.set(name, fn),
    removeEventListener: noop,
  };
  vi.stubGlobal("document", {
    hidden: false,
    hasFocus: () => true,
    activeElement: canvas,
    fonts: { ready: Promise.resolve() },
    addEventListener: noop,
    removeEventListener: noop,
  });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", noop);
  const ui = new CanvasUI(canvas as unknown as HTMLCanvasElement);
  let clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  const event = (extra: object) => ({
    preventDefault: noop,
    stopImmediatePropagation: noop,
    target: canvas,
    ...extra,
  });
  const paint = () => {
    // Advance past the 30 Hz cadence, and settle repaints a frame asks for.
    for (let i = 0; i < 3; i++) {
      clock += 40;
      ui.invalidate();
      ui.paint();
    }
  };
  const pointer = (type: string, x: number, y: number, extra: object = {}) => {
    onCanvas.get(type)?.(
      event({
        clientX: x,
        clientY: y,
        button: 0,
        pointerId: 1,
        pointerType: "mouse",
        shiftKey: false,
        ...extra,
      }),
    );
  };
  const find = (name: string) => {
    const hit = [...ui.hits]
      .reverse()
      .find((h) => h.id === name || h.label === name);
    if (!hit)
      throw new Error(
        `No control ${name}. Present: ${ui.hits.map((h) => h.id).join(", ")}`,
      );
    return hit;
  };
  return {
    ui,
    paint,
    pointer,
    find,
    has: (id: string) => ui.hits.some((h) => h.id === id),
    advance: (ms: number) => {
      clock += ms;
    },
    clickAt(x: number, y: number) {
      pointer("pointermove", x, y);
      pointer("pointerdown", x, y);
      pointer("pointerup", x, y);
      paint();
    },
    click(name: string) {
      const { x, y, w, h } = find(name).rect;
      this.clickAt(x + w / 2, y + h / 2);
    },
    drag(name: string, dx: number, dy: number) {
      const { x, y, w, h } = find(name).rect;
      pointer("pointerdown", x + w / 2, y + h / 2);
      pointer("pointermove", x + w / 2 + dx, y + h / 2 + dy);
      pointer("pointerup", x + w / 2 + dx, y + h / 2 + dy);
      paint();
    },
    wheel(x: number, y: number, deltaY: number) {
      onCanvas.get("wheel")?.(
        event({ clientX: x, clientY: y, deltaY, deltaX: 0, deltaMode: 0 }),
      );
      paint();
    },
    key(key: string, extra: object = {}) {
      onWindow.get("keydown")?.(
        event({
          key,
          code: key === " " ? "Space" : key,
          shiftKey: false,
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          repeat: false,
          ...extra,
        }),
      );
      paint();
    },
    /** Fire a native clipboard event. Returns the text it placed or took. */
    clipboard(type: "copy" | "cut" | "paste", text = "") {
      let data = text;
      onWindow.get(type)?.(
        event({
          type,
          clipboardData: {
            getData: () => data,
            setData: (_: string, value: string) => {
              data = value;
            },
          },
        }),
      );
      paint();
      return data;
    },
    type(text: string) {
      for (const c of text) this.key(c);
    },
  };
}

/** A small screen that is touched: without it the phone layout goes away again. Undo with
 * `vi.unstubAllGlobals()`. */
export function touchScreen() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(pointer: coarse)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}
