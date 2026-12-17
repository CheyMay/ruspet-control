import type {Rules} from './types.js';

export const defaultDeadlineTime=(rules?:Pick<Rules,'defaultDeadlineTime'>)=>rules?.defaultDeadlineTime??'18:00';
export const approvalReminderMinutes=(rules?:Pick<Rules,'approvalReminderMinutes'>)=>rules?.approvalReminderMinutes??60;
export const defaultLowBudgetApprovalLimit=5000;
