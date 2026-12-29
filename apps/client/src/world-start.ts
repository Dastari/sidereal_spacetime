/**
 * Decides whether the account's 3D world should be active.
 *
 * Keeping heavy world creation off while browsing the character roster ensures
 * the stage stays smooth and the first-frame loading gate is never spent behind
 * the roster. Once `enteredWorld` is true, the world outlives connection drops
 * until the account identity changes; cancelling before entering disposes the
 * world so returning to the roster and choosing another character starts fresh.
 */
export interface WorldStartState {
  readonly status: string;
  readonly worldKey: string | undefined;
  readonly startedKey: string | undefined;
  readonly entering: boolean;
  readonly enteredWorld: boolean;
}

export function resolveWorldStart({
  status,
  worldKey,
  startedKey,
  entering,
  enteredWorld,
}: WorldStartState): {
  readonly nextStartedKey: string | undefined;
  readonly worldStarted: boolean;
} {
  const nextStartedKey =
    status === "ready" && enteredWorld ? worldKey : startedKey;
  const worldStarted =
    !!worldKey &&
    (nextStartedKey === worldKey || (status === "ready" && entering));
  return { nextStartedKey, worldStarted };
}
