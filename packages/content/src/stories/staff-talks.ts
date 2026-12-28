/**
 * What the people at the machines and desks of a station say. They sell nothing and give no work, so each
 * has a few lines of their own and no more. Whoever gets work or news moves to dialogues.ts.
 */
export interface StaffTalk {
  id: string;
  name: string;
  /** Of `npcProfile`. */
  person: string;
  hello: string;
  again: string;
  /** Said to somebody who comes back at once. */
  dry?: readonly string[];
  /** "How is the shift?" */
  work: string;
  /** "What should I see on this station?" */
  tip: string;
}

export const STAFF_TALKS: readonly StaffTalk[] = [
  {
    id: "store-keystone",
    name: "Clerk of the bonded store",
    person: "keystone.store-clerk",
    hello:
      "Bonded store. What stands behind the fence belongs to somebody who has not paid yet. It stays behind the fence, {player}.",
    again: "{player}. The fence is still there.",
    dry: [
      "Still behind the fence.",
      "I count them every evening, {player}. I know the number.",
      "You may look. Looking is free of duty.",
    ],
    work: "The red ones have waited for eleven months. I have started to say good night to them.",
    tip: "{place:keystone.inspect}. That is where most of my crates begin.",
  },
  {
    id: "traffic-one-keystone",
    name: "Traffic controller, first desk",
    person: "keystone.traffic-1",
    hello: "One moment. Hold at two hundred metres. Not you, {player}. Yes?",
    again: "Quick, {player}, I have three on approach.",
    dry: [
      "Two on approach now.",
      "{player}, if you were a ship I would put you in a queue.",
      "Hold. Yes, this time I mean you.",
    ],
    work: "Nobody has touched anybody today. That is the whole job.",
    tip: "Look out of the window in {place:keystone.wharf} when a big one comes in. From here it is only a dot.",
  },
  {
    id: "traffic-two-keystone",
    name: "Traffic controller, second desk",
    person: "keystone.traffic-2",
    hello:
      "Thirty years at this desk, {player}. I have never flown. People find that strange.",
    again: "{player}. Did you signal before you turned?",
    dry: [
      "You did not signal, did you.",
      "I see everything on this screen, {player}. Also how you park.",
      "Go and fly somewhere. It gives me something to do.",
    ],
    work: "Dots. They come, they go. I know some of them by the way they brake.",
    tip: "{place:keystone.view}. I like to see something move that is not my fault.",
  },
  {
    id: "freight-control-keystone",
    name: "Freight controller of Keystone",
    person: "keystone.freight-control",
    hello:
      "If this is about a late crate, it is not late. The timetable is early.",
    again: "What is late now, {player}?",
    dry: [
      "It is still not late.",
      "I have a list of people who ask twice, {player}.",
      "Ask the lift. It listens better.",
    ],
    work: "Four lifts, six belts, and one of them always has a cough. Today it is the third.",
    tip: "{place:keystone.belts}. Do not stand on them. Somebody always stands on them.",
  },
  {
    id: "office-keystone",
    name: "Clerk in the administration",
    person: "keystone.office-clerk",
    hello:
      "Oh, a visitor! Mind the stack on the left, {player}. That is this week. The one on the right is last year.",
    again: "{player}! Sit down, if you can find a chair under the paper.",
    dry: [
      "I have moved a stack for you, {player}. That is a sign of trust.",
      "You could stay and stamp something. No? Nobody ever does.",
      "I am beginning to file you under regular visitors.",
    ],
    work: "I found the bottom of a drawer today. I had always wondered what colour it was.",
    tip: "Have your lunch in {place:keystone.canteen}. I do, every day, and I have not been bored by it yet.",
  },
  {
    id: "reactor-keystone",
    name: "Reactor operator",
    person: "keystone.reactor-operator",
    hello:
      "Everything is where it should be, {player}. Please be the same. The yellow line.",
    again: "{player}. The line has not moved.",
    dry: [
      "Neither has the needle.",
      "If I stand up quickly, {player}, you should too.",
      "It hums in B flat. When it changes the note, I put down my cup.",
    ],
    work: "Dull. You want a dull shift from the person in this chair.",
    tip: "Any lamp. I make those.",
  },
  {
    id: "air-keystone",
    name: "Plant hand in air and water",
    person: "keystone.air-hand",
    hello:
      "Take a deep breath, {player}. Good? That was mine. You are welcome!",
    again: "{player}! Still breathing, I hear. Lovely.",
    dry: [
      "In. And out. You do it very well.",
      "You are breathing twice as much as the others, {player}. I can see it on the dial.",
      "I will name a filter after you.",
    ],
    work: "One filter was full of glitter this morning. There was a party in {place:keystone.zenith}. The filters always know.",
    tip: "The trees in {place:keystone.atrium}. They do the same work as I do, and they never take a break.",
  },
  {
    id: "refinery-keystone",
    name: "Plant hand in the refinery",
    person: "keystone.refinery-hand",
    hello: "It is hot. It is loud. It is early. Was there anything else?",
    again: "Oh. {player}.",
    dry: [
      "Still hot.",
      "Still loud.",
      "I have been told that it is not early, {player}. I do not believe it.",
    ],
    work: "Rock in at the top, metal out at the bottom. I stand in the middle.",
    tip: "Somewhere with a chair.",
  },
  {
    id: "factory-keystone",
    name: "Plant hand on the factory floor",
    person: "keystone.factory-hand",
    hello:
      "Sleeves up, hair back, hands off the belt. Now you know the rules, {player}.",
    again: "{player}. Hands where the belt is not.",
    dry: [
      "Count your fingers. Ten? Good.",
      "The machine has right of way. Always.",
      "You again. The belt goes round less often.",
    ],
    work: "On time to the minute. Ask me again when somebody drops a spanner into it.",
    tip: "{place:keystone.refinery} first, then here. It is the same metal, only better behaved.",
  },
  {
    id: "recycling-keystone",
    name: "Plant hand in recycling",
    person: "keystone.recycling-hand",
    hello: "Do not throw anything away, {player}! Well, do. But throw it here.",
    again: "{player}! Have you brought me something broken?",
    dry: [
      "Nothing broken? Come back when you have flown a little.",
      "I once found a whole boot in here. Then the other one. A good week.",
      "I had half a door this morning, {player}. I have plans for it.",
    ],
    work: "Somebody threw away a perfectly good lamp. It is my lamp now.",
    tip: "{place:keystone.shops}. Half of what they build with was here first. I wave at it.",
  },
  {
    id: "refit-keystone",
    name: "Mechanic in the refit dock",
    person: "keystone.refit-hand",
    hello:
      "Mind your head, that plate weighs more than you do. What is it, {player}?",
    again: "{player}. Talk while I work.",
    dry: [
      "I am still working.",
      "If you want to stand there, hold this. No, not like that.",
      "The plate is not getting lighter, {player}.",
    ],
    work: "New ribs, old skin. The cables are open since yesterday, and nobody will tell me what the blue one does.",
    tip: "{place:keystone.refitgal}, up behind the glass. You see the whole dock from there, and I cannot hear you.",
  },
  {
    id: "parts-keystone",
    name: "Mechanic in the ship part workshops",
    person: "keystone.parts-hand",
    hello:
      "Everything here goes on a ship, {player}. Some of it goes on twice.",
    again: "{player}. It fits. I checked.",
    dry: [
      "I checked again. It fits.",
      "There is one bolt left over. There is always one bolt left over.",
      "Do not ask about the bolt, {player}.",
    ],
    work: "Measured twice, cut once. Then somebody changed the drawing.",
    tip: "{place:keystone.hall}. That is what it looks like when people like me are finished.",
  },
  {
    id: "suits-keystone",
    name: "Suit fitter in the lockers",
    person: "keystone.suit-fitter",
    hello:
      "Arms up, {player}! No? People always do it when I say it. You are a medium with long legs.",
    again: "{player}! Has the medium grown?",
    dry: [
      "You are still a medium, {player}.",
      "Arms up. I had to try.",
      "I could do this all day. I do.",
    ],
    work: "Eight seals, eight hoses, not one hiss. Music!",
    tip: "If you want a suit of your own, they have them in {place:keystone.eva-shop}. These here stay with the station. I have grown fond of them.",
  },
  {
    id: "medic-keystone",
    name: "Medic of Keystone",
    person: "keystone.medic",
    hello:
      "Come in, {player}. You are walking, you are talking. That is already better than most who come through that door.",
    again: "Hello, {player}. Everything still where it belongs?",
    dry: [
      "Then I am content, {player}.",
      "You may simply visit. People forget that.",
      "Drink some water. It is what I say when I do not know what to say.",
    ],
    work: "Quiet. One burnt hand from {place:keystone.food}, and somebody who had fallen out of love. I gave both of them tea.",
    tip: "Sit under the trees in {place:keystone.atrium} for ten minutes. It does more than most things in my cabinet.",
  },
  {
    id: "counter-hand-keystone",
    name: "Clerk at the public counter",
    person: "keystone.counter-clerk",
    hello:
      "Next. That is you, {player}. Form, question or complaint? I have three trays.",
    again: "{player}. Which tray today?",
    dry: [
      "You are next again. Congratulations.",
      "The tray for complaints is the deep one.",
      "I can offer you a number, {player}. It is seven.",
    ],
    work: "Forty people since breakfast. Thirty-nine asked for the way to {place:keystone.arrivals}. One asked how I was.",
    tip: "Start in {place:keystone.atrium} and read the signs. Then you do not need me. That is not an insult to the signs.",
  },
  {
    id: "hotel-keystone",
    name: "Receptionist of the capsule hotel",
    person: "keystone.hotel-host",
    hello:
      "Welcome to the capsule hotel, {player}! Every capsule is taken tonight, I am so sorry. They are very small, if that is a comfort.",
    again: "{player}! Still full, and still very small.",
    dry: [
      "Still full, {player}, and I have looked under every pillow.",
      "You may listen to them snore. That is free of charge.",
      "Shh. Number nine has the early shift.",
    ],
    work: "All asleep and nobody fell out. A perfect night, whatever time it is.",
    tip: "Go up to {place:keystone.zenith} for the view. And if you sing on the way back, please sing softly.",
  },
  {
    id: "tanks-tumbe",
    name: "Fuel hand in the tank room of Tumbe",
    person: "tumbe.tank-hand",
    hello:
      "Two tanks, {player}. The left one is full, and the right one says that it is full. I stand here because of the right one.",
    again: "{player}. The right one still says it is full.",
    dry: [
      "I knocked on it. It sounds full.",
      "I knocked again. Now I am not sure.",
      "Do not knock, {player}. That is my job.",
    ],
    work: "I look at a needle. When it moves, I look at it more.",
    tip: "Buy your fuel out on {place:tumbe.quay}. In here you can only look at it. In {place:tumbe.hall} there is soup.",
  },
];
