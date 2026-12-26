/**
 * How people of a station react to a player (#879), as data. These are the authored defaults: a
 * published definition of the same id takes the place of one, and the server goes back to this one
 * when that is retired.
 *
 * Only the server reads this folder. The browser gets the line that is said and nothing else.
 */
import type { Behaviour } from "@sidereal/scripting/rules";

const MINUTE = 60_000;
/** The weapon is seen: say so and give eight seconds. Whoever was told lately hears it shorter. */
const told = [
  {
    on: "weapon-seen",
    when: { is: "remembers", key: "told-weapon", withinMinutes: 30 },
    do: [
      {
        do: "say",
        text: "Again? Put the weapon away, {player}.",
        tone: "warning",
        seconds: 8,
      },
      { do: "remember", key: "told-weapon" },
    ],
    go: "told",
  },
  {
    on: "weapon-seen",
    do: [
      {
        do: "say",
        text: "No drawn weapons here. Put it away, please.",
        tone: "warning",
        seconds: 8,
      },
      { do: "remember", key: "told-weapon" },
    ],
    go: "told",
  },
] as const satisfies Behaviour["states"][string]["rules"];

export const REACTIONS: Readonly<Record<string, Behaviour>> = {
  "reads-secretly": {
    name: "Reading what is not for visitors",
    about:
      "Whoever is seen is told so, and has to stop. Nothing else follows: no fine and no alarm.",
    by: "station-watch",
    start: "calm",
    states: {
      calm: {
        rules: [
          {
            on: "reading-seen",
            do: [
              { do: "stop-reading" },
              {
                do: "say",
                text: "That screen is not for visitors, {player}.",
                tone: "warning",
              },
            ],
            go: "told",
          },
        ],
      },
      told: {
        rules: [
          {
            on: "reading-seen",
            do: [
              { do: "stop-reading" },
              {
                do: "say",
                text: "Still not for visitors. We can both see the screen, you know.",
                tone: "warning",
              },
            ],
            go: "told",
          },
          { afterMs: 5 * MINUTE, go: "calm" },
        ],
      },
    },
  },
  "shots-heard": {
    name: "Shots on the station",
    about:
      "One shot is a word, a second one a plea to stop. Only whoever still goes on brings the alarm. Nobody is accused: a noise does not say who fired.",
    by: "station-watch",
    start: "calm",
    states: {
      calm: {
        rules: [
          {
            on: "shot-heard",
            do: [
              {
                do: "say",
                text: "Careful with that weapon. Somebody could get hurt.",
                tone: "calm",
              },
            ],
            go: "heard",
          },
          {
            on: "alarm",
            do: [
              {
                do: "say",
                text: "Security alarm near you. Stay clear and let the Watch work.",
                tone: "warning",
              },
            ],
            go: "alert",
          },
        ],
      },
      heard: {
        rules: [
          { on: "alarm", go: "calm" },
          {
            on: "shot-heard",
            afterMs: 2_500,
            do: [
              {
                do: "say",
                text: "Stop shooting, please. People live here.",
                tone: "warning",
              },
            ],
            go: "again",
          },
          { afterMs: 30_000, go: "calm" },
        ],
      },
      again: {
        rules: [
          { on: "alarm", go: "calm" },
          {
            on: "shot-heard",
            afterMs: 4_000,
            do: [
              { do: "raise-alarm" },
              {
                do: "say",
                text: "Shots on the station. Stay away from the noise and keep your hands free.",
                tone: "warning",
              },
            ],
            go: "alert",
          },
          { afterMs: 30_000, go: "calm" },
        ],
      },
      alert: {
        rules: [
          // More shots, more alarm, but not a second speech.
          {
            on: "shot-heard",
            afterMs: 6_000,
            do: [{ do: "raise-alarm" }],
            go: "alert",
          },
          {
            when: { not: { is: "alarm" } },
            afterMs: 3_000,
            do: [
              {
                do: "say",
                text: "The alarm is over. Thank you for staying clear.",
                tone: "calm",
              },
            ],
            go: "calm",
          },
        ],
      },
    },
  },
  "raised-weapon": {
    name: "Raised weapon in a public room",
    about:
      "A guard asks, gives eight seconds and then keeps the player in view. Nobody shoots for a drawn weapon alone.",
    by: "station-watch",
    start: "calm",
    states: {
      calm: { rules: told },
      told: {
        rules: [
          {
            on: "weapon-lowered",
            do: [{ do: "say", text: "Thank you. Move along.", tone: "calm" }],
            go: "watched",
          },
          // A camera turns away and back: the eight seconds go on meanwhile.
          { on: "out-of-sight", afterMs: 20_000, go: "calm" },
          {
            on: "weapon-seen",
            afterMs: 8_000,
            do: [
              {
                do: "say",
                text: "You had your chance. We are watching you until that weapon is away.",
                tone: "danger",
              },
              // What follows for whoever ignores the guard. To change it, change this action.
              { do: "watch-warn" },
            ],
            go: "reported",
          },
        ],
      },
      watched: { rules: [...told, { afterMs: MINUTE, go: "calm" }] },
      reported: {
        rules: [
          {
            on: "weapon-lowered",
            do: [{ do: "say", text: "Good. Keep it that way.", tone: "calm" }],
            go: "watched",
          },
          { on: "out-of-sight", afterMs: 20_000, go: "calm" },
          // The warning fades after ten seconds, so it is given again while the weapon is up.
          {
            on: "weapon-seen",
            afterMs: 9_000,
            do: [{ do: "watch-warn" }],
            go: "reported",
          },
        ],
      },
    },
  },
};
