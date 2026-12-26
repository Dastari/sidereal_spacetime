import { describe, expect, it } from "vitest";
import { constructionPresentation } from "./construction-presentation";

const visit = {
  characterId: "actor",
  visitId: "visit",
  instanceId: "room",
  deckId: "lower",
};
const instance = { id: "room", name: "Room", documentJson: "private document" };
describe("construction presentation admission", () => {
  it("selects the current actor rather than the first subscribed visit", () => {
    const result = constructionPresentation(
      "actor",
      [{ ...visit, characterId: "other", instanceId: "foreign" }, visit],
      [instance],
    );
    expect(result.construction?.instanceId).toBe("room");
  });

  it("shows nothing of a ship whose document is no longer readable", () => {
    const revoked = constructionPresentation("actor", [visit], []);
    expect(revoked.construction).toBeUndefined();
    expect(revoked.active).toBe(true);
  });

  it("drops all construction state after leaving or losing the actor", () => {
    for (const actor of [undefined, "actor"]) {
      const result = constructionPresentation(actor, [], [instance]);
      expect(result.active).toBe(false);
      expect(result.construction).toBeUndefined();
    }
  });
});
