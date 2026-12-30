/** Single canonical definition of held locomotion and helm controls on the
 * `input` table so every path that clears stale input releases every field. */
export interface HeldControls {
  throttle: number;
  turn: number;
  dx: number;
  dy: number;
  sprint: boolean;
  brake?: boolean;
}

export const RELEASED_CONTROLS: Required<HeldControls> = {
  throttle: 0,
  turn: 0,
  dx: 0,
  dy: 0,
  sprint: false,
  brake: false,
};

export const RELEASED_HELM_CONTROLS: Required<
  Pick<HeldControls, "throttle" | "turn" | "brake">
> = {
  throttle: 0,
  turn: 0,
  brake: false,
};

export function hasHeldControls(input: HeldControls): boolean {
  return (
    input.throttle !== 0 ||
    input.turn !== 0 ||
    input.dx !== 0 ||
    input.dy !== 0 ||
    input.sprint ||
    Boolean(input.brake)
  );
}

export function hasHeldHelmControls(
  input: Pick<HeldControls, "throttle" | "turn" | "brake">,
): boolean {
  return input.throttle !== 0 || input.turn !== 0 || Boolean(input.brake);
}

type InputDb<T extends HeldControls> = {
  input?: {
    characterId: {
      find(id: string): T | null | undefined;
      update(row: T): void;
    };
  };
};

/** Clears every held locomotion and helm control on `characterId` when any
 * field is active (or `force` is true), avoiding unnecessary idle writes. */
export function releaseAllControls<T extends HeldControls>(
  db: InputDb<T>,
  characterId: string,
  extra?: Partial<T>,
  force = false,
): boolean {
  const row = db.input?.characterId.find(characterId);
  if (!row || (!force && !hasHeldControls(row))) return false;
  db.input!.characterId.update({
    ...row,
    ...RELEASED_CONTROLS,
    ...extra,
  });
  return true;
}

/** Clears helm controls (and walking controls too while `seated`), leaving a
 * standing passenger's walk intact when their ship enters transit. */
export function releasePilotControls<T extends HeldControls>(
  db: InputDb<T>,
  characterId: string,
  seated: boolean,
  extra?: Partial<T>,
): boolean {
  const row = db.input?.characterId.find(characterId);
  if (!row) return false;
  const dirty = seated ? hasHeldControls(row) : hasHeldHelmControls(row);
  if (!dirty) return false;
  db.input!.characterId.update({
    ...row,
    ...(seated ? RELEASED_CONTROLS : RELEASED_HELM_CONTROLS),
    ...extra,
  });
  return true;
}
