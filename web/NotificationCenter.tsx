import {ActiveFilters,one} from './ActiveFilters.js';
import {FilterPresets} from './TaskFilterPresets.js';
import {Fragment,useEffect,useRef,useState} from 'react';
import {notificationTopics,type NotificationPreferences,type NotificationTopic} from '../shared/notification-settings.js';
import {ArrowUpRight,Bell,CheckCheck,LockKeyhole} from 'lucide-react';
import {matchesFilter} from './SearchFilter.js';
import {taskNumber} from '../shared/task-number.js';
import {groupNotifications} from '../shared/notifications.js';
import {weekendNoticeRelease} from '../shared/notification-time.js';
import {workdayReports} from '../shared/report-links.js';
import type {Approval,Notification,Task} from '../shared/types.js';
import {api} from './api.js';
import {DeviceNotifications} from './DeviceNotifications.js';
import {NotificationSound} from './NotificationSound.js';
import {TaskId,TaskReferences} from './TaskId.js';
import './notification-center.css';

const moscowTime=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'});

export function NotificationCenter({items,userId,readOnly,open,refresh,decisions}:{items:Notification[];userId:string;readOnly:boolean;open:(id:string)=>void;refresh:()=>Promise<unknown>;decisions?:{incoming:Approval[];outgoing:Approval[];tasks:Task[]}}){
 const [filter,setFilter]=useState<'new'|'important'|'all'|'incoming'|'outgoing'>(()=>new URLSearchParams(location.search).get('filter')==='important'?'important':'new'),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [setup,setSetup]=useState(()=>new URLSearchParams(location.search).get('setup')==='1'||items.some(item=>item.push_invitation&&!item.read_at));
 const setupPanel=useRef<HTMLDetailsElement>(null);
 const ownUnread=items.filter(item=>!item.read_at);
 const approvalFilter=filter==='incoming'||filter==='outgoing';
 const [query,setQuery]=useState('');
 const search=query.trim().replace(/^#/,'');
 const tasks=new Map(decisions?.tasks.map(t=>[t.id,t]));
 function matches(body:string,taskId?:string|null,searchText=search){
  if(!searchText)return true;
  const task=taskId?tasks.get(taskId):null;
  return matchesFilter([body,taskId,task?.title,task&&taskNumber(task)].join(' '),searchText);
 }
 const requests=approvalFilter?(decisions?.[filter]??[]).filter(r=>matches(r.reason,r.task_id)):[];
 const visible=approvalFilter?[]:(filter==='important'?items.filter(item=>item.important):filter==='all'?items:ownUnread)
  .filter(item=>matches(item.body,item.task_id));
 const groups=groupNotifications(visible,true);
 const unread=search?visible.filter(row=>!row.read_at):ownUnread;
 async function mark(rows:Notification[]){
  if(readOnly||busy)return;
  const ids=rows.filter(row=>!row.read_at).map(row=>row.id);
  if(!ids.length)return;
  setBusy(true);setError('');
  try{await api('/notifications/read','POST',{ids});await refresh();}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 function renderGroup(rows:Notification[],key=rows[0].task_id??rows[0].id){
   const latest=rows[0];
   return <article className="notice-group" data-unread={rows.some(row=>!row.read_at)} key={key}>
    <span className="notice-icon"><Bell size={17} aria-hidden="true"/></span>
    <div>
     <small>{moscowTime.format(new Date(latest.created_at))} МСК</small>
     <p><TaskReferences text={latest.body}/></p>
     {rows.length>1&&<details><summary>{latest.task_notice?'Предыдущие напоминания':'Другие события по задаче'} · {rows.length-1}</summary>
      {rows.slice(1).map(row=><p key={row.id}><TaskReferences text={row.body}/></p>)}
     </details>}
     <div className="notice-actions">
      {latest.push_invitation&&!readOnly&&<button type="button" className="button primary" onClick={()=>{
       setSetup(true);setupPanel.current?.scrollIntoView({block:'nearest'});setupPanel.current?.querySelector('summary')?.focus();
      }}>Настроить push</button>}
      {latest.task_id&&<span className="notice-task"><TaskId number={latest.task_number??latest.task_id}/>
       <button type="button" className="text-button" onClick={()=>open(latest.task_id!)}>Открыть задачу <ArrowUpRight size={14}/></button></span>}
      {latest.task_notice?.taskIds.slice(0,3).map(id=><span key={id} className="notice-task"><TaskId number={id}/>
       <button type="button" className="text-button" aria-label={'Открыть задачу '+id} onClick={()=>open(id)}><ArrowUpRight size={14}/></button></span>)}
      {latest.task_notice?.hasDeadlines&&<a className="text-button" href="/?view=tasks&scope=mine&filter=my_due">Мои задачи по срокам</a>}
      {latest.staff_review&&!readOnly&&<a className="text-button" href="/?view=registrations">Открыть заявки</a>}
      {latest.management_notice?.kind==='director-approvals'&&<a className="text-button" href={'/?view=approvals&batch='+latest.management_notice.batchId}>Открыть пакет</a>}
      {latest.management_notice?.kind==='approval-batch-ready'&&<a className="text-button" href="/?view=approvals">Открыть согласования</a>}
      {latest.management_notice?.kind==='weekly-deadline-watch'&&<a className="text-button" href={'/?view=approvals&weekly='+latest.management_notice.week}>Выбрать задачи для согласования</a>}
      {latest.management_notice?.kind==='morning-report'&&<a className="text-button" href={'/?view=reports&report='+latest.management_notice.reportId}>Открыть отчёт</a>}
      {latest.management_notice?.kind==='inactivity'&&<a className="text-button" href="/?view=tasks&scope=team&filter=overdue">Проверить просрочки</a>}
      {latest.management_notice?.kind==='work-plan'&&<a className="text-button" href={'/?view=calendar&date='+latest.management_notice.day}>Открыть день в календаре</a>}
      {latest.management_notice?.kind==='calendar-reminder'&&<a className="text-button" href={'/?view=calendar&date='+latest.management_notice.day}>Открыть в календаре</a>}
      {latest.management_notice?.kind==='plan-review'&&<a className="text-button" href="/?view=calendar&plan=today">Проверить план дня</a>}
      {workdayReports(latest.management_notice).map(report=><a key={report.id} className="text-button" href={'/?view=reports&report='+report.id}>{report.label}</a>)}
      {!readOnly&&rows.some(row=>!row.read_at)&&<button className="text-button" disabled={busy} onClick={()=>void mark(rows)}>Прочитано</button>}
     </div>
    </div>
   </article>;
 }
 return <section className="panel personal-notices">
  <div className="panel-heading notice-heading">
   <div><h2>Мои уведомления</h2><p>{ownUnread.length?ownUnread.length+' непрочитанных':'Вы всё прочитали'}</p></div>
   {!readOnly&&unread.length>0&&<button className="button secondary" disabled={busy} onClick={()=>void mark(unread)}><CheckCheck size={16}/>
    {search?'Прочитать найденные · '+unread.length:'Прочитать все'}</button>}
  </div>
  {!readOnly&&<details ref={setupPanel} className="notice-setup" open={setup} onToggle={event=>setSetup(event.currentTarget.open)}>
   <summary>Push и звук</summary>
   {setup&&<><DeviceNotifications install userId={userId}/><NotificationSound userId={userId}/></>}
  </details>}
  <div className="tabs notice-filters" role="group" aria-label="Фильтр уведомлений">
   {(['new','important','all',...(decisions?['incoming','outgoing'] as const:[])] as const).map(key=><button key={key} className={filter===key?'selected':''}
    onClick={()=>setFilter(key)} aria-pressed={filter===key}>{{new:'Новые',important:'Важные',all:'Все',incoming:'От меня ждут',outgoing:'Я жду'}[key]}</button>)}
  </div>
  {error&&<p className="alert error" role="alert">{error}</p>}
  <div className="notice-search">
   <input type="search" aria-label="Поиск уведомлений" placeholder="Текст уведомления или номер задачи" value={query} onChange={e=>setQuery(e.target.value)}/>
   <FilterPresets scope="notices" count={p=>{
    const q=p.query.trim().replace(/^#/,'');
    if(p.filter==='incoming'||p.filter==='outgoing')return (decisions?.[p.filter]??[]).filter(r=>matches(r.reason,r.task_id,q)).length;
    return (p.filter==='new'?ownUnread:items).filter(r=>(p.filter!=='important'||r.important)&&matches(r.body,r.task_id,q)).length;
   }} current={{filter,query}} active={!!query||filter!=='new'}
    reset={()=>{setFilter('new');setQuery('');}} valid={p=>!!decisions||!['incoming','outgoing'].includes(p.filter)}
    apply={p=>{setFilter(p.filter);setQuery(p.query);}}/>
  </div>
  <ActiveFilters items={one('Поиск',query,()=>setQuery(''))}/>
  {approvalFilter&&requests.map(request=>{
   const task=decisions?.tasks.find(task=>task.id===request.task_id);
   return task&&<article className="notice-group" key={request.id}><Bell size={17}/><div>
    <p>{request.type==='deadline'?'Перенос крайнего срока':request.cancel_task?'Отмена задачи':'Приёмка задачи'}</p>
    <button type="button" className="text-button" onClick={()=>open(task.id)}>{task.title} <ArrowUpRight size={14}/></button>
   </div></article>;
  })}
  {!groups.length&&!requests.length&&<p className="personal-empty">{search?'По этому запросу в разделе ничего нет.':filter==='important'?'Важных уведомлений пока нет.':'Уведомлений в этом разделе пока нет.'}</p>}
  {groups.map(rows=>{
   const weekend=rows[0].management_notice?.kind!=='calendar-reminder'&&weekendNoticeRelease(rows[0].created_at);
   const daily=rows.length>1&&rows.every(row=>['workday','work-plan','morning-report'].includes(row.management_notice?.kind??''));
   if(!weekend&&!daily)return renderGroup(rows);
   return <details className="notice-weekend" key={weekend||rows[0].id}>
    <summary>{weekend?'Уведомления за выходные':'Планы и отчёты за день'} · {rows.length}</summary>
    {rows.map(row=>renderGroup([row],row.id))}
    {!readOnly&&rows.some(row=>!row.read_at)&&<button className="text-button notice-weekend-read" disabled={busy} onClick={()=>void mark(rows)}>Прочитать сводку</button>}
   </details>;
  })}
 </section>;
}

export function ImportantNotices({items,open}:{items:Notification[];open:(id:string)=>void}){
 const unread=items.filter(item=>item.important&&!item.read_at);
 if(!unread.length)return null;
 const url='/?view=notifications&filter=important';
 return <section className="panel personal-notices" aria-label="Важные уведомления">
  <div className="panel-heading notice-heading"><h2>Важные уведомления · {unread.length}</h2><a className="text-button" href={url}>Открыть все важные</a></div>
  {groupNotifications(unread,true).slice(0,4).map(rows=>{
   const item=rows[0],weekend=weekendNoticeRelease(item.created_at);
   return <article className="notice-group" key={item.id} data-unread="true">
   <span className="notice-icon"><Bell size={17} aria-hidden="true"/></span>
   {weekend?<div><p>За выходные · {rows.length}</p><a className="text-button" href={url}>Открыть сводку</a></div>:
   <div><small>{moscowTime.format(new Date(item.created_at))} МСК</small><p><TaskReferences text={item.body}/></p>
    {item.task_id?<button type="button" className="text-button" onClick={()=>open(item.task_id!)}>Открыть задачу <ArrowUpRight size={14}/></button>:
     <a className="text-button" href={url}>Открыть уведомление</a>}
   </div>}
  </article>;
  })}
 </section>;
}

const channels=[{label:'Telegram',master:'telegramDigest',topics:'telegramTopics'},{label:'Push',master:'pushEnabled',topics:'pushTopics'}] as const;
type NoticeChannel=typeof channels[number];
const topics=Object.keys(notificationTopics) as NotificationTopic[];
export function NotificationSettings({userId}:{userId:string}){
 const [policy,setPolicy]=useState(false);
 const [pending,setPending]=useState<{channel:NoticeChannel;key:NotificationTopic;locked:boolean}|null>(null);
 const [preferences,setPreferences]=useState<NotificationPreferences|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  let live=true;
  setPreferences(null);setPolicy(false);setPending(null);
  const load=()=>api<NotificationPreferences>('/notifications/preferences').then(value=>{if(live)setPreferences(value);}).catch(e=>{if(live)setError(e.message);});
  void load();
  window.addEventListener('focus',load);
  window.addEventListener('ruspet-push-enabled',load);
  return()=>{live=false;window.removeEventListener('focus',load);window.removeEventListener('ruspet-push-enabled',load);};
 },[userId]);
 const editing=policy&&preferences?.canLock;
 const hasLocks=channels.some(c=>topics.some(key=>preferences?.locks?.[c.topics][key]));
 async function applyRule(){
  if(!pending||!editing)return;
  setBusy(true);setError('');
  try{
   const {channel,key,locked}=pending;
   const result=await api<NotificationPreferences>('/notifications/locks','PUT',{
    channel:channel.topics==='telegramTopics'?'telegram':'push',topic:key,locked
   });
   setPreferences(result);
  }catch(e){setError((e as Error).message);}finally{setBusy(false);setPending(null);}
 }
 async function change(value:NotificationPreferences){
  setBusy(true);setError('');
  try{setPreferences(await api<NotificationPreferences>('/notifications/preferences','PUT',value));}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <section className="panel automation-settings"><h2>Уведомления</h2>
  {error&&<p className="alert error" role="alert">{error}</p>}
  <h3>Обязательные в РУСПЭТ</h3>
  <p>Новые задачи, запросы на согласование, приёмка и фиксированное время всегда видны в системе. Отключить их здесь нельзя.</p>
  <div className="notice-scope">
   <h3>{editing?'Обязательные для всех':'Мои каналы'}</h3>
   {preferences?.canLock&&<button type="button" className="button secondary" disabled={busy} onClick={()=>{setPolicy(!editing);setPending(null);setError('');}}>
    <LockKeyhole size={15}/>{editing?'К моим настройкам':'Обязательные для всех'}
   </button>}
  </div>
  {editing?<p>Отметьте, какие уведомления будут получать все сотрудники. Для доставки нужен подключённый Telegram или разрешение на push на устройстве.</p>:<>
   {hasLocks&&<p className="notice-policy-tip"><LockKeyhole size={15}/> Уведомления с замком обязательны. Они приходят, даже если остальные уведомления канала выключены.</p>}
   <p className="muted">Утром приходит план на сегодня, вечером — на следующий рабочий день. Дневная сводка просрочек относится к крайним срокам. События выходных собираются в понедельник с 09:00 МСК.</p>
  </>}
  {preferences&&<table className="notice-choices">
   <thead><tr><th scope="col">Событие</th>{channels.map(c=><th key={c.master} scope="col" className="notice-channel">{c.label}</th>)}</tr></thead>
   <tbody>{!editing&&<tr className="notice-master"><th scope="row">{hasLocks?'Получать остальные уведомления':'Получать уведомления'}</th>{channels.map(c=><td key={c.master}>
    <input type="checkbox" aria-label={'Получать уведомления · '+c.label} checked={preferences[c.master]}
     disabled={busy} onChange={event=>void change({...preferences,[c.master]:event.target.checked})}/>
   </td>)}</tr>}
   {topics.map(key=><Fragment key={key}><tr>
    <th scope="row">{notificationTopics[key]}</th>
    {channels.map(c=>{
     const locked=!!preferences.locks?.[c.topics][key];
     const label=notificationTopics[key]+' · '+c.label;
     const requested=pending?.key===key&&pending.channel===c?pending.locked:locked;
     return <td key={c.master}>
      <span className="notice-option" title={locked?'Обязательно для всех':undefined}>
       <input type="checkbox" aria-label={(editing?'Обязательно для всех · ':'')+label+(locked&&!editing?' · обязательно':'')}
        checked={editing?requested:locked||(preferences[c.topics][key]??true)}
        disabled={busy||(editing?!!pending:locked||!preferences[c.master])}
        onChange={event=>{
         if(editing){setPending({channel:c,key,locked:event.target.checked});return;}
         const selected=Object.fromEntries(topics.map(topic=>[topic,preferences[c.topics][topic]??true]));
         void change({...preferences,[c.topics]:{...selected,[key]:event.target.checked}});
        }}/>
       {locked&&<LockKeyhole size={14} aria-hidden="true"/>}
      </span>
     </td>;
    })}
   </tr>
   {editing&&pending?.key===key&&<tr><td colSpan={3}><div className="notice-confirm" role="group" aria-label="Подтверждение правила">
    <strong>{notificationTopics[key]} · {pending.channel.label}</strong>
    <span>{pending.locked?'Сделать обязательным для всех сотрудников?':'Снять блокировку и вернуть каждому прежние настройки?'}</span>
    <div><button type="button" className="button primary" disabled={busy} onClick={()=>void applyRule()}>{pending.locked?'Сделать обязательным':'Снять блокировку'}</button>
     <button type="button" className="button secondary" disabled={busy} onClick={()=>setPending(null)}>Отмена</button></div>
   </div></td></tr>}
   </Fragment>)}</tbody>
  </table>}
  {!editing&&<>
  {preferences&&<label>За сколько напоминать о фиксированной задаче
   <select value={preferences.fixedLeadMinutes??30} disabled={busy} onChange={event=>void change({...preferences,fixedLeadMinutes:Number(event.target.value)})}>
    {[5,10,15,30,60,120].map(minutes=><option key={minutes} value={minutes}>{minutes} мин.</option>)}
   </select>
  </label>}
  <DeviceNotifications key={String(preferences?.pushEnabled)} install userId={userId}/>
  <NotificationSound userId={userId}/>
  </>}
 </section>;
}
