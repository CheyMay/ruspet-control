import {useEffect,useRef,useState} from 'react';
import type {Task,User} from '../shared/types.js';
import {taskNumber} from '../shared/task-number.js';
import {moscowClock} from '../shared/personal-calendar.js';
import {EmployeeFilter} from './SearchFilter.js';
import {api} from './api.js';
import {transcribeVoice} from './ClientNotes.js';
import {VoiceRecorder} from './VoiceRecorder.js';

type Row=Pick<Task,'id'|'version'|'title'|'local_number'|'bitrix_id'|'status'>;
type Action='plan'|'comment'|'deadline'|'complete'|'assignee'|'creator'|'cancel';
const actionLabels:Record<Action,string>={plan:'Запланировать день',comment:'Добавить комментарий',deadline:'Перенести крайний срок',complete:'Завершить или сдать',assignee:'Сменить исполнителя',creator:'Передать постановщика',cancel:'Отменить задачи'};
const outcome:Record<string,string>={planned:'День запланирован',commented:'Комментарий добавлен',completed:'Завершена',review:'Ждёт приёмки',pending:'Ждёт решения',approved:'Согласовано',updated:'Изменена',active:'В работе',canceled:'Отменена'};

export function TaskBatchActions({tasks,deadlineTime,close,applied,single=false}:{tasks:Row[];deadlineTime:string;close:()=>void;applied:(failed:string[])=>void|Promise<void>;single?:boolean}){
 const [action,setAction]=useState<Action>('deadline');
 const [voice,setVoice]=useState<boolean>(),[reason,setReason]=useState('');
 const [date,setDate]=useState(()=>moscowClock(new Date()).slice(0,10)+'T'+deadlineTime);
 const [spoken,setSpoken]=useState<{text:string;selection:string}>();
 const selection=JSON.stringify(tasks.map(t=>[t.id,t.version]).sort());
 const stale=spoken&&spoken.selection!==selection;
 useEffect(()=>{
  let live=true;
  void api<{enabled:boolean}>('/bot/voice').then(result=>{if(live)setVoice(result.enabled);}).catch(()=>{if(live)setVoice(false);});
  return ()=>{live=false;};
 },[]);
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
  if(!tasks.length||tasks.length>30||busy||stale||single&&voice!==false&&!spoken)return;
  const operation=assigning?{type:'transfer',role:action,userId:assignee}:action==='plan'?{type:action,plannedDay:date.slice(0,10)}:
   action==='deadline'?{type:action,deadline:date+':00+03:00',reason}:{type:action,reason};
  if(!window.confirm(actionLabels[action]+' · '+tasks.length+'?'+(spoken?'\n'+tasks.map(t=>'#'+taskNumber(t)+' '+t.title.slice(0,60)).join('\n'):'')))return;
  const input={tasks:tasks.map(({id,version})=>({id,version})),action:operation},body=JSON.stringify(input);
  if(receipt.current?.body!==body)receipt.current={body,key:crypto.randomUUID()};
  setBusy(true);setError('');setResults([]);
  try{
   const {results}=await api<{results:{id:string;state?:string;error?:string}[]}>('/tasks/batch','POST',input,{key:receipt.current.key,timeout:60000});
   receipt.current=undefined;
   setSpoken(undefined);
   if(!results.some(row=>row.error))setReason('');
   const index=new Map(tasks.map(task=>[task.id,task]));
   setResults(results.map(result=>{
    const task=index.get(result.id);
    return {label:task?'#'+taskNumber(task)+' · '+task.title:result.id,message:result.error??outcome[result.state??'']??'Обработана',error:result.error};
   }));
   await applied(results.filter(result=>result.error).map(result=>result.id));
  }catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 }}>
  {voice&&<VoiceRecorder disabled={busy||!tasks.length||tasks.length>30}
   label={single?'Команда голосом':'Голосом · '+tasks.length}
   hint="Например, «Запланируй на завтра», «Перенеси крайний срок на пятницу», «Комментарий — клиент подтвердил» или «Заверши, результат — договор подписан»."
   onSend={async audio=>{
    const {command,transcript}=await transcribeVoice(audio,'command');
    if(!command)throw new Error('Команда не распознана.');
    if(command.type==='complete'&&tasks.some(t=>t.status==='review'))throw new Error('Для задач на приёмке используйте отдельное решение.');
    if((command.reason?.length??0)>2000)throw new Error('Сократите текст до 2000 символов.');
    setSpoken({text:transcript,selection});setAction(command.type);setReason(command.reason??'');
    if(command.date)setDate(command.type==='plan'?command.date+'T'+deadlineTime:command.date);
    setError('');setResults([]);
   }}/>}
  {single&&voice===undefined&&<small role="status">Проверяем доступ к голосовым командам…</small>}
  {single&&voice===false&&<small>Голос недоступен. Команду можно заполнить вручную.</small>}
  {single&&voice&&!spoken&&<small>Назовите действие без номера задачи. Например, «Запланируй на завтра».</small>}
  {spoken&&<div className="task-command-preview" role="status">
   {stale?'Выбор или версия задачи изменились. Запишите команду заново.':'Проверьте перед применением · '+spoken.text}
   <button type="button" className="text-button" onClick={()=>{setSpoken(undefined);setReason('');setDate(moscowClock(new Date()).slice(0,10)+'T'+deadlineTime);}}>Сбросить</button>
  </div>}
  {(!single||voice===false||spoken)&&<><label>Действие<select value={action} disabled={busy||!!spoken} onChange={event=>{setAction(event.target.value as Action);setReason('');setError('');}}>
   {Object.entries(actionLabels).filter(([id])=>!single||!['cancel','creator','assignee'].includes(id)).map(([id,label])=><option key={id} value={id}>{label}</option>)}
  </select></label>
  {action==='deadline'&&<label>Новый крайний срок · МСК<input type="datetime-local" name="deadline" required
   value={date} onChange={e=>setDate(e.target.value)}/></label>}
  {action==='plan'?<label>Планируемый день работы<input type="date" required min={moscowClock(new Date()).slice(0,10)} value={date.slice(0,10)}
    onChange={e=>setDate(e.target.value?e.target.value+'T'+deadlineTime:'')}/></label>:assigning?<EmployeeFilter label={action==='creator'?'Новый постановщик':'Новый исполнитель'} people={people}
   value={assignee} onChange={setAssignee} empty={{value:'',label:'Выберите сотрудника'}}/>:
   <label>{action==='deadline'?'Причина переноса':action==='cancel'?'Причина отмены':action==='comment'?'Комментарий':'Результат или комментарий'}
    <textarea key={action} rows={2} name="reason" value={reason} onChange={e=>setReason(e.target.value)} maxLength={2000} required={action==='cancel'||action==='comment'} minLength={action==='cancel'?5:undefined}/></label>}
  <button type="submit" className="button primary" disabled={busy||!!stale||!tasks.length||tasks.length>30||assigning&&!assignee}>
   {busy?'Обрабатываем…':'Применить · '+tasks.length}
  </button></>}
  <button type="button" className="button secondary" onClick={close} disabled={busy}>Закрыть</button>
  {tasks.length>30&&<p className="calendar-warning">Выберите до 30 задач.</p>}
  {error&&<p role="alert" className="alert error">{error}</p>}
  {!!results.length&&<ul className="task-batch-results" aria-live="polite">{results.map(({label,message,error},index)=><li key={index}>
   <strong>{label}</strong> · <span className={error?'red-text':undefined}>{message}</span>
  </li>)}</ul>}
 </form>;
}
