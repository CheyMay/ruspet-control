import type {Task} from './types.js';

export type ClientDealRef={id:string;companyId:string;name:string;archivedAt:string|null};
export type ClientDeal=ClientDealRef&{note:string;revision:number;active:number;review:number;completed:number;canceled:number};
export type ClientWorkTask=Pick<Task,'id'|'bitrix_id'|'local_number'|'title'|'assignee_id'|'status'|'deadline'>&{dealId:string|null;canLink:boolean};
export type ClientWork={
 total:number;tasks:ClientWorkTask[];canManageDeals:boolean;deals:ClientDeal[];
 history:{id:string;task_id:string;actor_id:string|null;message:string;created_at:string}[];
};
