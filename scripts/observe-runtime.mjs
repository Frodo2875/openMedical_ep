// Read-only observation; start an isolated test instance first for long runs.
import {appendFile} from 'node:fs/promises';
const base=process.env.MEDKIT_OBSERVE_URL||'http://127.0.0.1:3000';
const hours=Number(process.env.MEDKIT_OBSERVE_HOURS||24), interval=Number(process.env.MEDKIT_OBSERVE_INTERVAL_MS||30000);
if(!Number.isFinite(hours)||hours<=0||!Number.isFinite(interval)||interval<1000)throw Error('Invalid duration/interval');
const file=process.env.MEDKIT_OBSERVE_OUTPUT||'tmp/v41-observation.jsonl',end=Date.now()+hours*3600000;
while(Date.now()<end){const start=Date.now();let status=0,error;try{status=(await fetch(base+'/api/health',{signal:AbortSignal.timeout(5000)})).status}catch(e){error=e.name}await appendFile(file,JSON.stringify({at:new Date().toISOString(),status,milliseconds:Date.now()-start,error})+'\n',{mode:0o600});await new Promise(r=>setTimeout(r,Math.min(interval,Math.max(0,end-Date.now()))))}
console.log('Observation completed; inspect all samples before declaring stability');
