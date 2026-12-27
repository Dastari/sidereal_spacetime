import type { EconomySetting } from "@sidereal/content/economy-factors";

/** These explanations are loaded with the editor. Keep server-only values on the server. */
const specific: Readonly<Record<string,string>> = {
  "fuel:free":"Stations and depots refill up to this fraction for free.",
  "fuel:refill":"Fraction of a tank added each second for free.",
  "fuel:part":"Fraction of a tank bought with a small fill.",
  "fuel:use":"Higher values burn more fuel while accelerating.",
  "quantum:ignition":"Fuel spent per tonne to start a jump.",
  "quantum:distance":"Extra fuel per tonne for each million km jumped.",
  "entry:reconnect":"How long a disconnected player keeps a place.",
  "entry:step":"Above this average step time the game can pause entry.",
  "trial:places":"Maximum number of simultaneous ship trials.",
  "chat:trade-decline":"How long to wait before asking to trade again.",
  "chat:mailbox":"Maximum number of recent lines kept for one player.",
  "shop_stock:reserveMinutes":"Wait before the basic reserve fills again.",
  "shop_stock:reserveShare":"Part of normal stock kept in reserve.",
  "shop_stock:most":"Maximum stock measured in full shelves.",
  "shop_purse:aDay":"Credits made available to a station each day.",
  "shop_purse:most":"Most credits a station can keep for purchases.",
  "shop_purse:spentShare":"Part of each sale added back to the shop purse.",
  "patrol-wait": "How long before a pilot can take another patrol job.",
  "workshop:technology":"Highest released technology players can use.",
  "workshop:shop":"Shops sell parts up to this technology.",
  "workshop:wreck":"Highest technology recoverable intact from wrecks.",
  "workshop:core":"Chance of selected iron in a deep rock.",
  "workshop:storm":"Chance that storm metal is selected grade.",
  "workshop:ice":"Chance of selected quartz in outer ice.",
  "workshop:time":"How long one refining pass takes.",
  "workshop:input":"Material spent on each refining pass.",
  "workshop:yield":"Refined material per pass before skill bonuses.",
  "workshop:bonus":"Fewer ranks here means more bonus material.",
  "workshop:engineering":"Engineering ranks needed for each technology step.",
  "workshop:tooling":"Precision tooling used in one pass.",
  "workshop:weapon-start":"Above this maker level, G3 weapons improve faster.",
  "workshop:weapon-rate":"G3 levels gained per maker level above the threshold.",
  "workshop:charge:unitsAMinute":"How much crystal a storm can charge per minute.",
  "workshop:charge:kw":"Power supplied by the storm to charge crystals.",
  "workshop:charge:heartShare":"Minimum local storm strength for charging.",
  "fields:respawn":"Higher values make depleted rocks take longer to return.",
  "fields:richness":"Higher values give more ore in each vein.",
  "fields:veins":"Higher values put veins in more rocks.",
  "fields:copper":"Higher values make copper veins more likely.",
  "fields:finds":"Higher values make hidden finds more likely.",
  "recovery:kept":"Fraction of the original metal returned as scrap.",
  "power-signal:heatFloor":"Even cool equipment emits this much heat per kW used.",
  "trial:duration":"How long a trial ship can fly before the test ends.",
  "chat:radio":"Maximum distance a local radio message can travel.",
};
function gradeHelp(id:string,unit:string) {
  if (id.startsWith("workshop:industry"))return "Minimum Industry rank to refine this grade.";
  if (id.startsWith("workshop:plant"))return "Minimum machine technology for this grade.";
  if (id.startsWith("workshop:weapon"))return "Highest level a weapon of this grade can reach.";
  if (id.startsWith("workshop:factor"))return "Multiplies materials, price and time relative to T1.";
  if (id.startsWith("workshop:mix:"))return "Part of the material bill replaced by this metal or crystal.";
  if (id.startsWith("workshop:study"))return unit==="hours"?"Time to study plans at this technology.":"Material consumed to study plans at this technology.";
}
const groups: Readonly<Record<string,string>>={
 "Quality prices":"Multiplies the normal item price for this quality.",
 "Station smelter":"Metal made from each 10 kg batch of this ore.",
 "Shop funds":"Controls how much money the shop has for purchases.",
 Resale:"Maximum fraction of the price a shop pays back.",
 "Shop prices":"Multiplies the normal price at this stock level.",
 Residents:"Controls demand from station residents.",
 "Supply origins":"Controls where a supply ship can source its goods.",
 "Pirate supplies":"Controls goods taken to supply pirate ships.",
 "Route safety":"Changes how a threatened supply route is protected.",
 "Haul contracts":"Sets the cargo or terms for a paid delivery.",
 "Recipe inputs":"How much of this ingredient one batch consumes.",
 "Recipe times":"Time needed to make one batch.",
 "Recipe outputs":"How much one completed batch produces.",
 Repairs:"Controls how quickly or how much damage is repaired.",
 Fines:"Used when a forbidden cargo is discovered.",
 Radiation:"Changes the effect of radiation on exposed characters.",
 "Build drones":"Controls the work a construction drone does.",
 Arena:"Controls when arena waves pay out rewards.",
 Building:"Material required for this kind of construction.",
 "Factory building":"Material needed to build one of these factory parts.",
 Gantries:"Material needed to build this walkway or support.",
 Cranes:"Material required to build this crane.",
 Structure:"This material contributes to the structure's build cost.",
 "Ship materials":"Relative amount of this material in the part's recipe.",
 "Service lines":"Material required per metre laid under the floor.",
 "Study materials":"Amount of this material consumed by research.",
 "Armour materials":"Material needed for this piece of armour.",
 Research:"Controls how quickly players can research plans.",
 Shipyard:"Controls ship assembly at a station yard.",
 Buildings:"Controls costs and placement of player stations.",
 "Character creation":"Reputation a new character starts with.",
 "Level curve":"Changes the experience needed to reach the next level.",
 "Ship rewards":"Experience for destroying a ship in this size class.",
 Experience:"Controls how players earn experience from this activity.",
 "Crafting times":"Multiplies the recipe time at this bench.",
 "Station workshops":"Controls how much work the station completes.",
 "Workshop deliveries":"Amount of this material supplied to station workshops.",
 "Shop orders":"Controls restocking when a shop runs low.",
 Mining:"Changes what happens on each mining cut.",
 "Hull plans":"Requirement for unlocking plans of this hull size.",
 Recycling:"Controls how much material returns after scrapping.",
 Locks:"Changes station access, surveillance or lock picking.",
 "Restricted trade":"Controls trades and detection of restricted goods.",
 Salvage:"Multiplies material recovered from items of this quality.",
 "Player entry":"Controls when a player can join a busy server.",
 "Ship builder":"Limits the use of temporary trial ships.",
 Chat:"Limits how players exchange messages.",
};
const security: Readonly<Record<string,string>>={
 deskSeconds:"Time the operator watches the cameras before a break.",
 breakSeconds:"Time the camera desk stays unattended between shifts.",
 newLevel:"Newcomers up to this level can be escorted out.",
 warningSeconds:"Time a visitor has to leave after a warning.",
 memorySeconds:"Time until a previous warning is forgotten.",
 walkSpeed:"Walking speed used to work out time to leave.",
 searchSeconds:"How long guards search after losing sight of a suspect.",
 heardSeconds:"How long a guard follows a sound.",
 escortM:"How close a guard must get to escort a visitor.",
 reportSeconds:"Delay before a witness report reaches security.",
 guardSeconds:"Delay before guards respond to a report.",
 standingLoss:"Reputation penalty for a reported offence.",
 warningDebt:"Above this debt a guard can skip the first warning.",
 standingMinutes:"Wait between automatic reputation gains.",
 standingGain:"Reputation restored each time the wait ends.",
 jobGain:"Reputation recovered by completing a job.",
 refillMinutes:"Delay before an emptied locker restocks.",
 repairMinutes:"How long before a broken door lock works again.",
 uses:"How many times a new tool can be used.",
 cutGrade:"Highest grade of lock a cutter can open.",
 expert:"Engineering rank that unlocks faster work.",
 stepMs:"Normal wait between lock pulses.",
 jitterMs:"How far the pulse timing can vary.",
 speedBonus:"Share of the wait removed for an expert.",
 cutMs:"Time a cutter needs for one lock stage.",
 autoMs:"Time for one automatic bypass stage.",
 cutNoise:"How far away a running cutter can be heard.",
 noise:"How far normal tool noise travels.",
 mistakeNoise:"How far the sound of a missed pulse travels.",
 windowMs:"How much leeway a player has to hit the pulse.",
 xp:"Experience earned for a successful bypass.",
 copySeconds:"Time before a copied access card expires.",
 controlSeconds:"How long computer controls stay available.",
 release:"How long a temporary release lasts.",
 cardHours:"Time before an issued access card expires.",
};
function effect(id:string,group:string,unit:string) {
 if(group==="Locks")return security[id.split(":").at(-1)!];
 if(group==="Materials and technology")return gradeHelp(id,unit);
 if(group==="Rarity")return unit==="weight"?"Chance is this weight divided by all weights in this pool.":"Multiplies the chance of a field find at this rarity.";
 if(group==="Loot")return unit==="rolls"?"How many times the crate draws loot.":unit==="units"?"Base amount of scrap recovered.":"Fraction recovered or chance of finding gear.";
 if(group==="Deliveries"){
   if(id.endsWith(":massKg"))return "Heaviest load this supply ship can carry.";
   if(id.endsWith(":offsetHours"))return "Shifts the first arrival on the delivery schedule.";
   if(id.endsWith(":everyHours"))return "Time between scheduled visits by this ship.";
   return "Controls how much a supply visit brings to shops.";
 }
 if(id.endsWith(":weldSecondsPerItem"))return "Time this drone takes to install one item.";
 if(id.endsWith(":workSeconds"))return "Time this drone can work on a full battery.";
 if(id.endsWith(":chargeSeconds"))return "Time to refill a drained drone battery.";
 if(group==="Supply origins"&&unit==="per good")return id.endsWith(":hourly")?"Amount made each hour for each type of goods.":"Most of each type of goods this supplier can hold.";
 if(group==="Haul contracts"&&unit==="kg")return "Cargo weight a pilot must deliver in one crate.";
 if(group==="Repairs"&&unit==="kits")return "Repair kits consumed for one complete repair.";
 if(group==="Repairs"&&unit==="HP")return "Health restored by a single kit.";
 if(group==="Mining")return unit==="kg"?"Amount extracted by one cut before bonuses.":unit==="×"?"Multiplies ore extracted with the mining laser.":"Limits how long a mining cut can take.";
 if(group==="Experience"&&unit==="ms")return "Time window used to decide if this activity counts.";
 if(group==="Arena")return unit==="wave"?"First wave that can award a prize.":"Most prizes a player can earn each day.";
 if(group==="Stock")return "Controls how much stock a shop can hold or replace.";
 return groups[group];
}
/** Units, default, current value and reset are separate controls in the form. */
export function settingHelp(s:EconomySetting):string {
 if(s.description?.trim())return s.description;
 const id=s.id.slice("setting:".length);
 const meaning=specific[id]??effect(id,s.group,s.unit)??s.name;
 const scale=s.unit==="share"?"0.5 means half.":s.unit==="×"?"1 keeps the usual amount.":s.unit==="switch"?"0 off, 1 on.":"";
 return meaning+" "+(scale||`${s.min} to ${s.max} ${s.unit}.`);
}
