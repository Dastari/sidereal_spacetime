import { steeringOf } from "@sidereal/canvas-ui";

/**
 * Held actions and the stick to suit controls. The directions thrust the way it points on the screen, however the
 * view is turned; `screenToFrame` maps that into the frame the body floats in. A held
 * suit turns to face its flight, as a walker does. With `spin` held, left and right turn it on the spot, and
 * in free flight gives the yaw torque that starts or stops a spin.
 */
export function evaSteering(
  held: ReadonlySet<string>,
  mode: string,
  heading: number,
  blocked: boolean,
  screenToFrame: (h: number, v: number) => { dx: number; dy: number },
  stick?: { readonly x: number; readonly y: number },
) {
  const { across: side, ahead: forward } = blocked
    ? { across: 0, ahead: 0 }
    : steeringOf(held, stick);
  const shift = !blocked && held.has("spin");
  const turn = shift ? 0 - side : 0;
  const across = shift ? 0 : side;
  const moving = forward !== 0 || across !== 0;
  const { dx, dy } = moving ? screenToFrame(across, forward) : { dx: 0, dy: 0 };
  const active = mode === "hold" && (moving || turn !== 0);
  return {
    intent: { throttle: 0, turn, dx, dy, sprint: false },
    active,
    facing: !active
      ? heading
      : turn
        ? heading + turn * 0.8
        : Math.atan2(-dx, dy),
  };
}
