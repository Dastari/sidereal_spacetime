import arsenalArmor from "./gear-icons-arsenal-armor-r001.json";
import arsenalClothing from "./gear-icons-arsenal-clothing-r001.json";
import arsenalLooks from "./gear-icons-arsenal-looks-r001.json";
import arsenalSignature from "./gear-icons-arsenal-signature-r001.json";
import arsenalStandard from "./gear-icons-arsenal-standard-r001.json";
import arsenalEpics from "./gear-icons-arsenal-epics-r001.json";
import arsenalSecurity from "./gear-icons-arsenal-security-r001.json";
import arsenalCovert from "./gear-icons-arsenal-covert-r001.json";
import arsenalEpicPacks from "./gear-icons-arsenal-epics-r002.json";
import crew from "./crew-inventory-icons.json";
import first from "./first-gear-icons.json";

/** Icons of worn gear, drawn from the worn models by scripts/art_library/crew-inventory-icons.mjs. */
export interface GearIconSheet {
  /** The armour catalogue (`crew-arsenal.ts`) the sheet belongs to; none for all other gear. */
  catalogue?: string;
  url: string;
  maskUrl: string;
  size: number;
  columns: number;
  /** What each colour of the mask stands for. */
  channels: readonly string[];
  /** Cell number by inventory definition id. */
  cells: Readonly<Record<string, number>>;
  /** Digest of the models it was drawn from. */
  source?: string;
}
/** What a new character wears, cut out of the sheet of all crew gear by scripts/build_first_gear_icons.py:
 * 30 KB before the first picture and not 620. */
export const FIRST_GEAR_ICONS: GearIconSheet = first;
export const GEAR_ICON_SHEETS: readonly GearIconSheet[] = [
  crew,
  { catalogue: "arsenal-armor-r001", ...arsenalArmor },
  { catalogue: "arsenal-standard-r001", ...arsenalStandard },
  { catalogue: "arsenal-looks-r001", ...arsenalLooks },
  { catalogue: "arsenal-clothing-r001", ...arsenalClothing },
  { catalogue: "arsenal-epics-r001", ...arsenalEpics },
  { catalogue: "arsenal-security-r001", ...arsenalSecurity },
  { catalogue: "arsenal-covert-r001", ...arsenalCovert },
  { catalogue: "arsenal-epics-r002", ...arsenalEpicPacks },
  { catalogue: "arsenal-signature-r001", ...arsenalSignature },
];
