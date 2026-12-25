import { actionText } from "@sidereal/canvas-ui/kit";
import type { NpcProfile } from "@sidereal/content/npcs";
import type { ShopThing } from "./station-shop-service";

const TALK = "talk:";
/** What the tooltip offers beside somebody who has no counter. */
export const talkOffer = (npc: NpcProfile) => ({
  panel: TALK + npc.id,
  label: actionText("Talk with", npc.name.split(" ")[0]!),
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
export const talkWith = (npc: NpcProfile, counter: ShopThing): ShopThing => ({
  ...counter,
  ...talkOffer(npc),
  refusal: undefined,
});
