"""Instrumentation only for the disposable Crowd load module. Never linked in the game.

Count SDK row decodes (including an index hit, excluding misses and counts) and
successful logical writes (update = one, delete = actual count). The server's
Prometheus scan counters also include SQL and subscriptions outside this JS.
"""
from collections import defaultdict
import json
import re


# Contiguous, exclusive intervals. Door work can happen before and after a walk.
# Keep unattributed time visible rather than charging it to the preceding phase.
BOUNDARIES = [
    ("stepDoors(ctx);", "doors"),
    ("stepNativePressure(ctx,", "power"),
    ("stepCombat(ctx);", "shots"),
    ("stepShipAtmospheres(ctx);", "power"),
    ("stepStruck(ctx);", "other"),
    ("const instanceCache =", "power"),
    ("const shipCountBeforeEconomy =", "other"),
    ("const instanceOf =", "ships"),
    ("const { window,", "other"),
    ("stepShipLogic(ctx);", "doors"),
    ("stepShipDefense(ctx, previous?.last);", "shots"),
    ("stepPirates(ctx,", "other"),
    ("stepMissileLocks(ctx);", "shots"),
    ("stepStationHatches(ctx);", "doors"),
    ("stepEva(ctx);", "other"),
    ("stepStations(ctx);", "station"),
    ("stepStationDefence(ctx);", "shots"),
    ("const connected =", "walking"),
    ("for (const [stationId, sweptFrom]", "doors"),
    ("checkScreenWatchers(ctx);", "other"),
    ("checkTurn++;", "sensors"),
]


# Input and view wall times come from the host counters. Batch their JS rows
# to avoid a log write on every call. Each isolate reports complete batches.
RUNTIME = """
let crowdPhase, crowdShips, crowdCounts, crowdRows = [0, 0];
const crowdBatches = {inputs:[0,0,0], views:[0,0,0]};
function crowdBatch(name) {
  crowdRows = crowdBatches[name];
  if (++crowdRows[2] > 64) {
    console.info("crowd_batch " + name + " " + crowdRows[0] + " " + crowdRows[1]);
    crowdRows[0] = crowdRows[1] = 0;
    crowdRows[2] = 1;
  }
}
let crowdNames, crowdCalled = {};
// Which code reads the rows: the call path of every 101st decoded row of a step, command or view.
let crowdSeen = 0, crowdPaths, crowdWho = "", crowdAsked = 0;
// Rows and runs of each command, and of each view with the command that ran it.
let crowdReads = {}, crowdRead1 = [0, 0], crowdCommand = "";
const crowdTables = new WeakMap();
function crowdTable(deserialize, name) {
  crowdTables.set(deserialize, name);
  return deserialize;
}
function crowdRead(deserialize) {
  crowdRows[0]++;
  crowdRead1[0]++;
  if (!crowdPaths || ++crowdSeen % 101) return;
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 40;
  const path = new Error().stack.split("\\n").slice(2).map((l) => l.trim().split(" ")[1] ?? "").filter((f) => f && !f.includes("/") && !f.startsWith("<"));
  Error.stackTraceLimit = limit;
  const key = [crowdPhase || crowdWho, crowdTables.get(deserialize) ?? "?", ...path].join(";");
  crowdPaths[key] = (crowdPaths[key] ?? 0) + 1;
}
// Commands and views may run in an instance of the module that never takes a step.
function crowdAsks(who, view) {
  crowdWho = who;
  if (!view) crowdCommand = who;
  if (crowdAsked++ % 1000 === 999) {
    console.info("crowd_reads " + JSON.stringify(crowdReads));
    crowdReads = {};
  }
  crowdRead1 = crowdReads[view ? who + "<" + crowdCommand : who] ??= [0, 0];
  crowdRead1[1]++;
  if (!crowdPaths || crowdAsked % 1000) return;
  console.info("crowd_paths " + JSON.stringify(crowdPaths));
  crowdPaths = {};
}
function crowdView(schema, id, anonymous) {
  crowdNames ??= new Map(schema.moduleDef.views.map((v) => [v.isAnonymous + ":" + v.index, v.sourceName]));
  const name = crowdNames.get(anonymous + ":" + id);
  crowdCalled[name] = (crowdCalled[name] ?? 0) + 1;
  crowdAsks(name, true);
}
function crowdNext(name) {
  if (crowdPhase) console.timeEnd("crowd_" + crowdPhase);
  crowdPhase = name;
  if (name) {
    crowdRows = crowdCounts[name] ??= [0,0];
    console.time("crowd_" + name);
  } else {
    console.info("crowd_step " + JSON.stringify([crowdShips, crowdCounts, crowdCalled]));
    crowdCalled = {};
    crowdRows = [0,0];
  }
}
function crowdWrite(fn, deletion) {
  return (...args) => {
    const result = fn(...args);
    crowdRows[1] += deletion ? Number(result) : 1;
    return result;
  };
}
"""


