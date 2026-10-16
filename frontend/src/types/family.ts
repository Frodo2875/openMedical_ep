import type {Medicine} from './index';
export interface FamilyOwner {id:string;name:string;kind:'member'|'public'|'legacy';archived:number;version:number}
export interface FamilyContext {mode:string;authConfigured:boolean;canManage:boolean;scope:string;owners:FamilyOwner[]}
export interface FamilyMedicine extends Medicine {owner_id:string;owner_name:string;owner_archived:number}
export interface FamilyPreview {id:string;command:Record<string,unknown>;summary:string;warnings:string[];expiresAt:number}
export interface FamilyEvent {id:string;kind:string;owner_id:string;medicine_id:number;created_at:string;details:Record<string,unknown>}
export interface FamilyPlan {id:string;owner_id:string;medicine_id:number;owner_name:string;medicine_name:string;archived:number;active:number;version:number;plan:{directions:string;startDate:string;endDate:string;times:string[];weekdays:number[];professionalConfirmed:boolean;active:boolean;reminders:boolean;channels:string[]};records:{id:string;date:string;time:string;status:string}[];deliveries:{id:string;date:string;time:string;channel:string;status:string;error?:string}[]}
export type WorkflowStepState='pending'|'awaiting_confirmation'|'succeeded'|'needs_input'|'failed'|'cancelled';
export interface FamilyWorkflow {id:string;text:string;state:'active'|'completed'|'cancelled';ownerId?:string;steps:{id:string;text:string;dependsOn:string[];state:WorkflowStepState;attempt:number;preview?:{id:string;summary:string;warnings:string[]};result?:Record<string,unknown>;error?:string}[]}
