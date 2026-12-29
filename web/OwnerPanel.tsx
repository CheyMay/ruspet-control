import {HelpHint} from './HelpHint.js';
import {useEffect,useState} from 'react';
import {api} from './api.js';
import type {User} from '../shared/types.js';
import type {OwnerControls} from '../shared/owner-controls.js';
import type {IncomingStatus} from '../shared/incoming-status.js';

const receiptState={off:'Источник не подключён',invalid:'Проверьте файл настроек источника',
 setup:'Ожидаем сверку сотрудников. Вход и приём задач пока выключены.',
 unavailable:'База данных недоступна',waiting:'Настройки загружены, событий пока нет',received:'Есть принятые события'};

const controls=[
 ['web_voice','Голосовые на сайте'],
 ['telegram_voice','Голосовые в Telegram'],
 ['meetings','Запись новых совещаний'],
] as const;
const links=[
 ['staff','Сотрудники и входы'],['registrations','Заявки'],['creator-views','Доступ по постановщику'],
 ['rules','Согласования и контроль'],['notices','Уведомления'],['telegram','Telegram'],['automation','Расписание отчётов'],['bitrix-exchange','Обмен с Битриксом'],['system','Система и подключения'],
 ['pet-gifts','Скины ПЭТи'],['project-documents','Документы проекта']
] as const;

