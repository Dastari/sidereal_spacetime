import type { NpcProfile } from "@sidereal/content/npcs";
import type { ShopThing } from "./station-shop-service";

/**
 * What "Talk" with somebody does. This is the one place that decides it (#879,
 * #915): today it opens what they sell. A conversation comes in here, as the
 * panel to open instead, with "browse your wares" as one of its answers. The
 * tooltip shows whatever this gives.
 */
export const talkWith = (npc: NpcProfile, counter: ShopThing): ShopThing => ({
  ...counter,
  label: `Talk with ${npc.name.split(" ")[0]}`,
});
