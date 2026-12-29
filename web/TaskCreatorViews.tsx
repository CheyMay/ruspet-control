import {ActiveFilters,one} from './ActiveFilters.js';
import {FilterPresets} from './TaskFilterPresets.js';
import {useEffect,useState} from 'react';
import type {CreatorTaskList,CreatorView,CreatorViewGrant} from '../shared/task-creator-views.js';
import {EmployeeFilter} from './SearchFilter.js';
import type {Task,User} from '../shared/types.js';
import {taskNumber} from '../shared/task-number.js';
import {api} from './api.js';
import {moscowTimestamp} from './SystemHealth.js';
import {TaskId} from './TaskId.js';

const statuses:Record<Task['status'],string>={active:'В работе',review:'На приёмке',completed:'Завершена',canceled:'Отменена'};
const pageSize=25;

export function TaskCreatorViews({views,open,openFirst=false}:{views:CreatorView[];open:(id:string)=>void;openFirst?:boolean}){
 const [creator,setCreator]=useState<string|null>(()=>openFirst?views[0]?.id??null:null);
 return <div className="creator-task-views">
  <div className="calendar-actions">{views.map(person=><button type="button" key={person.id}
   className={'button '+(creator===person.id?'primary':'secondary')} aria-expanded={creator===person.id}
   onClick={()=>setCreator(creator===person.id?null:person.id)}>Постановщик · {person.name}</button>)}</div>
  {creator&&views.some(person=>person.id===creator)&&<CreatorTasks key={creator} creatorId={creator} open={open}/>}
 </div>;
}

function CreatorTasks({creatorId,open}:{creatorId:string;open:(id:string)=>void}){
 const [data,setData]=useState<CreatorTaskList|null>(null),[error,setError]=useState('');
 const [search,setSearch]=useState(''),[status,setStatus]=useState<Task['status']|''>(''),[page,setPage]=useState(0);
 useEffect(()=>{
  let active=true;
  api<CreatorTaskList>('/task-creator-views/'+encodeURIComponent(creatorId)+'/tasks').then(result=>{
   if(active)setData(result);
  }).catch(error=>{if(active)setError(error.message);});
  return()=>{active=false;};
 },[creatorId]);
 const normalize=(text:string)=>text.trim().toLocaleLowerCase('ru-RU');
 const people=new Map(data?.people.map(person=>[person.id,person.name]));
 const byFilter=(query:string,status:string)=>data?.tasks.filter(task=>(!status||task.status===status)&&
  [taskNumber(task),task.title,people.get(task.assignee_id)??''].some(text=>text.toLocaleLowerCase('ru-RU').includes(normalize(query))))??[];
 const matches=byFilter(search,status);
 return <section className="panel" aria-label="Задачи постановщика">
  {error&&<p className="alert error" role="alert">{error}</p>}
  {!data&&!error&&<p role="status">Загружаем задачи…</p>}
  {data&&<>
   <div className="panel-heading"><h2>{data.creator.name} · {matches.length}</h2></div>
   <div className="calendar-actions">
    <label>Задача или исполнитель<input type="search" value={search} onChange={event=>{setSearch(event.target.value);setPage(0);}}/></label>
    <label>Статус<select value={status} onChange={event=>{setStatus(event.target.value as Task['status']|'');setPage(0);}}>
     <option value="">Все статусы</option>
     {Object.entries(statuses).map(([id,name])=><option value={id} key={id}>{name}</option>)}
    </select></label>
   </div>
   <ActiveFilters items={one('Поиск',search,()=>{setSearch('');setPage(0);})}/>
   <FilterPresets count={p=>byFilter(p.search,p.status).length} scope={'creator-'+creatorId} current={{search,status}} active={!!(search||status)}
    apply={p=>{setSearch(p.search);setStatus(p.status);setPage(0);}} reset={()=>{setSearch('');setStatus('');setPage(0);}}/>
   {matches.length?<div className="table-scroll"><table><thead><tr>
    <th scope="col">Задача</th><th scope="col">Исполнитель</th><th scope="col">Крайний срок</th><th scope="col">Статус</th>
   </tr></thead><tbody>
    {matches.slice(page*pageSize,(page+1)*pageSize).map(task=><tr key={task.id}>
     <td><TaskId number={taskNumber(task)}/> <button className="text-button" onClick={()=>open(task.id)}>{task.title}</button></td>
     <td>{people.get(task.assignee_id)??'—'}<small>{task.branch_id}</small></td>
     <td>{moscowTimestamp(task.deadline)}</td><td>{statuses[task.status]}</td>
    </tr>)}
   </tbody></table></div>:<p>По этим условиям задач нет.</p>}
   {matches.length>pageSize&&<div className="calendar-actions">
    <button className="button secondary" disabled={!page} onClick={()=>setPage(page-1)}>Назад</button>
    <span>{page*pageSize+1}–{Math.min((page+1)*pageSize,matches.length)} из {matches.length}</span>
    <button className="button secondary" disabled={(page+1)*pageSize>=matches.length} onClick={()=>setPage(page+1)}>Дальше</button>
   </div>}
  </>}
 </section>;
}

export function TaskCreatorViewSettings({users,refresh}:{users:User[];refresh:()=>Promise<unknown>}){
 const [grants,setGrants]=useState<CreatorViewGrant[]|null>(null),[error,setError]=useState(''),[viewerId,setViewer]=useState(''),[creatorId,setCreator]=useState('');
 const [busy,setBusy]=useState(false);
 useEffect(()=>{
  let active=true;
  api<CreatorViewGrant[]>('/task-creator-views').then(result=>{if(active)setGrants(result);}).catch(error=>{if(active)setError(error.message);});
  return()=>{active=false;};
 },[]);
 const people=users.filter(user=>!user.root_access);

 async function change(viewerId:string,creatorId:string,enabled:boolean){
  setBusy(true);setError('');
  try{
   setGrants(await api<CreatorViewGrant[]>('/task-creator-views','PUT',{viewerId,creatorId,enabled}));
   await refresh();
  }catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 }
 return <section className="panel">
  <h2>Доступ к задачам постановщика</h2>
  <p>Сотрудник получает просмотр задач выбранного постановщика в панели и боте.</p>
  {error&&<p className="alert error" role="alert">{error}</p>}
  <form className="calendar-actions" onSubmit={event=>{event.preventDefault();void change(viewerId,creatorId,true);}}>
   <EmployeeFilter caption="Кому открыть" label="Кому открыть" people={people} value={viewerId} onChange={setViewer} empty={{value:'',label:'Выберите сотрудника'}}/>
   <EmployeeFilter caption="Чьи задачи" label="Чьи задачи" people={people} value={creatorId} onChange={setCreator} empty={{value:'',label:'Выберите постановщика'}}/>
   <button className="button primary" disabled={busy||!viewerId||!creatorId||viewerId===creatorId}>Открыть доступ</button>
  </form>
  {grants?.map(grant=><div className="automation-run" key={grant.viewerId+'/'+grant.creatorId}>
   <div><strong>{grant.viewerName}</strong><p>Видит задачи · {grant.creatorName}</p></div>
   <button type="button" className="button secondary" disabled={busy} onClick={()=>void change(grant.viewerId,grant.creatorId,false)}>Отозвать доступ</button>
  </div>)}
  {grants?.length===0&&<p>Назначений пока нет.</p>}
 </section>;
}
