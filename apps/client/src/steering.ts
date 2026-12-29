import { steeringOf } from "@sidereal/canvas-ui";
import { screenToDeck } from "@sidereal/render/camera";

type Pointer = { right: number; up: number; alpha: number; beta: number };
const STEP = Math.PI / 90; // two degrees
const DEAD_ZONE_PX = 16;

/** Keep a bearing in space, including across a change of anchor or a camera drag.
 * Sample turns on the movement heartbeat. Presses and releases still go straight through. */
export function createEvaPointer() {
  let world: number | undefined;
  let next = 0;
  let bearing = 0;
  return (
    now: number,
    heading: number,
    frame: number,
    thrust: boolean,
    pointer: Pointer | undefined,
  ) => {
    if (!thrust || now >= next) {
      next = thrust ? now + 100 : 0;
      if (pointer && Math.hypot(pointer.right, pointer.up) >= DEAD_ZONE_PX) {
        // Undo the tilt of the flight plane about the centred suit.
        const { dx, dy } = screenToDeck(
          pointer.right,
          pointer.up / Math.cos(pointer.beta),
          pointer.alpha,
          0,
        );
        world = Math.round(Math.atan2(-dx, dy) / STEP) * STEP;
      }
      // Before the first usable pointer, start along the suit's nose.
      if (thrust) world ??= heading + frame;
      bearing = world === undefined ? heading : world - frame;
    }
    return bearing;
  };
}

/** Keys fly relative to the pointer in space. Sticks and walking use screen axes.
 * The spin modifier gives explicit turns priority over automatic facing. */
export function evaSteering(
  held: ReadonlySet<string>,
  mode: string,
  heading: number,
  blocked: boolean,
  screenToFrame: (h: number, v: number) => { dx: number; dy: number },
  stick?: { readonly x: number; readonly y: number },
  pointer?: number,
) {
  const { across: side, ahead: forward } = blocked
    ? { across: 0, ahead: 0 }
    : steeringOf(held, stick);
  const shift = !blocked && held.has("spin");
  const turn = shift ? 0 - side : 0;
  const across = shift ? 0 : side;
  const moving = forward !== 0 || across !== 0;
  const aimed = moving && pointer !== undefined && !stick?.x && !stick?.y;
  const { dx, dy } = !moving
    ? { dx: 0, dy: 0 }
    : aimed
      ? screenToDeck(across, forward, Math.PI / 2 - pointer, 0)
      : screenToFrame(across, forward);
  const active = turn ? mode === "hold" : moving && (aimed || mode === "hold");
  return {
    intent: { throttle: 0, turn, dx, dy, sprint: false },
    active,
    facing: !active
      ? heading
      : turn
        ? heading + turn * 0.8
        : aimed
          ? pointer
          : Math.atan2(-dx, dy),
  };
}
