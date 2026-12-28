"""Measure each station scene in a fresh world on the same hosted runner."""
import os
from pathlib import Path
import sys
import crowd
import dev

if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
    raise SystemExit("Requires a GitHub-hosted runner")
dev.require_development()
players=sys.argv[1]
source=Path("scripts/crowd.ts")
original=source.read_text()
script=original.replace("if (n === 40 && !process.env.CROWD_BASE)", "if (false)")
try:
    if os.environ.get("CROWD_BASE"):
        source.write_text(script)
        crowd.main()
    else:
        bundle=crowd.build()
        for test in ("standing","atrium","door"):
            print("STATION",players,test,flush=True)
            sys.argv[2]="atrium" if test=="standing" else test
            code=script
            if test=="standing":
                code=code.replace("await sleep(i % 100);","return false;").replace("!active ||","false ||").replace("!replies ||","false ||").replace("!views.length ||","false ||")
            source.write_text(code)
            crowd.play(bundle,test)
        if players=="40":
            sys.argv[1:]=["20","hall"]
            os.environ["CROWD_BASE"]="f6d9ec5d114041cd21851d52c05f3d58dda375fb"
            print("STATION 20 hall",flush=True)
            crowd.pair(os.environ["CROWD_BASE"])
finally:
    source.write_text(original)
