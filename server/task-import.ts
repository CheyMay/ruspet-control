import {createHash,randomUUID} from 'node:crypto';
import readXlsxFile from 'read-excel-file/node';
import {z} from 'zod';
import {taskSpreadsheetColumns,type TaskSpreadsheetPreview,type TaskSpreadsheetRow} from '../shared/task-spreadsheet.js';
import {accountUserId} from '../shared/work-user.js';
import {taskPrice} from '../shared/pricing.js';
import {batchRow,pool,transaction} from './db.js';
import {AppError,assert,canSee} from './domain.js';
import {resolveTaskNumber} from './task-numbers.js';
import {taskInput,validateDeadlinePolicy,type TaskInput} from './task-input.js';
import {createTask,editTask,newTaskAssignees} from './workflow.js';
import {taskEditAccess} from './task-edit-permissions.js';
import {checkWorkbookZip} from './xlsx.js';
import type {Task,User} from '../shared/types.js';
const taskSpreadsheetRow=z.object({key:z.uuid(),number:z.string().trim().max(100),title:z.string().trim().max(500),
 assignee:z.string().trim().max(150),deadline:z.string().trim().max(50),description:z.string().trim().max(10000),price:z.string().trim().max(32)});

function parseCsv(body:string){
 const source=body.replace(/^\uFEFF/,'');
 const separator=source.split(/\r?\n/,1)[0].includes(';')?';':',';
 const rows:string[][]=[];
 let row:string[]=[],field='',quoted=false;
 for(let i=0;i<source.length;i++){
  const char=source[i];
  if(char==='"'){
   if(quoted&&source[i+1]==='"'){field+='"';i++;}
   else if(quoted||field==='')quoted=!quoted;
   else field+=char;
  }else if(!quoted&&(char===separator||char==='\n')){
   row.push(field);field='';
   if(char==='\n'){rows.push(row);row=[];}
  }else if(quoted||char!=='\r')field+=char;
 }
 assert(!quoted,400,'Проверьте кавычки в CSV.');
 if(row.length||field)rows.push([...row,field]);
 return rows;
}

export async function readTaskSpreadsheet(data:Buffer,xlsx:boolean){
 assert(data.length>0&&data.length<=3*1024*1024,400,'Загрузите файл размером до 3 МБ.');
 let cells:unknown[][];
 if(xlsx){
  checkWorkbookZip(data);
  try{cells=(await readXlsxFile(data))[0]?.data??[];}
  catch{throw new AppError(400,'Не удалось прочитать первый лист XLSX.');}
 }else cells=parseCsv(data.toString('utf8'));
 const header=cells.shift()?.map(value=>String(value??'').trim().toLowerCase())??[];
 const columns=Object.entries(taskSpreadsheetColumns).map(([field,label])=>[field,header.indexOf(label.toLowerCase())] as const);
 assert(header.includes('название')||header.includes('номер'),400,'Добавьте строку заголовков с колонкой «Название» или «Номер».');
 const rows=cells.filter(row=>row.some(value=>value!==null&&String(value).trim()));
 assert(rows.length>0&&rows.length<=30,400,'В файле должно быть от 1 до 30 строк с задачами.');
 return rows.map(row=>{
  const values=Object.fromEntries(columns.map(([field,index])=>{
   const value=row[index];
   return [field,value instanceof Date?value.toISOString().slice(0,16).replace('T',' '):String(value??'').trim()];
  }));
  return taskSpreadsheetRow.parse({key:randomUUID(),...values});
 });
}

const rowPreview=z.object({row:taskSpreadsheetRow,version:z.number().int().positive().optional()});
export const taskImportInput=z.array(rowPreview).min(1).max(30).refine(rows=>new Set(rows.map(item=>item.row.key)).size===rows.length);
const normalized=(value:string)=>value.toLocaleLowerCase('ru').replaceAll('ё','е').trim();

function readDeadline(value:string){
 if(!value)return null;
 const local=value.replace(' ','T');
 const iso=/^\d{4}-\d{2}-\d{2}$/.test(local)?local+'T18:00:00+03:00':
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)?local+':00+03:00':local;
 return z.iso.datetime({offset:true}).parse(iso);
}

