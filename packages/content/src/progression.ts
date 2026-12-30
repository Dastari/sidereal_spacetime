import { tunedRow } from "./economy-factors";
/**
 * Every tuning number of character progress (#471): levels, experience, skill ranks and the points
 * tree. The rules that read them are in `@sidereal/sim/progression`; the server is the only one
 * that applies them. Values follow the owner-approved design of 2026-12-22 and may still move.
 */
export const FIRST_CONTACT = tunedRow(
  "progression",
  "Character creation",
  { standing: 10 },
  { standing: ["Starting faction standing", "points", 0, 100] },
  true,
);
export const PROGRESSION_REVISION = 1;

export const SKILL_IDS = [
  "combat",
  "medicine",
  "exploration",
  "piloting",
  "gunnery",
  "engineering",
  "industry",
  "hacking",
] as const;
export type SkillId = (typeof SKILL_IDS)[number];

export interface SkillDefinition {
  readonly id: SkillId;
  readonly name: string;
  /** What trains it today, or undefined while nothing in the game does. */
  readonly trainedBy?: string;
  /** A trained rank with no purchasable talent branch. */
  readonly rankOnly?: boolean;
  /** What one rank gives, in the words the player reads. */
  readonly perRank?: string;
}
export const SKILLS: readonly SkillDefinition[] = Object.freeze([
  { id: "combat", name: "Combat" },
  { id: "medicine", name: "Medicine" },
  {
    id: "exploration",
    name: "Exploration",
    trainedBy: "New map areas and first visits to stations",
    perRank: "Suit oxygen, power and jets last 1% longer",
  },
  {
    id: "piloting",
    name: "Piloting",
    trainedBy: "Patrols for a quartermaster",
    perRank: "Counts towards larger hull plans",
  },
  {
    id: "gunnery",
    name: "Gunnery",
    trainedBy: "Destroying ships and the Nore",
    perRank: "Ship guns you fire make 1% less heat",
  },
  {
    id: "engineering",
    name: "Engineering",
    trainedBy: "New parts, hull and rooms that your drones fit to a ship",
    perRank: "Counts towards larger hull plans",
  },
  {
    id: "industry",
    name: "Industry",
    trainedBy: "Mining, batches of your machines, and what you sell to a shop",
    perRank: "Batches you load the parts for finish 1% faster",
  },
  {
    id: "hacking",
    name: "Hacking",
    rankOnly: true,
    trainedBy: "Bypassing security on station terminals",
    perRank: "Rank 4 unlocks Hack Terminal without a tool",
  },
]);

export const LEVEL_DEFAULTS = Object.freeze<{
  max: number;
  base: number;
  perLevel: number;
  pointsPerLevel: number;
}>({
  max: 50,
  /** The step from level L to L + 1 costs `base + perLevel * L`. */
  base: 300,
  perLevel: 80,
  /** Skill points at level 1, and for each level after it. */
  pointsPerLevel: 1,
});
export const LEVELS = Object.freeze(
  tunedRow(
    "progression",
    "Level curve",
    LEVEL_DEFAULTS,
    {
      base: ["First step base", "XP", 1, 10000],
      perLevel: ["Extra per level", "XP", 1, 2000],
    },
    true,
  ),
);
export const RANK_DEFAULTS = Object.freeze<{ max: number; perRank: number }>({
  max: 10,
  /** Rank N costs `perRank * N` experience in that skill. */
  perRank: 1000,
});
export const SKILL_RANKS = Object.freeze(
  tunedRow(
    "progression",
    "Level curve",
    RANK_DEFAULTS,
    { perRank: ["Cost per skill rank", "XP", 10, 100000] },
    true,
  ),
);

