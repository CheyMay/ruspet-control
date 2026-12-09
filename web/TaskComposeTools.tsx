import {TaskId} from './TaskId.js';
import {TaskPeople} from './TaskPeople.js';
import {useEffect,useId,useMemo,useState} from 'react';
import {Building2,Link2,Search} from 'lucide-react';
import {normalizeTaskNumber,taskNumber,taskNumberAliases} from '../shared/task-number.js';
import type {RegistryCompany} from './Crm.js';
import {api} from './api.js';
import {moscowTimestamp} from './SystemHealth.js';
import type {Task,User} from '../shared/types.js';

export type CompanyOption={id:string;name:string;tax_id:string|null};
export type TemplateContent={title:string;description:string;price?:number;customFields:NonNullable<Task['custom_fields']>;important?:boolean|null;customerRisk?:boolean|null};
export const templateExamples=[
 {name:'Связаться с клиентом',title:'Связаться с клиентом',description:'Уточнить текущую потребность и договориться о следующем шаге. В результате указать, что обсудили, с кем и на какую дату договорились.',customFields:[]},
 {name:'Подготовить КП',title:'Подготовить коммерческое предложение',description:'Согласовать ассортимент, объём и условия поставки. Приложить ссылку на готовое предложение.',customFields:[{label:'Объём заказа',value:''},{label:'Спецификация',value:''}]},
 {name:'Проверить отгрузку',title:'Проверить готовность к отгрузке',description:'Сверить остаток, документы и дату отгрузки. В результате указать, что готово и какие вопросы открыты.',customFields:[{label:'Номер заказа',value:''}]}
];

