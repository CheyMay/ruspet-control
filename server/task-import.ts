import {createHash,randomUUID} from 'node:crypto';
import readXlsxFile from 'read-excel-file/node';
import {z} from 'zod';
import {taskSpreadsheetColumns,taskReferenceHeaders,type SpreadsheetColumns,type TaskSpreadsheetPreview,type TaskSpreadsheetRow} from '../shared/task-spreadsheet.js';
import {accountUserId,isWorkingUser} from '../shared/work-user.js';
import {checkPersonalPlanDay,taskPersonalPlan} from './personal-calendar.js';
import {getCompany} from './okb.js';
import {titleForAcceptance} from '../shared/approval-policy.js';
import {taskPrice} from '../shared/pricing.js';
import {batchRow,pool,transaction} from './db.js';
import {AppError,assert,canSee} from './domain.js';
import {resolveTaskNumber} from './task-numbers.js';
import {customFieldsInput,taskInput,taskPriceInput,validateDeadlinePolicy,type TaskInput} from './task-input.js';
import {createTask,editTask,newTaskAssignees,validateTaskAssignment,resolveTaskBranch} from './workflow.js';
import {taskEditAccess} from './task-edit-permissions.js';
import {previewDeadlineApproval,requestApproval} from './service.js';
import {checkWorkbookZip} from './xlsx.js';
import type {Task,User} from '../shared/types.js';
const taskSpreadsheetRow=z.object({key:z.uuid(),number:z.string().trim().max(100),title:z.string().trim().max(500),
 assignee:z.string().trim().max(150),deadline:z.string().trim().max(50),description:z.string().trim().max(10000),price:z.string().trim().max(32),
 priority:z.string().trim().max(30).optional(),critical:z.string().trim().max(20).optional(),important:z.string().trim().max(20).optional(),
 customerRisk:z.string().trim().max(20).optional(),resultRequired:z.string().trim().max(20).optional(),
 acceptanceRequired:z.string().trim().max(20).optional(),priceRequired:z.string().trim().max(20).optional(),
 branchId:z.string().trim().max(100).optional(),parentId:z.string().trim().max(100).optional(),companyId:z.string().trim().max(100).optional(),
 deadlineReason:z.string().trim().max(1000).optional(),workDay:z.string().trim().max(50).optional(),
 fixedStart:z.string().trim().max(50).optional(),fixedEnd:z.string().trim().max(50).optional(),
 plannedStart:z.string().trim().max(50).optional(),plannedEnd:z.string().trim().max(50).optional(),customFields:z.string().trim().max(10000).optional()});
const normalized=(value:string)=>value.toLocaleLowerCase('ru').replaceAll('ё','е').replace(/\s+/gu,' ').trim();
const headerAliases:Partial<Record<keyof typeof taskSpreadsheetColumns,string[]>>={
 number:['id','id задачи','номер задачи','код задачи (id)','№','№ задачи','номер (id)','task_id','task id','ид задачи','id в битрикс24'],title:['заголовок','название задачи','задача','наименование задачи','наименование','title'],
 assignee:['ответственный','ответственный сотрудник','ответственный за задачу','фио исполнителя','исполнитель (фио)','responsible_id','assignee'],deadline:['срок','дедлайн','deadline','срок выполнения','срок исполнения','новый крайний срок','крайний срок задачи','дата окончания'],
 deadlineReason:['причина','причина переноса','причина изменения срока','обоснование переноса','причина переноса срока'],
 description:['описание задачи','description'],price:['стоимость','цена задачи','price','цена, руб.','цена (₽)','цена, ₽','стоимость задачи'],
 priority:['priority'],critical:['критичность'],important:['важность'],resultRequired:['обязательный результат'],
 plannedStart:['планируемое начало','start_date_plan'],plannedEnd:['планируемое завершение','end_date_plan'],
 branchId:['подразделение','филиал или подразделение'],parentId:['id базовой задачи','parent_id'],companyId:['company_id'],
 workDay:['день работы'],fixedStart:['фиксированное время начала'],fixedEnd:['фиксированное время окончания'],
};

