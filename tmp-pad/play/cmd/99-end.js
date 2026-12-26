say("end"); const { writeFileSync: wf } = await import("node:fs"); wf(process.cwd() + "/tmp-pad/play/cmd/stop", "");
