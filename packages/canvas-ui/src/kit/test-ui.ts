import { CanvasUI } from "../toolkit";

type Painted = Pick<CanvasUI, "button" | "input" | "paragraph" | "text">;
/** The real canvas UI on a blank canvas, for tests that read what a service
 * window paints. Pass recorders for its buttons, fields and text. Controls that
 * are not plain buttons, such as switches and list rows, are in `hits`. */
export function serviceTestUi(
  record: Partial<{ [K in keyof Painted]: (...args: never[]) => void }>,
  size: { width?: number; height?: number } = {},
) {
  const blank = new Proxy({} as Record<PropertyKey, unknown>, {
    get: (target, key) =>
      Reflect.get(target, key) ??
      (key === "measureText"
        ? (text: string) => ({ width: text.length * 7 })
        : /^create.*Gradient$/.test(String(key))
          ? () => ({ addColorStop() {} })
          : () => {}),
  });
  const none = () => {};
  return Object.assign(Object.create(CanvasUI.prototype) as CanvasUI, {
    ctx: blank,
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    scale: 1,
    width: 980,
    height: 780,
    hits: [] as CanvasUI["hits"],
    panels: [],
    hover: "",
    focus: "",
    invalidate: none,
    text: none,
    windowFrame: none,
    scrollRegion: (_: unknown, draw: () => void) => draw(),
    button: none,
    input: none,
    paragraph: none,
    ...size,
    ...record,
  });
}