function parseCsv(body:string){
 const source=body.replace(/^\uFEFF/,'');
 const sample=source.split(/\r?\n/,8).map(line=>line.replace(/"(?:[^"]|"")*"/g,''));
 const score=(c:string)=>Math.max(...sample.map(line=>line.split(c).length));
 const first=sample.find(line=>/[,;\t]/.test(line));
 const separator=[';','\t',','].sort((a,b)=>(first?.split(b).length??0)-(first?.split(a).length??0)||score(b)-score(a))[0];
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

export async function readTaskSpreadsheet(data:Buffer,xlsx:boolean,report?:SpreadsheetColumns,mapping?:string[]){
 assert(data.length>0&&data.length<=3*1024*1024,400,'Загрузите файл размером до 3 МБ.');
 let cells:unknown[][];
 if(xlsx){
  checkWorkbookZip(data);
  try{cells=(await readXlsxFile(data))[0]?.data??[];}
  catch{throw new AppError(400,'Не удалось прочитать первый лист XLSX.');}
 }else{
  let text:string;
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(data);}catch{text=new TextDecoder('windows-1251').decode(data);}
  cells=parseCsv(text);
 }
 const entries=Object.entries(taskSpreadsheetColumns) as [Column,string][];
 const clean=(raw:unknown)=>normalized(String(raw??'')).replace(/(?:\s*\*|\s*\(мск\)|\s*:\s*)$/u,'').trim();
 const index=new Map(entries.flatMap(([field,label])=>[label,...headerAliases[field]??[]].map(name=>[clean(name),field] as const)));
 // Ignore report titles above the header, never infer a task number from a data cell.
 const candidates=cells.slice(0,8).map((row,position)=>{
  const found=row.map(value=>index.get(clean(value)));
  return {position,score:found.includes('number')||found.includes('title')?found.filter(Boolean).length:0};
 });
 const first=candidates.find(c=>c.score>0&&cells[c.position].filter(cell=>cell!=null&&String(cell).trim()).length>1)
  ??candidates.find(c=>c.score>0);
 if(first)cells.splice(0,first.position);
 const labels=cells.shift()?.map(value=>String(value??'').trim())??[];
 assert(labels.length>0&&labels.length<=200,400,'Проверьте заголовки таблицы. Допустимо до 200 столбцов.');
 assert(!mapping||mapping.length===labels.length&&mapping.every(item=>!item||Object.hasOwn(taskSpreadsheetColumns,item)),400,'Проверьте сопоставление столбцов.');
 const fields=labels.map((label,i)=>(mapping?mapping[i]:index.get(clean(label)))??'');
 let issue='';
 const columns=entries.map(([field,label])=>{
  const pos=fields.indexOf(field);
  if(pos!==fields.lastIndexOf(field))issue='Есть несколько столбцов для поля «'+label+'». Выберите один.';
  return [field,pos] as const;
 });
 if(!fields.includes('title')&&!fields.includes('number'))issue='Укажите, где в файле «Название» или «Номер».';
 if(!report)assert(!issue,400,issue);
 if(report){
  if(issue)report.mappingIssue=issue;
  report.mapping=labels.map((label,i)=>{
   const field=fields[i] as Column|'';
   const sample=cells.find(row=>row[i]!=null&&String(row[i]).trim())?.[i];
   const name=label||'Столбец '+(i+1);
   if(field)report.recognized.push(label===taskSpreadsheetColumns[field]?label:name+' → '+taskSpreadsheetColumns[field]);
   else if(taskReferenceHeaders.some(value=>clean(value)===clean(label)))report.reference.push(name);
   else if(label||sample!=null)report.unknown.push(name);
   return {label:name,field,example:sample instanceof Date?sample.toISOString().slice(0,16).replace('T',' '):String(sample??'').slice(0,65)};
  });
 }
 if(issue)return [];
 const rows=cells.filter(row=>row.some(value=>value!==null&&String(value).trim()));
 assert(rows.length>0&&rows.length<=300,400,'В файле должно быть от 1 до 300 строк с задачами.');
 return rows.map((row,i)=>{
  assert(!row.slice(labels.length).some(value=>value!=null&&String(value).trim()),400,
   'В строке '+(i+2+(first?.position??0))+' больше значений, чем заголовков. Проверьте разделитель и кавычки.');
  const values=Object.fromEntries(columns.map(([field,index])=>{
   const value=row[index];
   const dateOnly=field==='workDay'||field==='deadline'&&value instanceof Date&&value.toISOString().endsWith('T00:00:00.000Z');
   let text=value instanceof Date?value.toISOString().slice(0,dateOnly?10:16).replace('T',' '):String(value??'').trim();
   if(field==='workDay')text=localDate(text);
   if(field==='price')text=text.replace(/\s*(?:₽|руб\.?|р\.)$/iu,'').trim();
   if(field==='number')text=text.replace(/^№\s*/u,'');
   return [field,text];
  }));
  const parsed=taskSpreadsheetRow.safeParse({key:randomUUID(),...values});
  if(!parsed.success){
   const field=parsed.error.issues[0].path[0] as Column;
   throw new AppError(400,'Строка '+(i+2+(first?.position??0))+'. Проверьте длину значения и выбор столбца «'+taskSpreadsheetColumns[field]+'».');
  }
  return parsed.data;
 });
}

