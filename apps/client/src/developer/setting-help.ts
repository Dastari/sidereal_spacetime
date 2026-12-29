import type { EconomySetting } from "@sidereal/content/economy-factors";

/** These explanations are loaded with the editor. Keep server-only values on the server. */
const specific: Readonly<Record<string, string>> = {
  "sensor-ping:seconds": "Time the wave takes to reach its outer edge.",
  "sensor-ping:hold":
    "How long each return stays on the scanner after the wave reaches it.",
  "sensor-ping:cooldown":
    "Wait between pulses. The last wave and its returns must also finish.",
  "sensor-ping:energy":
    "Charge taken from the ship’s batteries and capacitors at launch.",
  "sensor-ping:reach":
    "Multiplies the best powered scanner’s range before local interference.",
  "sensor-ping:quiet":
    "Fraction of the sweep that can pick up ships running dark.",
  "sensor-ping:loud":
    "How far other scanners can hear the pulse, compared with the sweep.",
  "sensor-ping:signal":
    "Radio strength added to the ship while the pulse is visible.",
  "sensor-ping:rocks":
    "Maximum number of distant rock bearings from one pulse.",
  "sensor-ping:goods":
    "Maximum number of distant wreck and cargo bearings from one pulse.",
  "space-brake:thrust":
    "Plain Space brake thrust multiplier across installed braking jets (1 = full rated thrust).",
  "space-brake:emergencyThrust":
    "Shift+Space emergency stop afterburner thrust multiplier across all helping jets.",
  "space-brake:flipGainShare":
    "Minimum fraction of stopping time saved before emergency stop flips to burn main drives.",
  "space-brake:flipGainSeconds":
    "Minimum seconds saved before emergency stop flips to burn main drives.",
  "space-brake:flipHoldShare":
    "Hysteresis margin that keeps an active flip-and-burn committed without flickering.",
  "space-brake:flipMinSpeedMs":
    "Minimum ship speed before emergency stop considers flipping to burn main drives.",
  "space-brake:flipReleaseSpeedMs":
    "Low speed at which an active flip-and-burn releases heading hold to finish cleanly.",
  "space-brake:flipMaxTurnScale":
    "Maximum yaw-rate ceiling multiplier during an emergency flip-and-burn.",
  "space-brake:touchLongHoldMs":
    "Hold time on the phone touch Brake button before emergency stop engages.",
  "works:rate": "Most ore the station can smelt in an hour.",
  "shop_stock:emptyShare": "Chance a shelf starts completely empty.",
  "shop_stock:leastShare":
    "Initial fill for a shelf that starts with stock, at minimum.",
  "second_hand:most": "How many used goods a shop can keep for resale.",
  "pay:least": "Floor under the price paid when buying an item back.",
  "pay:empty": "Part of normal price paid back when out of stock.",
  "pay:full": "Part of normal price paid back when fully stocked.",
  "residents:piecesARound": "How many items residents try to buy each hour.",
  "residents:leastChance": "Minimum chance that a resident checks a shelf.",
  "residents:leaveLast": "Chance a resident leaves the final item for players.",
  "supply:lead": "Time before arrival when cargo is chosen.",
  "supply:fill": "Target fill level for a newly restocked shelf.",
  "supply:quantum": "Jump fuel cans arriving on each supply visit.",
  "supply_lines:least": "Fewest shelves a supply load tries to restock.",
  "supply_lines:most": "Most shelves a supply load tries to restock.",
  "parts_pieces:scarce": "Rare parts a visiting ship can supply.",
  "parts_pieces:issue": "Quartermaster goods a visiting ship can supply.",
  "fuel:litres": "Fuel a ship can pump into the station on arrival.",
  "pirate-loot:risk": "Maximum share of supplies lost out of sight.",
  "pirate-loot:cost": "Loot value needed to build one ship.",
  "pirate-loot:reserve": "Extra ships the group can keep ready.",
  "pirate-loot:fallback": "Multiplies construction time when loot runs out.",
  "route-safety:dangerHours":
    "How long a route stays dangerous after a robbery.",
  "route-safety:memoryHours": "How long past robberies affect route decisions.",
  "route-safety:skip": "Hold the next departure when a ship is lost.",
  "route-safety:patrol": "Credits paid for patrolling a supply route.",
  "route-safety:escort": "Credits paid for escorting a supply ship.",
  "route-safety:escortMinutes":
    "How early an escort job appears before arrival.",
  "route-safety:guardM": "Distance from the station covered by an escort.",
  "route-safety:premium": "Extra pay for a dangerous delivery.",
  "station-hauls:giverShare":
    "Minimum fill at the sending shelf to offer a haul.",
  "station-hauls:takerShare":
    "Maximum fill at the destination including incoming goods.",
  "station-hauls:gapShare":
    "How much of the price difference goes to the hauler.",
  "station-hauls:most": "Crates one pilot can have in transit at once.",
  "station-hauls:hours": "Time to deliver a crate before losing the deposit.",
  "station-orders:shortShare": "Below this fill level a shelf needs an order.",
  "station-orders:open": "Most unclaimed orders shown at one station.",
  "station-orders:purseShare":
    "Part of station funds available for all orders.",
  "station-orders:mostKg": "Maximum weight requested in a single order.",
  "station-orders:stepKg":
    "Order weights are rounded to multiples of this amount.",
  "station-orders:hours": "Time to bring the goods after accepting an order.",
  "station-workshops:secondsAnHour":
    "Recipe time each workshop can spend in an hour.",
  "station-workshops:fill":
    "Work stops once the shelf reaches this fill level.",
  "station-workshops:batch": "Most of one shelf a workshop can fill each hour.",
  "station-workshops:keepMetal": "Metal left for players and the shipyard.",
  "station-workshops:keepRock": "Ore the smelter leaves for workshops.",
  "station-workshops:shipFill":
    "Below this level a ship may bring finished goods.",
  "yard-ships:kgAnHour": "Mass assembled into a ship each hour.",
  "yard-ships:most": "Finished ships of one design kept for sale.",
  "yard-ships:leaves": "Stock the yard must leave for customers.",
  "contraband:value": "Value of one drink when calculating a fine.",
  "second:fine": "Part of the seized goods' value charged on a second find.",
  "later:fine": "Part of the goods' value charged after a second find.",
  "second:waitMs": "Time served instead of paying the second fine.",
  "later:waitMs": "Time served instead of paying subsequent fines.",
  "radiation:suitPct": "How much radiation a pressure suit blocks.",
  "radiation:shelterPct": "How much radiation the ship keeps out.",
  "radiation:dosePerPoint":
    "Dose added per point of radiation past the shields.",
  "radiation:recoveryPerS": "How quickly the dose falls outside radiation.",
  "radiation:healthPerPoint": "Damage per radiation point at maximum exposure.",
  "radiation:hullPct": "Hull damage per radiation point past the shields.",
  "repairs:wait": "How long the station takes to fix a machine.",
  "repairs:patchPart": "Time to apply an emergency patch to a part.",
  "repairs:patchHole": "Time to patch a hole in the hull.",
  "repairs:partShare": "Fraction of full health restored by a part patch.",
  "repairs:holeShare": "Fraction of hull strength restored by a patch.",
  "repairs:perKit": "Time to apply one kit by hand.",
  "repairs:longest": "Maximum duration of a hand repair.",
  "drone-level:weldGainAtMax":
    "Extra welding speed at the highest drone level.",
  "drone-level:workGainAtMax":
    "Extra work per charge at the highest drone level.",
  "drone-level:pickupSeconds": "Time a drone spends moving cargo per trip.",
  "drone-level:gatherSeconds": "Time a drone spends collecting a salvage pile.",
  "lab:study": "Time the lab spends studying a set.",
  "lab:make": "Time the lab needs to produce one piece.",
  "lab:data": "Research data earned by studying a set.",
  "lab:custom": "Multiplies materials needed for a custom order.",
  "own-station:clearM": "Minimum clearance for a new station.",
  "own-station:farM": "Farthest distance allowed for deploying a core.",
  "own-station:unfoldSeconds": "Time for a deployed station core to open.",
  "own-station:buildTime": "Multiplies the time needed to build a station.",
  "progression:base": "Fixed experience cost before adding the level cost.",
  "progression:perLevel": "Added to the cost once for each current level.",
  "progression:perRank":
    "Multiply by the new rank for the skill experience cost.",
  "progression:dailyBonus": "Extra experience available each day.",
  "progression:hourlyLimit": "Most experience that can be earned in an hour.",
  "progression:crewLimit": "Most crew members rewarded for one kill.",
  "progression:mapActiveMs":
    "How recently a player must move to count exploration.",
  "progression:awayMs": "How long unattended machine work counts.",
  "progression:saleCredits": "Sales needed to earn one experience point.",
  "progression:minedKg": "Ore needed to earn one experience point.",
  "plan:minutes": "How long unattended batches count towards a plan.",
  "contacts:arch": "Chance a checkpoint detects restricted goods.",
  "contacts:patrol": "Chance a patrol detects restricted goods.",
  "contacts:bought": "Most units a player can buy in one day.",
  "contacts:sold": "Most units a player can sell in one day.",
  "contacts:purchase": "Price a player pays for one restricted item.",
  "contacts:sale": "Credits paid to a player for one restricted item.",
  "finds:level": "Extra scrap added per level.",
  "finds:gear": "Chance that a warship yields gear.",
  "finds:heavy": "Chance that a heavy warship yields gear.",
  "finds:rounds": "Part of the ammunition recovered.",
  "skin:area": "Surface that one kilogram of paint covers.",
  "metal:copper": "How many bars of metal include one bar of copper.",
  "fuel:free": "Stations and depots refill up to this fraction for free.",
  "fuel:refill": "Fraction of a tank added each second for free.",
  "fuel:part": "Fraction of a tank bought with a small fill.",
  "fuel:use": "Higher values burn more fuel while accelerating.",
  "quantum:ignition": "Fuel spent per tonne to start a jump.",
  "quantum:distance": "Extra fuel per tonne for each million km jumped.",
  "entry:reconnect": "How long a disconnected player keeps a place.",
  "entry:step": "Above this average step time the game can pause entry.",
  "trial:places": "Maximum number of simultaneous ship trials.",
  "chat:trade-decline": "How long to wait before asking to trade again.",
  "chat:mailbox": "Maximum number of recent lines kept for one player.",
  "shop_stock:reserveMinutes": "Wait before the basic reserve fills again.",
  "shop_stock:reserveShare": "Part of normal stock kept in reserve.",
  "shop_stock:most": "Maximum stock measured in full shelves.",
  "shop_purse:aDay": "Credits made available to a station each day.",
  "shop_purse:most": "Most credits a station can keep for purchases.",
  "shop_purse:spentShare": "Part of each sale added back to the shop purse.",
  "patrol-wait": "How long before a pilot can take another patrol job.",
  "workshop:technology": "Highest released technology players can use.",
  "workshop:shop": "Shops sell parts up to this technology.",
  "workshop:wreck": "Highest technology recoverable intact from wrecks.",
  "workshop:core": "Chance of selected iron in a deep rock.",
  "workshop:storm": "Chance that storm metal is selected grade.",
  "workshop:ice": "Chance of selected quartz in outer ice.",
  "workshop:time": "How long one refining pass takes.",
  "workshop:input": "Material spent on each refining pass.",
  "workshop:yield": "Refined material per pass before skill bonuses.",
  "workshop:bonus": "Fewer ranks here means more bonus material.",
  "workshop:engineering": "Engineering ranks needed for each technology step.",
  "workshop:tooling": "Precision tooling used in one pass.",
  "workshop:weapon-start": "Above this maker level, G3 weapons improve faster.",
  "workshop:weapon-rate":
    "G3 levels gained per maker level above the threshold.",
  "workshop:charge:unitsAMinute":
    "How much crystal a storm can charge per minute.",
  "workshop:charge:kw": "Power supplied by the storm to charge crystals.",
  "workshop:charge:heartShare": "Minimum local storm strength for charging.",
  "fields:respawn": "Higher values make depleted rocks take longer to return.",
  "fields:richness": "Higher values give more ore in each vein.",
  "fields:veins": "Higher values put veins in more rocks.",
  "fields:copper": "Higher values make copper veins more likely.",
  "fields:finds": "Higher values make hidden finds more likely.",
  "recovery:kept": "Fraction of the original metal returned as scrap.",
  "power-signal:heatFloor":
    "Even cool equipment emits this much heat per kW used.",
  "trial:duration": "How long a trial ship can fly before the test ends.",
  "chat:radio": "Maximum distance a local radio message can travel.",
};
function gradeHelp(id: string, unit: string) {
  if (id.startsWith("workshop:industry"))
    return "Minimum Industry rank to refine this grade.";
  if (id.startsWith("workshop:plant"))
    return "Minimum machine technology for this grade.";
  if (id.startsWith("workshop:weapon"))
    return "Highest level a weapon of this grade can reach.";
  if (id.startsWith("workshop:factor"))
    return "Multiplies materials, price and time relative to T1.";
  if (id.startsWith("workshop:mix:"))
    return "Part of the material bill replaced by this metal or crystal.";
  if (id.startsWith("workshop:study"))
    return unit === "hours"
      ? "Time to study plans at this technology."
      : "Material consumed to study plans at this technology.";
}
const groups: Readonly<Record<string, string>> = {
  "Quality prices": "Multiplies the normal item price for this quality.",
  "Station smelter": "Material made from each 10 kg batch.",
  Resale: "Part of the normal price paid back by a shop.",
  "Shop prices": "Multiplies the normal price at this stock level.",
  "Supply origins": "Controls where a supply ship can source its goods.",
  "Pirate supplies": "Controls goods taken to supply pirate ships.",
  "Route safety": "Changes how a threatened supply route is protected.",
  "Recipe inputs": "How much of this ingredient one batch consumes.",
  "Recipe times": "Time needed to make one batch.",
  "Recipe waste": "How much waste one batch leaves behind.",
  "Recipe outputs": "How much one completed batch produces.",
  Building: "Material required for this kind of construction.",
  "Factory building": "Material needed to build one of these factory parts.",
  Gantries: "Material needed to build this walkway or support.",
  Cranes: "Material required to build this crane.",
  Structure: "This material contributes to the structure's build cost.",
  "Ship materials": "Relative amount of this material in the part's recipe.",
  "Service lines": "Material required per metre laid under the floor.",
  "Study materials": "Amount of this material consumed by research.",
  "Armour materials": "Material needed for this piece of armour.",
  "Character creation": "Reputation a new character starts with.",
  "Ship rewards": "Experience for destroying a ship in this size class.",
  "Crafting times": "Multiplies the recipe time at this bench.",
  "Workshop deliveries":
    "Amount of this material supplied to station workshops.",
  "Hull plans": "Requirement for unlocking plans of this hull size.",
  Recycling: "Controls how much material returns after scrapping.",
  Salvage: "Multiplies material recovered from items of this quality.",
};
const security: Readonly<Record<string, string>> = {
  deskSeconds: "Time the operator watches the cameras before a break.",
  breakSeconds: "Time the camera desk stays unattended between shifts.",
  newLevel: "Newcomers up to this level can be escorted out.",
  warningSeconds: "Time a visitor has to leave after a warning.",
  memorySeconds: "Time until a previous warning is forgotten.",
  walkSpeed: "Walking speed used to work out time to leave.",
  searchSeconds: "How long guards search after losing sight of a suspect.",
  heardSeconds: "How long a guard follows a sound.",
  escortM: "How close a guard must get to escort a visitor.",
  reportSeconds: "Delay before a witness report reaches security.",
  guardSeconds: "Delay before guards respond to a report.",
  standingLoss: "Reputation penalty for a reported offence.",
  warningDebt: "Above this debt a guard can skip the first warning.",
  standingMinutes: "Wait between automatic reputation gains.",
  standingGain: "Reputation restored each time the wait ends.",
  jobGain: "Reputation recovered by completing a job.",
  refillMinutes: "Delay before an emptied locker restocks.",
  repairMinutes: "How long before a broken door lock works again.",
  uses: "How many times a new tool can be used.",
  cutGrade: "Highest grade of lock a cutter can open.",
  expert: "Engineering rank that unlocks faster work.",
  stepMs: "Normal wait between lock pulses.",
  jitterMs: "How far the pulse timing can vary.",
  speedBonus: "Share of the wait removed for an expert.",
  cutMs: "Time a cutter needs for one lock stage.",
  autoMs: "Time for one automatic bypass stage.",
  cutNoise: "How far away a running cutter can be heard.",
  noise: "How far normal tool noise travels.",
  mistakeNoise: "How far the sound of a missed pulse travels.",
  windowMs: "How much leeway a player has to hit the pulse.",
  xp: "Experience earned for a successful bypass.",
  copySeconds: "Time before a copied access card expires.",
  controlSeconds: "How long computer controls stay available.",
  release: "How long a temporary release lasts.",
  cardHours: "Time before an issued access card expires.",
};
function effect(id: string, group: string, unit: string) {
  if (group === "Locks") return security[id.split(":").at(-1)!];
  if (group === "Materials and technology") return gradeHelp(id, unit);
  if (group === "Rarity")
    return unit === "weight"
      ? "Chance is this weight divided by all weights in this pool."
      : "Multiplies the chance of a field find at this rarity.";
  if (group === "Loot")
    return unit === "rolls"
      ? "How many times the crate draws loot."
      : unit === "units"
        ? "Base amount of scrap recovered."
        : "Fraction of the find recovered.";
  if (group === "Deliveries") {
    if (id.endsWith(":massKg"))
      return "Heaviest load this supply ship can carry.";
    if (id.endsWith(":offsetHours"))
      return "Shifts the first arrival on the delivery schedule.";
    if (id.endsWith(":everyHours"))
      return "Time between scheduled visits by this ship.";
    return "Controls how much a supply visit brings to shops.";
  }
  if (id.endsWith(":weldSecondsPerItem"))
    return "Time this drone takes to install one item.";
  if (id.endsWith(":workSeconds"))
    return "Time this drone can work on a full battery.";
  if (id.endsWith(":chargeSeconds"))
    return "Time to refill a drained drone battery.";
  if (group === "Supply origins" && unit === "per good")
    return id.endsWith(":hourly")
      ? "Amount made each hour for each type of goods."
      : "Most of each type of goods this supplier can hold.";
  if (group === "Haul contracts" && unit === "kg")
    return "Cargo weight a pilot must deliver in one crate.";
  if (group === "Repairs" && unit === "kits")
    return "Repair kits consumed for one complete repair.";
  if (group === "Repairs" && unit === "HP")
    return "Health restored by a single kit.";
  if (group === "Mining")
    return unit === "kg"
      ? "Amount extracted by one cut before bonuses."
      : unit === "×"
        ? "Multiplies ore extracted with the mining laser."
        : "Limits how long a mining cut can take.";
  if (group === "Experience")
    return unit === "ms"
      ? "Wait before a repeat earns more experience."
      : "Experience awarded each time this activity qualifies.";
  if (group === "Arena")
    return unit === "wave"
      ? "First wave that can award a prize."
      : "Most prizes a player can earn each day.";
  return groups[group];
}
/** Units, default, current value and reset are separate controls in the form. */
export function settingHelp(s: EconomySetting): string {
  if (s.description?.trim()) return s.description;
  const id = s.id.slice("setting:".length);
  const meaning =
    specific[id] ??
    effect(id, s.group, s.unit) ??
    `${s.name} in ${s.group.toLowerCase()}.`;
  const scale =
    s.unit === "share"
      ? "0.5 means half."
      : s.unit === "×"
        ? "1 keeps the usual amount."
        : s.unit === "switch"
          ? "0 off, 1 on."
          : "";
  return [meaning, scale, `${s.min} to ${s.max} ${s.unit}.`]
    .filter(Boolean)
    .join(" ");
}
