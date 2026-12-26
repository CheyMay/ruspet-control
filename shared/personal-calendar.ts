import {businessDay} from './queues.js';
import type {Task,User} from './types.js';

export function lastDeferralDay(start:string,deadline?:string|null){
 const limit=new Date(Date.parse(start+'T00:00:00Z')+2*86400000).toISOString().slice(0,10);
 return deadline&&businessDay(deadline)<limit?businessDay(deadline):limit;
}

export function assignmentPlanLabel(task:Pick<Task,'deadline'|'fixed_start'|'fixed_end'>,now:Date){
 if(task.deadline&&Date.parse(task.deadline)<=+now)return 'Открыть задачу';
 if(task.fixed_start)return task.fixed_end&&Date.parse(task.fixed_end)<=+now?'Взять в работу':'Подтвердить время';
 return 'Запланировать';
}

export type TaskPersonalPlan={
 epoch:number;revision:number;needsAcceptance:boolean;acceptedAt:string|null;plannedDay:string|null;
 plannedAt:string|null; suggestedDay?:string|null; suggestedByManager?:boolean; planReason?:string|null; reviewOn?:string|null; deferredFrom?:string|null;
 delegatedDeadlineBase?:string|null;
};
export type CalendarDeadline=Pick<Task,'id'|'bitrix_id'|'local_number'|'title'|'deadline'|'status'>&{version?:number};
export type DayWorkload={day:string;tasks:number;fixed:{start:string;end:string}[]};
export type FixedCalendarTask=CalendarDeadline&{start:string;end:string};
export type CalendarTask=CalendarDeadline & {plan:TaskPersonalPlan};
export type PlanningQueues={unplanned:CalendarTask[];overdue:CalendarTask[];today:CalendarTask[]};
export const planningQueueLabels={unplanned:'Без плана',today:'Сегодня',overdue:'Нужно перепланировать'} satisfies Record<keyof PlanningQueues,string>;
export type PlanningIntent={day:string;epoch:number;revision:number;assigneeId:string};
export type StaffWorkDay={date:string;minutes:number|null;note:string;revision:number};
export type CalendarReminder={id:string;title:string;dueAt:string};
export type PersonalCalendarMonth={fixed?:FixedCalendarTask[];
 today:string;deadlines?:CalendarDeadline[];scheduled:CalendarTask[];awaiting:CalendarTask[];work:StaffWorkDay[];canLogWork:boolean;
 reminders?:CalendarReminder[];
};

export const isSalesManager=(user:User)=>/менеджер\s+по\s+продажам/iu.test(user.position);
export const canLogStaffWork=(user:User)=>!user.root_access&&!isSalesManager(user);
export const moscowClock=(value:string|Date)=>new Date(+new Date(value)+3*3600000).toISOString().slice(0,16);

export type PlanFactTask={
 id:string;number:string;title:string;planned:boolean;outcome:'completed'|'review'|'returned'|'moved'|'pending'|'canceled';
 nextDay:string|null;nextReason:string|null;fixed:boolean;at:string|null;
};
export type DailyPlanFact={day:string;tasks:PlanFactTask[]};