def replace(text, needle, replacement, count=1):
    if text.count(needle) != count:
        raise ValueError(f"Crowd profiler needs {count} occurrences of {needle!r}")
    return text.replace(needle, replacement)


def instrument(bundle, paths=False):
    """Patch only a private copy of a known bundle. Fail on SDK or game drift."""
    runtime = RUNTIME.replace("crowdPaths,", "crowdPaths = {},", 1) if paths else RUNTIME
    bundle = replace(bundle, 'var hostBackend = {', runtime + 'var hostBackend = {')
    decoder = 'const deserializeRow = AlgebraicType$1.makeDeserializer(rowType, typespace);'
    bundle = replace(bundle, decoder, 'const deserializeRow = crowdTable(AlgebraicType$1.makeDeserializer(rowType, typespace), table2.sourceName);')
    for op in ('insert_bsatn', 'update_bsatn', 'delete_all_by_eq_bsatn',
               'delete_by_index_scan_point_bsatn', 'delete_by_index_scan_range_bsatn', 'clear'):
        fn = 'sys.datastore_' + op
        bundle = replace(bundle, fn + ',', f'crowdWrite({fn}, {str(op.startswith(("delete", "clear"))).lower()}),')
    for arg in ('reader', 'BINARY_READER'):
        called = 'deserialize(' + arg + ');'
        prefix = 'yield ' if arg == 'reader' else 'return '
        bundle = replace(bundle, prefix + called, prefix + '(crowdRead(deserialize), ' + called[:-1] + ');')
    # Avoid billing a subsequent unrelated reducer to an input/view batch.
    for signature, start in [
        ('__call_reducer__(reducerId, sender, connId, timestamp, argsBuf) {', 'crowdRows = [0,0]; crowdAsks(this.#schema.moduleDef.reducers[reducerId]?.sourceName ?? "command");'),
        ('__call_view__(id, sender, argsBuf) {', 'crowdBatch("views"); crowdView(this.#schema, id, false);'),
        ('__call_view_anon__(id, argsBuf) {', 'crowdBatch("views"); crowdView(this.#schema, id, true);'),
    ]:
        bundle = replace(bundle, signature, signature + start)
    left, rest = bundle.split("const setIntent = db.reducer({")
    intent, rest = rest.split("const setCrouch = db.reducer(")
    intent = replace(intent, "requireGame(ctx);", 'crowdBatch("inputs"); requireGame(ctx);')
    bundle = left + "const setIntent = db.reducer({" + intent + "const setCrouch = db.reducer(" + rest
    # Two nested calls during the ship and station intervals.
    for pattern, phase, parent in [
        (r'const result = stepContacts\(kicked, .*?\);', 'contacts', 'ships'),
        (r'\tstepStationWaysFor\(ctx, stationId\);', 'doors', 'station'),
    ]:
        match, = re.findall("^\\s*" + pattern, bundle, re.M)
        bundle = replace(bundle, match, f'\nif (crowdPhase) crowdNext("{phase}");{match}\nif (crowdPhase) crowdNext("{parent}");')
    start, rest = bundle.split('function runWorldStep(ctx, time, asleep) {')
    step, end = rest.split('restoreCaller();', 1)
    step = 'crowdShips = Number(ctx.db.ship.count()); crowdCounts = {}; crowdNext("other");' + step
    for token, phase in BOUNDARIES:
        step = replace(step, token, f'crowdNext("{phase}"); ' + token)
    return (start + 'function runWorldStep(ctx, time, asleep) {' + step +
            'crowdNext(null); restoreCaller();' + end)


SCALE_MS = {"s": 1000, "ms": 1, "µs": .001, "us": .001, "ns": .000001}
TIMER = re.compile(r'Timing span "crowd_(\w+)": ([\d.]+)(ns|µs|us|ms|s)\b')


def summarize(lines, window):
    total = defaultdict(lambda: [0., 0, 0])
    batches = defaultdict(int)
    steps = ships = 0
    for line in lines:
        if line.startswith("crowd_step "):
            steps += 1
            count, rows, *_ = json.loads(line.split(" ", 1)[1])
            ships += count
            for name, (reads, writes) in rows.items():
                total[name][1] += reads
                total[name][2] += writes
        elif line.startswith("crowd_batch "):
            _, name, reads, writes = line.split()
            batches[name] += 64
            total[name][1] += int(reads)
            total[name][2] += int(writes)
        elif match := TIMER.search(line):
            name, value, unit = match.groups()
            total[name][0] += float(value) * SCALE_MS[unit]
    if not steps or not total["walking"][0] or not total["ships"][0]:
        raise ValueError("Missing crowd steps or timers")
    result = {}
    for name, (ms, reads, writes) in total.items():
        if name in ("inputs", "views"):
            ms = window["inputMs" if name == "inputs" else "viewMs"]
            # Counters are computed from complete batches. Scale to actual
            # calls in the host measurement (the edges can differ by a batch).
            factor = window[name] / batches[name] / window["steps"]
        else:
            ms /= steps
            factor = 1 / steps
        per_step = [ms, reads * factor, writes * factor]
        result[name] = {
            key: [round(v / n, 6) for v in per_step] if n else None
            for key, n in (("step", 1), ("player", window["n"]), ("ship", ships / steps), ("pilot", window["pilots"]))
        }
    if not batches["inputs"] or not batches["views"]:
        raise ValueError("Missing crowd input or view samples")
    return {**window, "sampleSteps": steps, "meanShips": ships / steps, "sampleCalls": batches, "phases": result}


