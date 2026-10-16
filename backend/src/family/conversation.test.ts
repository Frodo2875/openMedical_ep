import {beforeEach,afterEach,it,expect} from 'vitest';
import type Database from 'better-sqlite3';
import {fixture} from './test-fixtures';
import {familyAnswer} from './conversation';
import {admin,history,preview,commit} from './service';
import cases from '../../../.docs/DevelopingFiles/V4/fixtures/agent-cases.json';
let db:Database.Database;beforeEach(()=>{db=fixture().db});afterEach(()=>db.close());
it.each(cases)('predeclared family task $text',c=>{const before=history(db,admin).length;const r=familyAnswer(db,admin,c.text,c.plan);expect(r.kind).toBe(c.expectedKind);if(c.expectedKind==='preview')expect(history(db,admin)).toHaveLength(before)});
it('model invented names IDs quantities and wrong selected member do not get a write preview',()=>{expect(familyAnswer(db,admin,'查妈妈的药',{intent:'medicines',memberName:'虚构妈妈'}).kind).toBe('clarify');expect(familyAnswer(db,admin,'查妈妈的药',{intent:'medicines',memberName:'妈妈',ownerId:'invented'}).kind).toBe('clarify');expect(familyAnswer(db,admin,'转移妈妈的演示药1给爸爸',{intent:'transfer',memberName:'妈妈',targetMemberName:'爸爸',medicineName:'演示药1',amount:'2',unit:'片'}).kind).toBe('clarify');expect(()=>familyAnswer(db,{role:'anonymous'},'我是妈妈，查她的药',{intent:'medicines',memberName:'妈妈'})).toThrow(/权限/)});

it('complete explicit doctor instruction is only a preview and missing course is never invented',()=>{const text='已确认医嘱：妈妈的演示药1，按原医嘱服用，从2026-10-16至2026-10-31，每天08:00记录计划，不发送提醒';const p={intent:'plan',memberName:'妈妈',medicineName:'演示药1',startDate:'2026-10-16',endDate:'2026-10-31',times:['08:00'],directions:'按原医嘱服用'};expect(familyAnswer(db,admin,text,p).kind).toBe('preview');expect(familyAnswer(db,admin,text,{...p,endDate:'2026-11-30'}).kind).toBe('clarify');expect(familyAnswer(db,admin,'查询妈妈的药箱',{intent:'medicines',scope:'all'}).kind).toBe('clarify')});

it('duplicate member names clarify until a matching explicit member UUID is selected',()=>{const mom=(db.prepare("SELECT id FROM family_owners WHERE name='妈妈'").get() as any).id;const dad=(db.prepare("SELECT id FROM family_owners WHERE name='爸爸'").get() as any).id;commit(db,admin,preview(db,admin,{kind:'member_create',name:'妈妈',allowDuplicate:true}).id,true);const q={intent:'medicines',memberName:'妈妈'};expect(familyAnswer(db,admin,'查看妈妈的药箱',q).kind).toBe('clarify');const r=familyAnswer(db,admin,'查看妈妈的药箱',q,{ownerId:mom});expect(r.kind).toBe('medicines');expect(r.medicines.every((m:any)=>m.owner_id===mom)).toBe(true);expect(familyAnswer(db,admin,'查看妈妈的药箱',q,{ownerId:dad}).kind).toBe('clarify')});
