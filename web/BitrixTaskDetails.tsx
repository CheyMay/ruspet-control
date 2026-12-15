import {useEffect,useRef,useState} from 'react';
import {Download} from 'lucide-react';
import {api,viewAs} from './api.js';
import type {BitrixChecklistItem,BitrixFile,BitrixFileSource,BitrixTaskDetails,BitrixTaskReference} from '../shared/bitrix-task-details.js';

const date=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'medium',timeStyle:'short'});
const wait=(milliseconds:number)=>new Promise(resolve=>setTimeout(resolve,milliseconds));

export function BitrixFileList({taskId,source,owner,files}:{taskId:string;source:BitrixFileSource;owner:string;files:BitrixFile[]}){
 if(!files.length)return null;
 return <ul className="result-files" aria-label="Вложения из Битрикс24">
  {files.map(file=><li key={file.id}><BitrixFileButton taskId={taskId} source={source} owner={owner} file={file}/></li>)}
 </ul>;
}

function BitrixFileButton({taskId,source,owner,file}:{taskId:string;source:BitrixFileSource;owner:string;file:BitrixFile}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const active=useRef(false);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 const label=file.name??'Файл №'+file.id;
 if(!file.downloadable||viewAs!==null)return <span>{label}</span>;
 async function download(){
  const path='/tasks/'+encodeURIComponent(taskId)+'/bitrix-files/'+source+'/'+owner+'/'+file.id;
  setBusy(true);setError('');
  try{
   const deadline=Date.now()+180000;
   while(active.current&&Date.now()<deadline){
    const result=await api<{state:'pending'|'ready'}>(path,'GET',undefined,{timeout:10000});
    if(!active.current)return;
    if(result.state==='ready'){
     window.location.assign('/api'+path+'?download=1');
     return;
    }
    await wait(3000);
   }
   if(active.current)setError('Файл ещё в очереди. Нажмите повторно через минуту.');
  }catch(e){if(active.current)setError(e instanceof Error?e.message:'Не удалось получить файл.');}
  finally{if(active.current)setBusy(false);}
 }
 return <><button type="button" className="text-button" disabled={busy} onClick={()=>void download()}>
  <Download size={14}/> {busy?'Готовим файл…':label}</button>{error&&<small className="red-text" role="status">{error}</small>}</>;
}

function ListReferences({label,rows,open}:{label:string;rows:BitrixTaskReference[];open:(id:string)=>void}){
 return rows.length>0&&<div><dt>{label}</dt><dd><ul className="bitrix-detail-references">{rows.map(row=><li key={row.id}>
  {row.taskId?<button type="button" className="text-button" onClick={()=>open(row.taskId!)}>{row.title??'№ '+row.id}</button>:'№ '+row.id}
 </li>)}</ul></dd></div>;
}

function Checklist({items,state}:{items:BitrixChecklistItem[];state:BitrixTaskDetails['checklist']['state']}){
 const children=new Map<string|null,BitrixChecklistItem[]>();
 const known=new Set(items.map(item=>item.id));
 const seen=new Set<string>();
 for(const item of items){
  const parent=item.parentId&&known.has(item.parentId)?item.parentId:null;
  const next=children.get(parent)??[];
  next.push(item);children.set(parent,next);
 }
 const ordered:{item:BitrixChecklistItem;level:number;heading:boolean}[]=[];
 function visit(item:BitrixChecklistItem,level:number){
  if(seen.has(item.id)||level>12)return;
  seen.add(item.id);
  const nested=children.get(item.id)??[];
  ordered.push({item,level,heading:level===0&&nested.length>0});
  for(const child of nested)visit(child,level+1);
 }
 for(const item of children.get(null)??[])visit(item,0);
 for(const item of items)visit(item,0);
 const steps=ordered.filter(row=>!row.heading);
 if(!items.length)return <p className="muted">{state==='pending'?'Загружаем чек-листы Битрикс24…':
  state==='unavailable'?'Чек-листы из Битрикс24 пока недоступны.':'В Битрикс24 чек-листов нет.'}</p>;
 return <section aria-label="Чек-листы Битрикс24">
  <h4>Битрикс24 <small>{steps.filter(row=>row.item.done).length} из {steps.length}</small></h4>
  <ul className="bitrix-detail-checklist">{ordered.map(({item,level,heading})=><li key={item.id} style={{paddingInlineStart:Math.min(level,4)*14}}>
   {heading?<strong>{item.title}</strong>:<><span aria-label={item.done?'Выполнено':'Открыто'}>{item.done?'✓':'○'}</span> {item.title}</>}
   {item.deadline&&<small> · {date.format(new Date(item.deadline))} МСК</small>}
  </li>)}</ul>
 </section>;
}

