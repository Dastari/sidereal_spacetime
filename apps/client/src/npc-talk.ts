import type { NpcProfile } from "@sidereal/content/npcs";
import type { ShopThing } from "./station-shop-service";

const TALK = "talk:";
/** What the tooltip offers beside somebody who has no counter. */
export const talkOffer = (npc: NpcProfile) => ({
  panel: TALK + npc.id,
  label: "Talk",
  object: npc.name,
  spoken: `Talk with ${npc.name}`,
});
/** Whom this panel talks with. */
export const talkOfPanel = (panel: string) =>
  panel.startsWith(TALK) ? panel.slice(TALK.length) : undefined;
/**
 * What "Talk" with somebody does. This is the one place that decides it (#879,
 * #915): the server is asked, and puts the talk or, when there is nothing new to
 * say, the goods in front. Somebody without power still talks, and their window
 * says why nothing is sold.
 */
export const talkWith = (npc: NpcProfile, counter: ShopThing): ShopThing => {
  const first = npc.name.split(" ")[0]!;
  return {
    ...counter,
    panel: TALK + npc.id,
    label: "Talk",
    object: first,
    spoken: `Talk with ${first}`,
    refusal: undefined,
  };
};