export function CompanyPicker({value,onChange,allowRegistry=false,onSaving,disabled=false}:{
 value:string|null;onChange:(value:string|null)=>void;allowRegistry?:boolean;onSaving?:(saving:boolean)=>void;disabled?:boolean;
}){
 const searchId=useId();
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[selected,setSelected]=useState<CompanyOption|null>(null);
 const [search,setSearch]=useState<{query:string;rows:CompanyOption[];error?:string}|null>(null);
 const [registryEnabled,setRegistryEnabled]=useState<boolean|null>(null),[registryBusy,setRegistryBusy]=useState(false);
 const [registry,setRegistry]=useState<{query:string;rows:RegistryCompany[];error?:string}|null>(null);
 const [candidate,setCandidate]=useState<RegistryCompany|null>(null),[saving,setSaving]=useState(false),[saveError,setSaveError]=useState('');
 const needle=query.trim();
 const local=search?.query===needle?search:null,external=registry?.query===needle?registry:null;
 useEffect(()=>{
  if(!open||needle.length<2)return;
  let active=true;
  const timer=setTimeout(()=>void api<CompanyOption[]>('/okb/companies?q='+encodeURIComponent(needle)).then(rows=>{
   if(active)setSearch({query:needle,rows});
  }).catch(error=>{if(active)setSearch({query:needle,rows:[],error:error.message});}),220);
  return()=>{active=false;clearTimeout(timer);};
 },[open,needle]);
 useEffect(()=>{
  if(!value||selected?.id===value)return;
  let active=true;
  void api<CompanyOption>('/okb/companies/'+encodeURIComponent(value)).then(row=>{if(active)setSelected(row);}).catch(()=>{});
  return()=>{active=false;};
 },[value,selected?.id]);
 useEffect(()=>{
  if(!open||!allowRegistry)return;
  let active=true;
  void api<{enabled:boolean}>('/okb/registry').then(result=>{if(active)setRegistryEnabled(result.enabled);}).catch(()=>{});
  return()=>{active=false;};
 },[open,allowRegistry]);
 function closeSearch(){setOpen(false);setQuery('');setSearch(null);setRegistry(null);setCandidate(null);setSaveError('');}
 function select(id:string|null,row:CompanyOption|null=null){setSelected(row);onChange(id);closeSearch();}
 async function searchRegistry(){
  if(!registryEnabled||registryBusy||needle.length<3)return;
  setRegistryBusy(true);setRegistry(null);setCandidate(null);setSaveError('');
  try{setRegistry({query:needle,rows:await api<RegistryCompany[]>('/okb/registry/search','POST',{query:needle})});}
  catch(error){setRegistry({query:needle,rows:[],error:(error as Error).message});}
  finally{setRegistryBusy(false);}
 }
 async function addCompany(row:RegistryCompany){
  setSaving(true);onSaving?.(true);setSaveError('');
  try{
   const company=await api<CompanyOption>('/okb/companies','POST',{name:row.name,taxId:row.taxId,kpp:row.kpp,ogrn:row.ogrn,
    legalAddress:row.legalAddress,registryStatus:row.registryStatus,status:'unclassified',contact:'',notes:''});
   select(company.id,company);
  }catch(error){setSaveError((error as Error).message);}
  finally{setSaving(false);onSaving?.(false);}
 }
 const current=selected?.id===value?selected:null;
 return <div className="compose-link-picker">
  <div className="compose-link-heading"><Building2 size={16} aria-hidden="true"/><span>Клиент из ОКБ</span></div>
  <div className="compose-link-current"><div>
   <strong>{current?.name??(value?'Связанный клиент':'Без клиента')}</strong>{current?.tax_id&&<small>ИНН {current.tax_id}</small>}
  </div><button type="button" className="text-button" aria-label={open?'Свернуть поиск клиента':value?'Сменить клиента':'Выбрать клиента'} aria-expanded={open} aria-controls={open?searchId:undefined} disabled={disabled||saving||registryBusy} onClick={()=>open?closeSearch():setOpen(true)}>{open?'Свернуть':value?'Сменить':'Выбрать'}</button>
   {value&&<button type="button" className="icon-button" aria-label="Убрать клиента" disabled={disabled||saving||registryBusy} onClick={()=>select(null)}>×</button>}
  </div>
  {open&&<div id={searchId} className="compose-link-search">
   <label className="compose-search-field"><Search size={16} aria-hidden="true"/><input autoFocus type="search" aria-label="Найти клиента в ОКБ" placeholder="Название или ИНН" value={query} maxLength={250} disabled={disabled||saving}
    onChange={event=>{setQuery(event.target.value);setCandidate(null);setSaveError('');}}
    onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();if(local?.rows.length===1)select(local.rows[0].id,local.rows[0]);}}}/></label>
   {needle.length>=2&&<>
    {!local&&<small className="muted" role="status">Ищем в ОКБ…</small>}
    {local?.error&&<small className="red-text" role="alert">{local.error}</small>}
    {local&&local.rows.length===0&&!local.error&&<small className="muted" role="status">В ОКБ нет совпадений</small>}
    {!!local?.rows.length&&<div className="compose-link-results" role="group" aria-label="Компании из ОКБ">
     {local.rows.map(row=><button type="button" className="compose-search-result" key={row.id} disabled={disabled||saving||registryBusy} onClick={()=>select(row.id,row)}>
      <strong>{row.name}</strong>{row.tax_id&&<small>ИНН {row.tax_id}</small>}
     </button>)}
    </div>}
   </>}
   {allowRegistry&&registryEnabled&&<button type="button" className="text-button" disabled={disabled||saving||registryBusy||needle.length<3} onClick={()=>void searchRegistry()}>{registryBusy?'Ищем в DaData…':'Поискать в DaData'}</button>}
   {allowRegistry&&registryEnabled===false&&open&&<small className="muted">DaData пока не подключена</small>}
   {external?.error&&<small className="red-text" role="alert">{external.error}</small>}
   {external&&external.rows.length===0&&!external.error&&<small className="muted" role="status">В DaData нет совпадений</small>}
   {!candidate&&!!external?.rows.length&&<div className="compose-link-results" role="group" aria-label="Компании из DaData">
    {external.rows.map((row,i)=><button type="button" className="compose-search-result" key={row.taxId+':'+row.kpp+':'+i} disabled={disabled||saving}
     onClick={()=>row.existingId?select(row.existingId):setCandidate(row)}><strong>{row.name}</strong>
     <small>ИНН {row.taxId}{row.legalAddress?' · '+row.legalAddress:''}{row.existingId?' · Уже в ОКБ':''}</small>
    </button>)}
   </div>}
   {candidate&&<div className="compose-registry-confirm"><strong>{candidate.name}</strong><small>ИНН {candidate.taxId}</small>
    <div><button type="button" className="button secondary" disabled={disabled||saving} onClick={()=>void addCompany(candidate)}>{saving?'Добавляем…':'Добавить в ОКБ и привязать'}</button>
    <button type="button" className="text-button" disabled={saving} onClick={()=>{setCandidate(null);setSaveError('');}}>Назад</button></div>
    {saveError&&<small className="red-text" role="alert">{saveError}</small>}
   </div>}
  </div>}
 </div>;
}

