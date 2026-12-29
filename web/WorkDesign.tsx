import {FilterPresets} from './TaskFilterPresets.js';
import {TaskId} from './TaskId.js';
import {metricPreset,premiumPreset} from '../shared/process-metrics.js';
import {ProcessGraphEditor,seedGraph,seedMonitor} from './ProcessGraph.js';
import {graphErrors,type ProcessGraph,type Trace} from '../shared/process-graph.js';
import {RegistryLookup} from './Crm.js';
import {CompanyWork} from './CompanyWork.js';
import type {ClientDealRef} from '../shared/client-deals.js';
import {DialogueImports} from './DialogueImports.js';
import {CompanyPicker} from './TaskComposeTools.js';
import {Fragment,useEffect,useState,type FormEvent} from 'react';
import {api} from './api.js';
import {moscowTimestamp} from './SystemHealth.js';
import {activeTaskApproval} from '../shared/actions.js';
import {onlyOwnCompanies} from '../shared/company-access.js';
import {elapsedToday,taskQueue} from '../shared/queues.js';
import {taskNumber} from '../shared/task-number.js';
import {EmployeeFilter,FormEmployee} from './SearchFilter.js';
import type {Approval,Task,User} from '../shared/types.js';

export const companyStates={prospect:'Потенциальный клиент',active:'В работе',former:'Бывший клиент',unclassified:'Не указан'} as const;
type CompanyState=keyof typeof companyStates;
const okbSourceFields={name1c:'Название в 1С',manager:'Менеджер в выгрузке',address:'Адрес',region:'Регион',type:'Тип компании',branch:'Филиал отгрузки'} as const;
type Company={work_allowed?:boolean;manager_id:string|null;manager_source:'manual'|'bitrix'|null;bitrix_manager_id?:string|null;bitrix_synced_at?:string|null;xlsx_source?:Partial<Record<keyof typeof okbSourceFields,string>>|null;id:string;name:string;tax_id:string|null;status:CompanyState;contact:string;notes:string;version:number;updated_at:string;kpp?:string|null;ogrn?:string|null;legal_address?:string|null;registry_status?:string|null};
export const canUseOkb=(user:User)=>['admin','director','sales_head'].includes(user.role);
const errorText=(error:unknown)=>error instanceof Error?error.message:'Не удалось выполнить запрос.';

