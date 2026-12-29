/** So long the right button is held before it is no click any more. */
const HELD_MS = 200;

/** The mouse pointer is away while the held button turns the view. A short click keeps it. The
 * interface reads `data-view-turning`, because it chooses the pointer on every move. */
export function createTurningPointer(
  canvas: Pick<HTMLCanvasElement, "style" | "dataset">,
) {
  let timer: ReturnType<typeof setTimeout> | undefined,
    before: string | undefined;
  const hide = () => {
    clearTimeout(timer);
    if (before !== undefined) return;
    before = canvas.style.cursor;
    canvas.dataset.viewTurning = "";
    canvas.style.cursor = "none";
  };
  return {
    press() {
      clearTimeout(timer);
      timer = setTimeout(hide, HELD_MS);
    },
    /** The view really turns: at once. */
    hide,
    show() {
      clearTimeout(timer);
      if (before === undefined) return;
      delete canvas.dataset.viewTurning;
      canvas.style.cursor = before;
      before = undefined;
    },
  };
}
