/**
 * What can be learned (#1783), as data: topics with their facts, what stands on screens, terminals and
 * notes, and what people say to each other. Pirates and patrols do what is written here; when that
 * changes, change these words too.
 *
 * Only the server reads this folder. The browser gets what its character has read or heard.
 */
import type {
  FactRef,
  HeardTalk,
  ReadingPage,
  Topic,
} from "@sidereal/scripting/rules";
import type { ScreenBriefing } from "../screen-briefings";

export type BriefingPage = Omit<ScreenBriefing, "id" | "kind">;
export type StationReading = readonly ReadingPage<BriefingPage>[];

export const TOPICS: Readonly<Record<string, Topic>> = {
  "keystone-terminals": {
    name: "Keystone access codes",
    kind: "place",
    facts: {
      counter: {
        text: "You know the code for the counter terminals.",
        sure: "certain",
      },
    },
  },
  "keystone-ice": {
    name: "Pirates in the ice",
    kind: "danger",
    about: { is: "pirate-base", id: "keystone-ice" },
    facts: {
      seen: {
        text: "Pirates wait in the ice field north-west of Keystone.",
        sure: "certain",
        changes: true,
      },
      beginners: {
        text: "They leave crews below level 5 alone.",
        sure: "certain",
      },
      cargo: {
        text: "They only stop ships with goods aboard. Whoever has none may pass.",
        sure: "likely",
      },
      middle: {
        text: "They keep to the middle of the field, not to its edge.",
        sure: "likely",
      },
      patrol: {
        text: "They run when the patrol shoots at them.",
        sure: "rumour",
      },
      wreck: {
        text: "A beaten one drifts in the ice for half an hour, with its goods beside it.",
        sure: "rumour",
      },
    },
    lead: {
      text: "Fly there and look. Bring somebody who can shoot, or leave your goods at home.",
      needs: 2,
      radiiM: [4_000, 2_200, 1_200],
    },
  },
};

const ICE = "keystone-ice";
const tells = (...facts: string[]) =>
  facts.map((fact): FactRef => `${ICE}.${fact}`);

/** By `readableKey` of station-readables.ts. */
export const READINGS: Readonly<Record<string, StationReading>> = {
  "keystone:ready/screen.wall.1-1": [
    {
      topic: ICE,
      briefing: {
        headline: "Pirates in the ice",
        tone: "danger",
        map: {
          places: [
            { mark: "station", at: [0.74, 0.74], label: "Keystone" },
            {
              mark: "area",
              at: [0.32, 0.34],
              radius: 0.17,
              label: "Ice field",
            },
          ],
          routes: [],
        },
        facts: [
          { label: "Ships at once", value: "{ships}", tone: "danger" },
          { label: "Last seen", value: "{seen}" },
          { label: "Left alone", value: "Below level 5", tone: "good" },
        ],
        note: "Fly in company, or stay out of the ice.",
      },
      tells: tells("seen", "beginners"),
    },
    {
      briefing: {
        headline: "No warnings today",
        tone: "good",
        map: {
          places: [{ mark: "station", at: [0.5, 0.5], label: "Keystone" }],
          routes: [],
        },
        facts: [],
        note: "Nobody has reported trouble near Keystone.",
      },
    },
  ],
  "keystone:security/top.monitor-1": [
    {
      topic: ICE,
      text: "DUTY LOG. Pirates in the ice, north-west.\nOnly ships with goods aboard were stopped. Those without were let go.\nPatrol: do not wait at the edge. They sit in the middle of the field.",
      tells: tells("cargo", "middle"),
    },
    {
      text: "DUTY LOG. Nothing to report. Somebody has eaten the noodles again.",
    },
  ],
  "keystone:eva/top.tablet-1": [
    {
      topic: ICE,
      text: "To whoever flies next:\nThey wait in the middle of the ice, not at the edge. They asked for my crates. I put them out of the airlock, and they let me go. Do not be brave in a ship like mine.",
      tells: tells("middle"),
    },
    { text: "To do: soap. A new lamp for the left side. Write home." },
  ],
  "keystone:mess/top.tablet-1": [
    {
      topic: ICE,
      text: "Found one of theirs in the ice, shot to pieces, crates floating all round it. Went back for a bigger ship. Half an hour, not more! It was all gone.\nShift change. Counter code on the back.",
      tells: [...tells("wreck"), "keystone-terminals.counter"],
    },
    { text: "Turn: Thursday. Dishes: whoever reads this." },
  ],
};

export const HEARD: Readonly<Record<string, HeardTalk>> = {
  "wharf-ice": {
    station: "keystone",
    people: ["keystone.berth-steward", "keystone.wharf-loader"],
    topic: ICE,
    lines: [
      "Did the last hauler get through the ice?",
      "It did. The patrol was right behind it.",
      "And the pirates?",
      "Ran. They always run when the patrol shoots.",
    ],
    tells: tells("patrol"),
  },
  "gate-ice": {
    station: "keystone",
    people: ["keystone.arrivals-gate", "keystone.arrivals-baggage"],
    topic: ICE,
    lines: [
      "Another captain who wants to cross the ice alone!",
      "With goods aboard?",
      "A full hold.",
      "Then the pirates will ask for it. Empty ships they let pass.",
      "Can you check the manifest for me? I forgot the counter code.",
      "Once, quietly. Here’s the code. Don’t make me repeat it.",
    ],
    tells: [...tells("cargo"), "keystone-terminals.counter"],
  },
};