export function BitrixTaskData({id,version,openTask,checklistOnly=false}:{id:string;version:number;openTask:(id:string)=>void;checklistOnly?:boolean}){
 const [value,setValue]=useState<BitrixTaskDetails|null>(null),[expanded,setExpanded]=useState(false),[error,setError]=useState(''),[reload,setReload]=useState(0),[loading,setLoading]=useState(true);
 const loadExpanded=expanded||checklistOnly;
 useEffect(()=>{
  let active=true,timer:ReturnType<typeof setTimeout>;
  const until=Date.now()+60000;
  async function load(){
   try{
    const data=await api<BitrixTaskDetails|null>('/tasks/'+encodeURIComponent(id)+'/bitrix-details'+(loadExpanded?'?expanded=1':''),'GET',undefined,{timeout:8000});
    if(active){
     setValue(data);setError('');
     if((checklistOnly?data?.checklist.state==='pending':loadExpanded&&data?.pending)&&Date.now()<until)timer=setTimeout(load,5000);
    }
   }catch(e){if(active)setError(e instanceof Error?e.message:'Не получилось загрузить данные.');}
   finally{if(active)setLoading(false);}
  }
  setLoading(true);
  void load();
  return()=>{active=false;clearTimeout(timer);};
 },[id,version,loadExpanded,checklistOnly,reload]);
 if(checklistOnly)return <div className="task-native-checklist">
  {error?<p role="status" className="muted">Не удалось загрузить чек-листы Битрикс24. <button type="button" className="text-button" onClick={()=>setReload(n=>n+1)}>Повторить</button></p>:
   value?<Checklist items={value.checklist.items} state={value.checklist.state}/>:
   <p role="status" className="muted">{loading?'Загружаем чек-листы Битрикс24…':'Чек-листы из Битрикс24 пока недоступны.'}</p>}
 </div>;
 const people=(role:'auditor'|'accomplice')=>value?.people.filter(person=>person.role===role).map(person=>person.name).join(', ');
 return <>
  {!!value?.files.length&&<section className="task-card-section" aria-label="Файлы задачи"><h3>Файлы задачи</h3>
   <BitrixFileList taskId={id} source="task" owner={value.externalId} files={value.files}/>
  </section>}
  <details className="card-disclosure bitrix-task-details" onToggle={e=>setExpanded(e.currentTarget.open)}>
  <summary>Данные из Битрикс24</summary>
  {expanded&&<div className="card-disclosure-content">
   <button type="button" className="text-button" disabled={loading} onClick={()=>setReload(n=>n+1)}>Обновить данные</button>
   {error&&<p className="red-text" role="status">{error}</p>}
   {!value&&!error&&<p className="muted">{loading?'Загружаем данные…':'Данные задачи из Битрикс24 недоступны.'}</p>}
   {value&&<>
    <dl className="task-card-fields">
     {people('auditor')&&<div><dt>Наблюдатели</dt><dd>{people('auditor')}</dd></div>}
     {people('accomplice')&&<div><dt>Соисполнители</dt><dd>{people('accomplice')}</dd></div>}
     <ListReferences label="Родительская задача" rows={value.references.parent?[value.references.parent]:[]} open={openTask}/>
     <ListReferences label="Подзадачи" rows={value.references.children} open={openTask}/>
     <ListReferences label="Зависит от задач в Битрикс24" rows={value.references.related} open={openTask}/>
     {[...value.settings,...value.customFields].map((item,i)=><div key={item.label+i}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
    </dl>
    {value.checkedAt&&<small className="muted">Последнее чтение · {date.format(new Date(value.checkedAt))} МСК</small>}
   </>}
  </div>}
 </details></>;
}
