/** Runs the Stories room reachability, dead-end and cross-story checks over all shipped stories. */
import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import { QUESTS } from "@sidereal/content/stories/quests";
import { REACTIONS } from "@sidereal/content/stories/reactions";
import {
  storyCrossLinks,
  storySetIssues,
  storyUsedBy,
  type StoryCollection,
} from "@sidereal/scripting/rules";
import { describe, expect, test } from "vitest";

const shippedStories = (): StoryCollection => ({
  dialogues: new Map(Object.entries(DIALOGUES)),
  quests: new Map(Object.entries(QUESTS)),
  behaviours: new Map(Object.entries(REACTIONS)),
});

describe("shipped stories audit (#876)", () => {
  test("all shipped dialogues, quests and reactions pass graph and cross-story checks", () => {
    const stories = shippedStories();
    expect(storySetIssues(stories)).toEqual([]);
  });

  test("cross-links connect givers, quests, and talk-step NPCs", () => {
    const stories = shippedStories();
    const links = storyCrossLinks(stories);
    expect(links.length).toBeGreaterThan(0);

    const feetRefs = storyUsedBy(stories, {
      kind: "quest",
      id: "find-your-feet",
    });
    expect(
      feetRefs.some(
        (r) =>
          r.direction === "incoming" &&
          r.kind === "dialogue" &&
          r.id === "general-keystone" &&
          r.role === "offers",
      ),
    ).toBe(true);
    expect(
      feetRefs.some(
        (r) =>
          r.direction === "incoming" &&
          r.kind === "dialogue" &&
          r.id === "general-keystone" &&
          r.role === "finishes",
      ),
    ).toBe(true);
    expect(
      feetRefs.some(
        (r) =>
          r.direction === "outgoing" &&
          r.kind === "dialogue" &&
          r.id === "freight-keystone" &&
          r.role === "talk-step",
      ),
    ).toBe(true);

    const freightRefs = storyUsedBy(stories, {
      kind: "dialogue",
      id: "freight-keystone",
    });
    expect(
      freightRefs
        .filter((r) => r.direction === "incoming" && r.role === "talk-step")
        .map((r) => r.id)
        .sort(),
    ).toEqual(["find-your-feet", "quest-system-check"]);
  });
});
