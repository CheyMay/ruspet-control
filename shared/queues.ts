import type { Task } from './types.js';
export function businessDay(value:Date|string):string { return new Date(new Date(value).getTime()+10800000).toISOString().slice(0,10); }
/** GAS overdue/main.ts uses the start of the day and excludes waiting-control tasks. */
export function taskQueue(t:Pick<Task,'status'|'deadline'>, now=new Date()):'overdue'|'today'|'upcoming'|'no_deadline'|'review'|'completed'|'canceled' {
 if(t.status==='canceled'||t.status==='completed'||t.status==='review')return t.status;
 if(!t.deadline)return 'no_deadline';
 const due=businessDay(t.deadline),today=businessDay(now);
 return due<today?'overdue':due===today?'today':'upcoming';
}
export const elapsedToday=(t:Pick<Task,'status'|'deadline'>,now=new Date())=>taskQueue(t,now)==='today'&&new Date(t.deadline!)<now;
export function plannedToday(t:Task,now=new Date()){
 if(t.status!=='active')return false;
 const raw=t.planned_start!==undefined?t.planned_start:t.source_fields?.['Планируемая дата начала'];if(!raw||!t.planned_end)return false;
 const text=String(raw).replace(' ','T'),start=new Date(/[zZ]|[+-]\d\d:\d\d$/.test(text)?text:text+'+03:00'),end=new Date(t.planned_end);
 const dayStart=new Date(businessDay(now)+'T00:00:00+03:00');
 return !isNaN(start.getTime())&&end>start&&start.getTime()<dayStart.getTime()+86400000&&end>dayStart;
}
export function taskCode(title:string){
 const name=title.replace(/копия/gi,'').replace(/\s+/g,' ').trim().toUpperCase();
 const match=name.match(/^([^*#]*)([*#])/),code=match?.[0]||'';
 return {code,legacy:code.endsWith('#'),valid:code.endsWith('#')||/^[РЕП][ЗПОВ][БМ]\*$/.test(code)};
}
export function formattedTaskCode(frequency:'once'|'repeat',route:'В'|'П'|'З',size:'Б'|'М'){
 return (frequency==='repeat'?'П':'Р')+route+size+'*';
}
export function titleWithTaskCode(title:string,code:string){
 return code+' '+title.trim().replace(/^(?:[РЕП][ЗПОВ][БМ]\*|[\p{L}\d]{2,12}#)\s+/iu,'');
}
export function resultRequiredByCode(title:string):boolean|undefined{
 const letter=taskCode(title).code.match(/^[РЕП]?([ЗП])[БМ]?[*#]$/u)?.[1];
 return letter?letter==='П':undefined;
}
export function taskRequiresResult(task:Pick<Task,'title'|'result_required'|'result_requirement_override'|'bitrix_result_required'|'assignee_id'|'creator_id'>){
 if(task.result_requirement_override!=null)return task.result_requirement_override;
 const byCode=resultRequiredByCode(task.title);
 if(byCode===false)return task.bitrix_result_required===true;
 if(task.assignee_id===task.creator_id)return false;
 return byCode??task.result_required??true;
}
