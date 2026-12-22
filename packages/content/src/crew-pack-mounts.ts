/** Where a long weapon hangs on the right side of a pack, rest-pose voxels (1/32 m): how far out its
 * outer face is, its height, and its depth behind the spine. */
export type PackMount = {
  side: number;
  top: number;
  bottom: number;
  front: number;
  rear: number;
  /** The pack gets wider above this. */
  lid: number;
};

/** Packs that have something at work on their sides, jets for one, whatever their shape. */
export const CREW_PACK_SIDES_IN_USE: readonly string[] = ["back.eva_jetpack"];

/**
 * One mount per pack, measured from its model with `measurePackMount`; a test keeps them equal.
 * Null: too wide, no flat side there or that side is in use, so the weapon goes on the back over the pack.
 * Provisional, not owner-approved.
 */
export const CREW_PACK_MOUNTS: Record<string, PackMount | null> = {
  "armor.back.t0": {
    side: 6.6,
    top: 37.5,
    bottom: 23.75,
    front: 6,
    rear: 12,
    lid: 48,
  },
  "armor.back.t1": {
    side: 10.1,
    top: 37.5,
    bottom: 23.5,
    front: 7,
    rear: 13,
    lid: 48,
  },
  "armor.back.t2": {
    side: 10.3,
    top: 38,
    bottom: 22.75,
    front: 7,
    rear: 14,
    lid: 48,
  },
  "armor.back.t3": null,
  "back.command": {
    side: 11.4,
    top: 36.25,
    bottom: 28.75,
    front: 7,
    rear: 11,
    lid: 48,
  },
  "back.engineer": {
    side: 13.1,
    top: 44,
    bottom: 25.25,
    front: 7,
    rear: 13,
    lid: 46,
  },
  "back.eva_jetpack": null,
  "back.mechanic": {
    side: 13.7,
    top: 42.25,
    bottom: 25.25,
    front: 8,
    rear: 13,
    lid: 48,
  },
  "back.medic": {
    side: 12.5,
    top: 38.5,
    bottom: 28.75,
    front: 7,
    rear: 12,
    lid: 48,
  },
  "back.pilot": {
    side: 11.7,
    top: 35.75,
    bottom: 28.75,
    front: 7,
    rear: 11,
    lid: 48,
  },
  "back.salvage": {
    side: 13.5,
    top: 44,
    bottom: 24.75,
    front: 7,
    rear: 15,
    lid: 48,
  },
  "back.science": {
    side: 12.7,
    top: 37.5,
    bottom: 24.75,
    front: 7,
    rear: 12,
    lid: 48,
  },
  "back.scout": {
    side: 13.3,
    top: 38.25,
    bottom: 24.75,
    front: 7,
    rear: 13,
    lid: 48,
  },
  "back.security": {
    side: 13.1,
    top: 43,
    bottom: 24.75,
    front: 7,
    rear: 13,
    lid: 48,
  },
};
