from pathlib import Path
f=Path('packages/render/src/station/station-view.ts')
s=f.read_text().replace('      spare.add(id);','      globalThis.startedIdle.push([performance.now(),id,stillS,frame.player[0],frame.player[1]]);spare.add(id);')
s=s.replace('      if (buildUntil(id, Math.min(until, now + IDLE.sliceMs)))','      if (buildUntil(id, Math.min(until, now + IDLE.sliceMs)))')
s=s.replace('      const missing = [...inView]','      const missing = [...inView]').replace('      if (missing.some((id) => !tried.has(id))) {','''      globalThis.lastRoom = {first, own, x:frame.player[0], y:frame.player[1], missing:[...inView].filter(id=>!tried.has(id)), absent:!!own&&!rooms.has(own), spare:[...spare], enabled:parent.isEnabled(), stillS};
      if (missing.some((id) => !tried.has(id))) {''')
f.write_text('globalThis.startedIdle=[];\n'+s)
f=Path('scripts/prefab-render-harness/station-room.ts')
s=f.read_text().replace('onFrameCamera(camera) {','onFrameCamera(camera) { if(globalThis.boarding){camera.target.set(0,0.8,0);camera.radius=26;return;}').replace('__kit: { look, tick, scene,','''__kit: {look,tick,scene,drawing,state, adjust(x,y,orbit=0){now={x,y,orbit,deck:2,zoom:10};world.update(state());},''')
f.write_text(s)
