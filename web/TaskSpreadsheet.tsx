import {useState} from 'react';
import {api} from './api.js';
import {taskSpreadsheetColumns,taskSpreadsheetMainColumns,taskSpreadsheetExtraColumns,taskSpreadsheetCsv,
 type TaskSpreadsheetPreview,type TaskSpreadsheetRow} from '../shared/task-spreadsheet.js';
import type {Task,User} from '../shared/types.js';

function download(tasks:Task[],users:User[],name:string,latestResults?:Record<string,string>,workDays?:Record<string,string>){
 const url=URL.createObjectURL(new Blob([taskSpreadsheetCsv(tasks,users,latestResults,workDays)],{type:'text/csv;charset=utf-8'}));
 const link=document.createElement('a');
 link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
const newRow=():TaskSpreadsheetRow=>({key:crypto.randomUUID(),number:'',title:'',assignee:'',deadline:'',description:'',price:''});

export function TaskSpreadsheet({tasks,users,user,latestResults,workDays,close,changed}:{
 tasks:Task[];users:User[];user:User;latestResults?:Record<string,string>;workDays?:Record<string,string>;
 close:()=>void;changed:()=>Promise<unknown>;
}){
 const [rows,setRows]=useState<TaskSpreadsheetRow[]>([]);
 const [preview,setPreview]=useState<TaskSpreadsheetPreview[]|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[completed,setCompleted]=useState(0);
 const [rowErrors,setRowErrors]=useState<Record<string,string>>({});
 const ready=preview?.filter(row=>!row.error&&(row.change==='create'||row.fields?.length))??[];
 const clear=()=>{setPreview(null);setError('');setRowErrors({});setCompleted(0);};
 function edit(key:string,field:keyof typeof taskSpreadsheetColumns,value:string){
  setRows(current=>current.map(row=>row.key===key?{...row,[field]:value}:row));
  setPreview(null);setRowErrors(current=>({...current,[key]:''}));
 }
 async function load(file:File){
  setBusy(true);clear();
  try{
   const result=await fetch('/api/tasks/import/file?format='+(file.name.toLowerCase().endsWith('.xlsx')?'xlsx':'csv'),{
    method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file,signal:AbortSignal.timeout(20000)
   });
   const data=await result.json().catch(()=>null);
   if(!result.ok)throw new Error(data?.error??'Не удалось прочитать файл.');
   setRows(data);
  }catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 }
 async function showPreview(){
  setBusy(true);clear();
  try{setPreview(await api<TaskSpreadsheetPreview[]>('/tasks/import/preview','POST',rows.map(row=>({row}))));}
  catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 }
 async function apply(){
  if(!ready.length||!window.confirm('Сохранить задачи по '+ready.length+' строкам?'))return;
  const approved=new Map(ready.map(row=>[row.key,row]));
  setBusy(true);setError('');
  try{
   const {results}=await api<{results:{key:string;id?:string;error?:string}[]}>('/tasks/import/apply','POST',
    rows.filter(row=>approved.has(row.key)).map(row=>({row,version:approved.get(row.key)?.version})),
    {key:crypto.randomUUID(),timeout:60000});
   const successes=new Set(results.filter(item=>item.id).map(item=>item.key));
   setCompleted(successes.size);
   setRows(current=>current.filter(row=>!successes.has(row.key)));
   setRowErrors(Object.fromEntries(results.flatMap(row=>row.error?[[row.key,row.error]]:[])));
   setPreview(null);await changed();
  }catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 }
 function inputs(row:TaskSpreadsheetRow,columns:Partial<typeof taskSpreadsheetColumns>){
  return Object.entries(columns).map(([field,label])=>{
   const key=field as keyof typeof taskSpreadsheetColumns;
   return <label key={field}>{label}{key==='description'||key==='customFields'?<textarea value={row[key]??''} disabled={busy}
    onChange={event=>edit(row.key,key,event.target.value)}/>:<input value={row[key]??''} disabled={busy}
     placeholder={key==='deadline'||key==='plannedStart'||key==='plannedEnd'?'ГГГГ-ММ-ДД ЧЧ:ММ':undefined}
     onChange={event=>edit(row.key,key,event.target.value)}/>}</label>;
  });
 }
 return <div className="modal-backdrop"><section className="modal task-editor task-action-dialog task-spreadsheet" role="dialog" aria-modal="true" aria-label="Импорт и экспорт задач">
  <div className="panel-heading"><h2>Импорт и экспорт задач</h2><button type="button" className="button secondary" onClick={close} disabled={busy}>Закрыть</button></div>
  <div className="calendar-actions">
   <button type="button" className="button secondary" disabled={!tasks.length} onClick={()=>download(tasks,users,'Задачи РУСПЭТ.csv',latestResults,workDays)}>Скачать текущую выборку · {tasks.length}</button>
   <button type="button" className="button secondary" onClick={()=>download([],[],'Шаблон задач РУСПЭТ.csv')}>Шаблон CSV</button>
  </div>
  <p>Пустой номер создаёт задачу. С номером можно обновить заполненные поля. Крайний срок действующей задачи меняется через перенос.</p>
  <p className="muted">Постановщик, статус, клиент, связи с задачами и история выгружаются для справки. Для обновления используйте поля из шаблона.</p>
  <div className="calendar-actions">
   <label>Файл CSV или XLSX<input type="file" accept=".csv,.xlsx" disabled={busy} onChange={event=>{
    const file=event.target.files?.[0];event.target.value='';
    if(file)void load(file);
   }}/></label>
   <button type="button" className="button secondary" disabled={busy||rows.length>=30} onClick={()=>{
    setRows(current=>[...current,{...newRow(),assignee:user.name+' ['+user.id+']'}]);setPreview(null);
   }}>Добавить строку</button>
  </div>
  {rows.map((row,index)=>{
   const result=preview?.find(item=>item.key===row.key);
   const problem=result?.error||rowErrors[row.key];
   return <details className="report-more" key={row.key} open={rows.length===1?true:undefined}>
    <summary>{index+1}. {row.number?'#'+row.number+' · ':''}{row.title||'Новая строка'}{problem?' · '+problem:''}</summary>
    <div className="editor-grid">{inputs(row,taskSpreadsheetMainColumns)}</div>
    <details className="report-more"><summary>Дополнительные поля</summary>
     <div className="editor-grid">{inputs(row,taskSpreadsheetExtraColumns)}</div>
    </details>
    <button type="button" className="text-button" disabled={busy} onClick={()=>{setRows(current=>current.filter(item=>item.key!==row.key));setPreview(null);}}>Убрать строку</button>
    {result&&!problem&&<div>
     <p>{result.change==='create'?'Новая задача · '+result.assignee:result.fields?.length?'Обновить задачу #'+row.number:'Поля уже совпадают'}</p>
     {!!result.fields?.length&&<ul>{result.fields.map(field=><li key={field.label}>{field.label} · {field.before||'—'} → {field.after||'—'}</li>)}</ul>}
    </div>}
   </details>;
  })}
  {completed>0&&<p role="status">Обработано строк · {completed}</p>}
  {error&&<p className="alert error" role="alert">{error}</p>}
  <div className="calendar-actions">
   <button type="button" className="button secondary" disabled={busy||!rows.length} onClick={()=>void showPreview()}>Проверить строки</button>
   <button type="button" className="button primary" disabled={busy||!ready.length} onClick={()=>void apply()}>
    Сохранить изменения · {ready.length}
   </button>
  </div>
 </section></div>;
}