export function Okb({initialId,initialDealId,users,user,openTask,createTask}:{initialId:string|null;initialDealId?:string|null;users:User[];user:User;openTask:(id:string)=>void;createTask:(companyId:string,deal?:ClientDealRef)=>void}){
 const [rows,setRows]=useState<Company[]|null>(null),[query,setQuery]=useState(''),[reload,setReload]=useState(0);
 const ownOnly=onlyOwnCompanies(user);
 const [scope,setScope]=useState<'mine'|'unassigned'|'accessible'>(ownOnly?'mine':'accessible');
 const own=scope==='mine';
 const elevated=canUseOkb(user);
 const [editor,setEditor]=useState<Company|'new'|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [registry,setRegistry]=useState<{name:string;taxId:string;kpp:string|null;ogrn:string|null;legalAddress:string|null;registryStatus:string|null}|null>(null);
 useEffect(()=>{
  let current=true;
  const timer=setTimeout(()=>void api<Company[]>('/okb/companies?q='+encodeURIComponent(query.trim())+'&scope='+scope).then(v=>{
   if(current){setRows(v);setError('');}
  }).catch(e=>{if(current)setError(errorText(e));}),200);
  return()=>{current=false;clearTimeout(timer);};
 },[query,reload,scope]);
 useEffect(()=>{
  if(!initialId)return;
  setRegistry(null);
  let active=true;
  void api<Company>('/okb/companies/'+initialId).then(row=>{if(active)setEditor(row);}).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;};
 },[initialId]);
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();setBusy(true);setError('');
  const f=new FormData(event.currentTarget),existing=editor&&editor!=='new'?editor:null;
  try{
   await api('/okb/companies'+(existing?'/'+existing.id:''),existing?'PUT':'POST',{
    name:f.get('name'),taxId:String(f.get('taxId')||'').trim()||null,status:f.get('status'),contact:f.get('contact'),notes:f.get('notes'),...(elevated&&String(f.get('managerId')||'')!==(existing?.manager_id||'')?{managerId:String(f.get('managerId')||'')||null}:{}),version:existing?.version,
    kpp:String(f.get('kpp')||'')||null,ogrn:String(f.get('ogrn')||'')||null,legalAddress:String(f.get('legalAddress')||'')||null,registryStatus:registry?.registryStatus??existing?.registry_status??null
   });
   setEditor(null);setReload(n=>n+1);
  }catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 const company=editor&&editor!=='new'?editor:null;
 const editable=!company||elevated||company.manager_id===user.id;
 return <>
  <section className="panel automation-settings"><div className="automation-heading"><div><h2>{own?'Мои клиенты':'Клиенты'}</h2><p className="muted">До 100 карточек в текущей выборке. Уточните поиск, чтобы найти компанию.</p></div>{user.root_access&&<button className="button primary" onClick={()=>{setError('');setRegistry(null);setEditor('new');}}>Добавить компанию</button>}</div>
   {!ownOnly&&<div className="tabs" aria-label="Клиенты по ответственному"><button type="button" aria-pressed={scope==='accessible'} className={scope==='accessible'?'selected':''} onClick={()=>setScope('accessible')}>Все клиенты</button><button type="button" aria-pressed={own} className={own?'selected':''} onClick={()=>setScope('mine')}>Мои клиенты</button>{elevated&&<button type="button" aria-pressed={scope==='unassigned'} className={scope==='unassigned'?'selected':''} onClick={()=>setScope('unassigned')}>Без ответственного</button>}</div>}
   <div className="filters"><input aria-label="Поиск по ОКБ" placeholder="Название, ИНН, регион или менеджер" value={query} onChange={e=>setQuery(e.target.value)}/><button className="button secondary" onClick={()=>setReload(n=>n+1)}>Обновить</button></div>
   {!editor&&error&&<p className="alert error" role="alert">{error}</p>}
   <FilterPresets scope="companies" current={{scope,query}} active={!!(query||scope!==(ownOnly?'mine':'accessible'))}
    valid={p=>p.scope==='mine'||!ownOnly&&(p.scope==='accessible'||elevated)}
    apply={p=>{setQuery(p.query);setScope(p.scope);}} reset={()=>{setQuery('');setScope(ownOnly?'mine':'accessible');}}/>
   {!rows&&!error&&<p role="status">Загружаем компании…</p>}
   {rows?.length===0&&<p>В выборке нет компаний.</p>}
   {!!rows?.length&&<div className="table-scroll"><table><thead><tr><th>Компания</th><th>ИНН</th><th>Статус</th><th>Ответственный менеджер</th><th>Контакт</th><th>Обновлена</th></tr></thead><tbody>{rows.map(row=><tr key={row.id}>
    <td><button className="text-button" onClick={()=>{setError('');setRegistry(null);setEditor(row);}}>{row.name}</button>{row.xlsx_source?.region&&<small>{row.xlsx_source.region}</small>}</td><td>{row.tax_id||'—'}</td><td>{companyStates[row.status]}</td><td>{users.find(u=>u.id===row.manager_id)?.name||(row.manager_source==='bitrix'&&row.bitrix_manager_id?'Не сопоставлен с Битрикс24':row.xlsx_source?.manager?<>{row.xlsx_source.manager}<small>Из Excel</small></>:'Не указан')}</td><td>{row.contact||'—'}</td><td>{moscowTimestamp(row.updated_at)}</td>
   </tr>)}</tbody></table></div>}
   {elevated&&<DialogueImports openCompany={id=>{setError('');setRegistry(null);
    void api<Company>('/okb/companies/'+id).then(setEditor).catch(error=>setError(errorText(error)));}}/>}
  </section>
  {editor&&<div className="modal-backdrop"><div className="modal task-editor" role="dialog" aria-modal="true" aria-label="Карточка компании"><form key={company?.id||'new'} className="work-design-form" onSubmit={save}>
   <div className="panel-heading"><h2>{company?'Карточка компании':'Новая компания'}</h2><div className="client-deal-actions">
    {company&&<button className="text-button" type="button" onClick={()=>document.getElementById('client-deals')?.scrollIntoView({block:'start'})}>К сделкам и задачам</button>}
    <button className="text-button" type="button" disabled={busy} onClick={()=>setEditor(null)}>Закрыть</button>
   </div></div>
   {error&&<p className="alert error" role="alert">{error}</p>}
   {editable&&<RegistryLookup currentId={company?.id} apply={setRegistry} open={id=>{if(id===company?.id)return;void api<Company>('/okb/companies/'+id).then(row=>{setRegistry(null);setEditor(row);}).catch(e=>setError(e.message));}}/>}
   <Fragment key={[registry?.taxId,registry?.kpp,registry?.name].join(':')}>
   <label>Название<input name="name" required minLength={2} maxLength={250} defaultValue={registry?.name??company?.name} readOnly={!editable}/></label>
   <label>ИНН<input name="taxId" inputMode="numeric" pattern="[0-9]{10}|[0-9]{12}" maxLength={12} defaultValue={registry?.taxId??company?.tax_id??''} readOnly={!editable}/></label>
   <div className="editor-grid"><label>КПП<input name="kpp" inputMode="numeric" pattern="[0-9]{9}" maxLength={9} defaultValue={registry?.kpp??company?.kpp??''} readOnly={!editable}/></label>
    <label>ОГРН<input name="ogrn" inputMode="numeric" pattern="[0-9]{13}|[0-9]{15}" maxLength={15} defaultValue={registry?.ogrn??company?.ogrn??''} readOnly={!editable}/></label></div>
   <label>Юридический адрес<input name="legalAddress" maxLength={1000} defaultValue={registry?.legalAddress??company?.legal_address??''} readOnly={!editable}/></label>
   </Fragment>
   <label>Состояние работы с клиентом<select name="status" disabled={!editable} defaultValue={company?.status??'prospect'}>{Object.entries(companyStates).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
   {(registry?.registryStatus??company?.registry_status)&&<p className="muted">Статус по реестру · {({ACTIVE:'Действует',LIQUIDATING:'Ликвидируется',LIQUIDATED:'Ликвидирована',BANKRUPT:'Банкротство',REORGANIZING:'Реорганизация'} as Record<string,string>)[registry?.registryStatus??company?.registry_status??'']??'Требует сверки'}</p>}
   {elevated&&<FormEmployee label="Ответственный менеджер" name="managerId" initial={company?.manager_id||''} empty="Не указан" people={users}/>}
   {company?.manager_source==='bitrix'&&<p className="muted">Ответственный загружен из Битрикс24{company.bitrix_synced_at?' · '+moscowTimestamp(company.bitrix_synced_at):''}. Следующая синхронизация обновит его по данным портала.</p>}
   {company?.xlsx_source&&<details className="source-fields"><summary>Поля из выгрузки ОКБ</summary><dl>{Object.entries(okbSourceFields).map(([field,label])=><div key={field} style={{display:'contents'}}><dt>{label}</dt><dd>{company.xlsx_source?.[field as keyof typeof okbSourceFields]||'—'}</dd></div>)}</dl></details>}
   {company?.contact&&<label>Контакт из прежней карточки<input name="contact" maxLength={500} defaultValue={company.contact} readOnly={!editable}/></label>}<input type="hidden" name="contact" value=""/>
   {company?.notes&&<label>Примечание из прежней карточки<textarea name="notes" maxLength={4000} defaultValue={company.notes} readOnly={!editable}/></label>}<input type="hidden" name="notes" value=""/>
   {editable&&<button className="button primary" disabled={busy}>Сохранить компанию</button>}
  </form>
  {company&&<CompanyWork key={company.id+':'+(company.id===initialId?initialDealId??'':'')} id={company.id} initialDealId={company.id===initialId?initialDealId:null} user={user} users={users}
    canWork={company.work_allowed!==false}
    openTask={id=>{setEditor(null);openTask(id);}} createTask={deal=>{setEditor(null);createTask(company.id,deal);}}
    onContact={()=>{setReload(n=>n+1);void api<Company>('/okb/companies/'+company.id).then(row=>setEditor(current=>current&&current!=='new'&&current.id===row.id?row:current)).catch(()=>{});}}/>}
  </div></div>}
 </>;
}