def slowest(steps):
    """What is different in the tenth of the steps after which the next one came last. A step is
    (when it was done, ms of each phase, calls of each view since the step before)."""
    waits = [(b[0] - a[0], a, b) for a, b in zip(steps, steps[1:])]
    if len(waits) < 20:
        return None
    waits.sort(key=lambda w: w[0])
    cut = len(waits) - len(waits) // 10
    ms = [w[0] / 1000 for w in waits]

    def mean(rows, part):
        total = defaultdict(float)
        for row in rows:
            for name, value in row[2][part].items():
                total[name] += value / len(rows)
        return total
    result = {"gapMs": {str(q): round(ms[min(len(ms) - 1, len(ms) * q // 100)]) for q in (50, 75, 90, 95, 99, 100)}}
    for key, part in (("phases", 1), ("calls", 2)):
        usual, slow = mean(waits[:cut], part), mean(waits[cut:], part)
        names = sorted(slow, key=lambda n: usual[n] - slow[n])[:16]
        result[key] = {n: [round(usual[n], 1), round(slow[n], 1)] for n in names}
    return result


def readers(messages, steps):
    """Rows of one step by the table and by each function on the way to it, from the sampled paths."""
    tables, functions = defaultdict(float), defaultdict(float)
    for message in messages:
        for key, count in json.loads(message.split(" ", 1)[1]).items():
            phase, table, *path = key.split(";")
            rows = count * 101 / steps
            tables[phase + " " + table] += rows
            for name in dict.fromkeys(path):
                functions[phase + " " + name] += rows
    return {kind: {k: round(v, 1) for k, v in sorted(rows.items(), key=lambda r: -r[1])[:200]}
            for kind, rows in (("tables", tables), ("functions", functions))}


def asked(messages):
    """Runs and rows read a run, of every command and of every view by the command that ran it."""
    total = defaultdict(lambda: [0, 0])
    for message in messages:
        for who, (rows, runs) in json.loads(message.split(" ", 1)[1]).items():
            total[who][0] += rows
            total[who][1] += runs
    top = sorted(total.items(), key=lambda r: -r[1][0])[:60]
    return {who: [runs, round(rows / max(1, runs), 1)] for who, (rows, runs) in top}


def report(logs, windows):
    # The local JS client and private database share the same wall clock. Group
    # timers by step completion, even when the first step straddled admission.
    samples = [[] for _ in windows]
    steps = [[] for _ in windows]
    paths = [[] for _ in windows]
    reads = [[] for _ in windows]
    pending = []
    lines = logs.splitlines()
    for index, line in enumerate(lines):
        if "crowd_" not in line:
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            # The server is still logging after the last measured step. The
            # CLI may return the unfinished tail of that final log write.
            if index + 1 == len(lines):
                continue
            raise
        message = row["message"]
        if TIMER.search(message):
            pending.append(message)
            continue
        is_step = message.startswith("crowd_step ")
        if message.startswith(("crowd_paths ", "crowd_reads ")):
            for window, told in zip(windows, paths if "crowd_paths " in message else reads, strict=True):
                if window["start"] <= row["ts"] < window["end"]:
                    told.append(message)
            continue
        if not is_step and not message.startswith("crowd_batch "):
            continue
        for window, sample, taken in zip(windows, samples, steps, strict=True):
            if window["start"] <= row["ts"] < window["end"]:
                if is_step:
                    sample.extend(pending)
                    spent = defaultdict(float)
                    for name, value, unit in (TIMER.search(line).groups() for line in pending):
                        spent[name] += float(value) * SCALE_MS[unit]
                    called = json.loads(message.split(" ", 1)[1])[2:]
                    taken.append((row["ts"], spent, called[0] if called else {}))
                sample.append(message)
        if is_step:
            pending.clear()
    for sample, taken, told, read, window in zip(samples, steps, paths, reads, windows, strict=True):
        print("PHASES", json.dumps(summarize(sample, window), separators=(",", ":")))
        if late := slowest(taken):
            print("SLOW", json.dumps(late, separators=(",", ":")))
        if read:
            print("READS", json.dumps(asked(read), separators=(",", ":")))
        if told:
            print("READERS", json.dumps(readers(told, len(taken)), separators=(",", ":")))
