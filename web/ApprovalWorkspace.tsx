import {ActiveFilters,one,many,shortDate} from './ActiveFilters.js';
import {FilterPresets} from './TaskFilterPresets.js';
import {useEffect,useState,type ComponentProps,type ReactNode} from 'react';
import {taskNumber} from '../shared/task-number.js';
import {DirectorBatchPanel} from './DirectorApprovals.js';
import {Layers,Search} from 'lucide-react';
import {businessDay} from '../shared/queues.js';
import type {Approval,Bootstrap} from '../shared/types.js';
import {pushSectionStep,useSectionParam} from './section-history.js';
import {api} from './api.js';
import {readFilterSelection,writeFilterSelection} from './remembered-filter.js';
import {EmployeeFilter,SearchFilter,matchesFilter} from './SearchFilter.js';
import {activeTaskApproval,approvalTurn} from '../shared/actions.js';
import {isWorkingUser} from '../shared/work-user.js';
import {TeamScopeSwitch} from './TeamScopeSwitch.js';
import type {TeamScope} from '../shared/team-scopes.js';
import {QuickTaskReview} from './QuickTaskReview.js';
import type {QuickReviewItem} from '../shared/quick-review.js';

const approvalKinds=[{id:'deadline',label:'Переносы сроков'},{id:'completion',label:'Закрытие и отмена'}] as const;
export function ApprovalWorkspace({data,render,renderQuick,clearQuickError,busy,onBulkSaved,readOnly=false,startOnMine=false}:{
 data:Bootstrap;render:(a:Approval)=>ReactNode;renderQuick:ComponentProps<typeof QuickTaskReview>['render'];
 clearQuickError:()=>void;busy:boolean;readOnly?:boolean;startOnMine?:boolean;
 onBulkSaved:()=>void;
}){
 const names=new Map(data.users.map(u=>[u.id,u.name]));
 const taskIndex=new Map(data.tasks.map(task=>[task.id,task]));
 const current=(a:Approval)=>approvalTurn(a).userId;
 const active=(approval:Approval)=>{
  const task=taskIndex.get(approval.task_id);
  return !!task&&activeTaskApproval(task,approval);
 };
 const [expanded,setExpanded]=useState(false);
 const [team,setTeam]=useState<'all'|TeamScope>('all');
 const byTeam=(value:typeof team)=>{
  const taskIds=value!=='all'&&data.salesTeams?new Set(data.salesTeams[value]):null;
  return taskIds?data.approvals.filter(a=>taskIds.has(a.task_id)):data.approvals;
 };
 const visibleApprovals=byTeam(team);
 const myDecision=(a:Approval)=>{
  const task=taskIndex.get(a.task_id);
  return (!task?.workspace_read_only||task.approval_access)&&active(a)&&isWorkingUser(data.user,current(a));
 };
 const mine=visibleApprovals.filter(myDecision).length;
 const [tab,setTab]=useSectionParam('approval-tab');
 const [quickSession,setQuickSession]=useState<{ids:string[];type:Approval['type']}|null>(null);
 const section=tab==='mine'||tab==='open'||tab==='requests'||tab==='history'?tab:mine||startOnMine||quickSession?'mine':data.user.role==='employee'?'requests':'open';
 const [query,setQuery]=useState('');
 const [owner,setOwner]=useState('all'),[actor,setActor]=useState('all');
 const [typeParam,setType]=useSectionParam('approval-kind');
 const type=typeParam==='deadline'||typeParam==='completion'?typeParam:null;
 const [from,setFrom]=useState(''),[to,setTo]=useState(''),[status,setStatus]=useState('all'),[limit,setLimit]=useState(12);
 const waiting=(a:Approval)=>!!a.clarification_requested_at&&!a.clarification_answered_at;
 useEffect(()=>{if(!readOnly)void api('/approvals/history-refresh','POST',{}, {timeout:8000}).catch(()=>{});},
  [data.user.id,readOnly]);
 const batch=new URLSearchParams(location.search).get('batch');
 const [batchItems,setBatchItems]=useState<{id:string}[]|null>(null),[batchError,setBatchError]=useState('');
 useEffect(()=>{
  if(!batch||readOnly)return;
  let live=true;
  void api<{id:string}[]>('/director-approval-batches/'+encodeURIComponent(batch))
   .then(rows=>{if(live){setBatchItems(rows);setBatchError('');}}).catch(error=>{if(live)setBatchError(error.message);});
  return()=>{live=false;};
 },[batch,data.serverTime,readOnly]);
 if(batch&&!readOnly){
  const ids=new Set(batchItems?.map(item=>item.id));
  const selected=data.approvals.filter(a=>ids.has(a.id));
  return <><section className="panel director-approval-panel"><h2>Пакет согласований</h2>
   <p>{batchError||(batchItems?selected.length?'Осталось запросов: '+selected.length+'.':'Все запросы пакета обработаны.':'Загружаем запросы…')}</p>
   <a className="text-button" href="/?view=approvals">Все согласования</a>
  </section>{approvalKinds.map(kind=>{
   const group=selected.filter(a=>a.type===kind.id);
   return group.length>0&&<section className="approval-group" key={kind.id}><h2>{kind.label}</h2>
    <div className="approval-list">{group.map(a=><div key={a.id}>{render(a)}</div>)}</div></section>;
  })}</>;
 }
 const tabLabels={open:'Все',mine:'От меня ждут решения',requests:'Я жду решения',history:'История'};
 const states={pending:'На решении',clarification:'Нужно уточнение',approved:'Согласовано',rejected:'Отклонено',stale:'Неактуально',canceled:'Отменено'};
 const state=(a:Approval)=>a.canceled_at?'canceled':active(a)?waiting(a)?'clarification':'pending':a.state==='pending'?'stale':a.state;
 const forTab=(list:Approval[],section:string)=>list.filter(a=>section==='mine'?myDecision(a):
  section==='open'?active(a):section==='requests'?active(a)&&isWorkingUser(data.user,a.requester_id)&&!myDecision(a):!active(a)&&(data.user.role!=='employee'||a.requester_id===data.user.id||a.route.some(step=>step.userId===data.user.id)));
 const scoped=forTab(visibleApprovals,section);
 const owners=new Set(scoped.map(a=>taskIndex.get(a.task_id)?.assignee_id));
 const actors=new Set(scoped.map(current));
 const criteria={query,owner,actor,from,to,status};
 const narrowed=(list:Approval[],{query,owner,actor,from,to,status}:typeof criteria)=>list.filter(a=>{
  const task=taskIndex.get(a.task_id);
  return (status==='all'||readFilterSelection(status).includes(state(a)))&&(owner==='all'||!!task&&readFilterSelection(owner).includes(task.assignee_id))&&(actor==='all'||readFilterSelection(actor).includes(current(a)??''))&&
   (!from||businessDay(a.created_at)>=from)&&(!to||businessDay(a.created_at)<=to)&&
   matchesFilter(`${a.task_id} ${task?taskNumber(task):''} ${task?.title||''} ${a.reason} ${names.get(task?.assignee_id??'')??''} ${names.get(task?.creator_id??'')??''}`,query.replace(/#/g,''));
 });
 const items=narrowed(scoped,criteria);
 const selectedType=quickSession?.type??type??(startOnMine||items.some(a=>a.type==='deadline')?'deadline':'completion');
 const queue=items.filter(a=>a.type===selectedType);
 const quickQueue=section==='mine'&&!readOnly?queue.filter(a=>!a.task_change?.routeIssue&&
  (!a.deferred_until||Date.parse(a.deferred_until)<=Date.parse(data.serverTime))):[];
 if(quickSession&&section==='mine'&&!readOnly){
  const selectedIds=new Set(quickSession.ids);
  const cards=quickQueue.flatMap((approval):QuickReviewItem[]=>{
   const task=taskIndex.get(approval.task_id);
   return task&&selectedIds.has(approval.id)?[{key:approval.id,kind:approval.type==='deadline'?'decision':approval.cancel_task?'cancel':'review',approvalId:approval.id,task}]:[];
  });
  return <QuickTaskReview until={data.quickReviewUntil} key={data.user.id+':'+selectedType} storageKey={'approvals:'+data.user.id+':'+selectedType} items={cards} refreshKey={data.serverTime} busy={busy} bulk={{actor:data.user,approvals:data.approvals,refresh:onBulkSaved}} render={renderQuick} clearError={clearQuickError}
   close={()=>{clearQuickError();setQuickSession(null);}}/>;
 }
 const extra=[owner!=='all',actor!=='all',from||to,status!=='all'].filter(Boolean).length;
 const filtered=!!(query||extra);
 const openStates=section!=='history';
 return <>
  {quickQueue.length>0&&<div className="quick-review-entry"><button type="button" className="button primary"
   onClick={()=>{clearQuickError();setQuickSession({ids:quickQueue.map(a=>a.id),type:selectedType});}}><Layers size={17}/>Разобрать быстро · {quickQueue.length}</button></div>}
  {!readOnly&&data.user.role==='admin'&&<DirectorBatchPanel refreshKey={data.serverTime}/>}
  {data.salesTeams&&<TeamScopeSwitch value={team} base={{id:'all',label:'Все доступные'}}
   onChange={value=>{setTeam(value);setOwner('all');setActor('all');setLimit(12);}}/>}
  <div className="tabs approval-kind-tabs" aria-label="Показать согласования">
   {(Object.keys(tabLabels) as (keyof typeof tabLabels)[]).map(key=><button type="button" key={key} className={section===key?'selected':''}
    aria-pressed={section===key} onClick={()=>{setTab(key);setStatus('all');setOwner('all');setActor('all');setLimit(12);}}>
    {tabLabels[key]}{key==='mine'&&<small>{mine}</small>}
   </button>)}
  </div>
  <div className="tabs approval-kind-tabs" aria-label="Тип согласования">{approvalKinds.map(kind=>
   <button type="button" key={kind.id} className={selectedType===kind.id?'selected':''} aria-pressed={selectedType===kind.id} onClick={()=>{setType(kind.id);setLimit(12);}}>
    {kind.label} <small>{items.filter(a=>a.type===kind.id).length}</small>
   </button>)}</div>
  <FilterPresets scope="approvals" always current={{team,section,type:selectedType,query,owner,actor,from,to,status}} active={filtered}
   valid={p=>p.team==='all'||!!data.salesTeams?.[p.team]}
   count={p=>narrowed(forTab(byTeam(p.team),p.section),p).filter(a=>a.type===p.type).length}
   reset={()=>{setQuery('');setOwner('all');setActor('all');setStatus('all');setFrom('');setTo('');setLimit(12);}}
   apply={p=>{
    pushSectionStep({'approval-tab':p.section,'approval-kind':p.type});
    setExpanded(!!(p.owner!=='all'||p.actor!=='all'||p.from||p.to||p.status!=='all'));
    setTeam(p.team);setQuery(p.query);setOwner(p.owner);setActor(p.actor);setStatus(p.status);setFrom(p.from);setTo(p.to);setLimit(12);
   }}/>
  <section className="panel approval-queue-tools"><div className="filters">
   <label className="search-input work-search"><Search size={17}/>
    <input aria-label="Поиск согласования" placeholder="Номер, задача, сотрудник или причина" value={query} onChange={e=>{setQuery(e.target.value);setLimit(12);}}/>
   </label>
   <button type="button" className="button secondary" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
    {expanded?'Скрыть фильтры':'Фильтры'}{extra>0&&' · '+extra}</button>
   <span className="muted">Найдено {queue.length}</span>
  </div>
  {expanded&&<div className="work-filter-panel inline-filters">
     <EmployeeFilter caption="Исполнитель задачи" label="Исполнитель задачи" values={readFilterSelection(owner)} departments departmentTree={data.bitrixDepartments} onChange={ids=>{setOwner(writeFilterSelection(ids));setLimit(12);}}
      empty={{value:'all',label:'Все исполнители'}} people={data.users.filter(u=>owners.has(u.id)||readFilterSelection(owner).includes(u.id))}/>
     <EmployeeFilter caption="Участник шага" label="Участник шага" values={readFilterSelection(actor)} departments departmentTree={data.bitrixDepartments} onChange={ids=>{setActor(writeFilterSelection(ids));setLimit(12);}}
      empty={{value:'all',label:'Любой участник'}} people={data.users.filter(u=>actors.has(u.id)||readFilterSelection(actor).includes(u.id))}/>
     <SearchFilter label="Состояния" values={readFilterSelection(status)}
      onChange={ids=>{setStatus(writeFilterSelection(ids));setLimit(12);}} empty={{value:'all',label:'Любое состояние'}}
      options={Object.entries(states).filter(([key])=>(key==='pending'||key==='clarification')===openStates)
       .map(([value,label])=>({value,label}))}/>
     <div className="work-filter-dates"><label>Запрос с<input type="date" aria-label="Дата запроса от" max={to||undefined} value={from} onChange={e=>{setFrom(e.target.value);setLimit(12);}}/></label>
      <label>По<input type="date" aria-label="Дата запроса до" min={from||undefined} value={to} onChange={e=>{setTo(e.target.value);setLimit(12);}}/></label></div>
    </div>}
   <ActiveFilters changed={()=>setLimit(12)} items={[
    ...one('Поиск',query,()=>setQuery('')),
    ...many('Исполнитель',owner,setOwner,id=>names.get(id)??id),...many('Участник шага',actor,setActor,id=>names.get(id)??id),
    ...many('Состояние',status,setStatus,id=>states[id as keyof typeof states]??id),
    ...one('Запрос с',shortDate(from),()=>setFrom('')),...one('По',shortDate(to),()=>setTo(''))
   ]}/>
  </section>
  <div className="approval-list">{queue.slice(0,limit).map(a=><div key={a.id}>{render(a)}</div>)}
   {queue.length>limit&&<button type="button" className="button secondary" onClick={()=>setLimit(limit+12)}>Показать ещё · {Math.min(queue.length-limit,12)}</button>}
   {!queue.length&&<section className="panel empty"><h3>{filtered?'По этим фильтрам запросов нет':section==='mine'?'Сейчас от вас не ждут решения':'В этом списке пока нет запросов'}</h3>
    <p>{filtered?'Проверьте поиск, сотрудника и даты.':section==='mine'?'Другие доступные запросы есть во вкладке «Все».':'Выберите другой тип согласования или вкладку.'}</p></section>}
  </div>
 </>;
}