const rowPreview=z.object({row:taskSpreadsheetRow,expectedRoute:z.array(z.string().max(100)).max(100).optional(),version:z.number().int().positive().optional()});
export const taskImportPreviewInput=z.array(rowPreview).min(1).max(300);
export const taskImportInput=z.array(rowPreview).min(1).max(30).refine(rows=>new Set(rows.map(item=>item.row.key)).size===rows.length);
function localDate(value:string){
 return value.replace(/^(\d{1,2})[./](\d{1,2})[./](\d{4})/,(_,d,m,y)=>y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0'));
}
function readDate(value:string,time='18:00'){
 if(!value)return null;
 const local=localDate(value).replace(/\s*мск$/iu,'').replace(/\s+/,'T').replace(/T(\d):/,'T0$1:');
 const iso=/^\d{4}-\d{2}-\d{2}$/.test(local)?local+'T'+time+':00+03:00':
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)?local+':00+03:00':
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?$/.test(local)?local+'+03:00':local;
 return new Date(z.iso.datetime({offset:true}).parse(iso)).toISOString();
}

function readFlag(value:string|undefined,label:string){
 if(!value)return undefined;
 const text=normalized(value);
 if(['да','1','true','y','yes'].includes(text))return true;
 assert(['нет','0','false','n','no'].includes(text),400,'Укажите «Да» или «Нет» в поле «'+label+'».');
 return false;
}

function readPriority(value:string|undefined){
 if(!value)return undefined;
 const text=normalized(value);
 if(['высокий','high'].includes(text))return 'high';
 assert(['обычный','normal'].includes(text),400,'Укажите «Обычный» или «Высокий» в поле «Приоритет».');
 return 'normal';
}

function readCustomFields(value:string|undefined){
 if(!value)return undefined;
 let parsed:unknown;
 try{parsed=JSON.parse(value);}catch{throw new AppError(400,'Дополнительные поля должны быть в формате JSON из выгрузки.');}
 const result=customFieldsInput.safeParse(parsed);
 assert(result.success,400,'Проверьте названия и значения дополнительных полей.');
 return result.data;
}

