/**
 * The quests of the game (#879), as data. Authored defaults, as in reactions.ts: a published quest of
 * the same id takes the place of one. Rewards are first proposals, not yet tested with players.
 * Only the server reads this folder.
 */
import type { Condition, Quest } from "@sidereal/scripting/rules";

const ON_KEYSTONE: Condition = { is: "on-station", station: "keystone" };
/** Has work from somebody on Keystone. When the round is switched off, nobody waits for it. */
const HAS_WORK: Condition = {
  any: [
    { not: { is: "quest", quest: "find-your-feet", state: "free" } },
    { is: "quest", quest: "patrol-federation", state: "active" },
    { is: "quest", quest: "patrol-federation", state: "ready" },
  ],
};

export const QUESTS: Readonly<Record<string, Quest>> = {
  /** Leads a new player from the first room of their ship to the first person with work. Each step
   * also counts for somebody who is further already: docked, on the station, or working. */
  "first-job": {
    name: "Your first job",
    about:
      "Given to every new character. Leads from the helm of the starter ship to Keystone and to the first person who has work.",
    summary:
      "The ship is yours, and you have a little money. What you need is work. {person:keystone.general} at {place:keystone.general} on Keystone has some.",
    giver: "keystone.general",
    level: 1,
    begins: "new-character",
    ends: "last-step",
    steps: [
      {
        id: "helm",
        kind: "until",
        when: {
          any: [
            { is: "at-helm" },
            { is: "berth", station: "keystone", state: "asked" },
            ON_KEYSTONE,
          ],
        },
        leads: "helm",
        text: "Walk to the bridge and sit down at the helm",
      },
      {
        id: "berth",
        kind: "until",
        when: {
          any: [
            { is: "berth", station: "keystone", state: "asked" },
            ON_KEYSTONE,
          ],
        },
        leads: "station:keystone",
        text: "Ask Keystone for a berth",
      },
      {
        id: "dock",
        kind: "until",
        when: {
          any: [
            { is: "berth", station: "keystone", state: "held" },
            ON_KEYSTONE,
          ],
        },
        leads: "station:keystone",
        text: "Fly to your berth and dock",
      },
      {
        id: "shop",
        kind: "until",
        when: {
          any: [
            { all: [ON_KEYSTONE, { is: "in-room", rooms: ["general"] }] },
            HAS_WORK,
          ],
        },
        leads: "place:keystone.general",
        text: "Leave the ship and walk to General goods",
      },
      {
        id: "work",
        kind: "until",
        when: HAS_WORK,
        leads: "person:keystone.general",
        text: "Talk to the shopkeeper and take the work",
      },
    ],
    reward: { experience: 40 },
  },
  "patrol-federation": {
    name: "Patrol around the station",
    summary:
      "Fly to four points around the station and slow down at each one. {faction:federation} wants everybody to see that somebody looks.",
    giver: "keystone.orion-quartermaster",
    level: 1,
    job: "patrol-federation",
  },
  "find-your-feet": {
    name: "Find your feet",
    summary:
      "Keystone is large, and {person:keystone.general} is tired of telling the way. Have a look round, say hello, and come back.",
    giver: "keystone.general",
    level: 1,
    steps: [
      {
        id: "atrium",
        kind: "visit",
        place: "keystone.atrium",
        text: "Walk to the Atrium",
      },
      {
        id: "freight",
        kind: "talk",
        person: "keystone.freight",
        text: "Talk to the clerk at the Freight exchange",
      },
      {
        id: "gallery",
        kind: "visit",
        place: "keystone.ring",
        text: "Take a lift or the stairs up to the Atrium gallery",
      },
    ],
    reward: { credits: 200, experience: 60 },
  },
  "locker-stock": {
    name: "A locker without medkits",
    summary:
      "The last patrol came back hungry and with bruises. {person:keystone.orion-quartermaster} needs {item:medkit|two medkits} for the locker, and does not ask where they come from.",
    giver: "keystone.orion-quartermaster",
    level: 1,
    // Somebody who has flown for them before.
    when: { is: "standing", faction: "federation", atLeast: 20 },
    steps: [
      {
        id: "medkits",
        kind: "bring",
        item: "medkit",
        count: 2,
        text: "Bring two medkits to the quartermaster",
      },
    ],
    reward: {
      credits: 150,
      chits: { faction: "federation", amount: 15 },
      experience: 40,
    },
  },
  /** Tester-only check exercising every step kind, a step condition, and quest music. */
  "quest-system-check": {
    name: "Quest system check",
    about:
      "Tester-only verification quest exercising visit, talk, buy, bring, step conditions and quest music.",
    summary:
      "Walk to {place:keystone.atrium}, speak with {person:keystone.freight}, buy {item:drink-water|water}, and bring it back to {person:keystone.general}.",
    giver: "keystone.general",
    level: 1,
    when: { is: "tester" },
    steps: [
      {
        id: "visit",
        kind: "visit",
        place: "keystone.atrium",
        when: { not: { is: "weapon-raised" } },
        text: "Walk to the Atrium with weapons holstered",
      },
      {
        id: "talk",
        kind: "talk",
        person: "keystone.freight",
        text: "Talk to the clerk at the Freight exchange",
      },
      {
        id: "buy",
        kind: "buy",
        item: "drink-water",
        count: 1,
        text: "Buy water at a station counter",
      },
      {
        id: "bring",
        kind: "bring",
        item: "drink-water",
        count: 1,
        music: "27-story-v01",
        text: "Bring the water back to the shopkeeper",
      },
    ],
    reward: { credits: 50, experience: 10 },
  },
};
