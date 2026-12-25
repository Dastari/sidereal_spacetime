import { DIALOGUES } from "@sidereal/content/stories/dialogues";
import * as N from "@sidereal/content/npcs";
import { bestDialoguesForPerson, dialogueFits } from "@sidereal/scripting/rules";
console.log(Object.keys(N));
const m=new Map(Object.entries(DIALOGUES));
const ids=(N as any).NPC_PROFILES ? Object.keys((N as any).NPC_PROFILES):[];
for (const id of (ids.length?ids:[...new Set([...m.values()].flatMap(d=>d.people))])) { const p=N.npcProfile(id); console.log(id, p?.name, p?.role ?? "", "->", bestDialoguesForPerson(m,id).join(",")); }
for (const [k,d] of m) console.log(k,d.people.join(","))