const money=(value:string)=>Number(value.replaceAll(/[\s\u00a0]/g,'').replace(',','.'));
type Column=keyof typeof taskSpreadsheetColumns;
function formatErrors(row:TaskSpreadsheetRow){
 const errors:Partial<Record<Column,string>>={};
 for(const field of Object.keys(taskSpreadsheetColumns) as Column[]){
  const value=row[field];
  if(!value)continue;
  try{
   if(['deadline','plannedStart','plannedEnd','fixedStart','fixedEnd'].includes(field))readDate(value);
   if(field==='workDay')z.iso.date().parse(value);
   if(field==='companyId')z.uuid().parse(value);
   if(field==='price'){
    assert(/^\d+(?:[,.]\d{1,2})?$/.test(value.replaceAll(/\s/g,'')),400,'Укажите сумму в рублях, например 2500,50.');
    taskPriceInput.parse(money(value));
   }
   if(field==='priority')readPriority(value);
   if(field==='customFields')readCustomFields(value);
   if(['critical','important','customerRisk','resultRequired','acceptanceRequired','priceRequired'].includes(field))readFlag(value,taskSpreadsheetColumns[field]);
  }catch(error){
   errors[field]=error instanceof AppError?error.message:field==='companyId'?'Укажите ID компании из ОКБ.':
    field==='price'?'Проверьте сумму.':field==='workDay'?'Укажите дату в формате ГГГГ-ММ-ДД.':'Проверьте дату и время. Например, 25.12.2026 18:00.';
  }
 }
 if(!row.number&&!row.title)errors.title='Укажите название.';
 if(!row.number&&!row.assignee)errors.assignee='Укажите исполнителя.';
 if(!!row.fixedStart!==!!row.fixedEnd)errors[row.fixedStart?'fixedEnd':'fixedStart']='Укажите обе границы интервала.';
 return errors;
}
type ImportPerson=User&{externalNumber?:string};
async function importPeople(actor:User):Promise<ImportPerson[]>{
 const people=await newTaskAssignees(actor);
 const {rows}=await pool.query<{user_id:string;id:string}>('SELECT user_id,external_id::text id FROM bitrix_user_links WHERE user_id=ANY($1::text[])',[people.map(user=>user.id)]);
 const numbers=new Map(rows.map(row=>[row.user_id,row.id]));
 return people.map(user=>({...user,externalNumber:numbers.get(user.id)}));
}
async function prepare(actor:User,row:TaskSpreadsheetRow,people:ImportPerson[],ids:Set<string>,resolved?:string){
 const errors=formatErrors(row);
 assert(!Object.keys(errors).length,400,Object.values(errors).join(' '));
 const id=row.number?resolved??await resolveTaskNumber(row.number):null;
 const task=id?(await pool.query<Task>('SELECT * FROM ruspet_work_tasks WHERE id=$1',[id])).rows[0]:undefined;
 if(id){
  assert(task&&canSee(actor,task),404,'Задача с этим номером недоступна.');
  assert(!ids.has(id),400,'Этот номер задачи уже есть в другой строке.');
  ids.add(id);
 }
 const participant=row.assignee.match(/\[([^\[\]]+)\]$/)?.[1]??row.assignee;
 const byNumber=people.filter(person=>person.id===participant||person.externalNumber===participant);
 assert(byNumber.length<=1,400,'ID исполнителя совпадает с другим сотрудником. Укажите полное имя.');
 const byId=byNumber[0];
 const names=normalized(participant).split(' ').sort().join(' ');
 const matches=byId?[byId]:participant?people.filter(person=>normalized(person.name).split(' ').sort().join(' ')===names):[];
 const statedName=row.assignee.replace(/\s*\[[^\[\]]+\]$/u,'').trim();
 if(byId&&statedName&&statedName!==row.assignee){
  assert(normalized(statedName).split(' ').sort().join(' ')===normalized(byId.name).split(' ').sort().join(' '),
   400,'Имя исполнителя не совпадает с ID в скобках. Проверьте исполнителя.');
 }
 assert(!participant||matches.length===1||task?.assignee_id===participant,400,'Исполнитель не найден однозначно. Укажите полное имя или ID.');
 const assigneeId=matches[0]?.id??task?.assignee_id;
 assert(assigneeId,400,'Укажите исполнителя.');
 const deadline=row.deadline?readDate(row.deadline):task?.deadline??null;
 const move=task&&deadline&&Date.parse(deadline)!==Date.parse(task.deadline??'')?deadline:undefined;
 if(!task)validateDeadlinePolicy(deadline,row.deadlineReason);
 const fixedTime=row.fixedStart&&row.fixedEnd?{start:readDate(row.fixedStart)!,end:readDate(row.fixedEnd)!}:undefined;
 if(task){
  if(fixedTime)assert(Date.parse(fixedTime.start)===Date.parse(task.fixed_start??'')&&Date.parse(fixedTime.end)===Date.parse(task.fixed_end??''),
   400,'Фиксированное время действующей задачи меняется через «Ещё».');
  if(row.workDay)assert((await taskPersonalPlan(actor,task))?.plannedDay===row.workDay,400,'Планируемый день работы измените в календаре.');
 }else{
  assert(!row.workDay||!fixedTime,400,'Выберите планируемый день работы или фиксированное время.');
  if(row.workDay||fixedTime)assert(isWorkingUser(actor,assigneeId),403,'При создании запланировать можно только свою задачу.');
  if(row.workDay)checkPersonalPlanDay(row.workDay,deadline);
  if(fixedTime)assert(fixedTime.start<fixedTime.end&&(!deadline||fixedTime.end<=deadline),400,'Проверьте фиксированное время и крайний срок.');
 }
 if(row.companyId&&row.companyId!==task?.company_id)await getCompany(actor,row.companyId);
 const flag=(key:'important'|'critical'|'customerRisk'|'resultRequired'|'acceptanceRequired'|'priceRequired')=>readFlag(row[key],taskSpreadsheetColumns[key]);
 const required=flag('resultRequired');
 const acceptance=flag('acceptanceRequired'),priceRequired=flag('priceRequired');
 assert(!task||priceRequired===undefined||priceRequired===task.price_required,400,'Требование к цене в таблице задаётся при создании задачи.');
 const input=taskInput.parse({title:row.title||task?.title,description:row.description||task?.description||'',
  assigneeId,deadline:task?task.deadline:deadline,
  plannedStart:row.plannedStart?readDate(row.plannedStart,'09:00'):task?.planned_start??null,
  plannedEnd:row.plannedEnd?readDate(row.plannedEnd):task?.planned_end??null,
  important:flag('important')??task?.important??null,customerRisk:flag('customerRisk')??task?.customer_risk??null,
  critical:flag('critical'),priority:readPriority(row.priority),parentId:row.parentId?await resolveTaskNumber(row.parentId):task?.parent_id??null,
  branchId:row.branchId||undefined,companyId:row.companyId||undefined,deadlineReason:row.deadlineReason||undefined,
  fixedTime:task?undefined:fixedTime,workDay:task?undefined:row.workDay||undefined,
  resultRequirementOverride:required===task?.result_required?undefined:required,
  acceptanceRequired:acceptance===task?.acceptance_required?undefined:acceptance,priceRequired,customFields:readCustomFields(row.customFields),
  price:row.price?money(row.price):undefined});
 if(!task&&priceRequired)assert(input.price!=null,400,'Укажите обязательную цену.');
 const owner=await validateTaskAssignment(pool,actor,input,task?.id,task?.assignee_id,task?.creator_id);
 const branch=await resolveTaskBranch(pool,actor,owner,input.branchId,task);
 const assignee=matches[0]?.name??assigneeId;
 const boolText=(value:boolean|null|undefined)=>value==null?'':value?'Да':'Нет';
 const priorityText=(value:'normal'|'high')=>value==='high'?'Высокий':'Обычный';
 const dateText=(value:string|null|undefined)=>value?new Date(Date.parse(value)+10800000).toISOString().replace('T',' ').replace(/(?:\.000)?Z$/,'')+' МСК':'';
 const title=input.acceptanceRequired!=null&&!(input.important&&input.acceptanceRequired)?
  titleForAcceptance(input.title,input.acceptanceRequired):input.title;
 const fields=task?[
  {label:'Название',before:task.title,after:title},
  {label:taskSpreadsheetColumns.branchId,before:task.branch_id,after:branch},
  {label:taskSpreadsheetColumns.parentId,before:task.parent_id??'',after:input.parentId??''},
  {label:taskSpreadsheetColumns.companyId,before:task.company_id??'',after:input.companyId??task.company_id??''},
  {label:'Исполнитель',before:people.find(person=>person.id===task.assignee_id)?.name??task.assignee_id,after:assignee},
  {label:'Описание',before:task.description,after:input.description},
  {label:'Цена',before:String(taskPrice(task)??''),after:String(input.price??taskPrice(task)??'')},
  {label:taskSpreadsheetColumns.priority,before:priorityText(task.priority),after:priorityText(input.priority??task.priority)},
  {label:taskSpreadsheetColumns.critical,before:boolText(task.critical),after:boolText(input.critical??task.critical)},
  {label:taskSpreadsheetColumns.important,before:boolText(task.important),after:boolText(input.important)},
  {label:taskSpreadsheetColumns.customerRisk,before:boolText(task.customer_risk),after:boolText(input.customerRisk)},
  {label:taskSpreadsheetColumns.resultRequired,before:boolText(task.result_required),after:boolText(required??task.result_required)},
  {label:taskSpreadsheetColumns.acceptanceRequired,before:boolText(task.acceptance_required),after:boolText(input.acceptanceRequired??task.acceptance_required)},
  {label:taskSpreadsheetColumns.plannedStart,before:dateText(task.planned_start),after:dateText(input.plannedStart)},
  {label:taskSpreadsheetColumns.plannedEnd,before:dateText(task.planned_end),after:dateText(input.plannedEnd)},
  {label:taskSpreadsheetColumns.customFields,before:JSON.stringify(task.custom_fields??[]),after:JSON.stringify(input.customFields??task.custom_fields??[])}
 ].filter(field=>field.label==='Исполнитель'?task.assignee_id!==input.assigneeId:field.before!==field.after):undefined;
 const edit=!!fields?.length;
 if(task&&edit){
  assert(task.status==='active',409,'Редактировать можно только задачу в работе.');
  assert((await taskEditAccess(actor,task)).canEdit,403,'Для изменения полей нужно разрешение. Чтобы запросить только перенос, оставьте номер, крайний срок и обоснование.');
 }
 let deadlineRoute:TaskSpreadsheetPreview['deadlineRoute'];
 if(task&&move){
  const projected={...task,title,branch_id:branch,assignee_id:input.assigneeId,important:input.important,
   customer_risk:input.customerRisk,price:input.price??task.price};
  const preview=await previewDeadlineApproval(actor,task.id,[],{task:projected,deadline:move,reason:row.deadlineReason??''});
  deadlineRoute=preview.route.map(({userId,name})=>({userId,name}));
  fields!.push({label:'Крайний срок',before:dateText(task.deadline),after:dateText(move)});
 }
 return {task,input,assignee,fields,move,deadlineRoute,edit};
}

