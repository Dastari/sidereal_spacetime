export const EVA_HELP =
  "WASD move · Shift+A/D turn · Right-drag view · O north up · X stabilizer · E interact · V combat";

/**
 * Keys to suit controls. WASD thrusts the way it points on the screen, however the
 * view is turned; `screenToFrame` maps that into the frame the body floats in. A held
 * suit turns to face its flight, as a walker does. Shift+A/D turns it on the spot, and
 * in free flight gives the yaw torque that starts or stops a spin.
 */
export function evaSteering(
  keys: ReadonlySet<string>,
  mode: string,
  heading: number,
  blocked: boolean,
  screenToFrame: (h: number, v: number) => { dx: number; dy: number },
) {
  const down = (code: string) => Number(!blocked && keys.has(code));
  const side = down("KeyD") - down("KeyA");
  const forward = down("KeyW") - down("KeyS");
  const shift = down("ShiftLeft") || down("ShiftRight");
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