type Schedule={id:string;title:string;frequency:string;every:number;next_at:string;enabled:boolean;last_task_id:string|null;last_error:string|null};
type Trigger='monitor'|'company_status'|'company_quiet'|'task_accepted';
const triggerLabels:Record<Trigger,string>={monitor:'Проверка показателей по расписанию',company_status:'Новая компания или смена статуса',company_quiet:'Давно не было контакта',task_accepted:'Результат задачи принят'};
const conditionFields:Record<string,string>={'company.status':'Новый статус','company.previousStatus':'Прежний статус','company.name':'Название компании','task.title':'Название принятой задачи','task.assigneeId':'Исполнитель принятой задачи'};
const operators:Record<string,string>={'=':'равно','!=':'не равно',contains:'содержит',exists:'заполнено'};
type Definition={monitor?:{subjectId:string;everyMinutes:number};graph?:ProcessGraph;trigger?:Trigger;companyId?:string|null;quietDays?:number;description?:string;customFields?:ProcessDraft['customFields'];name:string;field:string;operator:string;value:string;branch:'yes'|'no';title:string;assigneeId:string;price:number;deadlineHours:number|null};
type Process={id:string;name:string;definition:Definition;enabled:boolean;enabled_since:string|null;revision:number;published_revision:number|null;published_definition:Definition|null};
type Run={process_id:string;event_id:string;branch:'yes'|'no';task_id:string|null;error:string|null;created_at:string;process_revision:number|null;task_ids:string[]|null;trace:Trace[]|null};
type Preview={branch:'yes'|'no';title:string|null;titles?:string[];trace?:Trace[];notices?:string[];subject?:string};
export type ProcessDraft={companyId?:string|null;title:string;assigneeId:string;price:number;description:string;customFields:{label:string;value:string}[]};