export const PAY_DEFAULTS = Object.freeze<{
  hourlyLimit: number;
  dailyBonus: number;
}>({
  /** The first experience of each UTC day counts double towards the level. */
  dailyBonus: 1000,
  /** Most experience one hour can pay, before the daily bonus. */
  hourlyLimit: 1200,
});
export const EXPERIENCE = Object.freeze(
  tunedRow(
    "progression",
    "Experience",
    {
      ...PAY_DEFAULTS,
      mapArea: 5,
      /** New map areas pay only while the player has steered or walked in this time. */
      mapActiveMs: 600_000,
      station: 100,
      sentinel: 170,
      ship: Object.freeze(
        tunedRow(
          "destroyed",
          "Ship rewards",
          { S: 170, M: 250, L: 350, XL: 500 },
          {
            S: ["S ship destroyed", "XP", 0, 20000],
            M: ["M ship destroyed", "XP", 0, 20000],
            L: ["L ship destroyed", "XP", 0, 20000],
            XL: ["XL ship destroyed", "XP", 0, 20000],
          },
          true,
        ) as Record<string, number>,
      ),
      /** One owner's ships pay the same character once in this time, and the Sentinel likewise. */
      shipRepeatMs: 24 * 3_600_000,
      sentinelRepeatMs: 3_600_000,
      /** A finished batch, paid to whoever loaded its parts: the first of each recipe, then the rest. */
      firstBatch: 50,
      batch: 5,
      /** A machine goes on while its loader is away. It pays for this long after they last used it. */
      awayMs: 8 * 3_600_000,
      /** One patrol of a counter, paid with its credits. Its own waiting time keeps it from being farmed. */
      patrol: 150,
      /** Credits of a sale for one point. What was bought in a shop pays nothing. */
      saleCredits: 10,
      /** Kilograms of a vein for one point, paid when a laser has cut all of it. A rock is gone for days. */
      minedKg: 2,
      /** A kind of part, hull tile or room that is new on a ship, once per kind in this time: to take it
       * off and fit it again pays nothing. */
      fitPart: 20,
      fitPartRepeatMs: 24 * 3_600_000,
      /** Most people aboard the attacking ship who are paid for one kill. */
      crewLimit: 6,
    },
    {
      dailyBonus: ["Daily bonus pool", "XP", 0, 50000],
      hourlyLimit: ["Hourly limit", "XP", 0, 50000],
      mapArea: ["New map area", "XP", 0, 50000],
      station: ["First station visit", "XP", 0, 50000],
      sentinel: ["Sentinel destroyed", "XP", 0, 50000],
      firstBatch: ["First batch", "XP", 0, 50000],
      batch: ["Later batches", "XP", 0, 50000],
      patrol: ["Patrol completed", "XP", 0, 50000],
      fitPart: ["New part fitted", "XP", 0, 50000],
      saleCredits: ["Sales for 1 XP", "credits", 1, 10000],
      minedKg: ["Mining for 1 XP", "kg", 1, 10000],
      crewLimit: ["Crew paid for a kill", "people", 1, 32],
      mapActiveMs: ["Recent movement", "ms", 1000, 604800000],
      awayMs: ["Machine work while away", "ms", 1000, 604800000],
      fitPartRepeatMs: ["Repeat fitting wait", "ms", 1000, 604800000],
      shipRepeatMs: ["Repeat ship wait", "ms", 1000, 604800000],
      sentinelRepeatMs: ["Repeat Sentinel wait", "ms", 1000, 604800000],
    },
    true,
  ),
);

/** Total limits after gear, ranks and tree are added up. */
export const EFFECT_LIMITS = Object.freeze({
  medicine: 0.5,
  suitEndurance: 1,
  propellant: 0.35,
  gunHeat: 0.35,
  gunRange: 0.1,
  jetPush: 0.1,
  /** 48 kg with the 32 kg everybody can carry. */
  carryKg: 16,
});

export interface TalentEffect {
  /** Share added to what each medkit you use restores, so every size gains alike. */
  readonly medkitHealth?: number;
  /** Suit oxygen lasts this share longer. */
  readonly oxygen?: number;
  /** Extra time before airless space hurts, in milliseconds. */
  readonly breathMs?: number;
  /** Share of propellant the manoeuvring jets save while you fly. */
  readonly propellant?: number;
  /** Share of heat removed from ship guns you fire. */
  readonly gunHeat?: number;
  /** Share added to how far the guns of a ship you fly do full damage. Missiles are not guns. */
  readonly gunRange?: number;
  /** Share added to how hard a ship you steer by hand brakes and turns. */
  readonly jetPush?: number;
  /** Extra kilograms you can carry. */
  readonly carryKg?: number;
}
/** What a skill works with, so that its card can say what a ship lacks (`skill-parts.ts`). */
export type SkillPart = "shield" | "flak" | "guns" | "jump-drive" | "drone-bay";
export interface TalentNode {
  readonly id: string;
  readonly branch: SkillId;
  readonly name: string;
  readonly cost: number;
  readonly text: string;
  readonly why: string;
  readonly needs: readonly string[];
  readonly effect?: TalentEffect;
  /** The server has its own rule for this node. */
  readonly live?: true;
  /** Without one of these on the ship the skill does nothing. */
  readonly uses?: SkillPart;
  /** This node masters another one, and is shown inside it. */
  readonly masters?: string;
  /** The end of a path. Only one of them in each branch. */
  readonly final?: true;
  /** A link between these two branches. It needs `LINK_POINTS` in both, and belongs to neither. */
  readonly joins?: readonly [SkillId, SkillId];
}
/** Points a link needs in each of its two branches. */
export const LINK_POINTS = 2;
/** A node can be bought once it does something in the game. */
export const talentLive = (node: Pick<TalentNode, "effect" | "live">) =>
  !!node.effect || !!node.live;
