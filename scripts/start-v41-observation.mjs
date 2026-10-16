// Detached, synthetic-only observation; status tool detects stale/interrupted sessions.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,open,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve('.'),out=path.resolve(process.env.MEDKIT_SOAK_OUTPUT||'tmp/v41-soak-24h-'+new Date().toISOString().replace(/[^0-9]/g,'').slice(0,14));
await mkdir(out,{recursive:true,mode:0o700});try{await readFile(path.join(out,'pid.json'));throw Error('Observation directory already used; choose a new directory')}catch(e){if(e.code!=='ENOENT')throw e}
const log=await open(path.join(out,'process.log'),'a',0o600);
try{const child=spawn(process.execPath,[path.join(root,'scripts/soak-v41.mjs')],{cwd:root,env:{...process.env,MEDKIT_SOAK_HOURS:process.env.MEDKIT_SOAK_HOURS||'24',MEDKIT_SOAK_OUTPUT:out},detached:true,stdio:['ignore',log.fd,log.fd]});await once(child,'spawn');await writeFile(path.join(out,'pid.json'),JSON.stringify({pid:child.pid,startedAt:new Date().toISOString(),root},null,2),{mode:0o600});child.unref();console.log(JSON.stringify({started:true,pid:child.pid,directory:out,statusCommand:'node scripts/status-v41-observation.mjs '+out},null,2))}finally{await log.close()}
