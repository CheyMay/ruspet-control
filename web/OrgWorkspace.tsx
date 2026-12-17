import type {DelegationIntake} from '../server/pilot-monitoring.js';
import {TaskId} from './TaskId.js';
import {useEffect,useState,type FormEvent} from 'react';
import {api} from './api.js';
import {moscowTimestamp} from './SystemHealth.js';
import {businessDay} from '../shared/queues.js';
import {EmployeeProfileEditor} from './EmployeeProfileEditor.js';
import {mayManageStaffIdentity} from '../shared/workspace-access.js';
import {roleLabels} from './employee-roles.js';
import type {User} from '../shared/types.js';
import type {BitrixWorkDepartment} from '../shared/bitrix-staff.js';

type Person=User&{manager_id:string|null;bitrix_departments:BitrixWorkDepartment[]|null};
type Substitution={id:string;manager_id:string;deputy_id:string;starts_at:string;ends_at:string};
type Directory={people:Person[];substitutions:Substitution[]};
type Entry={id:string;title:string;sourceId:string|null;sourceTitle:string|null;status:'active'|'review'|'completed';deadline:string|null;assignee:string;manager:string;substitution:boolean};
const errorText=(e:unknown)=>e instanceof Error?e.message:'Не удалось выполнить запрос.';

