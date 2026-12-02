export type TaskNumber={id:string;bitrix_id?:string|null;local_number?:string|null};
export const localTaskNumber=(task:TaskNumber)=>task.local_number?'R'+task.local_number:undefined;
export const taskNumber=(task:TaskNumber)=>task.bitrix_id??localTaskNumber(task)??task.id;
export const taskNumberAliases=(task:TaskNumber)=>[task.id,task.bitrix_id,localTaskNumber(task)].filter((value):value is string=>!!value);
export const normalizeTaskNumber=(value:string)=>value.trim().replace(/^#\s*/u,'').replace(/^[RР](?=[1-9]\d{0,17}$)/iu,'R');
