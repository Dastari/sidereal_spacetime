() => {
 const scene=window.edgeScene, rows=[], nameCache=new WeakMap();
 const group=m=>{
   if(nameCache.has(m))return nameCache.get(m);
   const path=[];let k="";
   for(let n=m;n;n=n.parent){
     const a=n.name||"";path.push(a);
     if(a.startsWith("salvage:"))k="wreck";
     if(a.startsWith("remote-ship-")&&!a.endsWith("source"))k="remote";
     if(a.startsWith("physical-asteroid-"))k="field";
     if(a==="worked-rock"||a==="carved-rock")k="cut";
   }
   nameCache.set(m,k);return k;
 };
 let frames=0;const ids=new Map(); const begin=performance.now();
 scene.onAfterRenderObservable.add(()=>{
   const cam=scene.activeCamera;if(!cam)return;
   let j=[],T=scene.getTransformMatrix().m, H=scene.getEngine().getRenderHeight(), f=H/2/Math.tan(cam.fov/2);
   for(const m of scene.meshes){
     if(!m.getTotalVertices?.()||!m.isVisible||!m.material||!m.isEnabled())continue;
     const kind=group(m);if(!kind)continue;
     const n=Math.round(((m._worldMatrix?.m[15]??1)-1)*4194304),a=(n?(Math.abs(n)-1)/64:1)*Math.min(1,m.visibility*(m.material?.alpha??1));
     const b=m.getBoundingInfo().boundingSphere,c=b.centerWorld,w=T[3]*c.x+T[7]*c.y+T[11]*c.z+T[15],X=(T[0]*c.x+T[4]*c.y+T[8]*c.z+T[12])/w,Y=(T[1]*c.x+T[5]*c.y+T[9]*c.z+T[13])/w,px=b.radiusWorld*f/w;
     const inView=w>0&&Math.abs(X)<.97&&Math.abs(Y)<.97&&px>1.5;
     if(!ids.has(m.uniqueId))ids.set(m.uniqueId,ids.size);
     j.push([kind,ids.get(m.uniqueId),Math.round(a*1000),+inView,Math.round(px),Math.round(c.x),Math.round(c.z)]);
   }
   rows.push([Math.round(performance.now()-begin),scene.getEngine()._drawCalls.current,j]);
   frames++;
 });
 window.edgeReport=()=>rows;
}
