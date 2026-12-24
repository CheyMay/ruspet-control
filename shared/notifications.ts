import type {Notification} from './types.js';
import {weekendNoticeRelease} from './notification-time.js';
import {businessDay} from './queues.js';

export function groupNotifications<T extends Pick<Notification,'id'|'task_id'|'created_at'|'task_notice'|'management_notice'>>(items:T[],groupWeekends=false){
 const groups=new Map<string,T[]>();
 for(const item of [...items].sort((a,b)=>b.created_at.localeCompare(a.created_at))){
  const personal=item.management_notice?.kind==='calendar-reminder';
  const weekend=groupWeekends&&!personal&&weekendNoticeRelease(item.created_at);
  const digest=item.management_notice?.kind==='workday'||item.management_notice?.kind==='work-plan'||item.management_notice?.kind==='morning-report';
  const key=weekend?'weekend:'+weekend:item.task_id?'task:'+item.task_id:digest?'workday:'+businessDay(item.created_at):
   item.task_notice?.hasDeadlines&&!item.task_notice.hasAssignments?'deadline-reminders':'notice:'+item.id;
  const group=groups.get(key);
  if(group)group.push(item);else groups.set(key,[item]);
 }
 return [...groups.values()];
}
