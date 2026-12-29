import {useState} from 'react';
import {api} from './api.js';
import {taskSpreadsheetColumns,taskSpreadsheetMainColumns,taskSpreadsheetExtraColumns,taskSpreadsheetCsv,
 type SpreadsheetColumns,type TaskSpreadsheetPreview,type TaskSpreadsheetRow} from '../shared/task-spreadsheet.js';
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
 const [fileSource,setSource]=useState<File>();
 const [mapping,setMapping]=useState<string[]>([]),[progress,setProgress]=useState('');
 const [commonReason,setReason]=useState('');
 const [expanded,setExpanded]=useState<Set<string>>(new Set());
 const [onlyErrors,showErrors]=useState(false);
 const [columns,setColumns]=useState<SpreadsheetColumns>();
 const [preview,setPreview]=useState<TaskSpreadsheetPreview[]|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[completed,setCompleted]=useState(0);
 const [rowErrors,setRowErrors]=useState<Record<string,string>>({});
 const ready=preview?.filter(row=>!row.error&&(row.change==='create'||row.fields?.length))??[];
 const creating=ready.filter(row=>row.change==='create').length;
 const approvals=ready.filter(item=>item.deadlineRoute?.length).length;
 const direct=ready.filter(item=>item.deadlineRoute?.length===0).length;
 const invalid=preview?.filter(row=>!!row.error).length??0;
 const clear=()=>{setPreview(null);setError('');setRowErrors({});setCompleted(0);};
 function edit(key:string,field:keyof typeof taskSpreadsheetColumns,value:string){
  setRows(current=>current.map(row=>row.key===key?{...row,[field]:value}:row));
  setPreview(null);setExpanded(current=>new Set(current).add(key));setRowErrors(current=>({...current,[key]:''}));
 }
 async function load(file:File,remap=false){
  if(remap&&rows.length&&!window.confirm('Перечитать исходный файл с выбранными столбцами? Ручные правки в строках будут сброшены.'))return;
  setBusy(true);clear();showErrors(false);setExpanded(new Set());setReason('');
  if(!remap){setColumns(undefined);setRows([]);setSource(file);}
  try{
   const result=await fetch('/api/tasks/import/file?report=1'+(remap?'&map='+mapping.join(','):'')+'&format='+(file.name.toLowerCase().endsWith('.xlsx')?'xlsx':'csv'),{
    method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file,signal:AbortSignal.timeout(20000)
   });
   const data=await result.json().catch(()=>null);
   if(!result.ok)throw new Error(data?.error??'Не удалось прочитать файл.');
   const parsed:TaskSpreadsheetRow[]=data.rows;
   setRows(parsed);setColumns(data.columns);setMapping(data.columns.mapping.map((c:{field:string})=>c.field));
   if(!parsed.length)return;
   setPreview(await api<TaskSpreadsheetPreview[]>('/tasks/import/preview','POST',parsed.map(row=>({row}))));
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
  const skipped=[invalid?'Строки с ошибками будут пропущены · '+invalid:'',
   columns?.unknown.length?'Не будут загружены столбцы · '+columns.unknown.join(', '):''].filter(Boolean);
  if(!ready.length||!window.confirm(['Сохранить изменения по '+ready.length+' строкам?',
   'Новых задач · '+creating,'Переносов сразу · '+direct,'Запросов на согласование · '+approvals,...skipped].join('\n')))return;
  const approved=new Map(ready.map(row=>[row.key,row]));
  setRowErrors(Object.fromEntries((preview??[]).flatMap(item=>item.error?[[item.key,item.error]]:[])));
  setBusy(true);setError('');setSource(undefined);setCompleted(0);showErrors(false);
  const selected=rows.filter(row=>approved.has(row.key));
  let saved=0;
  try{
   for(let i=0;i<selected.length;i+=20){
    setProgress('Обрабатываем строки '+(i+1)+'–'+Math.min(i+20,selected.length)+' из '+selected.length);
    const {results}=await api<{results:{key:string;id?:string;error?:string}[]}>('/tasks/import/apply','POST',
     selected.slice(i,i+20).map(row=>({row,version:approved.get(row.key)?.version,
      expectedRoute:approved.get(row.key)?.deadlineRoute?.map(person=>person.userId)})),{key:crypto.randomUUID(),timeout:60000});
    const successes=new Set(results.filter(item=>item.id).map(item=>item.key));
    saved+=successes.size;setCompleted(saved);
    setRows(current=>current.filter(row=>!successes.has(row.key)));
    setRowErrors(current=>({...current,...Object.fromEntries(results.flatMap(row=>row.error?[[row.key,row.error]]:[]))}));
   }
  }catch(error){setError((error as Error).message+' Проверьте оставшиеся строки перед повтором.');}
  finally{
   setProgress('');setPreview(null);setBusy(false);
   if(saved)void changed().catch(()=>setError('Изменения сохранены. Обновите список задач.'));
  }
 }
 function inputs(row:TaskSpreadsheetRow,columns:Partial<typeof taskSpreadsheetColumns>){
  return Object.entries(columns).map(([field,label])=>{
   const key=field as keyof typeof taskSpreadsheetColumns;
   const result=preview?.find(item=>item.key===row.key);
   const issue=result?.errors?.[key],diff=result?.fields?.find(item=>item.label===label);
   return <label key={field} className={issue?'import-invalid':diff?'import-changed':''}>{label}{key==='description'||key==='customFields'?<textarea value={row[key]??''} disabled={busy} aria-invalid={!!issue}
    onChange={event=>edit(row.key,key,event.target.value)}/>:<input value={row[key]??''} disabled={busy} aria-invalid={!!issue}
     placeholder={key==='deadline'||key==='plannedStart'||key==='plannedEnd'?'ГГГГ-ММ-ДД ЧЧ:ММ':undefined}
     onChange={event=>edit(row.key,key,event.target.value)}/>}
     {issue?<small className="red-text">{issue}</small>:diff?<small>Было · {diff.before||'не заполнено'}</small>:null}</label>;
  });
 }
 return <div className="modal-backdrop"><section className="modal task-editor task-action-dialog task-spreadsheet" role="dialog" aria-modal="true" aria-label="Импорт и экспорт задач">
  <div className="panel-heading"><h2>Импорт и экспорт задач</h2><button type="button" className="button secondary" onClick={close} disabled={busy}>Закрыть</button></div>
  <div className="calendar-actions">
   <button type="button" className="button secondary" disabled={!tasks.length} onClick={()=>download(tasks,users,'Задачи РУСПЭТ.csv',latestResults,workDays)}>Скачать текущую выборку · {tasks.length}</button>
   <button type="button" className="button secondary" onClick={()=>download([],[],'Шаблон задач РУСПЭТ.csv')}>Шаблон CSV</button>
  </div>
  <p>Пустой номер создаёт задачу. С номером можно обновить заполненные поля. Для переноса достаточно номера, нового крайнего срока и обоснования, если оно требуется. До сохранения вы увидите согласующих.</p>
  <p className="muted">Клиента укажите по ID ОКБ, родительскую задачу по номеру. Планируемый день работы и фиксированное время можно задать при создании своей задачи.</p>
  {columns&&<div className="import-columns">
   {fileSource&&<details open={columns.mappingIssue?true:undefined}>
    <summary>Проверить соответствие столбцов · распознано {columns.recognized.length}</summary>
    {columns.mappingIssue&&<p role="alert" className="red-text">{columns.mappingIssue}</p>}
    <div className="sheet-mapping">{columns.mapping?.map(({label,example},i)=><label key={i}>
     <span>{label}<small>{example||'—'}</small></span>
     <select disabled={busy} aria-label={'Поле для столбца '+label} value={mapping[i]??''}
      onChange={event=>{const value=event.currentTarget.value;setMapping(current=>current.map((v,j)=>i===j?value:v));setPreview(null);}}>
      <option value="">Не загружать</option>
      {Object.entries(taskSpreadsheetColumns).map(([field,name])=><option key={field} value={field}>{name}</option>)}
     </select>
    </label>)}</div>
    <button type="button" className="button secondary" disabled={busy} onClick={()=>void load(fileSource,true)}>Применить столбцы и проверить</button>
   </details>}
   {!!columns.reference.length&&<p>Для справки · {columns.reference.join(', ')}</p>}
   {!!columns.unknown.length&&<p className="red-text" role="alert">Не распознаны и не будут загружены · {columns.unknown.join(', ')}</p>}
  </div>}
  <div className="calendar-actions">
   <label>CSV или XLSX · до 300 строк<input type="file" accept=".csv,.xlsx" disabled={busy} onChange={event=>{
    const file=event.target.files?.[0];event.target.value='';
    if(file)void load(file);
   }}/></label>
   <button type="button" className="button secondary" disabled={busy||rows.length>=300} onClick={()=>{
    setRows(current=>[...current,{...newRow(),assignee:user.name+' ['+user.id+']'}]);setPreview(null);
   }}>Добавить строку</button>
  </div>
  {rows.filter(r=>r.number&&r.deadline&&!r.deadlineReason).length>1&&<details className="import-reason">
   <summary>Общая причина для нескольких переносов</summary>
   <div className="calendar-actions">
    <label>Обоснование срока<input maxLength={1000} value={commonReason} disabled={busy} onChange={event=>setReason(event.target.value)}/></label>
    <button type="button" className="button secondary" disabled={!commonReason.trim()||busy} onClick={()=>{
     setRows(current=>current.map(row=>row.number&&row.deadline&&!row.deadlineReason?{...row,deadlineReason:commonReason.trim()}:row));
     clear();showErrors(false);
    }}>Заполнить пустые обоснования</button>
   </div>
  </details>}
  {preview&&preview.length>0&&<div className="import-summary" role="status">
   <strong>Создать · {creating}</strong><strong>Обновить · {ready.length-creating}</strong>
   {!!direct&&<span>Срок изменится сразу · {direct}</span>}{!!approvals&&<span>На согласование · {approvals}</span>}
   <span>Без изменений · {preview.length-invalid-ready.length}</span>
   {!!invalid&&<button type="button" className="text-button red-text" onClick={()=>showErrors(!onlyErrors)}>{onlyErrors?'Все строки':'Только ошибки · '+invalid}</button>}
  </div>}
  {rows.map((row,index)=>{
   const result=preview?.find(item=>item.key===row.key);
   const problem=result?.error||rowErrors[row.key];
   if(onlyErrors&&invalid&&!problem)return null;
   const opened=rows.length===1||expanded.has(row.key);
   return <details className="report-more" key={row.key} open={opened} onToggle={event=>{
    const yes=event.currentTarget.open;
    if(yes===opened)return;
    setExpanded(old=>{const next=new Set(old);if(yes)next.add(row.key);else next.delete(row.key);return next;});
   }}>
    <summary>{index+1}. {row.number?'#'+row.number+' · ':''}{row.title||result?.taskTitle||(row.number?'':'Новая строка')}
     {problem?<span className="red-text"> · {problem}</span>:result&&<span className="import-state">
      {result.change==='create'?'Создать':result.fields?.length?'Изменятся поля · '+result.fields.map(field=>field.label).join(', '):'Без изменений'}
      {result.deadlineRoute&&<b> · {result.deadlineRoute.length?'Согласуют · '+result.deadlineRoute.map(s=>s.name).join(' → '):'Срок изменится сразу'}</b>}
     </span>}
    </summary>
    {opened&&<>
    <div className="editor-grid">{inputs(row,taskSpreadsheetMainColumns)}</div>
    <details className="report-more" open={Object.keys(result?.errors??{}).some(key=>key in taskSpreadsheetExtraColumns)||undefined}><summary>Дополнительные поля</summary>
     <div className="editor-grid">{inputs(row,taskSpreadsheetExtraColumns)}</div>
    </details>
    <button type="button" className="text-button" disabled={busy} onClick={()=>{setRows(current=>current.filter(item=>item.key!==row.key));setPreview(null);}}>Убрать строку</button>
    {result&&!problem&&<div>
     <p>{result.change==='create'?'Новая задача · '+result.assignee:result.fields?.length?'Обновить задачу #'+row.number:'Поля уже совпадают'}</p>
     {!!result.fields?.length&&<ul>{result.fields.map(field=><li key={field.label}>{field.label} · {field.before||'—'} → {field.after||'—'}</li>)}</ul>}
    </div>}
    </>}
   </details>;
  })}
  {progress&&<p role="status">{progress}</p>}
  {completed>0&&<p role="status">Обработано строк · {completed}</p>}
  {error&&<p className="alert error" role="alert">{error}</p>}
  <div className="calendar-actions sheet-save">
   <button type="button" className="button secondary" disabled={busy||!rows.length||!!fileSource&&!!columns?.mapping?.some((c,i)=>c.field!==mapping[i])} onClick={()=>void showPreview()}>Проверить строки</button>
   <button type="button" className="button primary" disabled={busy||!ready.length} onClick={()=>void apply()}>
    Сохранить изменения · {ready.length}
   </button>
  </div>
 </section></div>;
}
