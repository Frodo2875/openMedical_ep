import {it,expect,vi,afterEach} from 'vitest';
import {getPatrolTasks} from './patrol';
afterEach(()=>vi.unstubAllGlobals());
it('switching to all never serializes an undefined owner ID',async()=>{
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:[]}),{headers:{'Content-Type':'application/json'}}));vi.stubGlobal('fetch',fetcher);
 await getPatrolTasks({status:'active',ownerId:undefined});
 const url=new URL(fetcher.mock.calls[0][0],'http://localhost');expect(url.searchParams.has('ownerId')).toBe(false);
});
it('member UUID and archive history are preserved in backend query',async()=>{
 const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({data:[]}),{headers:{'Content-Type':'application/json'}}));vi.stubGlobal('fetch',fetcher);
 await getPatrolTasks({ownerId:'member-uuid',includeArchived:true});
 const url=new URL(fetcher.mock.calls[0][0],'http://localhost');expect(url.searchParams.get('ownerId')).toBe('member-uuid');expect(url.searchParams.get('includeArchived')).toBe('true');
});