export function ParentTaskPicker({value,onChange,tasks,taskId}:{value:string;onChange:(id:string)=>void;tasks:Task[];taskId?:string}){
 const searchId=useId();
 const [open,setOpen]=useState(false),[query,setQuery]=useState('');
 const selected=tasks.find(task=>task.id===value);
 const needle=normalizeTaskNumber(query).toLocaleLowerCase('ru-RU');
 const matches=useMemo(()=>{
  if(!needle)return [];
  const exact:Task[]=[],related:Task[]=[];
  const words=needle.replaceAll('ё','е').split(/\s+/);
  for(const task of tasks){
   if(task.id===taskId||task.id===value)continue;
   const numbers=taskNumberAliases(task).map(value=>value.toLowerCase());
   if(numbers.includes(needle))exact.push(task);
   else if(numbers.some(value=>value.startsWith(needle))||words.every(word=>task.title.toLocaleLowerCase('ru-RU').replaceAll('ё','е').includes(word)))related.push(task);
  }
  return [...exact,...related].slice(0,12);
 },[needle,tasks,taskId,value]);
 function select(id:string){onChange(id);setOpen(false);setQuery('');}
 return <div className="compose-link-picker">
  <div className="compose-link-heading"><Link2 size={16} aria-hidden="true"/><span>Родительская задача</span></div>
  <div className="compose-link-current"><div>
   <strong>{selected?.title??(value?'Задача #'+value:'Без связи')}</strong>{selected&&<small><TaskId number={taskNumber(selected)}/></small>}
  </div><button type="button" className="text-button" aria-label={open?'Свернуть поиск задачи':value?'Сменить родительскую задачу':'Выбрать родительскую задачу'} aria-expanded={open} aria-controls={open?searchId:undefined} onClick={()=>{if(open)setQuery('');setOpen(!open);}}>{open?'Свернуть':value?'Сменить':'Выбрать'}</button>
   {value&&<button type="button" className="icon-button" aria-label="Убрать связь с задачей" onClick={()=>select('')}>×</button>}
  </div>
  {open&&<div id={searchId} className="compose-link-search">
   <label className="compose-search-field"><Search size={16} aria-hidden="true"/><input autoFocus type="search" aria-label="Найти родительскую задачу" placeholder="Номер или название" value={query} maxLength={150}
    onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();if(matches.length===1)select(matches[0].id);}}}/></label>
   {needle&&matches.length===0&&<small className="muted" role="status">Нет доступных задач по запросу</small>}
   {!!matches.length&&<div className="compose-link-results" role="group" aria-label="Подходящие задачи">
    {matches.map(task=><button className="compose-search-result" type="button" key={task.id} onClick={()=>select(task.id)}><strong>{task.title}</strong>
     <small>#{taskNumber(task)} · {task.status==='completed'?'Завершена':task.status==='review'?'На приёмке':'В работе'}</small>
    </button>)}
   </div>}
  </div>}
 </div>;
}
export function CompanyReference({id,open}:{id:string;open:(id:string)=>void}){
 const [name,setName]=useState('');
 useEffect(()=>{
  let current=true;
  void api<CompanyOption>('/okb/companies/'+id).then(row=>{if(current)setName(row.name);}).catch(()=>{});
  return()=>{current=false;};
 },[id]);
 return <p className="task-company-link">Компания · <button className="text-button" onClick={()=>open(id)}>{name||'Открыть в ОКБ'}</button></p>;
}
type Template={id:string;owner_id:string;name:string;content:TemplateContent;shared:boolean};
export function TaskTemplates({user,canShare,read,apply}:{user:User;canShare:boolean;read:()=>TemplateContent;apply:(value:TemplateContent)=>void}){
 const [items,setItems]=useState<Template[]>([]),[name,setName]=useState(''),[shared,setShared]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 async function load(){setItems(await api<Template[]>('/task-templates'));}
 useEffect(()=>{let live=true;void api<Template[]>('/task-templates').then(v=>{if(live)setItems(v);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[]);
 async function change(id?:string){
  setBusy(true);setError('');setNotice('');
  try{
   if(id){await api('/task-templates/'+id,'DELETE');setNotice('Шаблон удалён.');}
   else{
    const content=read();
    if(name.trim().length<2||content.title.trim().length<3)throw new Error('Введите название шаблона и название задачи.');
    await api('/task-templates','POST',{name,shared,content});setName('');setNotice('Шаблон сохранён.');
   }
   await load();
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <details className="task-template-library"><summary>Шаблоны и быстрый старт</summary>
  <div className="task-quick-actions">{templateExamples.map(item=><button key={item.name} className="button secondary" type="button" onClick={()=>apply(item)}>{item.name}</button>)}</div>
  {items.map(item=><div className="automation-run" key={item.id}><button className="text-button" type="button" onClick={()=>apply(item.content)}>{item.name}{item.shared?' · общий':''}</button>
   {item.owner_id===user.id&&<button className="text-button" type="button" disabled={busy} onClick={()=>void change(item.id)}>Удалить</button>}</div>)}
  <div className="task-quick-actions"><input aria-label="Название шаблона" maxLength={100} value={name} onChange={e=>setName(e.target.value)} placeholder="Название своего шаблона"/>
   <button className="button secondary" type="button" disabled={busy} onClick={()=>void change()}>Сохранить как шаблон</button>
  </div>
  {canShare&&<label className="task-share-template"><input type="checkbox" checked={shared} onChange={e=>setShared(e.target.checked)}/> Общий шаблон для руководителей</label>}
  <p className="muted">Шаблон заполняет пустые поля. Компания, исполнитель и сроки в шаблон не входят.</p>
  {notice&&<p role="status">{notice}</p>}{error&&<p className="red-text" role="alert">{error}</p>}
 </details>;
}
const tokens=(value:string)=>value.toLocaleLowerCase('ru-RU').replaceAll('ё','е').match(/[\p{L}\p{N}]{3,}/gu)??[];
export function TaskHints({title,description,companyId,tasks,users,owner}:{title:string;description:string;companyId:string|null;tasks:Task[];users:User[];owner:string}){
 const [debounced,setDebounced]=useState(title);
 useEffect(()=>{const timer=setTimeout(()=>setDebounced(title),180);return()=>clearTimeout(timer);},[title]);
 const matches=useMemo(()=>{
  const words=[...new Set(tokens(debounced))];
  if(!words.length)return [];
  return tasks.filter(t=>(t.status==='active'||t.status==='review')&&(!companyId||t.company_id===companyId)).map(task=>{
   const candidate=new Set(tokens(task.title));
   return {task,score:words.filter(word=>candidate.has(word)).length};
  }).filter(item=>item.score>=Math.min(2,words.length)).sort((a,b)=>b.score-a.score).slice(0,3);
 },[debounced,tasks,companyId]);
 const pending=tasks.filter(t=>t.assignee_id===owner&&(t.status==='active'||t.status==='review')).length;
 if(!title.trim()&&!matches.length)return null;
 return <aside className="task-hints"><strong>Проверка перед постановкой</strong>
  {title.trim()&&!description.trim()&&<p>Добавьте ожидаемый результат. Например, какой документ приложить или с кем согласовать решение.</p>}
  {owner&&<p>{users.find(u=>u.id===owner)?.name||'Исполнитель'} · {pending} открытых задач в вашей выборке.</p>}
  {!!matches.length&&<><p>Похожие открытые задачи{companyId?' этой компании':''}</p><ul>{matches.map(({task})=><li key={task.id}>
   <TaskId number={task.id}/> · <a target="_blank" rel="noopener" className="text-button" href={'/?view=tasks&task='+encodeURIComponent(task.id)}>{task.title}</a><TaskPeople task={task} users={users}/><small>{task.deadline?' · '+moscowTimestamp(task.deadline):''}</small>
  </li>)}</ul></>}
 </aside>;
}
export function deadlineShortcut(days:number){
 const date=new Date(Date.now()+10800000);
 date.setUTCDate(date.getUTCDate()+days);date.setUTCHours(18,0,0,0);
 return date.toISOString().slice(0,16);
}
