import {useState,type FormEvent} from 'react';
import {businessDay} from '../shared/queues.js';
import type {TaskChecklist as Checklist,TaskChecklistItem} from '../shared/types.js';

type Props={
 taskId:string;
 checklist:Checklist;
 deadline:string|null;
 busy:boolean;
 act:(path:string,body:unknown,method?:string,message?:string)=>Promise<boolean>;
 createSubtask?:()=>void;
};

function entry(form:HTMLFormElement){
 const data=new FormData(form);
 return {title:String(data.get('title')).trim(),dueDay:String(data.get('dueDay')||'')||null};
}

export function TaskChecklist({taskId,checklist,deadline,busy,act,createSubtask}:Props){
 const [adding,setAdding]=useState(false),[editing,setEditing]=useState<string|null>(null);
 const [removing,setRemoving]=useState<string|null>(null);
 const {items,editable}=checklist;
 const done=items.filter(item=>item.done).length;
 const lastDay=deadline?businessDay(deadline):undefined;
 const path='/tasks/'+encodeURIComponent(taskId)+'/checklist';
 const update=(item:TaskChecklistItem,body:object)=>act(path+'/'+item.id,{...body,revision:item.revision},'PATCH');
 const save=async(event:FormEvent<HTMLFormElement>,item?:TaskChecklistItem)=>{
  event.preventDefault();
  const form=event.currentTarget;
  const fields=entry(form);
  if(item){
   if(await update(item,fields))setEditing(null);
  }else if(await act(path,fields,'POST','Пункт добавлен')){
   form.reset();
   setAdding(false);
  }
 };
 if(!items.length&&!editable&&!createSubtask)return null;
 const itemForm=(item?:TaskChecklistItem)=> <form className="checklist-form" onSubmit={event=>void save(event,item)}>
  <label>Пункт<input required autoFocus name="title" defaultValue={item?.title} maxLength={300}/></label>
  <label>Дата выполнения<input name="dueDay" type="date" defaultValue={item?.dueDay??''}
   max={item?.dueDay&&lastDay&&item.dueDay>lastDay?undefined:lastDay}/></label>
  <div className="checklist-actions">
   <button className="button primary" disabled={busy}>{item?'Сохранить':'Добавить'}</button>
   <button type="button" className="button secondary" disabled={busy} onClick={()=>item?setEditing(null):setAdding(false)}>Отмена</button>
  </div>
 </form>;
 return <section className="task-card-section task-checklist">
  <div className="checklist-header"><h3>Чек-лист</h3>{items.length>0&&<span>{done} из {items.length} выполнено</span>}</div>
  {items.length>0&&<progress value={done} max={items.length} aria-label="Выполнение чек-листа"/>}
  {items.length>0&&<ul className="checklist-items">{items.map(item=><li key={item.id}>
   {editable&&editing===item.id?itemForm(item):<div className="checklist-row">
    <label className="checklist-label"><input type="checkbox" checked={item.done} disabled={busy||!editable}
     onChange={event=>void update(item,{done:event.target.checked})}/><span>{item.title}</span></label>
    {item.dueDay&&<time dateTime={item.dueDay} className={lastDay&&item.dueDay>lastDay?'checklist-late':'muted'}>
     {item.dueDay.split('-').reverse().join('.')}{lastDay&&item.dueDay>lastDay?' · позже крайнего срока':''}
    </time>}
    {editable&&<div className="checklist-actions">
     {removing===item.id?<><button type="button" className="text-button" disabled={busy} onClick={async()=>{
      if(await act(path+'/'+item.id,{revision:item.revision},'DELETE','Пункт удалён'))setRemoving(null);
     }}>Удалить пункт</button><button type="button" className="text-button" onClick={()=>setRemoving(null)}>Отмена</button></>:
      <><button type="button" className="text-button" disabled={busy} onClick={()=>{setAdding(false);setEditing(item.id);}}>Изменить</button>
      <button type="button" className="text-button" disabled={busy} onClick={()=>setRemoving(item.id)}>Удалить</button></>}
    </div>}
   </div>}
  </li>)}</ul>}
  {editable&&adding&&itemForm()}
  <div className="checklist-actions">
   {editable&&!adding&&<button type="button" className="button secondary" disabled={busy}
    onClick={()=>{setEditing(null);setAdding(true);}}>Добавить пункт</button>}
   {createSubtask&&<button type="button" className="text-button" disabled={busy} onClick={createSubtask}>Создать подзадачу</button>}
  </div>
 </section>;
}
