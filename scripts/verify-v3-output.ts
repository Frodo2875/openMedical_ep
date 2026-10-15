// Replay captured real outputs and full source fields through the final validation code.
import Database from 'better-sqlite3';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {schema} from '../backend/src/db/schema';
import {initializeKnowledge} from '../backend/src/knowledge/database';
import {storeDocument} from '../backend/src/knowledge/repository';
import {answer} from '../backend/src/knowledge/conversation';
async function main(){mkdirSync('tmp',{recursive:true});const db=new Database(':memory:');db.exec(schema);initializeKnowledge(db);
const report=JSON.parse(readFileSync('.docs/DevelopingFiles/V3/real-model-results.json','utf8')),docs=JSON.parse(readFileSync('.docs/DevelopingFiles/V3/source-snapshots.json','utf8'));for(const d of Object.values(docs))storeDocument(db,d as any);
const cases=[];let before=0,after=0;
for(const c of report.modelCases){const d=docs[c.medicine],r=await answer(db,c.text,{intent:'query',queries:[{name:c.medicine}],fields:Object.keys(d.fields),explanations:c.explanations},[d.id]);assert.equal(r.kind,'answer');if(!('rows' in r)||!('explanations' in r))throw Error('missing answer');for(const row of r.rows)if(d.fields[row.field])assert.equal(row.cells[0].text,d.fields[row.field]);before+=c.explanations.length;after+=r.explanations.length;cases.push({text:c.text,status:'passed',explanationsBefore:c.explanations.length,explanationsAfter:r.explanations.length,rejected:c.explanations.filter((e:any)=>!r.explanations.some(a=>a.quote===e.quote&&a.translation===e.translation))})}
assert.equal(before-after,1);db.close();const result={at:new Date().toISOString(),mode:'captured real-model outputs replayed through final validator; no new model call',questions:cases.length,originalExplanations:before,retainedExplanations:after,cases};writeFileSync('tmp/v3-final-output-validation.json',JSON.stringify(result,null,2));console.log(JSON.stringify({questions:cases.length,before,after,rejected:before-after}))}
main().catch(e=>{console.error(e);process.exitCode=1});