export function OwnerPanel({navigate,refresh}:{navigate:(target:string)=>void;refresh:()=>Promise<unknown>}){
 const [incoming,setIncoming]=useState<IncomingStatus>();
 const [checkFailed,setCheckFailed]=useState(false);
 const [directory,setDirectory]=useState(''),[checking,setChecking]=useState(false);
 const [settings,setSettings]=useState<OwnerControls|null>(null),[people,setPeople]=useState<User[]>([]);
 const [selected,setSelected]=useState(''),[query,setQuery]=useState('');
 const [analytics,setAnalytics]=useState<'role'|'sales'|'company'>('role'),[undo,setUndo]=useState(false);
 const [working,setWorking]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const person=people.find(item=>item.id===selected);
 const matches=people.filter(item=>item.id===selected||item.name.toLocaleLowerCase('ru-RU').includes(query.trim().toLocaleLowerCase('ru-RU')));
 async function load(){
  setCheckFailed(false);setIncoming(undefined);
  void api<IncomingStatus>('/owner/incoming-status').then(setIncoming).catch(()=>setCheckFailed(true));
  const [values,profiles]=await Promise.all([api<OwnerControls>('/owner/controls'),api<User[]>('/system/access')]);
  setSettings(values);setPeople(profiles.filter(item=>!item.root_access));
 }
 useEffect(()=>{void load().catch(e=>setError(e.message));},[]);
 function select(id:string){
  setSelected(id);setMessage('');
  const row=people.find(item=>item.id===id);
  setAnalytics(row?.company_analytics_access?'company':row?.sales_analytics_access?'sales':'role');
  setUndo(row?.role==='admin'&&!!row.staff_undo_access);
 }
 async function save(change:()=>Promise<void>){
  setWorking(true);setError('');setMessage('');
  try{await change();setMessage('Сохранено');await refresh();}
  catch(e){setError((e as Error).message);}
  finally{setWorking(false);}
 }
 return <section className="panel automation-settings">
  <div className="panel-heading"><h2>Управление системой</h2><button className="button secondary" type="button" disabled={working}
   onClick={()=>{setSelected('');setError('');void load().catch(e=>setError(e.message));}}>Обновить</button></div>
  {error&&<p className="alert error" role="alert">{error}</p>}
  {message&&<p role="status">{message}</p>}
  <h3>Входящий обмен <HelpHint text="Показаны принятые события по текущему источнику. Обновление читает журнал без повторной отправки."/></h3>
  {checkFailed&&<p role="alert">Не удалось проверить входящий обмен.</p>}
  {incoming&&<div className="settings-fields">{(['tasks','dialogues'] as const).map(kind=>{
   const info=incoming[kind];
   return <div key={kind}><strong>{kind==='tasks'?'Задачи из согласований':'Диалоги с клиентами'}</strong>
    <p>{receiptState[info.state]}</p>
    {info.lastAt&&<p>Принято событий · {info.received} · последнее {new Date(info.lastAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})} МСК</p>}
    {!!info.pending&&<p>{kind==='tasks'?'Ждут подтверждения внешней системы':'В обработке'} · {info.pending}</p>}
    {!!info.attention&&<p className="red-text">Требуют проверки · {info.attention}</p>}
    {kind==='dialogues'&&!incoming.audioConfigured&&<p>Для расшифровки звонков подключите Groq.</p>}
   </div>;
  })}</div>}
  {incoming&&incoming.tasks.state!=='off'&&<div className="drawer-actions">
   <button type="button" className="button secondary" disabled={checking} onClick={async()=>{
    setChecking(true);setDirectory('');
    try{
     const d=await api<{active:number;matched:number;unmapped:number}>('/owner/partner-directory');
     setDirectory('Доступ к согласованиям · '+d.active+' · сопоставлено в РУСПЭТ · '+d.matched+' · без привязки · '+d.unmapped);
    }catch(error){setDirectory((error as Error).message);}
    finally{setChecking(false);}
   }}>{checking?'Проверяем…':'Сверить сотрудников с согласованиями'}</button>
   {directory&&<span role="status">{directory}</span>}
  </div>}
  <h3>Перейти к настройкам</h3>
  <div className="drawer-actions">{links.map(([id,label])=><button type="button" className="button secondary" key={id}
   onClick={()=>navigate(id)}>{label}</button>)}</div>
  {settings&&<form onSubmit={event=>{event.preventDefault();void save(async()=>setSettings(await api('/owner/controls','PUT',settings)));}}>
   <h3>Голос и совещания <HelpHint text="Здесь меняется доступ к записи для всей компании. Голосовые в Telegram и на сайте включаются отдельно."/></h3>
   <div className="settings-fields">{controls.map(([field,label])=><label key={field} className="calendar-step-check">
    <input type="checkbox" checked={settings[field]} disabled={working} onChange={event=>setSettings({...settings,[field]:event.target.checked})}/>{label}
   </label>)}</div>
   <div className="drawer-actions"><button type="submit" className="button primary" disabled={working}>Сохранить переключатели</button></div>
  </form>}
  <form onSubmit={event=>{event.preventDefault();if(!person)return;void save(async()=>{
   const updated=await api<User>('/owner/staff-permissions/'+encodeURIComponent(person.id),'PUT',{version:person.version,analytics,undo});
   setPeople(items=>items.map(item=>item.id===updated.id?updated:item));
  });}}>
   <h3>Дополнительные права сотрудника <HelpHint text="Сначала выберите сотрудника. Можно изменить доступ к аналитике или разрешить отмену действий за текущий день без смены роли."/></h3>
   <div className="settings-fields">
    <label>Найти по имени<input value={query} onChange={event=>setQuery(event.target.value)} placeholder="Имя или фамилия"/></label>
    <label>Сотрудник<select value={selected} onChange={event=>select(event.target.value)}>
     <option value="">Выберите сотрудника</option>{matches.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    {person&&<>
     <label>Аналитика<select value={analytics} disabled={working} onChange={event=>setAnalytics(event.target.value as typeof analytics)}>
      <option value="role">По роли</option><option value="sales">Продажи</option><option value="company">Вся компания</option>
     </select></label>
     {person.role==='admin'&&<label className="calendar-step-check"><input type="checkbox" checked={undo} disabled={working}
      onChange={event=>setUndo(event.target.checked)}/> Отмена действий сотрудников за сегодня</label>}
    </>}
   </div>
   <div className="drawer-actions"><button type="submit" className="button primary" disabled={!person||working}>Сохранить права</button></div>
  </form>
 </section>;
}
