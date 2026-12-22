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

/** Whether a long weapon hangs beside a pack that has room there. Off, every weapon lies on the
 * back. The owner chose the side on 2026-12-23. */
export const CREW_SIDE_MOUNT = { on: true };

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
  "armor.back.cordon.common": {
    side: 7.3,
    top: 38.25,
    bottom: 22.25,
    front: 6,
    rear: 15,
    lid: 48,
  },
  "armor.back.cordon.rare": {
    side: 9.9,
    top: 33.5,
    bottom: 24.5,
    front: 6,
    rear: 12,
    lid: 48,
  },
  "armor.back.cordon.superior": {
    side: 10.6,
    top: 34.75,
    bottom: 22.75,
    front: 6,
    rear: 14,
    lid: 48,
  },
  "armor.back.cordon.uncommon": {
    side: 9.9,
    top: 33.5,
    bottom: 24.5,
    front: 6,
    rear: 12,
    lid: 48,
  },
  "armor.back.picket.common": {
    side: 8.8,
    top: 34.5,
    bottom: 23.25,
    front: 6,
    rear: 10,
    lid: 48,
  },
  "armor.back.picket.rare": {
    side: 8.8,
    top: 34,
    bottom: 23.25,
    front: 6,
    rear: 10,
    lid: 48,
  },
  "armor.back.picket.superior": {
    side: 12,
    top: 37,
    bottom: 23.75,
    front: 6,
    rear: 12,
    lid: 48,
  },
  "armor.back.picket.uncommon": {
    side: 8.8,
    top: 34.5,
    bottom: 23.25,
    front: 6,
    rear: 10,
    lid: 48,
  },
  "armor.back.sapper.common": null,
  "armor.back.sapper.rare": {
    side: 11.2,
    top: 37.75,
    bottom: 28.5,
    front: 6,
    rear: 17,
    lid: 48,
  },
  "armor.back.sapper.superior": null,
  "armor.back.sapper.uncommon": {
    side: 11.2,
    top: 37.75,
    bottom: 28.5,
    front: 6,
    rear: 17,
    lid: 48,
  },
  "wear.back.garrison.common": {
    side: 6.6,
    top: 38.5,
    bottom: 25,
    front: 6,
    rear: 10,
    lid: 48,
  },
  "wear.back.garrison.rare": {
    side: 8.6,
    top: 38.75,
    bottom: 20.5,
    front: 7,
    rear: 10,
    lid: 48,
  },
  "wear.back.garrison.superior": {
    side: 8.6,
    top: 36.25,
    bottom: 20.5,
    front: 6,
    rear: 12,
    lid: 48,
  },
  "wear.back.garrison.uncommon": {
    side: 6.6,
    top: 38.5,
    bottom: 25,
    front: 6,
    rear: 10,
    lid: 48,
  },
  "epic.kilnborn.back": null,
  "epic.understory.back": null,
  "epic.lamplighter.back": {
    side: 9.1,
    top: 41.75,
    bottom: 18.75,
    front: 11,
    rear: 14,
    lid: 48,
  },
  "epic.magpie.back": {
    side: 9.5,
    top: 24.75,
    bottom: 16.25,
    front: 7,
    rear: 9,
    lid: 48,
  },
  "epic.nightshift.back": {
    side: 6.2,
    top: 35.75,
    bottom: 23.25,
    front: 6,
    rear: 10,
    lid: 41,
  },
  "epic.honeywarden.back": {
    side: 10.9,
    top: 42.75,
    bottom: 24.75,
    front: 10,
    rear: 17,
    lid: 43,
  },
  "epic.firstlight.back": null,
  "epic.tidewall.back": {
    side: 7.8,
    top: 44,
    bottom: 22.25,
    front: 6,
    rear: 19,
    lid: 48,
  },
  "epic.bulkhead.back": {
    side: 9.4,
    top: 43.75,
    bottom: 19.75,
    front: 12,
    rear: 16,
    lid: 48,
  },
  "epic.longcomet.back": null,
  "legend.moonmoth.back": null,
  "legend.orrery.back": {
    side: 7.2,
    top: 37,
    bottom: 23.5,
    front: 6,
    rear: 16,
    lid: 48,
  },
  "legend.slipway.back": {
    side: 9.5,
    top: 42.75,
    bottom: 19.25,
    front: 8,
    rear: 21,
    lid: 47,
  },
  "legend.calliope.back": {
    side: 13.2,
    top: 43.75,
    bottom: 30.5,
    front: 12,
    rear: 17,
    lid: 48,
  },
  "legend.thunderhead.back": null,
  "legend.anglermaw.back": {
    side: 13.4,
    top: 27.25,
    bottom: 20.25,
    front: 12,
    rear: 15,
    lid: 48,
  },
  "epic.ridgeline.back": null,
  "epic.standfast.back": null,
  "epic.goldenhour.back": null,
  "epic.alertfive.back": {
    side: 7.2,
    top: 37.25,
    bottom: 22.75,
    front: 6,
    rear: 9,
    lid: 48,
  },
  "epic.rallypoint.back": {
    side: 9.4,
    top: 42,
    bottom: 30,
    front: 9,
    rear: 18,
    lid: 48,
  },
  "legend.harddock.back": {
    side: 9,
    top: 43.75,
    bottom: 24.5,
    front: 6,
    rear: 16,
    lid: 48,
  },
  "legend.longwatch.back": {
    side: 10.1,
    top: 37,
    bottom: 26.25,
    front: 13,
    rear: 19,
    lid: 38,
  },
  "legend.strongback.back": {
    side: 9.7,
    top: 44,
    bottom: 18.75,
    front: 8,
    rear: 22,
    lid: 48,
  },
  "armor.back.anvil.common": {"side":7.6,"top":33.25,"bottom":22.75,"front":6,"rear":12,"lid":48},
  "armor.back.anvil.rare": {"side":9.4,"top":32.75,"bottom":22.75,"front":6,"rear":11,"lid":48},
  "armor.back.anvil.superior": {"side":9.4,"top":32.75,"bottom":22.75,"front":6,"rear":11,"lid":48},
  "armor.back.anvil.uncommon": {"side":7.9,"top":33.25,"bottom":22.75,"front":6,"rear":12,"lid":48},
  "armor.back.beacon.common": {"side":6.3,"top":36.5,"bottom":24.5,"front":6,"rear":15,"lid":48},
  "armor.back.beacon.rare": {"side":7.1,"top":35,"bottom":24.75,"front":6,"rear":15,"lid":48},
  "armor.back.beacon.superior": {"side":8.1,"top":38,"bottom":24.75,"front":6,"rear":15,"lid":48},
  "armor.back.beacon.uncommon": {"side":6.7,"top":34.75,"bottom":24.75,"front":6,"rear":15,"lid":48},
  "armor.back.bulwark.common": {"side":10,"top":38.75,"bottom":24.75,"front":8,"rear":15,"lid":48},
  "armor.back.bulwark.rare": {"side":12.8,"top":33.5,"bottom":23.5,"front":6,"rear":12,"lid":48},
  "armor.back.bulwark.superior": {"side":12.8,"top":33.5,"bottom":23.5,"front":6,"rear":12,"lid":48},
  "armor.back.bulwark.uncommon": {"side":10.8,"top":38.75,"bottom":24.75,"front":8,"rear":15,"lid":48},
  "armor.back.carapace.common": {"side":8,"top":38.5,"bottom":22.25,"front":6,"rear":14,"lid":48},
  "armor.back.carapace.rare": {"side":8.6,"top":38.75,"bottom":23.25,"front":6,"rear":14,"lid":48},
  "armor.back.carapace.superior": {"side":10.9,"top":34,"bottom":25.25,"front":6,"rear":11,"lid":48},
  "armor.back.carapace.uncommon": {"side":8.6,"top":38,"bottom":23.25,"front":6,"rear":13,"lid":48},
  "armor.back.cask.common": {"side":7.4,"top":36.75,"bottom":22.75,"front":6,"rear":14,"lid":48},
  "armor.back.cask.rare": null,
  "armor.back.cask.superior": {"side":9.7,"top":38.75,"bottom":23.25,"front":6,"rear":13,"lid":48},
  "armor.back.cask.uncommon": null,
  "armor.back.hatch.common": {"side":6,"top":36.75,"bottom":23.5,"front":6,"rear":11,"lid":48},
  "armor.back.hatch.rare": {"side":8.8,"top":38.75,"bottom":24.25,"front":6,"rear":16,"lid":48},
  "armor.back.hatch.superior": {"side":8.8,"top":38.75,"bottom":24.25,"front":6,"rear":17,"lid":48},
  "armor.back.hatch.uncommon": {"side":8.8,"top":38.75,"bottom":24.25,"front":6,"rear":14,"lid":48},
  "armor.back.kite.common": {"side":5.6,"top":38.75,"bottom":20.5,"front":6,"rear":15,"lid":48},
  "armor.back.kite.rare": {"side":7.6,"top":36.5,"bottom":17.5,"front":6,"rear":15,"lid":48},
  "armor.back.kite.superior": {"side":10.2,"top":34.75,"bottom":15.5,"front":6,"rear":15,"lid":48},
  "armor.back.kite.uncommon": {"side":5.6,"top":38.75,"bottom":20.5,"front":6,"rear":15,"lid":48},
  "armor.back.skiff.common": {"side":6.8,"top":34.75,"bottom":25,"front":6,"rear":12,"lid":48},
  "armor.back.skiff.rare": {"side":8,"top":34.75,"bottom":20.75,"front":6,"rear":12,"lid":48},
  "armor.back.skiff.superior": {"side":8,"top":34.75,"bottom":16.75,"front":6,"rear":15,"lid":48},
  "armor.back.skiff.uncommon": {"side":6.8,"top":34.75,"bottom":22.75,"front":6,"rear":12,"lid":48},
  "armor.back.strider.common": null,
  "armor.back.strider.rare": null,
  "armor.back.strider.superior": null,
  "armor.back.strider.uncommon": null,
  "armor.back.canopy.common": {"side":4.2,"top":36.25,"bottom":24.5,"front":6,"rear":14,"lid":48},
  "armor.back.canopy.rare": null,
  "armor.back.canopy.superior": null,
  "armor.back.canopy.uncommon": {"side":4.4,"top":36.25,"bottom":24.5,"front":6,"rear":14,"lid":48},
  "armor.back.cutlass.common": {"side":5,"top":36.75,"bottom":23.75,"front":6,"rear":14,"lid":48},
  "armor.back.cutlass.rare": {"side":6.8,"top":35,"bottom":21.75,"front":6,"rear":14,"lid":48},
  "armor.back.cutlass.superior": {"side":7.9,"top":36.25,"bottom":21.75,"front":6,"rear":18,"lid":48},
  "armor.back.cutlass.uncommon": {"side":5,"top":35.5,"bottom":23.75,"front":6,"rear":14,"lid":48},
  "armor.back.eclipse.common": {"side":6.8,"top":35,"bottom":26,"front":7,"rear":10,"lid":48},
  "armor.back.eclipse.rare": {"side":10.6,"top":35.25,"bottom":26,"front":9,"rear":11,"lid":48},
  "armor.back.eclipse.superior": null,
  "armor.back.eclipse.uncommon": {"side":7.3,"top":35,"bottom":26.25,"front":7,"rear":10,"lid":48},
  "armor.back.foundry.common": {"side":7,"top":38.5,"bottom":23.25,"front":6,"rear":12,"lid":48},
  "armor.back.foundry.rare": {"side":8.6,"top":38,"bottom":22.5,"front":6,"rear":14,"lid":48},
  "armor.back.foundry.superior": {"side":9,"top":38.75,"bottom":22.5,"front":6,"rear":14,"lid":48},
  "armor.back.foundry.uncommon": null,
  "armor.back.keel.common": {"side":8.4,"top":36,"bottom":28.25,"front":6,"rear":11,"lid":48},
  "armor.back.keel.rare": {"side":9.6,"top":33.75,"bottom":26.75,"front":6,"rear":11,"lid":48},
  "armor.back.keel.superior": null,
  "armor.back.keel.uncommon": {"side":9.6,"top":34.5,"bottom":26.75,"front":6,"rear":11,"lid":48},
  "armor.back.lattice.common": null,
  "armor.back.lattice.rare": {"side":8.6,"top":36.25,"bottom":27.5,"front":7,"rear":12,"lid":48},
  "armor.back.lattice.superior": null,
  "armor.back.lattice.uncommon": {"side":8.6,"top":36.25,"bottom":27.5,"front":7,"rear":12,"lid":48},
  "armor.back.orbit.common": {"side":7.4,"top":35.5,"bottom":26.5,"front":6,"rear":10,"lid":48},
  "armor.back.orbit.rare": {"side":10.5,"top":35.25,"bottom":25.75,"front":8,"rear":12,"lid":48},
  "armor.back.orbit.superior": {"side":11.4,"top":34.5,"bottom":26.75,"front":8,"rear":12,"lid":48},
  "armor.back.orbit.uncommon": {"side":7.9,"top":35.25,"bottom":26.75,"front":6,"rear":10,"lid":48},
  "armor.back.scrapjack.common": {"side":5.6,"top":34,"bottom":20.5,"front":6,"rear":11,"lid":48},
  "armor.back.scrapjack.rare": {"side":8.6,"top":33.75,"bottom":24.5,"front":6,"rear":11,"lid":48},
  "armor.back.scrapjack.superior": {"side":8.6,"top":33.75,"bottom":24.5,"front":6,"rear":11,"lid":48},
  "armor.back.scrapjack.uncommon": {"side":8.6,"top":34,"bottom":24.5,"front":6,"rear":11,"lid":48},
  "armor.back.spiral.common": {"side":4,"top":38.5,"bottom":22,"front":6,"rear":15,"lid":48},
  "armor.back.spiral.rare": {"side":8,"top":32.25,"bottom":24.5,"front":6,"rear":10,"lid":48},
  "armor.back.spiral.superior": {"side":8.3,"top":32.25,"bottom":24.5,"front":6,"rear":10,"lid":48},
  "armor.back.spiral.uncommon": {"side":4.2,"top":38,"bottom":22,"front":6,"rear":15,"lid":48},
  "armor.back.sunspire.common": {"side":6.5,"top":35.25,"bottom":23.5,"front":6,"rear":13,"lid":48},
  "armor.back.sunspire.rare": {"side":9.8,"top":34,"bottom":24.75,"front":6,"rear":12,"lid":48},
  "armor.back.sunspire.superior": {"side":9.8,"top":34.5,"bottom":24.75,"front":6,"rear":12,"lid":48},
  "armor.back.sunspire.uncommon": {"side":6.5,"top":35.5,"bottom":23.5,"front":6,"rear":13,"lid":48},
  "wear.back.dockhand.common": {"side":6.8,"top":35,"bottom":21,"front":6,"rear":10,"lid":48},
  "wear.back.dockhand.rare": {"side":9.8,"top":32,"bottom":20.5,"front":6,"rear":10,"lid":48},
  "wear.back.dockhand.superior": {"side":9.8,"top":38.75,"bottom":20.5,"front":6,"rear":14,"lid":48},
  "wear.back.dockhand.uncommon": null,
  "wear.back.drifter.common": null,
  "wear.back.drifter.rare": null,
  "wear.back.drifter.superior": null,
  "wear.back.drifter.uncommon": null,
  "wear.back.fieldhand.common": {"side":5.6,"top":33.75,"bottom":24.5,"front":6,"rear":10,"lid":48},
  "wear.back.fieldhand.rare": null,
  "wear.back.fieldhand.superior": null,
  "wear.back.fieldhand.uncommon": {"side":5.6,"top":33.75,"bottom":24.5,"front":6,"rear":10,"lid":48},
  "wear.back.layover.common": {"side":5.8,"top":36.75,"bottom":28.5,"front":6,"rear":10,"lid":48},
  "wear.back.layover.rare": {"side":6.5,"top":36.75,"bottom":24.5,"front":6,"rear":11,"lid":48},
  "wear.back.layover.superior": {"side":6.5,"top":36.75,"bottom":24.5,"front":6,"rear":11,"lid":48},
  "wear.back.layover.uncommon": {"side":6.5,"top":36.75,"bottom":28.25,"front":6,"rear":9,"lid":48},
  "wear.back.regent.common": null,
  "wear.back.regent.rare": null,
  "wear.back.regent.superior": null,
  "wear.back.regent.uncommon": null,
  "wear.back.skyhand.common": {"side":6,"top":35.25,"bottom":24.75,"front":6,"rear":9,"lid":48},
  "wear.back.skyhand.rare": null,
  "wear.back.skyhand.superior": null,
  "wear.back.skyhand.uncommon": {"side":6,"top":35.25,"bottom":24.75,"front":6,"rear":9,"lid":48},
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
  "${id}": ${JSON.stringify(mount)},`);
};
