import { burnerOf } from "./ship-running";
import { saveAfterburner } from "./shown-figures";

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

/** Clears any held afterburner request owned by `characterId` on their ship. */
export function releaseAfterburner(db: object, characterId: string): boolean {
  const tables = db as {
    character?: {
      id?: { find(id: string): { shipId?: string } | null | undefined };
    };
    shipAfterburner?: unknown;
    shipRunning?: unknown;
    shipRun?: unknown;
  };
  if (!tables.shipAfterburner || (!tables.shipRunning && !tables.shipRun))
    return false;
  const shipId = tables.character?.id?.find(characterId)?.shipId;
  if (!shipId) return false;
  const burner = burnerOf(db as Parameters<typeof burnerOf>[0], shipId);
  if (!burner?.requested || burner.characterId !== characterId) return false;
  saveAfterburner(db, { ...burner, requested: false });
  return true;
}

/** Clears every held locomotion and helm control on `characterId` when any
 * field is active (or `force` is true), avoiding unnecessary idle writes.
 * Also clears any active afterburner request owned by `characterId`. */
export function releaseAllControls<T extends HeldControls>(
  db: InputDb<T>,
  characterId: string,
  extra?: Partial<T>,
  force = false,
): boolean {
  const clearedBurner = releaseAfterburner(db, characterId);
  const row = db.input?.characterId.find(characterId);
  if (!row || (!force && !hasHeldControls(row))) return clearedBurner;
  db.input!.characterId.update({
    ...row,
    ...RELEASED_CONTROLS,
    ...extra,
  });
  return true;
}

/** Clears helm controls (and walking controls too while `seated`), leaving a
 * standing passenger's walk intact when their ship enters transit.
 * Also clears any active afterburner request owned by `characterId`. */
export function releasePilotControls<T extends HeldControls>(
  db: InputDb<T>,
  characterId: string,
  seated: boolean,
  extra?: Partial<T>,
): boolean {
  const clearedBurner = releaseAfterburner(db, characterId);
  const row = db.input?.characterId.find(characterId);
  if (!row) return clearedBurner;
  const dirty = seated ? hasHeldControls(row) : hasHeldHelmControls(row);
  if (!dirty) return clearedBurner;
  db.input!.characterId.update({
    ...row,
    ...(seated ? RELEASED_CONTROLS : RELEASED_HELM_CONTROLS),
    ...extra,
  });
  return true;
}