/** The approved tree: each start node, then the path skills behind it, and at the end of a path its
 * final skill. A path skill costs 1 point to learn and 2 more to master, a final skill 5. */
export const TALENTS: readonly TalentNode[] = Object.freeze([
  {
    id: "brace",
    branch: "combat",
    name: "Brace",
    cost: 1,
    text: "For 2 seconds your armour counts as 60%, but you cannot move.",
    why: "Helps light gear most.",
    needs: [],
    live: true,
  },
  {
    id: "half-load",
    branch: "combat",
    name: "Half Load",
    cost: 1,
    text: "Press reload again to stop early and keep the rounds already in.",
    why: "Reloading becomes a gamble you control.",
    needs: ["brace"],
    live: true,
  },
  {
    id: "half-load+",
    branch: "combat",
    name: "Half Load, mastered",
    cost: 2,
    text: "The rounds you did not load stay with the gun. Your next reload uses them first, and spends no magazine when they fill it.",
    why: "Stopping early no longer wastes the rest.",
    needs: ["half-load"],
    masters: "half-load",
    live: true,
  },
  {
    id: "cover-me",
    branch: "combat",
    name: "Cover Me",
    cost: 1,
    text: "For 6 seconds, half the damage to the nearest person within 10 m lands on you instead.",
    why: "You protect people by choosing who gets hurt.",
    needs: ["brace"],
    live: true,
  },
  {
    id: "cover-me+",
    branch: "combat",
    name: "Cover Me, mastered",
    cost: 2,
    text: "It covers the three nearest people.",
    why: "",
    needs: ["cover-me"],
    masters: "cover-me",
    live: true,
  },
  {
    id: "last-stand",
    branch: "combat",
    name: "Last Stand",
    cost: 5,
    text: "A hit that would kill you leaves you at 10 health, once in 10 minutes. For 1 second no hit harms you, and for 3 seconds you cannot shoot.",
    why: "A second chance that needs a friend or an exit.",
    needs: ["half-load+"],
    final: true,
    live: true,
  },
  {
    id: "rally-point",
    branch: "combat",
    name: "Rally Point",
    cost: 5,
    text: "Set down a beacon for 5 minutes. Friends who die aboard that ship or station can come back at it with half health.",
    why: "A losing fight can turn, if you defend the beacon.",
    needs: ["cover-me+"],
    final: true,
    live: true,
  },
  {
    id: "patch-up",
    branch: "medicine",
    name: "Patch Up",
    cost: 1,
    text: "Medkits you use restore 30% more health.",
    why: "You feel it every time.",
    needs: [],
    effect: { medkitHealth: 0.3 },
  },
  {
    id: "slow-dose",
    branch: "medicine",
    name: "Slow Dose",
    cost: 1,
    text: "Take a medkit slowly: 80% more health over 10 seconds, but a hit stops it.",
    why: "More healing if you find cover first.",
    needs: ["patch-up"],
    live: true,
  },
  {
    id: "slow-dose+",
    branch: "medicine",
    name: "Slow Dose, mastered",
    cost: 2,
    text: "Set one in advance at full health. It starts by itself when you drop below half.",
    why: "",
    needs: ["slow-dose"],
    masters: "slow-dose",
    live: true,
  },
  {
    id: "numb",
    branch: "medicine",
    name: "Numb",
    cost: 5,
    text: "For 5 seconds damage waits. Then all of it lands over 10 seconds. You cannot use a weapon in those 5 seconds.",
    why: "Run through fire to reach someone, then pay for it.",
    needs: ["slow-dose+"],
    final: true,
    live: true,
  },
  {
    id: "throw-medkit",
    branch: "medicine",
    name: "Throw Medkit",
    cost: 1,
    text: "Throw a medkit to the nearest hurt person within 12 m. It heals them when it lands. If they run away from it, it lies on the deck.",
    why: "You can help without running through fire.",
    needs: ["patch-up"],
    live: true,
  },
  {
    id: "throw-medkit+",
    branch: "medicine",
    name: "Throw Medkit, mastered",
    cost: 2,
    text: "You get half the healing too.",
    why: "",
    needs: ["throw-medkit"],
    masters: "throw-medkit",
    live: true,
  },
  {
    id: "triage-field",
    branch: "medicine",
    name: "Triage Field",
    cost: 5,
    text: "Use one medkit to set up a healing spot for 15 seconds. Anyone within 4 m regains 4 health a second, enemies too. You cannot shoot while it stands.",
    why: "Holding the spot matters more than owning it.",
    needs: ["throw-medkit+"],
    final: true,
    live: true,
  },
  {
    id: "deep-breath",
    branch: "exploration",
    name: "Deep Breath",
    cost: 1,
    text: "Suit oxygen lasts 25% longer, and you can hold your breath for 10 seconds, not 5.",
    why: "Longer trips, and time to fix a mistake.",
    needs: [],
    effect: { oxygen: 0.25, breathMs: 5_000 },
  },
  {
    id: "map-swap",
    branch: "exploration",
    name: "Map Swap",
    cost: 1,
    text: "Offer everything you have mapped in this system to people within 4 m.",
    why: "Your travels become something you can give or trade.",
    needs: ["deep-breath"],
    live: true,
  },
  {
    id: "map-swap+",
    branch: "exploration",
    name: "Map Swap, mastered",
    cost: 2,
    text: "Offer it at any distance inside the same system.",
    why: "",
    needs: ["map-swap"],
    masters: "map-swap",
    live: true,
  },
  {
    id: "throw-line",
    branch: "exploration",
    name: "Throw a Line",
    cost: 1,
    text: "From an open airlock, throw a line to somebody outside within 40 m and reel them in. It also catches loose crates and wreckage up to 300 kg, and brings what is in them into your hold.",
    why: "You can save people and goods without going out yourself.",
    needs: ["deep-breath"],
    live: true,
  },
  {
    id: "throw-line+",
    branch: "exploration",
    name: "Throw a Line, mastered",
    cost: 2,
    text: "It holds crates and wreckage up to 1,500 kg.",
    why: "",
    needs: ["throw-line"],
    masters: "throw-line",
    live: true,
  },
  {
    id: "read-wake",
    branch: "exploration",
    name: "Read the Wake",
    cost: 5,
    text: "Where a ship jumped in the last 10 minutes you see a trail. It shows the way it went and the size of its hull.",
    why: "You can follow, hunt or find a lost friend.",
    needs: ["map-swap+"],
    final: true,
    live: true,
  },
  {
    id: "air-cache",
    branch: "exploration",
    name: "Air Cache",
    cost: 5,
    text: "Leave half of the oxygen, power and jet fuel of your suit in space. The next three people who come with a low suit fill up to half from it.",
    why: "You help strangers you may never meet.",
    needs: ["throw-line+"],
    final: true,
    live: true,
  },
  {
    id: "light-touch",
    branch: "piloting",
    name: "Light Touch",
    cost: 1,
    text: "A ship you steer by hand brakes and turns 10% harder. Its manoeuvring jets use 25% less propellant.",
    why: "You feel it at every berth.",
    needs: [],
    effect: { propellant: 0.25, jetPush: 0.1 },
  },
  {
    id: "redline",
    branch: "piloting",
    name: "Redline",
    cost: 1,
    text: "Keep the afterburner lit past its heat limit. Each extra second wears the engines by 2%.",
    why: "Catch them or keep your engines. You choose.",
    needs: ["light-touch"],
    live: true,
  },
  {
    id: "redline+",
    branch: "piloting",
    name: "Redline, mastered",
    cost: 2,
    text: "Dump all engine heat at once. The main engines then stay out for 3 seconds.",
    why: "",
    needs: ["redline"],
    masters: "redline",
    live: true,
  },
  {
    id: "run-cold",
    branch: "piloting",
    name: "Run Cold",
    cost: 1,
    text: "A ship you fly can run dark for twice as long: its heat store fills at half the speed.",
    why: "Hide by giving up your defences, and stay hidden.",
    needs: ["light-touch"],
    live: true,
  },
  {
    id: "run-cold+",
    branch: "piloting",
    name: "Run Cold, mastered",
    cost: 2,
    text: "The guns are ready at once when you leave the dark.",
    why: "",
    needs: ["run-cold"],
    masters: "run-cold",
    live: true,
  },
  {
    id: "convoy",
    branch: "piloting",
    name: "Convoy",
    cost: 5,
    text: "Offer your next jump to ships within 200 m. Those who accept jump with you at the pace of the slowest ship and come out beside you.",
    why: "Freighters and escorts can travel as a group.",
    needs: ["run-cold+"],
    final: true,
    live: true,
    uses: "jump-drive",
  },
  {
    id: "break-lock",
    branch: "piloting",
    name: "Break Lock",
    cost: 5,
    text: "Kick the ship sideways and shed every missile lock on it for 3 seconds. Missiles in flight fly straight on. Your engines go to full heat.",
    why: "A last-moment dodge that costs your escape speed.",
    needs: ["redline+"],
    final: true,
    live: true,
  },
  {
    id: "cool-hands",
    branch: "gunnery",
    name: "Cool Hands",
    cost: 1,
    text: "The guns of a ship you fly keep their full damage 10% further out, and make 15% less heat.",
    why: "Your shots hurt more from far away, and large guns fire for longer.",
    needs: [],
    effect: { gunHeat: 0.15, gunRange: 0.1 },
    uses: "guns",
  },
  {
    id: "shift-shields",
    branch: "gunnery",
    name: "Shift Shields",
    cost: 1,
    text: "Move half the charge of the opposite side of the shield to the side you aim at.",
    why: "You block by guessing where the next hit lands.",
    needs: ["cool-hands"],
    live: true,
    uses: "shield",
  },
  {
    id: "shift-shields+",
    branch: "gunnery",
    name: "Shift Shields, mastered",
    cost: 2,
    text: "The generator then charges that side first for 12 seconds.",
    why: "",
    needs: ["shift-shields"],
    masters: "shift-shields",
    live: true,
    uses: "shield",
  },
  {
    id: "umbrella",
    branch: "gunnery",
    name: "Umbrella",
    cost: 5,
    text: "Your flak guns also shoot at missiles that fly at one ship within 300 m, if its pilot accepts.",
    why: "Two ships fight as a pair.",
    needs: ["shift-shields+"],
    final: true,
    live: true,
    uses: "flak",
  },
  {
    id: "called-shot",
    branch: "gunnery",
    name: "Called Shot",
    cost: 1,
    text: "Mark the part of a ship you aim at. For 10 seconds your hits within 2 m of it go to that part first.",
    why: "You decide what breaks.",
    needs: ["cool-hands"],
    live: true,
    uses: "guns",
  },
  {
    id: "called-shot+",
    branch: "gunnery",
    name: "Called Shot, mastered",
    cost: 2,
    text: "When the part breaks, you can mark the next one at once.",
    why: "",
    needs: ["called-shot"],
    masters: "called-shot",
    live: true,
    uses: "guns",
  },
  {
    id: "overcharge",
    branch: "gunnery",
    name: "Overcharge",
    cost: 5,
    text: "Your ship's guns glow for a second, then fire twice as fast for 4 seconds. After that all its weapons are locked for 8 seconds.",
    why: "All now, nothing after.",
    needs: ["called-shot+"],
    final: true,
    live: true,
    uses: "guns",
  },
  {
    id: "fault-finder",
    branch: "engineering",
    name: "Fault Finder",
    cost: 1,
    text: "Damaged parts of the ship you are in glow for you through walls.",
    why: "You know where to run.",
    needs: [],
    live: true,
  },
  {
    id: "jury-rig",
    branch: "engineering",
    name: "Jury Rig",
    cost: 1,
    text: "A damaged part beside you works fully for 60 seconds. Then it runs at a quarter until it is repaired.",
    why: "Save the ship now and pay later.",
    needs: ["fault-finder"],
    live: true,
  },
  {
    id: "jury-rig+",
    branch: "engineering",
    name: "Jury Rig, mastered",
    cost: 2,
    text: "It also works on a destroyed part: half strength for 30 seconds.",
    why: "",
    needs: ["jury-rig"],
    masters: "jury-rig",
    live: true,
  },
  {
    id: "emergency-restart",
    branch: "engineering",
    name: "Emergency Restart",
    cost: 5,
    text: "Wake a ship whose power is dead, from anywhere aboard. Everything gets full power for 10 seconds, and then the batteries are empty.",
    why: "Ten seconds to raise shields or dock.",
    needs: ["jury-rig+"],
    final: true,
    live: true,
  },
  {
    id: "push-it",
    branch: "engineering",
    name: "Push It",
    cost: 1,
    text: "Run a reactor, shield generator or engine beside you at 125% for 20 seconds. It loses 2% of its health each second.",
    why: "You decide what the ship can spare.",
    needs: ["fault-finder"],
    live: true,
  },
  {
    id: "push-it+",
    branch: "engineering",
    name: "Push It, mastered",
    cost: 2,
    text: "The two nearest at once, from anywhere aboard.",
    why: "",
    needs: ["push-it"],
    masters: "push-it",
    live: true,
  },
  {
    id: "cannibalise",
    branch: "engineering",
    name: "Cannibalise",
    cost: 5,
    text: "On your own ship, strip one part to mend another of the same kind. Its health moves over, and it is dead. In the ship systems window, Hull.",
    why: "Lose a gun to save a gun. You decide which.",
    needs: ["push-it+"],
    final: true,
    live: true,
  },
  {
    id: "strong-back",
    branch: "industry",
    name: "Strong Back",
    cost: 1,
    text: "You can carry 4 kg more.",
    why: "One more rifle, or five more medkits.",
    needs: [],
    effect: { carryKg: 4 },
  },
  {
    id: "rush-job",
    branch: "industry",
    name: "Rush Job",
    cost: 1,
    text: "Set the workbench of a drone bay to finish batches in half the time, for one more of each material.",
    why: "Speed or thrift, batch by batch.",
    needs: ["strong-back"],
    live: true,
    uses: "drone-bay",
  },
  {
    id: "rush-job+",
    branch: "industry",
    name: "Rush Job, mastered",
    cost: 2,
    text: "Or set it to work slowly: twice the time for one more product.",
    why: "",
    needs: ["rush-job"],
    masters: "rush-job",
    live: true,
    uses: "drone-bay",
  },
  {
    id: "custom-order",
    branch: "industry",
    name: "Custom Order",
    cost: 5,
    text: "Choose which stats a piece of armour gets when you make it, for twice the material. At the research desk of a station.",
    why: "People will come to you for the thing no loot gives.",
    needs: ["rush-job+"],
    final: true,
    live: true,
  },
  {
    id: "strip-it",
    branch: "industry",
    name: "Strip It",
    cost: 1,
    text: "Take a weapon, armour or tool in your bag apart for some of its material.",
    why: "A captured pistol can become the patch that saves your ship.",
    needs: ["strong-back"],
    live: true,
  },
  {
    id: "strip-it+",
    branch: "industry",
    name: "Strip It, mastered",
    cost: 2,
    text: "Choose which of its materials you keep.",
    why: "",
    needs: ["strip-it"],
    masters: "strip-it",
    live: true,
  },
  {
    id: "field-bench",
    branch: "industry",
    name: "Field Bench",
    cost: 5,
    text: "Make patch kits, medkits and power cells out of your bag, with no bench. It takes three times as long, and you must stand still. In the menu of the material.",
    why: "You can live far from any station.",
    needs: ["strip-it+"],
    final: true,
    live: true,
  },
  // The links between two branches.
  {
    id: "shield-patient",
    branch: "combat",
    joins: ["combat", "medicine"],
    name: "Shield the Patient",
    cost: 3,
    text: "While you treat somebody beside you with a medkit, your armour and theirs count as 60%.",
    why: "Two people can stop in the open and live.",
    needs: [],
    live: true,
  },
  {
    id: "shared-air",
    branch: "medicine",
    joins: ["medicine", "exploration"],
    name: "Shared Air",
    cost: 3,
    text: "Join your suit with somebody within 2 m who agrees. Your oxygen and power even out.",
    why: "One good tank can bring two people home.",
    needs: [],
    live: true,
  },
  {
    id: "scoop",
    branch: "exploration",
    joins: ["exploration", "piloting"],
    name: "Scoop",
    cost: 3,
    text: "Ask somebody in space. If they agree and you then pass within 20 m, slower than 15 m/s, they come aboard.",
    why: "A rescue you can do under fire.",
    needs: [],
    live: true,
  },
  {
    id: "parting-shot",
    branch: "piloting",
    joins: ["piloting", "gunnery"],
    name: "Parting Shot",
    cost: 3,
    text: "Your guns keep their power while the jump drive charges. The charge takes half as long again, and your shields are down.",
    why: "Leave fast, or leave shooting.",
    needs: [],
    live: true,
    uses: "jump-drive",
  },
  {
    id: "vent-arc",
    branch: "gunnery",
    joins: ["gunnery", "engineering"],
    name: "Vent the Arc",
    cost: 3,
    text: "Empty the shield side you aim at and cool all your guns at once. That side needs at least half its charge.",
    why: "Trade safety on one side for another volley.",
    needs: [],
    live: true,
    uses: "shield",
  },
  {
    id: "drone-foreman",
    branch: "engineering",
    joins: ["engineering", "industry"],
    name: "Drone Foreman",
    cost: 3,
    text: "Choose the damage your repair drones fix first, or send them to a ship docked with yours.",
    why: "Your ship can be the repair ship.",
    needs: [],
    live: true,
    uses: "drone-bay",
  },
]);

