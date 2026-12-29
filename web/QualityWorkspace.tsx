import {ActiveFilters,one,many} from './ActiveFilters.js';
import {FilterPresets} from './TaskFilterPresets.js';
import {DataTable} from './DataTable.js';
import {TaskId} from './TaskId.js';
import {taskNumber} from '../shared/task-number.js';
import {useRememberedFilter,readFilterSelection,writeFilterSelection} from './remembered-filter.js';
import type {Bootstrap} from '../shared/types.js';
import {taskQueue} from '../shared/queues.js';
import {EmployeeFilter,SearchFilter} from './SearchFilter.js';
import {isTeamScope} from '../shared/team-scopes.js';
import {TeamScopeSwitch} from './TeamScopeSwitch.js';

export function QualityWorkspace({data,open,settings}:{data:Bootstrap;open:(id:string,tab?:string)=>void;settings?:()=>void}){
 const manager=data.user.role!=='employee';
 const [scope,setScope]=useRememberedFilter(data.user.id,'QualityWorkspace.scope',manager?'all':'mine'),[owner,setOwner]=useRememberedFilter(data.user.id,'QualityWorkspace.owner','all'),[creator,setCreator]=useRememberedFilter(data.user.id,'QualityWorkspace.creator','all'),[severity,setSeverity]=useRememberedFilter(data.user.id,'QualityWorkspace.severity','all'),[rule,setRule]=useRememberedFilter(data.user.id,'QualityWorkspace.rule','all'),[badness,setBadness]=useRememberedFilter(data.user.id,'QualityWorkspace.badness','all');
 const byTask=new Map<string,typeof data.findings>();
 for(const f of data.findings){
  const found=byTask.get(f.task_id);
  if(found)found.push(f);else byTask.set(f.task_id,[f]);
 }
 const criteria={scope,owner,creator,severity,badness,rule};
 function select({scope,owner,creator,severity,badness,rule}:typeof criteria){
 const teamIds=data.salesTeams&&isTeamScope(scope)?new Set(data.salesTeams[scope]):null;
 const selectedScope=isTeamScope(scope)||scope==='mine'||scope==='created'?scope:'all';
 const owners=new Set(readFilterSelection(owner)),creators=new Set(readFilterSelection(creator)),rules=new Set(readFilterSelection(rule)),levels=new Set(readFilterSelection(severity));
 const scoped=data.tasks.filter(t=>(manager||t.assignee_id===data.user.id)&&(scope!=='mine'||t.assignee_id===data.user.id)&&(scope!=='created'||t.creator_id===data.user.id)&&(teamIds?teamIds.has(t.id):scope!=='team'||t.assignee_id!==data.user.id)&&(!owners.size||owners.has(t.assignee_id)));
 const visible=scoped.filter(t=>!creators.size||creators.has(t.creator_id));
 const rows=visible.map(t=>({task:t,all:byTask.get(t.id)??[]})).filter(row=>row.all.length&&(badness!=='many'||row.all.length>=3)&&(badness!=='week'||taskQueue(row.task,new Date(data.serverTime))==='overdue'&&Date.parse(row.task.deadline!)<Date.parse(data.serverTime)-7*86400000)).map(row=>({...row,findings:row.all.filter(f=>(!levels.size||levels.has(f.severity))&&(!rules.size||rules.has(f.rule)))})).filter(row=>row.findings.length);
 return {owners,creators,levels,rules,scoped,rows,selectedScope,teamIds} as const;
 }
 const {owners,creators,levels,rules,scoped,rows,selectedScope,teamIds}=select(criteria);
 const name=(id:string)=>data.users.find(u=>u.id===id)?.name||id;
 const labels:Record<string,string>={critical:'Критично',warning:'Требует внимания',info:'Справочно'};
 return <><div className="info-banner"><div><strong>Нарушения по задачам</strong><p>Откройте задачу, чтобы посмотреть нарушение или ответ исполнителя.</p></div>{manager&&settings&&<button className="text-button" onClick={settings}>Правила контроля</button>}</div>
  <section className="panel"><div className="filters quality-filters">
   {manager&&<>{data.salesTeams?<TeamScopeSwitch value={selectedScope} base={{id:'all',label:'Все доступные'}}
    additional={[{id:'mine',label:'Я исполнитель'},{id:'created',label:'Я постановщик'}]}
    onChange={value=>{setScope(value);setOwner('all');}}/>:<label>Область<select aria-label="Область" value={scope} onChange={e=>setScope(e.target.value)}><option value="all">Вся доступная область</option><option value="mine">Я исполнитель</option><option value="created">Я постановщик</option><option value="team">Команда без моих задач</option></select></label>}<EmployeeFilter caption="Исполнитель" label="Исполнитель" values={[...owners]} departments departmentTree={data.bitrixDepartments} onChange={ids=>setOwner(writeFilterSelection(ids))} empty={{value:'all',label:'Все исполнители'}} people={data.users.filter(u=>owners.has(u.id)||data.tasks.some(t=>t.assignee_id===u.id&&(!teamIds||teamIds.has(t.id))))}/></>}
   <EmployeeFilter caption="Постановщик" label="Постановщик" values={[...creators]} departments departmentTree={data.bitrixDepartments} onChange={ids=>setCreator(writeFilterSelection(ids))} empty={{value:'all',label:'Все постановщики'}} people={data.users.filter(u=>creators.has(u.id)||scoped.some(t=>t.creator_id===u.id))}/>
   <SearchFilter caption="Серьёзность" label="Серьёзность" values={[...levels]} onChange={ids=>setSeverity(writeFilterSelection(ids))}
    empty={{value:'all',label:'Все уровни'}} options={Object.entries(labels).map(([value,label])=>({value,label}))}/>
   <label>Особенности<select aria-label="Особенности нарушения" value={badness} onChange={e=>setBadness(e.target.value)}><option value="all">Любое нарушение</option><option value="many">Три и более нарушений</option><option value="week">Просрочка больше недели</option></select></label>
   <SearchFilter caption="Правило" label="Правило" values={[...rules]} onChange={ids=>setRule(writeFilterSelection(ids))} empty={{value:'all',label:'Все правила'}} options={Array.from(new Map(data.findings.map(f=>[f.rule,f.message])),([value,label])=>({value,label}))}/>
  </div>
  <ActiveFilters items={[
   ...many('Исполнитель',owner,setOwner,name),...many('Постановщик',creator,setCreator,name),
   ...many('Серьёзность',severity,setSeverity,id=>labels[id]??id),
   ...one('Особенности',badness==='all'?'':badness==='many'?'Три и более нарушений':'Просрочка больше недели',()=>setBadness('all')),
   ...many('Правило',rule,setRule,id=>data.findings.find(f=>f.rule===id)?.message??id)
  ]}/>
  <FilterPresets scope="quality" current={criteria} count={p=>select(manager?p:{...p,scope:'mine',owner:'all'}).rows.length}
   active={scope!==(manager?'all':'mine')||[owner,creator,severity,badness,rule].some(v=>v!=='all')}
   reset={()=>{setScope(manager?'all':'mine');setOwner('all');setCreator('all');setSeverity('all');setBadness('all');setRule('all');}}
   apply={p=>{setScope(manager?p.scope:'mine');setOwner(manager?p.owner:'all');setCreator(p.creator);setSeverity(p.severity);setBadness(p.badness);setRule(p.rule);}}/>
  <div className="panel-heading"><h2>Задач с нарушениями: {rows.length}</h2><span className="muted">Проверка сохраняет ранее полученные объяснения</span></div><div className="table-scroll"><DataTable name="checks" labels={["Задача","Постановщик","Исполнитель","Нарушения","Обратная связь"]} defaults={[262,168,168,214,178]}>{rows.map(({task:t,all,findings})=><tr key={t.id}><td><span className="task-id"><TaskId number={taskNumber(t)}/></span><button className="task-link" onClick={()=>open(t.id)}><strong>{t.title}</strong></button>{data.rules.showPlanning&&<small className="quality-plan">План: {t.planned_start?new Date(t.planned_start).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}):'начало не задано'} → {t.planned_end?new Date(t.planned_end).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}):'окончание не задано'} · МСК</small>}</td><td>{name(t.creator_id)}</td><td>{name(t.assignee_id)}</td><td><ul className="quality-findings">{findings.map(f=><li key={f.id}><span className={'badge '+(f.severity==='critical'?'overdue':f.severity==='info'?'active':'warning')}>{labels[f.severity]}: {f.message}</span></li>)}</ul>{all.length!==findings.length&&<small>Всего нарушений: {all.length}</small>}</td><td><button className="text-button" onClick={()=>open(t.id,'discussion')}>{data.controls.some(c=>c.task_id===t.id&&c.state==='answered')?'Читать ответ':'Открыть обсуждение'}</button></td></tr>)}</DataTable></div>{!rows.length&&<p className="empty">По этим фильтрам нарушений нет. После изменения правил запустите проверку заново.</p>}</section></>;
}
