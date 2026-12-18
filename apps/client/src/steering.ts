import { evaThrustFromKeys } from "./eva";

export const EVA_HELP =
  "W/S thrust · A/D rotate · Shift+A/D strafe · X stabilizer · E interact · V combat";

/** Hold mode needs a facing request. Free mode applies the key's yaw torque directly. */
export function evaSteering(
  keys: ReadonlySet<string>,
  mode: string,
  heading: number,
  blocked: boolean,
) {
  const intent = evaThrustFromKeys(keys, heading, blocked);
  const active = mode === "hold" && intent.turn !== 0;
  return {
    intent,
    active,
    facing: active ? heading + intent.turn * 0.8 : heading,
  };
}