export type AbilitySeat = "foot" | "helm";
export interface AbilityDefinition {
  /** The node that brings the button. */
  readonly id: string;
  readonly name: string;
  readonly seat: AbilitySeat;
  /** How long it lasts, and how long until it can be used again. The wait starts with the use. */
  readonly lastsMs: number;
  readonly waitMs: number;
}
/** Skills with a button. The others always work, or are chosen at a machine. */
export const ABILITIES: readonly AbilityDefinition[] = Object.freeze([
  { id: "brace", name: "Brace", seat: "foot", lastsMs: 2_000, waitMs: 22_000 },
  {
    id: "slow-dose",
    name: "Slow Dose",
    seat: "foot",
    lastsMs: 10_000,
    waitMs: 20_000,
  },
  {
    id: "jury-rig",
    name: "Jury Rig",
    seat: "foot",
    lastsMs: 60_000,
    waitMs: 60_000,
  },
  {
    id: "push-it",
    name: "Push It",
    seat: "foot",
    lastsMs: 20_000,
    waitMs: 60_000,
  },
  {
    id: "emergency-restart",
    name: "Emergency Restart",
    seat: "foot",
    lastsMs: 10_000,
    waitMs: 600_000,
  },
  {
    id: "map-swap",
    name: "Map Swap",
    seat: "foot",
    lastsMs: 20_000,
    waitMs: 20_000,
  },
  {
    id: "throw-line",
    name: "Throw a Line",
    seat: "foot",
    lastsMs: 10_000,
    waitMs: 10_000,
  },
  {
    id: "shared-air",
    name: "Shared Air",
    seat: "foot",
    lastsMs: 10_000,
    waitMs: 10_000,
  },
  {
    id: "air-cache",
    name: "Air Cache",
    seat: "foot",
    lastsMs: 1_800_000,
    waitMs: 600_000,
  },
  {
    id: "cover-me",
    name: "Cover Me",
    seat: "foot",
    lastsMs: 6_000,
    waitMs: 36_000,
  },
  {
    id: "rally-point",
    name: "Rally Point",
    seat: "foot",
    lastsMs: 300_000,
    waitMs: 900_000,
  },
  {
    id: "throw-medkit",
    name: "Throw Medkit",
    seat: "foot",
    lastsMs: 1_000,
    waitMs: 20_000,
  },
  {
    id: "triage-field",
    name: "Triage Field",
    seat: "foot",
    lastsMs: 15_000,
    waitMs: 195_000,
  },
  {
    id: "numb",
    name: "Numb",
    seat: "foot",
    lastsMs: 5_000,
    waitMs: 125_000,
  },
  {
    id: "shift-shields",
    name: "Shift Shields",
    seat: "helm",
    lastsMs: 0,
    waitMs: 12_000,
  },
  {
    id: "called-shot",
    name: "Called Shot",
    seat: "helm",
    lastsMs: 10_000,
    waitMs: 30_000,
  },
  {
    id: "overcharge",
    name: "Overcharge",
    seat: "helm",
    lastsMs: 5_000,
    waitMs: 60_000,
  },
  {
    id: "redline+",
    name: "Dump heat",
    seat: "helm",
    lastsMs: 3_000,
    waitMs: 20_000,
  },
  {
    id: "break-lock",
    name: "Break Lock",
    seat: "helm",
    lastsMs: 3_000,
    waitMs: 45_000,
  },
  {
    id: "convoy",
    name: "Convoy",
    seat: "helm",
    lastsMs: 30_000,
    waitMs: 1_000,
  },
  {
    id: "scoop",
    name: "Scoop",
    seat: "helm",
    lastsMs: 20_000,
    waitMs: 20_000,
  },
  {
    id: "vent-arc",
    name: "Vent the Arc",
    seat: "helm",
    lastsMs: 0,
    waitMs: 45_000,
  },
]);
/** Ready abilities at a time: the last three places of the action bar, and three keys at the helm. */
export const ABILITY_SLOTS: Readonly<Record<AbilitySeat, number>> =
  Object.freeze({ foot: 3, helm: 3 });