const problem=(error:unknown)=>{
 if(error instanceof AppError)return error.message;
 if(error instanceof z.ZodError)return error.issues.map(issue=>({
  title:'Укажите название от 3 символов.',price:'Проверьте цену.',deadline:'Укажите крайний срок в формате ГГГГ-ММ-ДД ЧЧ:ММ.'
 } as Record<string,string>)[String(issue.path[0])]??'Проверьте формат полей.').join(' ');
 throw error;
};

export async function previewTaskImport(actor:User,rows:TaskSpreadsheetRow[]){
 const people=await importPeople(actor),ids=new Set<string>(),result:TaskSpreadsheetPreview[]=[];
 for(const row of rows){
  const base={key:row.key,change:row.number?'update':'create',number:row.number} as const;
  const id=row.number?await resolveTaskNumber(row.number):undefined;
  if(id&&ids.has(id)){
    const error='Этот номер задачи уже есть в другой строке. Оставьте одну строку.';
    const prior=result.find(item=>item.id===id);
    if(prior){prior.error=error;prior.errors={number:error};}
    result.push({...base,error,errors:{number:error}});
    continue;
  }
  try{
   const {task,assignee,fields,deadlineRoute}=await prepare(actor,row,people,ids,id);
   result.push({...base,id:task?.id,version:task?.version,assignee,fields,deadlineRoute,taskTitle:task?.title});
  }catch(error){
   const message=problem(error),errors=formatErrors(row);
   if(!Object.keys(errors).length){
    const column:Column=/обоснование|объясните причину/i.test(message)?'deadlineReason':/согласован|перенос/i.test(message)?'deadline':/исполнител|сотрудник/i.test(message)?'assignee':/назван/i.test(message)?'title':
     /родител|подзадач/i.test(message)?'parentId':/цен/i.test(message)?'price':/филиал|подраздел/i.test(message)?'branchId':
     /ОКБ|компани|клиент/i.test(message)?'companyId':/фиксирован/i.test(message)?'fixedStart':
     /планируемый день|запланировать/i.test(message)?'workDay':/срок/i.test(message)?'deadline':
     /окончание/i.test(message)?'plannedEnd':'number';
    errors[column]=message;
   }
   result.push({...base,error:message,errors});
  }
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
 const people=await importPeople(actor),ids=new Set<string>();
 const results:{key:string;id?:string;error?:string}[]=[];
 for(const {row,version,expectedRoute} of rows){
  try{
   const id=await batchRow(async()=>{
    const {task,input,move,deadlineRoute,edit}=await prepare(actor,row,people,ids);
    if(!task)return (await createOnce(actor,row.key,input)).id;
    assert(version===task.version,409,'Задача изменилась после предпросмотра. Проверьте строку ещё раз.');
    return transaction(async db=>{
     if(edit)await editTask(actor,task.id,input,task.version,'Изменение из таблицы задач');
     if(move){
      const route=deadlineRoute!.map(person=>person.userId);
      assert(!expectedRoute||JSON.stringify(route)===JSON.stringify(expectedRoute),409,'Согласующие изменились. Проверьте строку ещё раз.');
      const currentVersion=edit?(await db.query('SELECT version FROM tasks WHERE id=$1',[task.id])).rows[0].version:task.version;
      await requestApproval(actor,task.id,{type:'deadline',expectedVersion:currentVersion,reason:row.deadlineReason??'',
       proposedDeadline:move,expectedRoute:route});
     }
     return task.id;
    });
   });
   results.push({key:row.key,id});
  }catch(error){results.push({key:row.key,error:problem(error)});}
 }
 return {results};
}
