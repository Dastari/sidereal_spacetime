/**
 * What somebody reaches from where they stand, for views that need not run at every step they walk (#616).
 *
 * The list of seats and switches says which of them are in reach. Reading the exact position for that ran
 * the whole list again at every step of a walk, twenty times a second for each person, to say the same as
 * before nine times out of ten.
 *
 * Now a view asks a question about the place: a pure function of the position and of facts it has read.
 * Whoever writes the position asks the open questions again (`askAgain`), in the same transaction, and only
 * another answer moves the mark of that person in `view_mark`, which is all the view has read.
 *
 * The questions and answers live in the memory of this module and count for exactly one mark. Without them
 * the view reads the position itself, as before. Reducers never use them.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { remembers } from "./ship-place";
import { markNow, noteChange } from "./view-marks";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type Answer = string | boolean;
interface Question {
  facts: readonly unknown[];
  ask: (x: number, y: number) => Answer;
  answer: Answer | undefined;
}
interface Asked {
  /** Undefined: the next step moves the mark, whatever the answers are. */
  mark: bigint | undefined;
  shipId: string;
  questions: Map<string, Question>;
}
type Body = { id: string; shipId: string; localX: number; localY: number };
/** The views that ask. Each person has a mark for each of them. */
const LISTS = ["interactions", "switches"] as const;
const asked = new Map<string, Asked>();
const topicOf = (list: (typeof LISTS)[number], id: string) =>
  `stand|${list}|${id}`;
function begin(topic: string, shipId: string) {
  if (asked.size >= 1024) asked.clear();
  const list: Asked = { mark: undefined, shipId, questions: new Map() };
  asked.set(topic, list);
  return list;
}

/** The questions of one run of the view `list` about the place of `body`. Each has a name of its own;
 * `facts` is everything `ask` uses besides the position. */
export function placeOf(
  db: object,
  body: Body,
  list: (typeof LISTS)[number],
): (
  name: string,
  facts: readonly unknown[],
  ask: (x: number, y: number) => Answer,
) => Answer {
  if (!remembers(db)) return (_, __, ask) => ask(body.localX, body.localY);
  const topic = topicOf(list, body.id),
    mark = markNow(db, topic),
    before = asked.get(topic),
    known = mark !== undefined && before?.mark === mark;
  const now = known ? before : begin(topic, body.shipId),
    old = now.questions;
  now.questions = new Map();
  return (name, facts, ask) => {
    const last = known ? old.get(name) : undefined;
    const answer =
      last?.answer !== undefined &&
      last.facts.length === facts.length &&
      last.facts.every((fact, i) => Object.is(fact, facts[i]))
        ? last.answer
        : ask(body.localX, body.localY);
    now.questions.set(name, { facts, ask, answer });
    return answer;
  };
}
/** After a position was written: whoever gets another answer now has that view run again. */
export function askAgain(db: Partial<Db>, body: Body) {
  if (db.viewMark) for (const list of LISTS) askList(db, body, list);
}
function askList(db: object, body: Body, name: (typeof LISTS)[number]) {
  const topic = topicOf(name, body.id),
    mark = markNow(db, topic);
  let list = asked.get(topic);
  if (!list) {
    // The view may still rest on this mark from before this module was started.
    if (mark === undefined) return;
    list = begin(topic, body.shipId);
  }
  if (list.shipId !== body.shipId) {
    list.shipId = body.shipId;
    list.questions.clear();
    list.mark = undefined;
  }
  let other = mark === undefined || list.mark !== mark;
  for (const question of list.questions.values()) {
    let answer: Answer | undefined;
    try {
      answer = question.ask(body.localX, body.localY);
    } catch {
      // The view says what is wrong.
    }
    if (answer !== undefined && answer === question.answer) continue;
    question.answer = answer;
    other = true;
  }
  if (!other) return;
  noteChange(db, topic);
  list.mark = markNow(db, topic);
}
