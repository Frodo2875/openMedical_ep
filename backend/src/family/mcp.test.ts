import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {it,expect} from 'vitest';
it('real MCP exposes family tools and confirms owner creation and atomic inventory with persistent history',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'medkit-v4-mcp-')),client=new Client({name:'v4-acceptance',version:'1.0.0'}),transport=new StdioClientTransport({command:process.execPath,args:['--import','tsx',path.resolve('src/mcp-server.ts')],env:{...process.env,DB_PATH:path.join(dir,'test.db')},stderr:'pipe'});transport.stderr?.on('data',()=>{});
 try{await client.connect(transport);const names=(await client.listTools()).tools.map(x=>x.name);for(const n of ['family_members','family_medicines','preview_family','commit_family','cancel_family','inspect_family','family_history','family_plans','family_conversation'])expect(names).toContain(n);
 const call=async(name:string,args:Record<string,unknown>={})=>{const r=await client.callTool({name,arguments:args});expect(r.isError).not.toBe(true);const j=JSON.parse((r.content as {text:string}[])[0].text);return j};
 const p=await call('preview_family',{command:{kind:'member_create',name:'演示妈妈'}});expect((await client.callTool({name:'commit_family',arguments:{proposalId:p.id,confirmed:false}})).isError).toBe(true);const member=(await call('commit_family',{proposalId:p.id,confirmed:true})).owner;
 const c=await call('preview_family',{command:{kind:'inventory',ownerId:member.id,command:{type:'create',medicine:{name:'演示药',quantity:'10片',spec:'200mg',expires_at:'2000-01-01'}}}});const medicine=(await call('commit_family',{proposalId:c.id,confirmed:true})).medicine;
 const transfer=await call('preview_family',{command:{kind:'transfer',medicineId:medicine.id,ownerId:'public',amount:'2',unit:'片',reason:'管理员确认部分转移'}}),r=await call('commit_family',{proposalId:transfer.id,confirmed:true});expect(r.target.quantity).toBe('2片');expect((await call('family_medicines',{ownerId:member.id})).data[0].quantity).toBe('8片');
 expect((await call('inspect_family',{ownerId:member.id})).findings[0].medicine.ownerId).toBe(member.id);expect((await call('family_history',{ownerId:member.id})).data.some((x:any)=>x.kind==='transfer')).toBe(true);
 const dialogue=await call('family_conversation',{text:'看看演示妈妈的药箱有哪些药',plan:{intent:'medicines',memberName:'演示妈妈'}});expect(dialogue.kind).toBe('medicines');
 }finally{await client.close();await transport.close();await rm(dir,{recursive:true,force:true})}
});
