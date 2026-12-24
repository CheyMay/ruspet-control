import {z} from 'zod';
import {moscowClock} from './personal-calendar.js';
import {taskNumber} from './task-number.js';
import {taskPrice} from './pricing.js';
import type {Task,User} from './types.js';

export const taskSpreadsheetColumns={number:'Номер',title:'Название',assignee:'Исполнитель',deadline:'Крайний срок',description:'Описание',price:'Цена'} as const;
export const taskSpreadsheetRow=z.object({key:z.uuid(),number:z.string().trim().max(100),title:z.string().trim().max(500),
 assignee:z.string().trim().max(150),deadline:z.string().trim().max(50),description:z.string().trim().max(10000),price:z.string().trim().max(32)});
export type TaskSpreadsheetRow=z.infer<typeof taskSpreadsheetRow>;
export type TaskSpreadsheetPreview={key:string;id?:string;version?:number;number?:string;assignee?:string;error?:string;
 change:'create'|'update';fields?:{label:string;before:string;after:string}[]};

export function taskSpreadsheetCsv(tasks:Task[],users:User[]){
 const names=new Map(users.map(user=>[user.id,user.name]));
 const escape=(value:string|number)=>'"'+String(value).replace(/^[\t\r\n ]*([=+@-])/,'\t$&').replaceAll('"','""')+'"';
 const rows=tasks.map(task=>[
  taskNumber(task),task.title,names.has(task.assignee_id)?names.get(task.assignee_id)+' ['+task.assignee_id+']':task.assignee_id,
  task.deadline?moscowClock(task.deadline).replace('T',' '):'',task.description,taskPrice(task)??''
 ]);
 return '\uFEFF'+[Object.values(taskSpreadsheetColumns),...rows].map(row=>row.map(escape).join(';')).join('\r\n');
}