/** The ready set cannot change this soon after a shot or a hit. */
export const ABILITY_SWAP_AFTER_FIGHT_MS = 10_000;

const craftTimes = tunedRow(
  "craft",
  "Crafting times",
  { field: 3, rush: 0.5, thrift: 2 },
  {
    field: ["Field bench", "×", 1, 100, 2],
    rush: ["Rush order", "×", 0.1, 1, 2],
    thrift: ["Thrift order", "×", 1, 100, 2],
  },
  true,
);
export const ABILITY_RULES = Object.freeze({
  /** A slow medkit heals this many times what it heals at once. */
  slowDose: 1.8,
  /** A dose set in advance starts below this share of full health. */
  doseBelow: 0.5,
  /** Reach of Map Swap, and of Jury Rig, in metres. */
  mapReachM: 4,
  rigReachM: 2,
  /** Cover Me: its reach, the share of a hit that moves, and how many people it covers. */
  coverReachM: 10,
  coverShare: 0.5,
  covers: 1,
  coversMastered: 3,
  /** Last Stand: the health a killing hit leaves, how long no hit harms, how long the gun is down,
   * and the wait. */
  lastStandHealth: 10,
  lastStandSafeMs: 1_000,
  lastStandMs: 3_000,
  lastStandWaitMs: 600_000,
  /** Things a player sets down on a deck: how far in front of them, their size, and their health. A
   * level shot, at 1.3 m, passes over the lower ones: aim at them. */
  gearAheadM: 0.8,
  gearRadiusM: 0.25,
  gearTopM: Object.freeze({ "rally-point": 1.4, "triage-field": 0.6 } as Record<
    string,
    number
  >),
  gearHealth: 100,
  /** Rally Point: the share of full health somebody comes back with. */
  rallyShare: 0.5,
  /** Triage Field: its reach, and what everybody in it regains each second. */
  triageReachM: 4,
  triagePerSecond: 4,
  /** Numb: over how long the damage lands that waited. */
  numbPaysMs: 10_000,
  /** Throw Medkit: its reach, how fast it flies, how near its place somebody has to be to catch it,
   * and what a mastered throw heals the thrower. */
  throwReachM: 12,
  throwMps: 14,
  throwMinMs: 350,
  catchM: 2,
  throwSelf: 0.5,
  /** Throw a Line: its reach, how near the open door the thrower stands, and how fast it reels. */
  lineReachM: 40,
  lineDoorM: 3,
  lineReelMs: 3,
  /** The heaviest crate or wreckage it pulls in, and with the skill mastered. */
  lineMassKg: 300,
  lineMassMasteredKg: 1_500,
  /** Air Cache: the share of a suit that has to be in it, and what it pays in; how near somebody has
   * to come, how low their suit is, how full it gets, and how many people it serves. */
  cacheNeeds: 0.5,
  cachePays: 0.5,
  cacheReachM: 3,
  cacheLow: 0.25,
  cacheFills: 0.5,
  cacheGuests: 3,
  /** The space around a station stays clear of them. */
  cacheKeepsM: 500,
  /** Break Lock: engines hotter than this have nothing left for it, and it pushes for this long with
   * the side jets of the ship, but never faster than that. */
  breakHeat: 0.5,
  breakPushS: 1.5,
  breakMostMps: 12,
  /** Overcharge: the guns glow first, then fire faster, and then nothing fires. */
  overGlowMs: 1_000,
  overLockMs: 8_000,
  overRate: 2,
  /** Umbrella: how near the other ship has to be, and how often its pilot is asked. */
  umbrellaReachM: 300,
  umbrellaAsksMs: 15_000,
  umbrellaRestsMs: 60_000,
  /** Convoy: how near the other ships have to be. */
  convoyReachM: 200,
  /** Read the Wake: how long a trail stays. */
  wakeMs: 600_000,
  /** Performance of a rigged part, of a rigged destroyed part, and of any part whose rig ran out. */
  rigged: 1,
  riggedDestroyed: 0.5,
  rigDestroyedMs: 30_000,
  rigSpent: 0.25,
  /** Push It: output of a pushed part, health it loses each second, the health where it ends, how
   * much more it gives away on scanners, and how many parts it works on. */
  pushed: 1.25,
  pushWear: 0.02,
  pushStops: 0.25,
  pushSignal: 1.5,
  pushes: 1,
  pushesMastered: 2,
  /** Engine health lost each second past the heat limit, and where Redline stops. */
  redlineWear: 0.02,
  redlineStops: 0.25,
  /** Share of the opposite shield side that Shift Shields moves. */
  shift: 0.5,
  /** Called Shot: hits this near the marked part, in metres, go to it. */
  markM: 2,
  /** Field Bench: how much longer than at the bench, and how far a step ends the work. */
  get fieldTimes() {
    return craftTimes.field;
  },
  fieldSlackM: 0.3,
  /** Somebody treats another person with a medkit from this near. */
  treatReachM: 2,
  /** Shield the Patient: how long until a treatment protects two people again. */
  shieldRestMs: 20_000,
  /** Shared Air: how near the two suits stay, and how long it takes until they are even. */
  hoseReachM: 2,
  hoseMs: 5_000,
  /** Scoop: how near the hull of the ship passes, and how fast at most. */
  scoopReachM: 20,
  scoopMps: 15,
  /** From how far it asks, how long the cable then waits for the ship, and how long it is seen. */
  scoopAsksM: 300,
  scoopHoldsMs: 30_000,
  scoopCableMs: 900,
  /** Parting Shot: how much longer the drive charges. */
  partingTime: 1.5,
  /** Vent the Arc: the share of its charge the side needs. */
  ventNeeds: 0.5,
  /** Drone Foreman: damage this near the chosen part comes first. */
  foremanM: 3,
  rush: Object.freeze({
    get time() {
      return craftTimes.rush;
    },
    extraInput: 1,
  }),
  thrift: Object.freeze({
    get time() {
      return craftTimes.thrift;
    },
    extraOutput: 1,
  }),
});
