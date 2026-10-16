import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {beforeEach,it,expect,vi} from 'vitest';
import {FamilyWorkflow} from './FamilyWorkflow';
import {familyGet,familyPost} from '../lib/family';
vi.mock('../lib/family');
const workflow={id:'workflow',text:'归属调整，再巡检',state:'active' as const,steps:[{id:'a',text:'归属调整',dependsOn:[],state:'awaiting_confirmation' as const,attempt:1,preview:{id:'proposal',summary:'妈妈 → 爸爸，不扣库存',warnings:[]}},{id:'b',text:'巡检',dependsOn:['a'],state:'pending' as const,attempt:0}]};
beforeEach(()=>{vi.clearAllMocks();vi.mocked(familyGet).mockResolvedValue([workflow]);});
it('shows all remaining steps; a dependent step cannot run before confirming first',async()=>{render(<FamilyWorkflow settings={{} as any} onChanged={vi.fn(async()=>{})} onKnowledge={vi.fn()}/>);await screen.findByLabelText('任务步骤 1');expect(screen.getByLabelText('任务步骤 2')).toHaveTextContent('尚未执行');expect(screen.queryByRole('button',{name:'准备本步'})).not.toBeInTheDocument();expect(familyPost).not.toHaveBeenCalled();});
it('losing the confirmation response refreshes actual state, without starting a later step',async()=>{vi.mocked(familyPost).mockRejectedValue(new Error('网络响应中断'));const changed=vi.fn(async()=>{});render(<FamilyWorkflow settings={{} as any} onChanged={changed} onKnowledge={vi.fn()}/>);await screen.findByLabelText('任务步骤 1');vi.mocked(familyGet).mockResolvedValue({...workflow,steps:[{...workflow.steps[0],state:'succeeded'},workflow.steps[1]]});fireEvent.click(screen.getByRole('button',{name:'核对后确认本步'}));await waitFor(()=>expect(screen.getByLabelText('任务步骤 1')).toHaveTextContent('已完成'));expect(familyPost).toHaveBeenCalledTimes(1);expect(screen.getByLabelText('任务步骤 2')).toHaveTextContent('尚未执行');});
