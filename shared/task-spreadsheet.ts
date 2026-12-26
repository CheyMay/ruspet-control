import {taskNumber} from './task-number.js';
import {taskPrice} from './pricing.js';
import type {Task,User} from './types.js';

export const taskSpreadsheetMainColumns={number:'Номер',title:'Название',assignee:'Исполнитель',deadline:'Крайний срок',description:'Описание',price:'Цена'} as const;
export const taskSpreadsheetExtraColumns={
 priority:'Приоритет',critical:'Критичная',important:'Важная',customerRisk:'Риск потери клиента',
 resultRequired:'Требуется результат',acceptanceRequired:'Обязательная приёмка',priceRequired:'Требуется цена',
 plannedStart:'Плановое начало',plannedEnd:'Плановое завершение',customFields:'Дополнительные поля',
} as const;
export const taskSpreadsheetColumns={...taskSpreadsheetMainColumns,...taskSpreadsheetExtraColumns};
export type TaskSpreadsheetRow=Record<keyof typeof taskSpreadsheetMainColumns|'key',string>&
 Partial<Record<keyof typeof taskSpreadsheetExtraColumns,string>>;
export type TaskSpreadsheetPreview={key:string;id?:string;version?:number;number?:string;assignee?:string;error?:string;
 change:'create'|'update';fields?:{label:string;before:string;after:string}[]};

export function taskSpreadsheetCsv(tasks:Task[],users:User[],latestResults:Record<string,string>={},workDays:Record<string,string>={}){
 const names=new Map(users.map(user=>[user.id,user.name]));
 const numbers=new Map(tasks.map(task=>[task.id,taskNumber(task)]));
 const escape=(value:string|number)=>'"'+String(value).replace(/^[\t\r\n ]*([=+@-])/,'\t$&').replaceAll('"','""')+'"';
 const person=(id:string)=>names.has(id)?names.get(id)+' ['+id+']':id;
 const date=(value:string|null|undefined)=>value?
  new Date(Date.parse(value)+10800000).toISOString().replace('T',' ').replace(/(?:\.000)?Z$/,''):'';
 const flag=(value:boolean|null|undefined)=>value==null?'':value?'Да':'Нет';
 const statuses={active:'В работе',review:'Ждёт приёмки',completed:'Завершена',canceled:'Отменена'};
 const referenceHeaders=['Постановщик','Статус','Филиал','Клиент','Буквенный код','Родительская задача','Делегирована из',
  'Дата постановки','Исходный крайний срок','Дата завершения','Обновлена','Фиксированное начало','Фиксированное завершение',
  'Планируемый день работы','Переносы','Последний результат'];
 const rows=tasks.map(task=>[
  taskNumber(task),task.title,person(task.assignee_id),date(task.deadline),task.description,taskPrice(task)??'',
  task.priority==='high'?'Высокий':'Обычный',flag(task.critical),flag(task.important),flag(task.customer_risk),
  flag(task.result_required),flag(task.acceptance_required),flag(task.price_required),date(task.planned_start),date(task.planned_end),
  task.custom_fields?.length?JSON.stringify(task.custom_fields):'',
  person(task.creator_id),statuses[task.status],task.branch_id,task.client_names?.join(', ')??'',task.code,
  task.parent_id?(numbers.get(task.parent_id)??task.parent_id):'',task.delegated_from_id?(numbers.get(task.delegated_from_id)??task.delegated_from_id):'',
  date(task.created_at),date(task.original_deadline),date(task.completed_at),date(task.updated_at),date(task.fixed_start),date(task.fixed_end),
  workDays[task.id]??'',task.transfer_count,latestResults[task.id]??''
 ]);
 const headings=Object.values(taskSpreadsheetColumns);
 return '\uFEFF'+[[...headings,...(tasks.length?referenceHeaders:[])],...rows].map(row=>row.map(escape).join(';')).join('\r\n');
}
