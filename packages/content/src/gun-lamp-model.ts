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
