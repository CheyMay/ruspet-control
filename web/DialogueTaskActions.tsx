import {useEffect,useState,type FormEvent} from 'react';
import {api} from './api.js';
import {moscowTimestamp} from './SystemHealth.js';
import type {DialogueTaskProposal} from '../shared/client-dialogues.js';
import type {User} from '../shared/types.js';

export function DialogueTaskActions({path,users,openTask}:{path:string;users:User[];openTask:(id:string)=>void}){
 const [items,setItems]=useState<DialogueTaskProposal[]|null>(null);
 const [selected,setSelected]=useState<string|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');

 useEffect(()=>{
  let active=true;
  void api<DialogueTaskProposal[]>(path,'GET',undefined,{timeout:10000}).then(rows=>{if(active)setItems(rows);})
   .catch(error=>{if(active)setError(error.message);});
  return()=>{active=false;};
 },[path]);

 async function refresh(){
  setItems(await api<DialogueTaskProposal[]>(path,'GET',undefined,{timeout:10000}));
 }

 async function submit(event:FormEvent<HTMLFormElement>,proposalId:string){
  event.preventDefault();
  if(busy)return;
  setError('');setBusy(true);
  const form=new FormData(event.currentTarget);
  const deadline=String(form.get('deadline')??'');
  try{
   await api(path+'/'+proposalId,'POST',{assigneeId:form.get('assigneeId'),deadline:deadline?deadline+'+03:00':null},{timeout:15000});
   setSelected(null);await refresh();
  }catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 }

 return <section className="dialogue-findings"><h4>Задачи из разговора</h4>
  {error&&<p className="alert error" role="alert">{error}</p>}
  {!items&&!error&&<p className="muted" role="status">Загружаем задачи…</p>}
  {(items?.length===0||error)&&<button type="button" className="button secondary" onClick={()=>{
   setError('');void refresh().catch(error=>setError(error.message));
  }}>Обновить задачи</button>}
  {items?.map(row=><section key={row.id}>
   <strong>{row.evidence.text}</strong>
   <small>«{row.evidence.quote}»{row.evidence.at===null?'':' · '+Math.floor(row.evidence.at/60)+':'+String(Math.floor(row.evidence.at%60)).padStart(2,'0')}</small>
   {row.created?<p>{row.task_id?<button type="button" className="text-button" onClick={()=>openTask(row.task_id!)}>
    Открыть задачу #{row.task_number}</button>:'Задача создана'}{row.deadline?' · крайний срок '+moscowTimestamp(row.deadline):''}</p>:
    <button type="button" className="button secondary" disabled={busy} onClick={()=>setSelected(selected===row.id?null:row.id)}>
     {selected===row.id?'Свернуть':'Подтвердить задачу'}</button>}
   {!row.created&&selected===row.id&&<form className="work-design-form dialogue-upload" onSubmit={event=>void submit(event,row.id)}>
    <label>Исполнитель<select name="assigneeId" required defaultValue={row.assignee_id??''} disabled={busy}>
     <option value="">Выбрать сотрудника</option>
     {users.filter(user=>!user.root_access).map(user=><option key={user.id} value={user.id}>{user.name}</option>)}
    </select></label>
    <label>Крайний срок · МСК<input name="deadline" type="datetime-local" disabled={busy}
     defaultValue={row.deadline?new Date(Date.parse(row.deadline)+3*3600000).toISOString().slice(0,16):''}/></label>
    <button className="button primary" disabled={busy}>Создать задачу</button>
   </form>}
  </section>)}
 </section>;
}