async function prepare(actor:User,row:TaskSpreadsheetRow,people:User[],ids:Set<string>){
 const id=row.number?await resolveTaskNumber(row.number):null;
 const task=id?(await pool.query<Task>('SELECT * FROM ruspet_work_tasks WHERE id=$1',[id])).rows[0]:undefined;
 if(id){
  assert(task&&canSee(actor,task),404,'Задача с этим номером недоступна.');
  assert(!ids.has(id),400,'Этот номер задачи уже есть в другой строке.');
  assert((await taskEditAccess(actor,task)).canEdit,403,'Для этой задачи нужно разрешение на правку.');
  ids.add(id);
 }
 const participant=row.assignee.match(/\[([^\[\]]+)\]$/)?.[1]??row.assignee;
 const matches=participant?people.filter(person=>person.id===participant||normalized(person.name)===normalized(participant)):[];
 assert(!participant||matches.length===1||task?.assignee_id===participant,400,'Исполнитель не найден однозначно. Укажите полное имя или ID.');
 const assigneeId=matches[0]?.id??task?.assignee_id;
 assert(assigneeId,400,'Укажите исполнителя.');
 const deadline=row.deadline?readDeadline(row.deadline):task?.deadline??null;
 if(task)assert((deadline?Date.parse(deadline):null)===(task.deadline?Date.parse(task.deadline):null),400,'Для изменения крайнего срока отправьте запрос на перенос.');
 if(!task)validateDeadlinePolicy(deadline);
 const input=taskInput.parse({title:row.title||task?.title,description:row.description||task?.description||'',
  assigneeId,deadline:task?task.deadline:deadline,plannedStart:task?.planned_start??null,plannedEnd:task?.planned_end??null,
  important:task?.important??null,customerRisk:task?.customer_risk??null,parentId:task?.parent_id??null,
  price:row.price?Number(row.price.replaceAll(/[\s\u00a0]/g,'').replace(',','.')):undefined});
 const assignee=matches[0]?.name??assigneeId;
 const fields=task?[
  {label:'Название',before:task.title,after:input.title},
  {label:'Исполнитель',before:people.find(person=>person.id===task.assignee_id)?.name??task.assignee_id,after:assignee},
  {label:'Описание',before:task.description,after:input.description},
  {label:'Цена',before:String(taskPrice(task)??''),after:String(input.price??taskPrice(task)??'')}
 ].filter(field=>field.label==='Исполнитель'?task.assignee_id!==input.assigneeId:field.before!==field.after):undefined;
 return {task,input,assignee,fields};
}

const problem=(error:unknown)=>{
 if(error instanceof AppError)return error.message;
 if(error instanceof z.ZodError)return error.issues.map(issue=>({
  title:'Укажите название от 3 символов.',price:'Проверьте цену.',deadline:'Укажите крайний срок в формате ГГГГ-ММ-ДД ЧЧ:ММ.'
 } as Record<string,string>)[String(issue.path[0])]??'Проверьте формат полей.').join(' ');
 throw error;
};

export async function previewTaskImport(actor:User,rows:TaskSpreadsheetRow[]){
 const people=await newTaskAssignees(actor),ids=new Set<string>(),result:TaskSpreadsheetPreview[]=[];
 for(const row of rows){
  const base={key:row.key,change:row.number?'update':'create',number:row.number} as const;
  try{
   const {task,assignee,fields}=await prepare(actor,row,people,ids);
   result.push({...base,id:task?.id,version:task?.version,assignee,fields});
  }catch(error){result.push({...base,error:problem(error)});}
 }
 return result;
}

async function createOnce(actor:User,key:string,input:TaskInput){
 return transaction(async db=>{
  const account=accountUserId(actor),fingerprint=createHash('sha256').update(JSON.stringify(input)).digest('hex');
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",['task-import:'+account+':'+key]);
  const prior=(await db.query<{task_id:string;fingerprint:string}>('SELECT task_id,fingerprint FROM task_import_receipts WHERE actor_id=$1 AND row_key=$2',[account,key])).rows[0];
  if(prior){
   assert(prior.fingerprint===fingerprint,409,'Строка уже создала задачу. Для редактирования укажите её номер.');
   return {id:prior.task_id};
  }
  const saved=await createTask(actor,input,undefined,db);
  await db.query('INSERT INTO task_import_receipts(actor_id,row_key,task_id,fingerprint) VALUES($1,$2,$3,$4)',[account,key,saved.id,fingerprint]);
  return saved;
 });
}

export async function applyTaskImport(actor:User,rows:z.infer<typeof taskImportInput>){
 const people=await newTaskAssignees(actor),ids=new Set<string>();
 const results:{key:string;id?:string;error?:string}[]=[];
 for(const {row,version} of rows){
  try{
   const id=await batchRow(async()=>{
    const {task,input,fields}=await prepare(actor,row,people,ids);
    if(!task)return (await createOnce(actor,row.key,input)).id;
    assert(version===task.version,409,'Задача изменилась после предпросмотра. Проверьте строку ещё раз.');
    if(fields?.length)await editTask(actor,task.id,input,task.version,'Изменение из таблицы задач');
    return task.id;
   });
   results.push({key:row.key,id});
  }catch(error){results.push({key:row.key,error:problem(error)});}
 }
 return {results};
}
