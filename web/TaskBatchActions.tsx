import {useEffect,useRef,useState} from 'react';
import type {Task,User} from '../shared/types.js';
import {taskNumber} from '../shared/task-number.js';
import {moscowClock} from '../shared/personal-calendar.js';
import {EmployeeFilter} from './SearchFilter.js';
import {api} from './api.js';

type Row=Pick<Task,'id'|'version'|'title'|'local_number'|'bitrix_id'>;
type Action='deadline'|'complete'|'assignee'|'creator'|'cancel';
const actionLabels:Record<Action,string>={deadline:'Перенести крайний срок',complete:'Завершить или сдать',assignee:'Сменить исполнителя',creator:'Передать постановщика',cancel:'Отменить задачи'};
const outcome:Record<string,string>={completed:'Завершена',review:'На приёмке',pending:'Ждёт решения',approved:'Согласовано',updated:'Изменена',active:'В работе',canceled:'Отменена'};

export function TaskBatchActions({tasks,deadlineTime,close,applied}:{tasks:Row[];deadlineTime:string;close:()=>void;applied:(failed:string[])=>void|Promise<void>}){
 const [action,setAction]=useState<Action>('deadline');
 const [assignee,setAssignee]=useState('');
 const [people,setPeople]=useState<User[]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const [results,setResults]=useState<{label:string;message:string;error?:string}[]>([]);
 const receipt=useRef<{body:string;key:string}|undefined>(undefined);
 const assigning=action==='creator'||action==='assignee';
 useEffect(()=>{
  if(!assigning)return;
  let live=true;
  void api<User[]>('/task-assignees').then(value=>{if(live)setPeople(value);}).catch(error=>{if(live)setError(error.message);});
  return()=>{live=false;};
 },[assigning]);
 return <form className="calendar-actions task-batch-actions" onSubmit={async event=>{
  event.preventDefault();
  if(!tasks.length||tasks.length>30||busy)return;
  const fields=new FormData(event.currentTarget);
  const reason=String(fields.get('reason')??'');
  const operation=assigning?{type:'transfer',role:action,userId:assignee}:action==='deadline'?
   {type:action,deadline:String(fields.get('deadline'))+':00+03:00',reason}:{type:action,reason};
  if(!window.confirm(actionLabels[action]+' · '+tasks.length+'?'))return;
  const input={tasks:tasks.map(({id,version})=>({id,version})),action:operation},body=JSON.stringify(input);
  if(receipt.current?.body!==body)receipt.current={body,key:crypto.randomUUID()};
  setBusy(true);setError('');setResults([]);
  try{
   const {results}=await api<{results:{id:string;state?:string;error?:string}[]}>('/tasks/batch','POST',input,{key:receipt.current.key,timeout:60000});
   receipt.current=undefined;
   const index=new Map(tasks.map(task=>[task.id,task]));
   setResults(results.map(result=>{
    const task=index.get(result.id);
    return {label:task?'#'+taskNumber(task)+' · '+task.title:result.id,message:result.error??outcome[result.state??'']??'Обработана',error:result.error};
   }));
   await applied(results.filter(result=>result.error).map(result=>result.id));
  }catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 }}>
  <label>Действие<select value={action} onChange={event=>{setAction(event.target.value as Action);setError('');}}>
   {Object.entries(actionLabels).map(([id,label])=><option key={id} value={id}>{label}</option>)}
  </select></label>
  {action==='deadline'&&<label>Новый крайний срок · МСК<input type="datetime-local" name="deadline" required
   defaultValue={moscowClock(new Date()).slice(0,10)+'T'+deadlineTime}/></label>}
  {assigning?<EmployeeFilter label={action==='creator'?'Новый постановщик':'Новый исполнитель'} people={people}
   value={assignee} onChange={setAssignee} empty={{value:'',label:'Выберите сотрудника'}}/>:
   <label>{action==='deadline'?'Причина переноса':action==='cancel'?'Причина отмены':'Результат или комментарий'}
    <input key={action} name="reason" maxLength={2000} required={action==='cancel'} minLength={action==='cancel'?5:undefined}/></label>}
  <button type="submit" className="button primary" disabled={busy||!tasks.length||tasks.length>30||assigning&&!assignee}>
   {busy?'Обрабатываем…':'Применить · '+tasks.length}
  </button>
  <button type="button" className="button secondary" onClick={close} disabled={busy}>Закрыть</button>
  {tasks.length>30&&<p className="calendar-warning">Выберите до 30 задач.</p>}
  {error&&<p role="alert" className="alert error">{error}</p>}
  {!!results.length&&<ul className="task-batch-results" aria-live="polite">{results.map(({label,message,error},index)=><li key={index}>
   <strong>{label}</strong> · <span className={error?'red-text':undefined}>{message}</span>
  </li>)}</ul>}
 </form>;
}
