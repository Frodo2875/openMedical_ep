import {readFile} from 'node:fs/promises';
import path from 'node:path';
const directory=process.argv[2];if(!directory)throw Error('Usage: node scripts/status-v41-observation.mjs OBSERVATION_DIRECTORY');
const status=JSON.parse(await readFile(path.join(directory,'status.json'),'utf8'));let alive=false;try{const {pid}=JSON.parse(await readFile(path.join(directory,'pid.json'),'utf8'));const command=await readFile('/proc/'+pid+'/cmdline','utf8');alive=command.includes('scripts/soak-v41.mjs')}catch{}
const stale=Date.now()-Date.parse(status.updatedAt)>150000;
if(status.state==='running'&&(!alive||stale))status.effectiveState='interrupted_or_stale';else status.effectiveState=status.state;
console.log(JSON.stringify({...status,processAlive:alive,heartbeatStale:stale},null,2));if(status.effectiveState==='failed'||status.effectiveState==='interrupted_or_stale')process.exitCode=1;
