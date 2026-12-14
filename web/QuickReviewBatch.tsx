import {useState} from 'react';
import {api} from './api.js';
import {businessDay} from '../shared/queues.js';
import {taskNumber} from '../shared/task-number.js';
import type {QuickReviewItem} from '../shared/quick-review.js';
import type {Approval} from '../shared/types.js';
import {TaskId} from './TaskId.js';

export type BatchMode='plan'|'accept';
type BatchError={item:QuickReviewItem;error:string};
type Result={id:string;state?:string;error?:string};

export function QuickReviewBatch({mode,items,approvalFor,close,saved,lock}:{
 mode:BatchMode;items:QuickReviewItem[];approvalFor:(item:QuickReviewItem)=>Approval|undefined;
 close:()=>void;saved:(keys:string[])=>void;lock:(value:boolean)=>void;
}){
 const today=businessDay(new Date());
 const [day,setDay]=useState(today),[selected,setSelected]=useState<string[]>([]),[busy,setBusy]=useState(false);
 const [notice,setNotice]=useState(''),[error,setError]=useState(''),[failures,setFailures]=useState<BatchError[]>([]);
 const visible=[...items,...failures.filter(row=>!items.some(item=>item.key===row.item.key)).map(row=>row.item)];
 const chosen=items.filter(item=>selected.includes(item.key));
 async function submit(){
  if(!chosen.length||chosen.length>30||busy)return;
  setBusy(true);lock(true);setError('');setNotice('');
  try{
   const result=mode==='plan'?
    await api<{results:Result[]}>('/personal-calendar/bulk-plan','POST',
     {ids:chosen.map(item=>item.task.id),plannedDay:day,missedIds:chosen.filter(item=>item.kind==='replan').map(item=>item.task.id)},{timeout:20000}):
    await api<{results:Result[]}>('/tasks/bulk-accept-results','POST',chosen.map(item=>{
     const approval=approvalFor(item);
     return {id:item.task.id,version:item.task.version,
      approval:approval?{id:approval.id,step:approval.current_step,revision:approval.action_revision}:null};
    }),{timeout:20000});
   const byId=new Map(result.results.map(row=>[row.id,row]));
   const nextFailures:BatchError[]=[],done:string[]=[];
   for(const item of chosen){
    const row=byId.get(item.task.id);
    if(!row||row.error)nextFailures.push({item,error:row?.error??'Ответ по задаче не получен.'});
    else done.push(item.key);
   }
   setFailures(previous=>[...previous.filter(row=>!chosen.some(item=>item.key===row.item.key)),...nextFailures]);
   setSelected(previous=>previous.filter(key=>!done.includes(key)));
   const nextApproval=result.results.filter(row=>row.state==='review').length;
   setNotice('Обработано '+done.length+' из '+chosen.length+(nextApproval?' · передано следующему согласующему '+nextApproval:''));
   saved(done);
  }catch(e){setError((e as Error).message);saved([]);}
  finally{setBusy(false);lock(false);}
 }
 return <form className="panel quick-review-batch" onSubmit={event=>{event.preventDefault();void submit();}}>
  <div className="panel-heading"><h2>{mode==='plan'?'Массовое планирование':'Массовая приёмка'}</h2>
   <button type="button" className="text-button" disabled={busy} onClick={close}>К карточкам</button></div>
  {notice&&<p role="status">{notice}</p>}
  {error&&<p className="red-text" role="alert">{error}</p>}
  {!visible.length&&<p>В этой очереди больше нет задач для массового действия.</p>}
  {!!visible.length&&<>
   <button type="button" className="text-button" disabled={busy} onClick={()=>setSelected(selected.length?[]:items.slice(0,30).map(item=>item.key))}>
    {selected.length?'Снять выбор':'Выбрать до 30 задач'}
   </button>
   <ul className="calendar-task-list">{visible.map(item=>{
    const failure=failures.find(row=>row.item.key===item.key);
    const active=items.some(row=>row.key===item.key);
    return <li key={item.key}><label><input type="checkbox" checked={selected.includes(item.key)} disabled={busy||!active||!selected.includes(item.key)&&chosen.length>=30}
     onChange={event=>setSelected(list=>event.target.checked?[...list,item.key]:list.filter(key=>key!==item.key))}/>
     <span>{item.task.title}</span></label> <TaskId number={taskNumber(item.task)}/>
     {failure&&<small className="red-text">{failure.error}</small>}</li>;
   })}</ul>
   <div className="calendar-actions">
    {mode==='plan'&&<label>День работы · МСК<input type="date" min={today} required value={day} onChange={event=>setDay(event.target.value)}/></label>}
    <button className="button primary" disabled={!chosen.length||busy}>{mode==='plan'?'Запланировать':'Принять результаты'} · {chosen.length}</button>
   </div>
  </>}
 </form>;
}
