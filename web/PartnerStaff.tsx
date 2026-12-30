import {useState} from 'react';
import {api} from './api.js';
import {SearchFilter,matchesFilter} from './SearchFilter.js';
import type {StaffLink,StaffLinks} from '../shared/partner-staff.js';
import './partner-staff.css';

const reasons:Record<string,string>={
 inactive:'Уволен, заблокирован или отсутствует у источника',
 hold:'Связь снята вручную',conflict:'Расходятся данные профилей',missing:'Нет совпадения',
 ambiguous:'Есть однофамильцы',unavailable:'Рабочий профиль отключён'
};
const methodNames={manual:'Вручную',telegram:'Имя и Telegram',name:'Имя и фамилия',hold:'',none:''};
const endpoint='/owner/partner-directory';

export function PartnerStaff(){
 const [info,setInfo]=useState<StaffLinks>();
 const [filter,show]=useState('review'),[search,type]=useState('');
 const [edit,select]=useState<StaffLink>(),[target,pick]=useState('');
 const [busy,work]=useState(false),[error,fail]=useState(''),[note,tell]=useState('');
 const rows=info?.rows??[];
 const choices=info?.choices.filter(o=>!rows.some(r=>r.localId===o.value&&r.ref!==edit?.ref))??[];
 const state=(row:StaffLink)=>!row.issue?'linked':row.issue==='inactive'?'inactive':'review';
 const filtered=rows.filter(r=>(filter==='all'||filter===state(r))&&
  matchesFilter([r.name,r.ref,r.localName,r.department].filter(Boolean).join(' '),search.trim()));
 async function run(method='GET',localId?:string|null){
  if(busy)return;
  if(method==='PUT'){
   const label=choices.find(l=>l.value===localId)?.label;
   if(!edit||!window.confirm((localId?'Связать '+edit.name+' (ID '+edit.ref+') с профилем «'+label+'»?':'Приостановить обмен для '+edit.name+'?')+
    '\nНазначения в ранее созданных задачах останутся прежними.'))return;
  }
  work(true);fail('');tell('');
  try{
   const next=await api<StaffLinks|{active:number;matched:number;unmapped:number}>(endpoint,method,
    method==='PUT'?{ref:edit?.ref,revision:edit?.revision,localId}:method==='POST'?{}:undefined);
   if('rows' in next){
    setInfo(next);select(undefined);
    if(method==='PUT')tell(localId?'Связь сохранена':'Обмен приостановлен');
    if(method==='POST')tell('Справочники сверены');
   }else tell('Доступ к согласованиям · '+next.active+' · сопоставлено в РУСПЭТ · '+next.matched+' · без привязки · '+next.unmapped);
  }catch(e){fail((e as Error).message);}
  finally{work(false);}
 }
 const stamp=Math.max(...rows.map(r=>Date.parse(r.checked)));
 return <section className="partner-directory">
  <div className="drawer-actions">
   <button type="button" className="button secondary" disabled={busy} aria-expanded={!!info}
    onClick={()=>info?setInfo(undefined):void run()}>{info?'Свернуть список':'Сверить сотрудников с согласованиями'}</button>
   {info&&<button type="button" className="button secondary" disabled={busy} onClick={()=>void run('POST')}>Обновить из согласований</button>}
   {(note||busy)&&<span role="status">{busy?'Проверяем…':note}</span>}
  </div>
  {error&&<p role="alert" className="red-text">{error}</p>}
  {info&&<>
   <p>Привязка определяет постановщика и исполнителя по ID в согласованиях. Права входа остаются прежними.</p>
   <small>Автосверка каждые 30 минут. {Number.isFinite(stamp)&&'Последняя проверка '+new Date(stamp).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК'}</small>
   {Date.now()-stamp>=7200000&&<p className="red-text">Справочник устарел. До успешной сверки новые задачи ждут повторной отправки.</p>}
   <div className="partner-controls">
    {Object.entries({review:'На сверку',linked:'Связаны',inactive:'Неактивны',all:'Все'}).map(([id,label])=>
     <button type="button" key={id} className={'button '+(filter===id?'primary':'secondary')} aria-pressed={filter===id}
      onClick={()=>{show(id);select(undefined);}}>{label} · {id==='all'?rows.length:rows.filter(r=>state(r)===id).length}</button>)}
    <input type="search" aria-label="Поиск по ID или имени" placeholder="ID, имя или отдел" value={search}
     onChange={e=>{type(e.target.value);if(e.target.value)show('all');select(undefined);}}/>
   </div>
   {edit&&<div className="partner-choice">
    <strong>{edit.name} · ID {edit.ref}</strong>
    <SearchFilter options={choices} label="Рабочий профиль РУСПЭТ" value={target} onChange={pick} disabled={busy} placeholder="Найти сотрудника"/>
    <div className="drawer-actions">
     <button type="button" className="button primary" disabled={!target||busy} onClick={()=>void run('PUT',target)}>Связать</button>
     {(edit.localId||!edit.issue)&&<button type="button" className="button secondary" disabled={busy} onClick={()=>void run('PUT',null)}>Снять привязку</button>}
     <button type="button" className="text-button" onClick={()=>select(undefined)}>Отмена</button>
    </div>
   </div>}
   <div className="partner-rows">
    {!filtered.length&&<p>{search?'Совпадений нет':filter==='review'?'Нет сотрудников, требующих сверки.':'В группе нет сотрудников.'}</p>}
    {filtered.map(r=><div key={r.ref}>
     <span><b>{r.name||'Имя не указано'}</b><small>ID {r.ref} · {r.department||'Без отдела'}</small></span>
     <span>{r.localName||'—'}<small className={state(r)==='review'?'red-text':''}>{r.issue?reasons[r.issue]:methodNames[r.method]}</small></span>
     {state(r)!=='inactive'&&<button className="text-button" type="button" disabled={busy}
      onClick={e=>{select(r);pick(choices.some(l=>l.value===r.localId)?r.localId??'':'');
       const panel=e.currentTarget.closest('.partner-directory');
       requestAnimationFrame(()=>panel?.querySelector('.partner-choice')?.scrollIntoView({block:'nearest'}));}}>
      {r.localId?'Изменить':'Выбрать профиль'}</button>}
    </div>)}
   </div>
  </>}
 </section>;
}
