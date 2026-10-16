import {it,expect,vi,afterEach} from 'vitest';
import {queryMedicinesStream} from './api';
afterEach(()=>vi.unstubAllGlobals());
it('releases a still-open SSE body when the actual done result arrives',async()=>{
 let cancelled=false;const body=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify({type:'done',answer:'原始实际结果',medicines:[]})+'\n\n'))},cancel(){cancelled=true}});
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(body,{headers:{'Content-Type':'text/event-stream'}})));
 const result=await queryMedicinesStream('查询',{aiApiKey:'',aiBaseUrl:'',aiModel:''} as any,()=>{});expect(result.answer).toBe('原始实际结果');await vi.waitFor(()=>expect(cancelled).toBe(true));
});
it('rejects a stream error and releases its reader without claiming a successful result',async()=>{
 let cancelled=false;const body=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify({type:'error',message:'响应超时'})+'\n\n'))},cancel(){cancelled=true}});
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(body,{headers:{'Content-Type':'text/event-stream'}})));
 await expect(queryMedicinesStream('查询',{aiApiKey:'',aiBaseUrl:'',aiModel:''} as any,()=>{})).rejects.toThrow('响应超时');await vi.waitFor(()=>expect(cancelled).toBe(true));
});
