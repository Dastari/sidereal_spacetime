/**
 * The quests of the game (#879), as data. Authored defaults, as in reactions.ts: a published quest of
 * the same id takes the place of one. Rewards are first proposals, not yet tested with players.
 * Only the server reads this folder.
 */
import type { Quest } from "@sidereal/scripting/rules";

export const QUESTS: Readonly<Record<string, Quest>> = {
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
};
