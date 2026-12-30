import {
  LINK_POINTS,
  SKILLS,
  TALENTS,
  talentLive,
  type TalentNode,
  type SkillId,
} from "@sidereal/content/progression";
import { skillPart } from "@sidereal/content/skill-parts";
import type { KitIcon } from "./kit/display/icon";
import type { SummaryCard } from "./kit/overlays/popover";
import type { CanvasUI } from "./toolkit";

export const skillSigns: Record<SkillId | "links", KitIcon> = {
  links: "link",
  combat: "crosshair",
  medicine: "medkit",
  exploration: "compass",
  piloting: "helm",
  gunnery: "guns",
  engineering: "wrench",
  industry: "crate",
  hacking: "keyboard",
};
export const skillReaders = new WeakMap<
  CanvasUI,
  {
    owned(): readonly string[] | undefined;
    show(id: string): void;
  }
>();
const branchName = (id: SkillId) => SKILLS.find((s) => s.id === id)!.name;
const points = (n: number) => n + (n === 1 ? " point" : " points");
export function skillCard(
  node: TalentNode,
  owned?: readonly string[],
): SummaryCard {
  const mastered = TALENTS.find((n) => n.masters === node.id);
  const branches =
    node.joins?.map(branchName).join(" and ") ?? branchName(node.branch);
  const first = node.needs.map((id) => TALENTS.find((n) => n.id === id)!.name);
  return {
    title: node.name,
    subtitle: branches + " · " + points(node.cost),
    text: [
      node.text,
      mastered && `Master for ${points(mastered.cost)} more. ${mastered.text}`,
      mastered && !talentLive(mastered) && "Mastery is not in the game yet.",
      first.length && "Learn " + first.join(" and ") + " first.",
      node.joins && `Spend ${LINK_POINTS} points in each branch first.`,
      node.final && "Choose one final skill in this branch.",
      node.uses && "Needs " + skillPart(node.uses).name + ".",
    ]
      .filter(Boolean)
      .join(" "),
    note: !talentLive(node)
      ? "Not in the game yet."
      : !owned
        ? undefined
        : mastered && owned.includes(mastered.id)
          ? "You have mastered this."
          : owned.includes(node.id)
            ? "You know this."
            : "You haven’t learned this yet.",
  };
}