export function OrgWorkspace({currentUser}:{currentUser:User}){
 const [data,setData]=useState<Directory|null>(null),[query,setQuery]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false),[reload,setReload]=useState(0);
 const [profile,setProfile]=useState<Person|null>(null);
 const canEdit=currentUser.role==='admin';
 useEffect(()=>{
  let active=true;
  void api<Directory>('/org').then(value=>{if(active)setData(value);}).catch(e=>{if(active)setError(errorText(e));});
  return()=>{active=false;};
 },[reload]);
 const people=data?.people??[],managers=people.filter(person=>person.role!=='employee');
 const departmentNames=(p:Person)=>p.bitrix_departments?.map(dept=>dept.name||'#'+dept.id).join(' · ');
 const visible=people.filter(p=>[p.name,p.branch_id,p.position,departmentNames(p),roleLabels[p.role]].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
 const name=(id:string)=>people.find(p=>p.id===id)?.name||'Сотрудник';
 async function save(path:string,method:string,body?:unknown){
  setBusy(true);setError('');setNotice('');
  try{await api(path,method,body);setNotice('Сохранено.');setReload(n=>n+1);}
  catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 function substitute(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const fields=new FormData(event.currentTarget);
  void save('/org/substitutions','POST',{managerId:fields.get('managerId'),deputyId:fields.get('deputyId'),startsAt:fields.get('startsAt')+':00+03:00',endsAt:fields.get('endsAt')+':00+03:00'});
 }
 return <>
  {error&&<p className="alert error" role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
  {canEdit&&profile&&<EmployeeProfileEditor person={profile} actor={currentUser} close={()=>setProfile(null)}
   saved={()=>{setNotice('Должность и доступ сохранены.');setReload(n=>n+1);}}/>}
  <section className="panel automation-settings"><h2>Оргструктура</h2>
   <p className="muted">Укажите прямого руководителя. Связь применяется при делегировании. Если руководитель ещё не настроил команду, используется прежняя выборка по роли и филиалу.</p>
   <div className="filters"><input aria-label="Найти сотрудника" placeholder="Имя, подразделение или должность" value={query} onChange={e=>setQuery(e.target.value)}/></div>
   {!data&&!error&&<p>Загружаем сотрудников…</p>}
   <div className="table-scroll"><table><thead><tr><th>Сотрудник</th><th>Должность</th><th>Подразделение</th><th>Права в системе</th><th>Прямой руководитель</th></tr></thead><tbody>
    {visible.map(p=><tr key={p.id}><td>{p.name}</td><td>{p.position||'—'}</td><td>{departmentNames(p)||p.branch_id}</td>
     <td>{roleLabels[p.role]}{mayManageStaffIdentity(currentUser,p)&&<div><button className="text-button" aria-label={'Изменить доступ для '+p.name} onClick={()=>setProfile(p)}>Изменить</button></div>}</td>
     <td><select aria-label={'Руководитель для '+p.name} value={p.manager_id??''} disabled={busy}
     onChange={e=>void save('/org/reporting/'+encodeURIComponent(p.id),'PUT',{managerId:e.target.value||null})}>
      <option value="">Не назначен</option>{people.filter(m=>m.id!==p.id).map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
     </select></td></tr>)}
   </tbody></table></div>
  </section>
  <section className="panel automation-settings"><h2>Замещения</h2>
   <p className="muted">На заданный период заместитель видит поручения руководителя в своей области доступа и может делегировать его доступные задачи.</p>
   <form className="work-design-form" onSubmit={substitute}><div className="editor-grid">
    {([['managerId','Кого замещают'],['deputyId','Кто замещает']] as const).map(([field,label])=><label key={field}>{label}<select name={field} required defaultValue=""><option value="" disabled>Выберите</option>{managers.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>)}
    <label>С · МСК<input name="startsAt" type="datetime-local" required/></label><label>До · МСК<input name="endsAt" type="datetime-local" required/></label>
   </div><button className="button primary" disabled={busy}>Назначить замещение</button></form>
   {data?.substitutions.length===0&&<p>Запланированных и действующих замещений нет.</p>}
   {data?.substitutions.map(s=><div className="automation-run" key={s.id}><div><strong>{name(s.manager_id)} → {name(s.deputy_id)}</strong>
    <p>{moscowTimestamp(s.starts_at)} — {moscowTimestamp(s.ends_at)}</p></div>
    <button className="button secondary" disabled={busy} onClick={()=>void save('/org/substitutions/'+s.id,'DELETE')}>Завершить</button></div>)}
  </section>
 </>;
}
const filters={all:'Все',overdue:'Просрочены',today:'Срок сегодня',review:'Ждёт приёмки',completed:'Завершены'} as const;
export function DelegationInbox({open,delegate,refreshKey}:{open:(id:string)=>void;delegate:(id:string)=>void;refreshKey?:string|null}){
 const [intake,setIntake]=useState<DelegationIntake|null>(null),[intakeView,setIntakeView]=useState(false);
 const [taking,setTaking]=useState<string|null>(null),[takenNotice,setTakenNotice]=useState('');
 const [entries,setEntries]=useState<Entry[]|null>(null),[error,setError]=useState(''),[filter,setFilter]=useState<keyof typeof filters>('all'),[query,setQuery]=useState(''),[reload,setReload]=useState(0);
 useEffect(()=>{
  let active=true;
  const load=()=>void Promise.all([api<Entry[]>('/delegations'),api<DelegationIntake>('/delegations/intake')])
   .then(([issued,waiting])=>{if(active){setEntries(issued);setIntake(waiting);setError('');}})
   .catch(e=>{if(active)setError(errorText(e));});
  load();const timer=setInterval(load,30000);
  return()=>{active=false;clearInterval(timer);};
 },[reload,refreshKey]);
 const today=businessDay(new Date());
 const matches=(entry:Entry,key:keyof typeof filters)=>{
  if(key==='all')return true;
  if(key==='overdue')return entry.status==='active'&&!!entry.deadline&&businessDay(entry.deadline)<today;
  if(key==='today')return entry.status==='active'&&!!entry.deadline&&businessDay(entry.deadline)===today;
  return entry.status===key;
 };
 const waiting=intake?.filter(row=>[row.title,row.number,row.reason].some(text=>text.toLowerCase().includes(query.trim().toLowerCase())));
 async function take(row:DelegationIntake[number]){
  setTaking(row.id);setError('');setTakenNotice('');
  try{
   await api('/tasks/'+encodeURIComponent(row.id)+'/delegation/take','POST',{expectedVersion:row.version});
   setIntake(value=>value?.filter(item=>item.id!==row.id)??null);
   setTakenNotice('Задача в работе у вас · '+row.number+'.');setReload(n=>n+1);
  }catch(e){setError(errorText(e));}
  finally{setTaking(null);}
 }
 const visible=entries?.filter(row=>matches(row,filter)&&[row.title,row.assignee,row.id,row.sourceTitle].some(text=>text?.toLowerCase().includes(query.trim().toLowerCase())));
 return <section className="panel automation-settings"><h2>Мои поручения</h2><p className="muted">Ваши поручения и поручения руководителей, которых вы сейчас замещаете.</p>
  <div className="tabs"><button className={intakeView?'selected':''} type="button" onClick={()=>setIntakeView(true)}>На разборе<span>{intake?.length??'—'}</span></button>{Object.entries(filters).map(([id,label])=><button className={!intakeView&&id===filter?'selected':''} key={id} onClick={()=>{setFilter(id as keyof typeof filters);setIntakeView(false);}}>{label}<span>{entries?.filter(row=>matches(row,id as keyof typeof filters)).length??'—'}</span></button>)}</div>
  <div className="filters"><input aria-label="Поиск поручения" placeholder="Задача, номер или исполнитель" value={query} onChange={e=>setQuery(e.target.value)}/><button className="button secondary" onClick={()=>setReload(n=>n+1)}>Обновить</button></div>
  {error&&<p className="alert error" role="alert">{error}</p>}
  {takenNotice&&<p role="status">{takenNotice}</p>}
  {!entries&&!error&&<p>Загружаем поручения…</p>}
  {intakeView&&waiting?.length===0&&<p>Задач для делегирования в этой выборке нет.</p>}
  {intakeView&&!!waiting?.length&&<div className="table-scroll"><table><thead><tr><th>Задача аналитика</th><th>Крайний срок</th><th>Состояние</th><th>Действие</th></tr></thead><tbody>
   {waiting.map(row=><tr key={row.id}><td><TaskId number={row.number}/> · <button className="text-button" onClick={()=>open(row.id)}>{row.title}</button></td>
    <td>{moscowTimestamp(row.deadline)}</td><td>{row.reason}{row.clarification&&<p>{row.clarification}</p>}</td>
    <td><div className="calendar-actions">
     {row.canDelegate&&<button className="button secondary" disabled={!!taking} onClick={()=>delegate(row.id)}>Делегировать</button>}
     {row.canTake&&<button className="text-button" disabled={!!taking} onClick={()=>void take(row)}>Беру в работу сам</button>}
    </div></td></tr>)}
  </tbody></table></div>}
  {!intakeView&&visible?.length===0&&<p>В этой выборке пока нет поручений.</p>}
  {!intakeView&&!!visible?.length&&<div className="table-scroll"><table><thead><tr><th>Поручение</th><th>Исполнитель</th><th>Крайний срок</th><th>Состояние</th><th>Исходная задача</th></tr></thead><tbody>
   {visible.map(row=><tr key={row.id}><td><TaskId number={row.id}/> · <button className="text-button" onClick={()=>open(row.id)}>{row.title}</button>{row.substitution&&<small>Замещение · {row.manager}</small>}</td>
    <td>{row.assignee}</td><td className={matches(row,'overdue')?'red-text':undefined}>{moscowTimestamp(row.deadline)}</td>
    <td>{row.status==='active'?'В работе':filters[row.status]}</td><td>{row.sourceId?<><TaskId number={row.sourceId}/> · <button className="text-button" onClick={()=>open(row.sourceId!)}>{row.sourceTitle}</button></>:'—'}</td></tr>)}
  </tbody></table></div>}
 </section>;
}
