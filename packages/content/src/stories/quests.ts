/**
 * The quests of the game (#879), as data. Authored defaults, as in reactions.ts: a published quest of
 * the same id takes the place of one. Rewards are first proposals, not yet tested with players.
 * Only the server reads this folder.
 */
import type { Condition, Quest } from "@sidereal/scripting/rules";

import { keepsakeQuests } from "./keepsakes";
import { GUN_JOBS } from "./keepsake-guns";
import { SUIT_JOBS } from "./keepsake-suits";

const ON_KEYSTONE: Condition = { is: "on-station", station: "keystone" };
const HAS_BERTH: Condition = {
  any: [{ is: "berth", station: "keystone", state: "asked" }, ON_KEYSTONE],
};
/** The ship is held at a berth there, or they have left it already. */
const ARRIVED: Condition = {
  any: [{ is: "berth", station: "keystone", state: "held" }, ON_KEYSTONE],
};
/** Has work from somebody on Keystone. When the round is switched off, nobody waits for it. */
const HAS_WORK: Condition = {
  any: [
    { not: { is: "quest", quest: "find-your-feet", state: "free" } },
    { is: "quest", quest: "patrol-federation", state: "active" },
    { is: "quest", quest: "patrol-federation", state: "ready" },
  ],
};

const IN_PORT: Condition = { is: "on-station", station: "nelcynda" };
const PORT_BERTH: Condition = {
  any: [{ is: "berth", station: "nelcynda", state: "asked" }, IN_PORT],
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
        when: { any: [{ is: "at-helm" }, HAS_BERTH] },
        leads: "helm",
        text: "Walk to the bridge. Point at the helm chair to sit down",
      },
      {
        id: "berth",
        kind: "until",
        when: HAS_BERTH,
        leads: "station:keystone",
        text: "Request docking at KEYSTONE",
      },
      {
        id: "dock",
        kind: "until",
        when: ARRIVED,
        needs: HAS_BERTH,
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
        needs: ARRIVED,
        leads: "place:keystone.general",
        text: "Leave your ship and follow the line to {person:keystone.general}",
      },
      {
        id: "work",
        kind: "until",
        when: HAS_WORK,
        needs: ARRIVED,
        leads: "person:keystone.general",
        text: "Ask {person:keystone.general} for work",
      },
    ],
    reward: { experience: 40 },
  },
  "port-message": {
    name: "Two green lights",
    summary:
      "Take the fuel hand’s message from the fuel counter to the {place:nelcynda.workshop}. Bring back the reply.",
    giver: "nelcynda.outpost-trader",
    level: 1,
    begins: "new-character",
    ends: "last-step",
    steps: [
      {
        id: "helm",
        kind: "until",
        when: { any: [{ is: "at-helm" }, PORT_BERTH] },
        leads: "helm",
        text: "Walk to the bridge. Point at the helm chair to sit down",
      },
      {
        id: "berth",
        kind: "until",
        when: PORT_BERTH,
        leads: "station:nelcynda",
        text: "Request a pad at NELCYNDA. Follow the lights and hold fire both ways.",
      },
      {
        id: "dock",
        kind: "until",
        when: {
          any: [{ is: "berth", station: "nelcynda", state: "held" }, IN_PORT],
        },
        needs: PORT_BERTH,
        leads: "station:nelcynda",
        text: "Land on the pad, then take the lift up to the counters",
      },
      {
        id: "message",
        kind: "talk",
        person: "nelcynda.outpost-trader",
        text: "Ask {person:nelcynda.outpost-trader} for the message at the fuel counter",
      },
      {
        id: "reply",
        kind: "talk",
        person: "nelcynda.freight",
        text: "Tell {person:nelcynda.freight} about the two green lights",
      },
      {
        id: "back",
        kind: "talk",
        person: "nelcynda.outpost-trader",
        text: "Tell {person:nelcynda.outpost-trader} the spare pipe is holding",
      },
    ],
    reward: { experience: 40 },
  },
  "port-round": {
    name: "Find it in the dark",
    summary:
      "{person:nelcynda.outpost-trader} sends nobody out who gets lost between the bar and the doctor. Meet the people one needs here, and come back.",
    giver: "nelcynda.outpost-trader",
    level: 1,
    // One errand at a time: the message goes first.
    when: {
      not: { is: "quest", quest: "port-message", state: "active" },
    },
    steps: [
      {
        id: "bar",
        kind: "talk",
        person: "nelcynda.bar-hand",
        text: "Say hello to {person:nelcynda.bar-hand} at the bar",
      },
      {
        id: "workshop",
        kind: "talk",
        person: "nelcynda.freight",
        text: "Talk to {person:nelcynda.freight} in the {place:nelcynda.workshop}",
      },
      {
        id: "doctor",
        kind: "talk",
        person: "nelcynda.port-clinic",
        text: "Find {person:nelcynda.port-clinic} behind the green tube",
      },
    ],
    reward: { credits: 200, experience: 60 },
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
        text: "Talk to {person:keystone.freight} at the FREIGHT EXCHANGE",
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
        leads: "person:keystone.kiosk-2",
        text: "Bring two medkits to the quartermaster",
      },
    ],
    reward: {
      credits: 150,
      chits: { faction: "federation", amount: 15 },
      experience: 40,
    },
  },
  // Short jobs. Each comes again after a while, and each can go wrong without costing anything.
  "hot-noodles": {
    name: "Noodles for the checkpoint",
    summary:
      "{person:keystone.crew-checkpoint} is not allowed to leave the checkpoint and is hungry. {person:keystone.noodle-bar} wants the box there while it is still hot.",
    giver: "keystone.noodle-bar",
    level: 1,
    repeatMinutes: 20,
    gives: [{ item: "cargo-box", count: 1 }],
    minutes: 4,
    fails: ["fallen"],
    steps: [
      {
        id: "deliver",
        kind: "talk",
        person: "keystone.crew-checkpoint",
        takes: { item: "cargo-box", count: 1 },
        text: "Bring the food box to the guard at the crew checkpoint",
      },
    ],
    reward: { credits: 80, experience: 15 },
  },
  "wharf-papers": {
    name: "One signature short",
    summary:
      "A hauler waits at the wharf because a form is not signed. {person:keystone.cargo-inspector} has to sign it, and {person:keystone.berth-steward} has to have it.",
    giver: "keystone.freight",
    level: 1,
    repeatMinutes: 30,
    gives: [{ item: "data-pad", count: 1 }],
    minutes: 10,
    steps: [
      {
        id: "sign",
        kind: "talk",
        person: "keystone.cargo-inspector",
        text: "Have the form signed by the cargo inspector",
      },
      {
        id: "deliver",
        kind: "talk",
        person: "keystone.berth-steward",
        takes: { item: "data-pad", count: 1 },
        text: "Give the form to the berth steward on the wharf",
      },
    ],
    reward: { credits: 120, experience: 20 },
  },
  "ore-for-the-belts": {
    name: "Ten pieces of ore",
    summary:
      "The belts to the refinery run empty, and {person:keystone.cargo-loader} is the one who has to listen to it. Bring {item:iron-ore|ten pieces of iron ore} from the asteroid field south-east of the station. Your ship needs a mining laser for it, and {person:keystone.guns-and-shields} sells small ones.",
    giver: "keystone.cargo-loader",
    level: 1,
    repeatMinutes: 60,
    steps: [
      {
        id: "ore",
        kind: "bring",
        item: "iron-ore",
        count: 10,
        text: "Bring ten pieces of iron ore in your pack",
      },
    ],
    reward: { credits: 200, experience: 40 },
  },
  "wreck-parts": {
    name: "Before somebody else does",
    summary:
      "{person:keystone.ship-hall} buys the stories of old ships, not the ships. Take four things out of a wreck and tell what is still good. Wrecks lie where ships have fought, and some scrap hangs between the rocks of the asteroid field. Go out to them in a suit, or pull them in with a tractor beam. You keep what you find.",
    giver: "keystone.ship-hall",
    level: 1,
    repeatMinutes: 45,
    fails: ["fallen"],
    steps: [
      {
        id: "salvage",
        kind: "deed",
        deed: "salvage",
        count: 4,
        leads: "field:keystone.ship-hall",
        text: "Take four things out of wrecks or scrap",
      },
    ],
    reward: { credits: 250, experience: 50 },
  },
  "range-wager": {
    name: "Five in ten minutes",
    summary:
      "{person:keystone.kiosk-9} has lost a bet about the drones in {place:keystone.arena} and would like to win one. The console in front of the arena sends them in. Shoot down five of them within ten minutes.",
    giver: "keystone.kiosk-9",
    level: 1,
    repeatMinutes: 30,
    minutes: 10,
    fails: ["fallen"],
    steps: [
      {
        id: "drones",
        kind: "deed",
        deed: "arena-drone",
        count: 5,
        place: "keystone.arena",
        text: "Order drones at the console of the arena and shoot down five",
      },
    ],
    reward: { credits: 200, experience: 40 },
  },
  "leaking-pipe": {
    name: "It only drips",
    summary:
      "Two pipes under the station lose pressure. {person:keystone.power} cannot leave the shop. You need {item:patch-kit|two patch kits}, and some patience at each pipe. {person:keystone.eva} sells the kits.",
    giver: "keystone.power",
    level: 1,
    repeatMinutes: 45,
    steps: [
      {
        id: "refinery",
        kind: "visit",
        place: "keystone.refinery",
        takes: { item: "patch-kit", count: 1 },
        seconds: 20,
        leads: "person:keystone.eva",
        text: "Close the leak in the refinery with a patch kit, and wait until it holds",
      },
      {
        id: "belts",
        kind: "visit",
        place: "keystone.belts",
        takes: { item: "patch-kit", count: 1 },
        seconds: 20,
        leads: "person:keystone.eva",
        text: "Close the leak at the belts with a patch kit, and wait until it holds",
      },
    ],
    reward: { credits: 280, experience: 40 },
  },
  "three-bottles": {
    name: "Three bottles, no questions",
    summary:
      "{person:keystone.kiosk-4} wants {item:contraband-bilgefire|three bottles} that are not allowed on this station. The machine in {place:keystone.mess} has more buttons than it has drinks. If a scan finds them on you, the bottles are gone, you pay the fine, and the deal is off.",
    giver: "keystone.kiosk-4",
    level: 1,
    repeatMinutes: 120,
    fails: ["caught"],
    steps: [
      {
        id: "bottles",
        kind: "bring",
        item: "contraband-bilgefire",
        count: 3,
        text: "Bring three bottles past the guards to the arrivals hall",
      },
    ],
    reward: { credits: 250, experience: 50 },
  },
  "gun-platform": {
    name: "One platform less",
    summary:
      "Somebody left gun platforms out there, switched on. {faction:security} pays for every one that stops. They are heavily armoured and they shoot back, so keep moving. When one is gone, somebody puts it back in order within the hour.",
    giver: "keystone.arrivals-baggage",
    level: 1,
    repeatMinutes: 1440,
    fails: ["fallen"],
    steps: [
      {
        id: "platform",
        kind: "deed",
        deed: "gun-platform",
        count: 1,
        leads: "gun-platform",
        text: "Destroy a gun platform",
      },
    ],
    reward: { credits: 500, experience: 90 },
  },
  "kits-for-the-berths": {
    name: "Made here, used here",
    summary:
      "Every berth needs a {item:patch-kit} on the wall, and four hooks are empty. {person:keystone.berth-steward} wants four kits from our own machines. One {item:alloy-sheet} and one {item:pressure-seal} make two, and {person:keystone.hull-and-paint} sells both.",
    giver: "keystone.berth-steward",
    level: 1,
    repeatMinutes: 60,
    steps: [
      {
        id: "make",
        kind: "deed",
        deed: "batch",
        item: "patch-kit",
        count: 2,
        place: "keystone.factory",
        text: "Have a machine in the factory make patch kits, two batches",
      },
      {
        id: "bring",
        kind: "bring",
        item: "patch-kit",
        count: 4,
        text: "Bring four patch kits to the berth steward",
      },
    ],
    reward: { credits: 170, experience: 40 },
  },
  // Tumbe, the outpost behind the gate. What is asked for there can be done there, but for one errand.
  "ice-for-the-pumps": {
    name: "Ice, not snow",
    summary:
      "The pumps on Tumbe need water, and water comes there as ice. {person:tumbe.fuel-hand} wants {item:water-ice|ten pieces of ice} from the rocks at Gregale, north of the gate. Your ship needs a mining laser for it: a small one is enough.",
    giver: "tumbe.fuel-hand",
    level: 1,
    repeatMinutes: 60,
    steps: [
      {
        id: "cut",
        kind: "deed",
        deed: "mine",
        item: "water-ice",
        count: 10,
        text: "Cut ten pieces of ice out of the rocks at Gregale",
      },
      {
        id: "ice",
        kind: "bring",
        item: "water-ice",
        count: 10,
        text: "Take ten pieces out of the crate in your ship and bring them to the fuel hand",
      },
    ],
    reward: { credits: 240, experience: 40 },
  },
  "toll-at-the-rocks": {
    name: "Toll at the rocks",
    summary:
      "A pirate waits at the ice rocks of Gregale for ships with cargo. The haulers have put money together for whoever makes it give up. {person:tumbe.fuel-hand} keeps it. What lies in the wreck is yours as well.",
    giver: "tumbe.fuel-hand",
    level: 1,
    repeatMinutes: 1440,
    steps: [
      {
        id: "pirate",
        kind: "deed",
        deed: "pirate",
        count: 1,
        leads: "field:tumbe.fuel-hand",
        text: "Make a pirate at the ice rocks give up",
      },
    ],
    reward: { credits: 500, experience: 90 },
  },
  "something-knocks": {
    name: "Something knocks",
    summary:
      "Something knocks in the pipes of Tumbe, and in the plant room it sounds as if it came from everywhere. {person:tumbe.plant-hand} wants to know in which room it is loudest.",
    giver: "tumbe.plant-hand",
    level: 1,
    repeatMinutes: 45,
    steps: [
      {
        id: "quay",
        kind: "visit",
        place: "tumbe.quay",
        seconds: 10,
        text: "Stand still on the fuel quay and listen",
      },
      {
        id: "bunks",
        kind: "visit",
        place: "tumbe.bunks",
        seconds: 10,
        text: "Listen in the bunk room",
      },
      {
        id: "wash",
        kind: "visit",
        place: "tumbe.wash",
        seconds: 10,
        text: "Listen in the wash room",
      },
    ],
    reward: { credits: 130, experience: 20 },
  },
  "floor-of-ships": {
    name: "A pad made of ships",
    summary:
      "The landing pad of Tumbe is made of ships that did not come back, and three plates are missing. Take three things out of wrecks and tell {person:tumbe.freight} where the good metal lies. Wrecks lie where ships have fought, as at the ice rocks of Gregale, and there is scrap in asteroid fields. Go out to them in a suit, or pull them in with a tractor beam. You keep what you find.",
    giver: "tumbe.freight",
    level: 1,
    repeatMinutes: 45,
    fails: ["fallen"],
    steps: [
      {
        id: "salvage",
        kind: "deed",
        deed: "salvage",
        count: 3,
        text: "Take three things out of wrecks or scrap",
      },
    ],
    reward: { credits: 260, experience: 50 },
  },
  "paid-for-three": {
    name: "Paid for three",
    summary:
      "{person:tumbe.outpost-trader} has paid for three loads, and two came through the gate. {person:keystone.berth-steward} on the wharf of Keystone sees every hauler come and go. Show the papers there, and bring the answer back.",
    giver: "tumbe.outpost-trader",
    level: 1,
    gives: [{ item: "data-pad", count: 1 }],
    steps: [
      {
        id: "ask",
        kind: "talk",
        person: "keystone.berth-steward",
        takes: { item: "data-pad", count: 1 },
        text: "Show the papers to the berth steward on Keystone",
      },
    ],
    reward: { credits: 400, experience: 80 },
  },
  // One story in four jobs. Each opens the next, and nothing in it can be lost for good.
  "short-weight": {
    name: "Short weight",
    summary:
      "A crate comes through every second week. On the form it weighs forty kilos, on the scales thirty-one. {person:keystone.freight} wants to know which of the two is wrong.",
    giver: "keystone.freight",
    level: 1,
    gives: [{ item: "data-pad", count: 1 }],
    steps: [
      {
        id: "scales",
        kind: "visit",
        place: "keystone.inspect",
        seconds: 10,
        text: "Watch the scales in Cargo inspection",
      },
      {
        id: "list",
        kind: "talk",
        person: "keystone.cargo-inspector",
        takes: { item: "data-pad", count: 1 },
        text: "Show the list to the cargo inspector",
      },
    ],
    reward: { credits: 120, experience: 30 },
  },
  "night-shift": {
    name: "Nobody moved it",
    summary:
      "The scales are right. So somebody opens the crate on the way. {person:keystone.cargo-inspector} would like a pair of eyes that nobody here knows yet.",
    giver: "keystone.cargo-inspector",
    level: 1,
    when: { is: "quest", quest: "short-weight", state: "done" },
    steps: [
      {
        id: "street",
        kind: "visit",
        place: "keystone.street",
        seconds: 20,
        text: "Wait on Freight Street and watch the crates",
      },
      {
        id: "lift",
        kind: "visit",
        place: "keystone.flift",
        text: "Follow the crate to the freight lift",
      },
      {
        id: "loader",
        kind: "talk",
        person: "keystone.cargo-loader",
        hidden: true,
        text: "Talk to the loader at the lift",
      },
    ],
    reward: { credits: 160, experience: 40 },
  },
  "second-slot": {
    name: "The second slot",
    summary:
      "{person:keystone.cargo-loader} is paid to put a crate into the second slot of a hauler and to forget it. Today the back hurts. Carry it for them, and see where it goes.",
    giver: "keystone.cargo-loader",
    level: 1,
    when: { is: "quest", quest: "night-shift", state: "done" },
    gives: [{ item: "cargo-box", count: 1 }],
    minutes: 6,
    fails: ["fallen"],
    steps: [
      {
        id: "carry",
        kind: "talk",
        person: "keystone.wharf-loader",
        takes: { item: "cargo-box", count: 1 },
        text: "Carry the crate to the loader on the wharf",
      },
    ],
    reward: { credits: 200, experience: 60 },
  },
  "no-address": {
    name: "No address",
    summary:
      "The hauler has a crate, a time and no address. On the lid is a sign that nobody at the exchange has seen before. {person:keystone.freight} wants you to ask two people who have been here longer.",
    giver: "keystone.freight",
    level: 1,
    when: { is: "quest", quest: "second-slot", state: "done" },
    steps: [
      {
        id: "quartermaster",
        kind: "talk",
        person: "keystone.orion-quartermaster",
        text: "Describe the sign to the quartermaster",
      },
      {
        id: "bar",
        kind: "talk",
        person: "keystone.zenith-bar",
        text: "Ask about it at the Zenith bar",
      },
    ],
    reward: {
      credits: 300,
      experience: 120,
      items: [{ item: "medkit", count: 2 }],
    },
  },
  /**
   * The pattern for the themed armour sets (wiki `Design/Features/Proposed/Unique Armour`): one quest
   * for one set, once for each character, and all eight pieces with the report. The largest piece
   * comes first, so that they find room.
   */
  "last-orders": {
    name: "Five drinks late",
    about:
      "The one source of the set of armour that this bar left behind. A box with five drinks for five regulars of a bar that has closed.",
    summary:
      "Five drinks for five regulars of a bar that closed before it poured. Bring all five before the old sign goes out. What hangs under the sign is yours.",
    giver: "keystone.zenith-bar",
    level: 8,
    when: { is: "quest", quest: "find-your-feet", state: "done" },
    gives: [{ item: "cargo-box", count: 1 }],
    minutes: 12,
    fails: ["fallen"],
    steps: [
      {
        id: "coffee",
        kind: "talk",
        person: "keystone.wharf-loader",
        text: "Bring the coffee to the loader on the wharf",
      },
      {
        id: "tea",
        kind: "talk",
        person: "keystone.berth-steward",
        text: "Bring the tea to the berth steward",
      },
      {
        id: "water",
        kind: "talk",
        person: "keystone.crew-checkpoint",
        text: "Bring the water to the guard at the crew checkpoint",
      },
      {
        id: "fizz",
        kind: "talk",
        person: "keystone.power",
        text: "Bring the citrus fizz to the power shop",
      },
      {
        id: "tonic",
        kind: "visit",
        place: "keystone.eastgal",
        takes: { item: "cargo-box", count: 1 },
        seconds: 15,
        hidden: true,
        text: "Leave the last glass in the East gallery and wait",
      },
    ],
    reward: {
      experience: 150,
      items: [
        { item: "wardrobe-epic-nightshift-back", count: 1 },
        { item: "wardrobe-epic-nightshift-chest", count: 1 },
        { item: "wardrobe-epic-nightshift-legs", count: 1 },
        { item: "wardrobe-epic-nightshift-helmet", count: 1 },
        { item: "wardrobe-epic-nightshift-boots", count: 1 },
        { item: "wardrobe-epic-nightshift-shoulders", count: 1 },
        { item: "wardrobe-epic-nightshift-gloves", count: 1 },
        { item: "wardrobe-epic-nightshift-belt", count: 1 },
      ],
    },
  },
  /** Check for people with developer rights only, exercising every step kind, a step condition, and quest music. */
  "quest-system-check": {
    name: "Quest system check",
    about:
      "Check for developers only, exercising visit, talk, buy, bring, step conditions and quest music.",
    summary:
      "Walk to {place:keystone.atrium}, speak with {person:keystone.freight}, buy {item:drink-water|water}, and bring it back to {person:keystone.general}.",
    giver: "keystone.general",
    level: 1,
    when: { is: "developer" },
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
        text: "Talk to {person:keystone.freight} at the FREIGHT EXCHANGE",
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
  ...keepsakeQuests(SUIT_JOBS),
  ...keepsakeQuests(GUN_JOBS),
};
