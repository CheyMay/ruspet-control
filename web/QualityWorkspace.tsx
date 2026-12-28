import {DataTable} from './DataTable.js';
import {TaskId} from './TaskId.js';
import {taskNumber} from '../shared/task-number.js';
import {useRememberedFilter} from './remembered-filter.js';
import type {Bootstrap} from '../shared/types.js';
import {taskQueue} from '../shared/queues.js';
import {EmployeeFilter,SearchFilter} from './SearchFilter.js';
import {isTeamScope} from '../shared/team-scopes.js';
import {TeamScopeSwitch} from './TeamScopeSwitch.js';

export function QualityWorkspace({data,open,settings}:{data:Bootstrap;open:(id:string,tab?:string)=>void;settings?:()=>void}){
 const manager=data.user.role!=='employee';
 const [scope,setScope]=useRememberedFilter(data.user.id,'QualityWorkspace.scope',manager?'all':'mine'),[owner,setOwner]=useRememberedFilter(data.user.id,'QualityWorkspace.owner','all'),[creator,setCreator]=useRememberedFilter(data.user.id,'QualityWorkspace.creator','all'),[severity,setSeverity]=useRememberedFilter(data.user.id,'QualityWorkspace.severity','all'),[rule,setRule]=useRememberedFilter(data.user.id,'QualityWorkspace.rule','all'),[badness,setBadness]=useRememberedFilter(data.user.id,'QualityWorkspace.badness','all');
 const teamIds=data.salesTeams&&isTeamScope(scope)?new Set(data.salesTeams[scope]):null;
 const selectedScope=isTeamScope(scope)||scope==='mine'||scope==='created'?scope:'all';
 const scoped=data.tasks.filter(t=>(manager||t.assignee_id===data.user.id)&&(scope!=='mine'||t.assignee_id===data.user.id)&&(scope!=='created'||t.creator_id===data.user.id)&&(teamIds?teamIds.has(t.id):scope!=='team'||t.assignee_id!==data.user.id)&&(owner==='all'||t.assignee_id===owner));
 const visible=scoped.filter(t=>creator==='all'||t.creator_id===creator);
 const rows=visible.map(t=>({task:t,all:data.findings.filter(f=>f.task_id===t.id)})).filter(row=>row.all.length&&(badness!=='many'||row.all.length>=3)&&(badness!=='week'||taskQueue(row.task,new Date(data.serverTime))==='overdue'&&Date.parse(row.task.deadline!)<Date.parse(data.serverTime)-7*86400000)).map(row=>({...row,findings:row.all.filter(f=>(severity==='all'||f.severity===severity)&&(rule==='all'||f.rule===rule))})).filter(row=>row.findings.length);
 const name=(id:string)=>data.users.find(u=>u.id===id)?.name||id;
 const labels:Record<string,string>={critical:'Критично',warning:'Требует внимания',info:'Справочно'};
 return <><div className="info-banner"><div><strong>Нарушения по задачам</strong><p>Откройте задачу, чтобы посмотреть нарушение или ответ исполнителя.</p></div>{manager&&settings&&<button className="text-button" onClick={settings}>Правила контроля</button>}</div>
  <section className="panel"><div className="filters quality-filters">
   {manager&&<>{data.salesTeams?<TeamScopeSwitch value={selectedScope} base={{id:'all',label:'Все доступные'}}
    additional={[{id:'mine',label:'Я исполнитель'},{id:'created',label:'Я постановщик'}]}
    onChange={value=>{setScope(value);setOwner('all');}}/>:<label>Область<select aria-label="Область" value={scope} onChange={e=>setScope(e.target.value)}><option value="all">Вся доступная область</option><option value="mine">Я исполнитель</option><option value="created">Я постановщик</option><option value="team">Команда без моих задач</option></select></label>}<EmployeeFilter caption="Исполнитель" label="Исполнитель" value={owner} onChange={setOwner} empty={{value:'all',label:'Все исполнители'}} people={data.users.filter(u=>u.id===owner||data.tasks.some(t=>t.assignee_id===u.id&&(!teamIds||teamIds.has(t.id))))}/></>}
   <EmployeeFilter caption="Постановщик" label="Постановщик" value={creator} onChange={setCreator} empty={{value:'all',label:'Все постановщики'}} people={data.users.filter(u=>u.id===creator||scoped.some(t=>t.creator_id===u.id))}/>
   <label>Серьёзность<select aria-label="Серьёзность" value={severity} onChange={e=>setSeverity(e.target.value)}><option value="all">Все уровни</option>{Object.entries(labels).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
   <label>Особенности<select aria-label="Особенности нарушения" value={badness} onChange={e=>setBadness(e.target.value)}><option value="all">Любое нарушение</option><option value="many">Три и более нарушений</option><option value="week">Просрочка больше недели</option></select></label>
   <SearchFilter caption="Правило" label="Правило" value={rule} onChange={setRule} empty={{value:'all',label:'Все правила'}} options={Array.from(new Map(data.findings.map(f=>[f.rule,f.message])),([value,label])=>({value,label}))}/>
  </div><div className="panel-heading"><h2>Задач с нарушениями: {rows.length}</h2><span className="muted">Проверка сохраняет ранее полученные объяснения</span></div><div className="table-scroll"><DataTable name="checks" labels={["Задача","Постановщик","Исполнитель","Нарушения","Обратная связь"]} defaults={[262,168,168,214,178]}>{rows.map(({task:t,all,findings})=><tr key={t.id}><td><span className="task-id"><TaskId number={taskNumber(t)}/></span><button className="task-link" onClick={()=>open(t.id)}><strong>{t.title}</strong></button>{data.rules.showPlanning&&<small className="quality-plan">План: {t.planned_start?new Date(t.planned_start).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}):'начало не задано'} → {t.planned_end?new Date(t.planned_end).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}):'окончание не задано'} · МСК</small>}</td><td>{name(t.creator_id)}</td><td>{name(t.assignee_id)}</td><td><ul className="quality-findings">{findings.map(f=><li key={f.id}><span className={'badge '+(f.severity==='critical'?'overdue':f.severity==='info'?'active':'warning')}>{labels[f.severity]}: {f.message}</span></li>)}</ul>{all.length!==findings.length&&<small>Всего нарушений: {all.length}</small>}</td><td><button className="text-button" onClick={()=>open(t.id,'discussion')}>{data.controls.some(c=>c.task_id===t.id&&c.state==='answered')?'Читать ответ':'Открыть обсуждение'}</button></td></tr>)}</DataTable></div>{!rows.length&&<p className="empty">По этим фильтрам нарушений нет. После изменения правил запустите проверку заново.</p>}</section></>;
}