export function WorkDesign({user,users,draft,open,tasks,approvals,serverTime}:{user:User;users:User[];draft:ProcessDraft|null;
 open:(id:string)=>void;tasks:Task[];approvals:Approval[];serverTime:string}){
 const [schedules,setSchedules]=useState<Schedule[]|null>(null),[processes,setProcesses]=useState<{items:Process[];runs:Run[]}|null>(null);
 const [reload,setReload]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [operator,setOperator]=useState('='),[field,setField]=useState('company.status'),[branch,setBranch]=useState<'yes'|'no'>('yes'),[preview,setPreview]=useState<Preview|null>(null);
 const [trigger,setTrigger]=useState<Trigger>('company_status'),[companyId,setCompanyId]=useState<string|null>(draft?.companyId??null);
 const [editing,setEditing]=useState<Process|null>(null),[activation,setActivation]=useState<Process|null>(null);
 const newGraph=()=>seedGraph({title:draft?.title||'Связаться с {{company.name}}',assigneeId:draft?.assigneeId||user.id,price:draft?.price??0,deadlineHours:null});
 const [subjectId,setSubjectId]=useState(user.id);
 const [graph,setGraph]=useState<ProcessGraph|null>(newGraph);
 const [activationCompany,setActivationCompany]=useState<Company|null>(null);
 useEffect(()=>{
  setActivationCompany(null);
  if(!activation?.definition.companyId)return;
  let active=true;
  void api<Company>('/okb/companies/'+activation.definition.companyId).then(row=>{if(active)setActivationCompany(row);}).catch(()=>{});
  return()=>{active=false;};
 },[activation]);
 const taskIndex=new Map(tasks.map(task=>[task.id,task]));
 const pending=new Set(approvals.filter(a=>{const task=taskIndex.get(a.task_id);return task&&activeTaskApproval(task,a);}).map(a=>a.task_id));
 const timestamp=new Date(serverTime);
 const runTaskState=(task:Task)=>task.status==='completed'?'Завершена':pending.has(task.id)?'На согласовании':task.status==='review'?'Ждёт приёмки':
  taskQueue(task,timestamp)==='overdue'||elapsedToday(task,timestamp)?'Просрочена':task.assignment_pending?'Новое назначение':'В работе';
 const template=editing?.definition??draft;
 const canProcess=canUseOkb(user);
 useEffect(()=>{
  let current=true;
  const load=async()=>{
   try{
    const schedules=await api<Schedule[]>('/work-design/schedules');
    if(current)setSchedules(schedules);
    if(canProcess){
     const processes=await api<{items:Process[];runs:Run[]}>('/work-design/processes');
     if(current)setProcesses(processes);
    }
   }catch(e){if(current)setError(errorText(e));}
  };
  void load();
  const timer=setInterval(()=>void load(),30000);
  return()=>{current=false;clearInterval(timer);};
 },[reload,canProcess]);
 async function toggle(path:string,enabled:boolean,expectedRevision?:number){
  setBusy(true);setError('');
  try{await api(path,'PATCH',{enabled,expectedRevision});setActivation(null);setReload(n=>n+1);}catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const f=new FormData(event.currentTarget);
  const definition:Definition={monitor:trigger==='monitor'?{subjectId,everyMinutes:Number(f.get('everyMinutes'))}:undefined,graph:graph??undefined,trigger,companyId,quietDays:trigger==='company_quiet'?Number(f.get('quietDays')):undefined,description:String(f.get('description')),customFields:template?.customFields,name:String(f.get('name')),field,operator,value:String(f.get('value')||''),branch,
   title:String(f.get('title')||template?.title||'Новая задача процесса'),assigneeId:String(f.get('assigneeId')||template?.assigneeId||user.id),price:Number(f.get('price')??template?.price??0),deadlineHours:f.get('deadlineHours')?Number(f.get('deadlineHours')):null};
  const test=(event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='preview';
  setBusy(true);setError('');setNotice('');
  try{
   if(test)setPreview(await api<Preview>('/work-design/processes/preview','POST',{definition,previewSubject:f.get('previewSubject')||undefined,sample:{name:f.get('sampleName'),status:f.get('sampleStatus'),previousStatus:f.get('samplePrevious')||null},task:trigger==='task_accepted'?{title:f.get('sampleTask'),assigneeId:f.get('sampleOwner')}:undefined}));
   else{await api('/work-design/processes'+(editing?'/'+editing.id:''),editing?'PUT':'POST',definition);setNotice('Черновик сохранён. Включите его в списке, когда будете готовы.');setReload(n=>n+1);}
  }catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 return <>
  {error&&<p className="alert error" role="alert">{error}</p>}
  {canProcess&&<section className="panel automation-settings">
   <div className="automation-heading"><div><h2>Конструктор процессов</h2><p className="muted">Дайте процессу имя, настройте событие, условие и действие. Сохраните черновик, проверьте его на примере и включите отдельно.</p></div></div>
   <form key={editing?.id||"new"} className="work-design-form" onSubmit={submit} onChange={()=>setPreview(null)}>
    <label>Название процесса<input name="name" required minLength={3} maxLength={120} defaultValue={editing?.name} placeholder="Например, начать работу с новым клиентом"/></label>
    <label>Событие<select value={trigger} onChange={e=>{const next=e.target.value as Trigger;setTrigger(next);if(next==='monitor'&&!graph?.nodes.some(node=>node.type==='metric'))setGraph(seedMonitor(metricPreset));setField('company.status');setOperator('=');}}>
     {Object.entries(triggerLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
    </select></label>
    {trigger==='monitor'&&<>
     <div className="editor-grid"><EmployeeFilter label="Кого проверять" caption="Кого проверять" value={subjectId} onChange={setSubjectId}
      empty={{value:'*',label:'Всех менеджеров по отдельности'}} people={users}/><label>Проверять каждые · минут<input name="everyMinutes" type="number" min="5" max="1440" required defaultValue={editing?.definition.monitor?.everyMinutes??30}/></label></div>
     <p className="muted">После публикации первая проверка пройдёт автоматически. Повторное уведомление придёт после выхода из условия и нового входа.</p>
     <details><summary>Готовые схемы</summary><p className="muted">Заготовка заменит блоки открытого черновика.</p>
      <div className="task-quick-actions"><button className="button secondary" type="button" onClick={()=>{setGraph(seedMonitor(metricPreset));setPreview(null);}}>Больше 5 задач с просрочкой свыше 2 дней</button>
       <button className="button secondary" type="button" onClick={()=>{setGraph(seedMonitor(premiumPreset));setPreview(null);}}>Больше 5 премиум-задач на 7 дней</button></div>
     </details>
    </>}
    {trigger==='company_quiet'&&<label>Дней без контакта<input name="quietDays" type="number" min="1" max="365" required defaultValue={editing?.definition.quietDays??14}/></label>}
    <CompanyPicker value={companyId} onChange={setCompanyId}/>
    <p className="muted">{companyId?'Процесс будет работать только для выбранной компании.':'Без привязки процесс проверяет все подходящие события.'}</p>
    {graph?<ProcessGraphEditor key={editing?.id||'new-graph'} graph={graph} onChange={value=>{setGraph(value);setPreview(null);}} users={users} userId={user.id} trigger={trigger}/>:<>
    <button type="button" className="button secondary" onClick={e=>{
     const form=e.currentTarget.form;if(!form)return;
     const f=new FormData(form);
     setGraph(seedGraph({title:String(f.get('title')||'Новая задача'),assigneeId:String(f.get('assigneeId')||user.id),price:Number(f.get('price')),deadlineHours:f.get('deadlineHours')?Number(f.get('deadlineHours')):null},
      {field:field as Extract<ProcessGraph['nodes'][number],{type:'condition'}>['config']['field'],operator:operator as '='|'!='|'contains'|'exists',value:String(f.get('value')||'')},branch));setPreview(null);
    }}>Перенести этот процесс на схему</button>
    <div className="process-flow"><div><small>СОБЫТИЕ</small><strong>{triggerLabels[trigger]}</strong></div><div><small>УСЛОВИЕ</small><strong>Проверить значение поля</strong></div><div><small>ДА</small><strong>{branch==='yes'?'Создать задачу':'Завершить'}</strong></div><div><small>НЕТ</small><strong>{branch==='no'?'Создать задачу':'Завершить'}</strong></div></div>
    <div className="editor-grid">
     <label>Поле<select value={field} onChange={e=>{setField(e.target.value);if(operator==='contains')setOperator('=');}}><option value="company.status">Новый статус</option>{trigger==='company_status'&&<option value="company.previousStatus">Прежний статус</option>}<option value="company.name">Название компании</option>{trigger==='task_accepted'&&<><option value="task.title">Название принятой задачи</option><option value="task.assigneeId">Исполнитель принятой задачи</option></>}</select></label>
     <label>Оператор<select value={operator} onChange={e=>setOperator(e.target.value)}><option value="=">Равно</option><option value="!=">Не равно</option>{['company.name','task.title'].includes(field)&&<option value="contains">Содержит</option>}<option value="exists">Заполнено</option></select></label>
     {operator!=='exists'&&<label>Значение{['company.name','task.title'].includes(field)?<input key={field} name="value" required maxLength={250} defaultValue={editing?.definition.field===field?editing.definition.value:undefined}/>:field==='task.assigneeId'?<FormEmployee key={field} label="Значение" caption={false} required name="value" initial={editing?.definition.field===field?editing.definition.value:users[0]?.id} people={users}/>:<select key={field} name="value" defaultValue={editing?.definition.field===field?editing.definition.value:undefined}>{Object.entries(companyStates).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select>}</label>}
     <label>Создать задачу в ветке<select value={branch} onChange={e=>setBranch(e.target.value as 'yes'|'no')}><option value="yes">Да</option><option value="no">Нет</option></select></label>
    </div>
    <label>Название задачи<input name="title" required minLength={3} maxLength={500} defaultValue={template?.title||'Связаться с {{company.name}}'}/></label>
    <div className="editor-grid"><FormEmployee label="Исполнитель" name="assigneeId" required initial={template?.assigneeId||user.id} people={users}/>
     <label>Цена задачи · ₽<input name="price" type="number" min="0" max="999999999999.99" step="0.01" required defaultValue={template?.price??0}/></label>
     <label>Срок после запуска · часов<input name="deadlineHours" type="number" min="1" max="8760" defaultValue={editing?.definition.deadlineHours??undefined} placeholder="Без срока"/></label></div>
    </>}
    <label>Описание задачи<textarea name="description" maxLength={10000} defaultValue={template?.description}/></label>
    {!!template?.customFields?.length&&<p className="muted">Дополнительные поля из шаблона · {template.customFields.map(f=>f.label).join(", ")}</p>}
    <p className="muted">Подставить название компании можно через <code>{'{{company.name}}'}</code>.</p>
    <details><summary>Пробный запуск</summary><div className="editor-grid"><label>Название<input name="sampleName" defaultValue="Тестовая компания" maxLength={250}/></label>
     <label>Новый статус<select name="sampleStatus" defaultValue="active">{Object.entries(companyStates).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
     <label>Прежний статус<select name="samplePrevious"><option value="">Отсутствует</option>{Object.entries(companyStates).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label></div>
     {trigger==='task_accepted'&&<div className="editor-grid"><label>Название принятой задачи<input name="sampleTask" defaultValue="Проверить заказ" maxLength={500}/></label><FormEmployee label="Исполнитель принятой задачи" name="sampleOwner" initial={user.id} people={users}/></div>}
     {trigger==='monitor'&&subjectId==='*'&&<FormEmployee label="Менеджер для пробной проверки" name="previewSubject"
      initial={users.find(person=>person.role==='employee')?.id} people={users.filter(person=>person.role==='employee')}/>}
     <button className="button secondary" value="preview"  disabled={busy}>Проверить условие</button>
     {preview&&<div role="status"><p>{preview.titles?'Задач в пробном запуске: '+preview.titles.length+' · уведомлений: '+(preview.notices?.length??0):preview.title?'Будет создана задача «'+preview.title+'».':'Ветка завершилась без задачи.'}</p>
      {preview.subject&&<p>Сотрудник · {preview.subject}</p>}{preview.notices?.map((message,i)=><p key={i}>Уведомление · {message}</p>)}
      {!!preview.titles?.length&&<ul>{preview.titles.map((title,i)=><li key={i}>{title}</li>)}</ul>}
      {!!preview.trace?.length&&<ol>{preview.trace.map(step=><li key={step.nodeId}>{step.label}{step.branch?' → '+(step.branch==='yes'?'Да':'Нет'):''}</li>)}</ol>}</div>}
    </details>
    <div className="heading-actions"><button className="button primary" disabled={busy}>Сохранить черновик</button>{editing&&<button type="button" className="button secondary" onClick={()=>{setEditing(null);setGraph(newGraph());setSubjectId(user.id);setTrigger("company_status");setCompanyId(draft?.companyId??null);setField("company.status");setOperator("=");setBranch("yes");setPreview(null);}}>Новый процесс</button>}</div>{notice&&<p role="status">{notice}</p>}
   </form>
   <h3>Сохранённые процессы</h3>
   {!processes&&<p>Загружаем процессы…</p>}
   {processes?.items.length===0&&<p>Процессов пока нет.</p>}
   {processes?.items.map(p=><div className="automation-run" key={p.id}><div><strong>{p.name}</strong>
    <p>{p.enabled?'Работает · версия '+p.published_revision:p.enabled_since?'На паузе':'Черновик'}{p.enabled&&p.revision!==p.published_revision?' · есть изменения в черновике':''}</p></div>
    {p.published_definition&&<details><summary>Опубликованная схема</summary><p>{triggerLabels[p.published_definition.trigger??'company_status']}</p>
     {p.published_definition.graph?<ul>{p.published_definition.graph.nodes.filter(n=>n.type==='condition'||n.type==='task').map(n=><li key={n.id}>{n.type==='condition'?'Условие · '+conditionFields[n.config.field]+' '+operators[n.config.operator]+' '+n.config.value:n.type==='task'?'Задача · '+n.config.title:''}</li>)}</ul>:<p>{p.published_definition.title}</p>}</details>}
    <div className="heading-actions"><button type="button" className="button secondary" disabled={busy} onClick={()=>{
     setEditing(p);setGraph(p.definition.graph??null);setSubjectId(p.definition.monitor?.subjectId??user.id);setTrigger(p.definition.trigger??'company_status');setCompanyId(p.definition.companyId??null);
     setField(p.definition.field);setOperator(p.definition.operator);setBranch(p.definition.branch);setPreview(null);setNotice('');
    }}>Открыть черновик</button>
    {p.enabled&&<button className="button secondary" disabled={busy} onClick={()=>void toggle('/work-design/processes/'+p.id,false,p.revision)}>Остановить</button>}
    {(!p.enabled||p.revision!==p.published_revision)&&<button className="button primary" disabled={busy} onClick={()=>{setError('');setActivation(p);}}>
     {p.enabled?'Опубликовать версию':'Включить процесс'}</button>}</div></div>)}
   {!!processes?.runs.length&&<details className="automation-log"><summary>Последние запуски и их задачи</summary>{processes.runs.map(r=><details className="automation-log" key={r.process_id+':'+r.event_id}>
    <summary>{moscowTimestamp(r.created_at)} · {processes.items.find(p=>p.id===r.process_id)?.name} {r.process_revision?'· версия '+r.process_revision:''}</summary>
    {r.error?<p className="red-text">{r.error}</p>:!r.task_id&&<p>Маршрут завершился без задачи.</p>}
    {(r.task_ids??(r.task_id?[r.task_id]:[])).flatMap(id=>{
     const task=taskIndex.get(id);
     if(!task)return [];
     const state=runTaskState(task);
     return [<article className="automation-run" key={id}><div>
      <TaskId number={taskNumber(task)}/> · <button type="button" className="text-button" onClick={()=>open(id)}>{task.title}</button>
      <p>{state} · {users.find(person=>person.id===task.assignee_id)?.name??'Исполнитель не указан'}
       {task.deadline?' · До '+moscowTimestamp(task.deadline)+' МСК':''}</p>
     </div></article>];
    })}
    {r.trace&&<ol>{r.trace.map(step=><li key={step.nodeId}>{step.label}{step.branch?' → '+(step.branch==='yes'?'Да':'Нет'):''}</li>)}</ol>}
   </details>)}</details>}
  </section>}
  {activation&&<div className="modal-backdrop"><section className="modal" role="dialog" aria-modal="true" aria-label="Включить процесс">
   <div className="panel-heading"><h2>Включить «{activation.name}»?</h2></div>
   <p>{triggerLabels[activation.definition.trigger??'company_status']}{activation.definition.quietDays?' · '+activation.definition.quietDays+' дн.':''}</p>
   {activation.definition.graph?<><p>Блоков · {activation.definition.graph.nodes.length}</p><ul>{activation.definition.graph.nodes.flatMap(n=>n.type==='task'?[<li key={n.id}>{n.config.title} · {users.find(person=>person.id===n.config.assigneeId)?.name||(n.config.assigneeId==='@manager'?'Прямой руководитель':'Исполнитель')}</li>]:n.type==='notify'?[<li key={n.id}>Уведомление · {n.config.message}</li>]:[])}</ul>
    {graphErrors(activation.definition.graph,activation.definition.trigger??'company_status').map(error=><p className="red-text" key={error}>{error}</p>)}</>:<>
   <p>Условие · {conditionFields[activation.definition.field]} {operators[activation.definition.operator]} {activation.definition.operator!=='exists'&&
    (activation.definition.field==='task.assigneeId'?users.find(person=>person.id===activation.definition.value)?.name||'выбранному сотруднику':
     (['company.status','company.previousStatus'].includes(activation.definition.field)?companyStates[activation.definition.value as CompanyState]:null)||activation.definition.value)}</p>
   <p>Ветка «{activation.definition.branch==='yes'?'Да':'Нет'}» создаст задачу «{activation.definition.title}» для {users.find(person=>person.id===activation.definition.assigneeId)?.name||'выбранного исполнителя'}.</p></>}
   <p className="muted">{activation.definition.companyId?'Область · '+(activationCompany?.name||'выбранная компания')+'.':'Область · все подходящие события.'} Опубликованная версия будет обрабатывать события с момента включения.</p>
   {error&&<p className="alert error" role="alert">{error}</p>}
   <div className="drawer-actions"><button className="button secondary" disabled={busy} onClick={()=>setActivation(null)}>Отмена</button>
    <button className="button primary" disabled={busy} onClick={()=>void toggle('/work-design/processes/'+activation.id,true,activation.revision)}>Подтвердить включение</button></div>
  </section></div>}
  <section className="panel automation-settings"><h2>Периодические задачи</h2><p className="muted">Новое расписание создаётся из формы задачи. После паузы появится не более одной пропущенной задачи за запуск.</p>
   {!schedules&&<p>Загружаем расписания…</p>}
   {schedules?.length===0&&<p>Расписаний пока нет.</p>}
   {schedules?.map(s=><div className="automation-run" key={s.id}><div><strong>{s.title}</strong><p>{s.enabled?'Следующий запуск · '+moscowTimestamp(s.next_at):'На паузе'} · Интервал {s.every} {s.frequency==='daily'?'дн.':s.frequency==='weekly'?'нед.':'мес.'}</p>{s.last_error&&<p className="red-text">{s.last_error}</p>}{s.last_task_id&&<span><button className="text-button" onClick={()=>open(s.last_task_id!)}>Последняя задача</button> · <TaskId number={s.last_task_id}/></span>}</div>
    <button className="button secondary" disabled={busy} onClick={()=>void toggle('/work-design/schedules/'+s.id,!s.enabled)}>{s.enabled?'На паузу':'Возобновить'}</button></div>)}
  </section>
 </>;
}
