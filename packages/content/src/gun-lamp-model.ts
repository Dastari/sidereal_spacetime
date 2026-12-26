/** The small lamp clipped to the side of guns that have none in their own model. Only the client reads it;
 * which guns have a lamp at all is in `body-lamps.ts`. Model and places come from
 * `scripts/art_library/gun_lamp/build.py`. */
import { PLAIN_MARK, readGunLook } from "./gun-looks";
import places from "./gun-lamp-places.json";

export const GUN_LAMP_URL = "/assets/crew/gun-lamp-r001/gun_lamp.glb";
const PLACES: Readonly<Record<string, readonly number[]>> = places;
/** Where its foot stands on a gun, in the frame of the gun's model, by the mark of the gun. */
export const gunLampPlace = (gun: { id: string; look?: string }) =>
  PLACES[`${gun.id}.${readGunLook(gun.look).mark || PLAIN_MARK}`];
/** The glass of the clip-on lamp, from its foot. */
const GLASS = [0.03, 0, -0.051] as const;
/** The glass of the lamps that belong to a gun's own model, the same for all marks. */
const OWN_GLASS: Readonly<Record<string, readonly number[]>> = {
  "outrider-ballistic": [0, 0.1375, -0.4403],
  "stockade-ballistic": [0, 0.1563, -0.4794],
  "escarp-ballistic": [0, 0.1647, -0.4294],
};
/** Where the light of a gun's lamp comes from, in the frame of the gun's model. */
export const gunLampGlass = (gun: {
  id: string;
  look?: string;
}): readonly number[] | undefined =>
  gunLampPlace(gun)?.map((v, i) => v + GLASS[i]!) ?? OWN_GLASS[gun.id];
