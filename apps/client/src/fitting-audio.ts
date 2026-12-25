/** Catches chosen from the disclosed root's actual fixture. A crate can have
 * the same name as a locker, and opening the inventory is not opening either. */
import { storagePlaceDesign } from "@sidereal/sim/prefab-cargo-sockets";
import type { gameAudio } from "./game-audio";

type Play = typeof gameAudio.play;

export function lockerSound(play: Play, placement?: string) {
  switch (lockerDesign(placement)) {
    case "cabin.locker.gun":
      play("breaker", 0.49, 0, 0, 1.11);
      play("item-titanium", 0.42, 0, 0.076, 0.95);
      break;
    case "cabin.locker.suit":
      play("equip", 0.5, 0, 0, 0.87);
      play("breaker", 0.31, 0, 0.088, 1.21);
      break;
    case "shipyard.equipment.wall-locker":
      play("breaker", 0.44, 0, 0, 0.91);
      play("item-composite", 0.39, 0, 0.072, 1.06);
  }
}

/** One connection or release for the whole accepted edit, even for a
 * route with many bends. Re-routing can replace a line without adding one. */
export function lineSound(play: Play, removed: boolean) {
  if (removed) {
    play("breaker", 0.45, 0, 0, 1.24);
    play("feed", 0.38, 0, 0.087, 0.83);
  } else {
    play("feed", 0.43, 0, 0, 1.19);
    play("breaker", 0.49, 0, 0.082, 0.86);
  }
}
export function lockerDesign(placement?: string) {
  const design = placement && storagePlaceDesign(placement);
  if (
    design === "cabin.locker.gun" ||
    design === "cabin.locker.suit" ||
    design === "shipyard.equipment.wall-locker"
  )
    return design;
}
