const actors = Array.from({length:200},(_,i)=>({id:i.toString(),x:i*97%703,y:i*13%401,vx:i%7,vy:i%13, deck:i%3, connected:true}));
function run(){
 const t=performance.now(), cpu=process.threadCpuUsage();
 let check=0;
 for(let i=0;i<3200;i++){
   const rows=JSON.parse(JSON.stringify(actors));
   for(const p of rows) if(Math.hypot(p.x-i%500,p.y-90)<400) check+=p.vx+p.vy;
 }
 const used=process.threadCpuUsage(cpu);
 return {wall: Math.round(performance.now()-t),cpu: Math.round((used.user+used.system)/1000),check};
}
run();console.log("SERIAL",process.version,JSON.stringify(Array.from({length:5},run)));
