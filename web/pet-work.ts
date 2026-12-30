import type {WorkQueue} from '../shared/work-queue.js';

export function petWork(queue:WorkQueue,unplannedIds:string[]=[]){
  const missing=new Set(unplannedIds);
  const own=[...queue.next,...queue.overdue,...queue.today,...queue.planned];
  const unplanned=own.filter(row=>missing.has(row.task.id)&&!row.pendingApproval&&row.task.status==='active'&&!row.task.fixed_start);
  const approvals=queue.next.filter(row=>row.action?.mine&&(
    row.action.kind==='decision'||row.action.kind==='review'||row.action.kind==='clarification'
  ));
  const assignments=own.filter(row=>row.needsAcceptance);
  const waiting=queue.waiting.filter(row=>row.pendingApproval||row.task.status==='review');
  return {unplanned,approvals,assignments,waiting};
}

export type PetMotion='still'|'wave'|'wink'|'sleep'|'look'|'paper'|'pile'|'clock'|'boil'|'pop'|'stamp'|'mail'|'celebrate'|'nod'|'stretch'|'sigh'|'coffee'|'polish'|'peek'|'chill'|'desk'|'caps'|'bubbles';
export function fridayRest(at:Date){
 const msk=new Date(+at+3*3600000);
 return msk.getUTCDay()===5&&msk.getUTCHours()>=17;
}
export function workMotion(late:number,unplanned:number,decisions:number):PetMotion{
  if(late>=5)return 'pop';
  if(late>=3)return 'boil';
  if(late)return 'clock';
  if(decisions)return 'stamp';
  if(unplanned>=5)return 'pile';
  return unplanned?'paper':'look';
}
