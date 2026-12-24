import { describe, expect, test } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { placeLabel, talkParts, talkWords, type LinkHost } from "./talk-text";

const awayHost: LinkHost = {
  spot: () => undefined,
  guide: () => {},
};

const keystoneHost: LinkHost = {
  spot: () => ({
    station: {
      stationId: "keystone-1",
      planId: KEYSTONE_PLAN.id,
      planRevision: KEYSTONE_PLAN.revision,
    },
    deck: 2,
    x: 87.6,
    y: 70.1,
  }),
  guide: () => {},
};

describe("place resolution in talk-text", () => {
  test("resolves place display names with natural article mid-sentence, at sentence start, and after 'the'", () => {
    expect(
      talkWords(
        "Start at {place:keystone.atrium}. Every way crosses there.",
        awayHost,
      ),
    ).toBe("Start at the Atrium. Every way crosses there.");
    expect(
      talkWords(
        "Start at the {place:keystone.atrium}. Follow the signs.",
        keystoneHost,
      ),
    ).toBe("Start at the Atrium. Follow the signs.");
    expect(
      talkWords("The {place:keystone.atrium}. Go there.", keystoneHost),
    ).toBe("The Atrium. Go there.");
    expect(
      talkWords("{place:keystone.arena} is for the other kind.", keystoneHost),
    ).toBe("The Arena is for the other kind.");
    expect(
      talkWords("Sort that out in {place:keystone.security} first.", awayHost),
    ).toBe("Sort that out in Security first.");
  });

  test("keeps the canonical display name on the hover card even when lowercased in prose", () => {
    const parts = talkParts("Start at {place:keystone.atrium}.", keystoneHost);
    const link = parts.find((p) => typeof p !== "string");
    expect(link).toBeDefined();
    if (link && typeof link !== "string") {
      expect(link.label).toBe("the Atrium");
      expect(link.link.kind).toBe("place");
      if (link.link.kind === "place") {
        expect(link.link.card.title).toBe("The Atrium");
        expect(link.link.pin).toBeTypeOf("function");
      }
    }
  });

  test("placeLabel preserves names without a leading article", () => {
    expect(placeLabel("Market Row", "right over ")).toBe("Market Row");
    expect(placeLabel("The Atrium", "")).toBe("The Atrium");
    expect(placeLabel("The Atrium", "Walk to ")).toBe("the Atrium");
    expect(placeLabel("The Atrium", "Walk to the ")).toBe("Atrium");
  });
});
