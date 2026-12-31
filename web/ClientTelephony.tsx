import {useEffect,useRef,useState} from 'react';
import {businessDay} from '../shared/queues.js';
import type {TelephonyPage,TelephonyResult,TelephonyRow,TelephonyQuery} from '../shared/telephony.js';
import {api} from './api.js';
import {moscowTimestamp} from './SystemHealth.js';

const label={phone:'По телефону',name:'По названию',manual:'Ручной поиск'};
const message=(e:unknown)=>e instanceof Error?e.message:'Не удалось получить данные.';
function subtitle(row:TelephonyRow){
 if(row.kind==='chat')return row.channel.toUpperCase()+' · сообщений '+row.count;
 const direction=row.incoming?'Входящий':'Исходящий';
 if(row.kind==='sms')return row.incoming?'Входящее SMS':'Исходящее SMS';
 return direction+' звонок'+(row.count?' · '+Math.floor(row.count/60)+':'+String(row.count%60).padStart(2,'0'):'');
}
function initialQuery():TelephonyQuery{
 return {from:businessDay(new Date(Date.now()-6*86400000)),to:businessDay(new Date())};
}
export function ClientTelephony({id,onOpen,blocked,onRefresh}:{id:string;onOpen:(dialogue:string)=>void;blocked:boolean;onRefresh:()=>void}){
 const path='/okb/companies/'+id+'/telephony/';
 const [q,setQ]=useState(initialQuery);
 const [page,setPage]=useState<TelephonyPage>();
 const [chosen,setChosen]=useState<string[]>([]),[confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(''),[error,setError]=useState('');
 const [status,setStatus]=useState<Record<string,string>>({});
 const active=useRef(false);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 const picked=page?.rows.filter(r=>chosen.includes(r.id))??[];
 const verify=picked.some(row=>row.match!=='phone');
 function update(delta:Partial<TelephonyQuery>){
  setQ({...q,...delta});setPage(undefined);setError('');setConfirmed(false);setChosen([]);setStatus({});
 }
 async function search(offset=0){
  if(busy)return;
  setBusy('Ищем звонки и сообщения…');setError('');
  if(!offset)update({});
  try{
   const next=await api<TelephonyPage>(path+'preview','POST',{...q,offset},{timeout:20000});
   if(offset&&page){
    const loaded=new Set(page.rows.map(r=>r.id));
    next.rows=[...page.rows,...next.rows.filter(r=>!loaded.has(r.id))];
    next.excluded+=page.excluded;
    next.warnings=[...new Set([...page.warnings,...next.warnings])];
   }
   setPage(next);
  }catch(e){setError(message(e));}finally{setBusy('');}
 }
 async function save(){
  if(!picked.length||busy||!page)return;
  setError('');
  let n=0;
  for(const row of picked){
   if(!active.current)return;
   setBusy('Сохраняем '+(++n)+' из '+picked.length+(row.kind==='call'?' · распознаём речь…':'…'));
   try{
    const result=await api<TelephonyResult>(path+'import','POST',{...q,id:row.id,proof:row.proof,confirmed},{timeout:140000});
    setPage(current=>current&&({...current,rows:current.rows.map(r=>r.id===row.id?{...r,saved:result.id}:r)}));
    setChosen(items=>items.filter(item=>item!==row.id));
    const note=result.count?(row.kind==='call'?'Готова расшифровка':'Новых сообщений — '+result.count):'Уже сохранено';
    setStatus(prev=>({...prev,[row.id]:[note,result.warning].filter(Boolean).join('. ')}));
   }catch(e){setStatus(prev=>({...prev,[row.id]:message(e)}));}
  }
  setBusy('');setConfirmed(false);
  if(active.current)onRefresh();
 }
 return <details className="automation-log telephony" aria-busy={!!busy}>
  <summary>Загрузить звонки и сообщения</summary>
  <p className="muted">Ищем по названию из ОКБ. Если оно отличается, введите название из телефонии или полный номер. Период до 31 дня.</p>
  <form onSubmit={e=>{e.preventDefault();void search();}}>
   <fieldset disabled={!!busy||blocked}>
    <label>С<input type="date" required value={q.from} max={q.to} onChange={e=>update({from:e.target.value})}/></label>
    <label>По<input type="date" required value={q.to} min={q.from} onChange={e=>update({to:e.target.value})}/></label>
    <label>Канал<select value={q.type||''} onChange={e=>update({type:e.target.value as TelephonyQuery['type']||undefined})}>
     <option value="">Все каналы</option><option value="call">Звонки</option><option value="chat">Чаты</option><option value="sms">SMS</option>
    </select></label>
    <label className="phone-term">Название или телефон<input type="search" maxLength={250} placeholder="Как в карточке ОКБ" value={q.search||''} onChange={e=>update({search:e.target.value})}/></label>
    <button className="button primary" type="submit">Найти</button>
   </fieldset>
  </form>
  {page&&<>
   <div className="phone-count"><strong>{page.company} · найдено {page.rows.length}</strong>
    {!!page.excluded&&<span className="muted">Скрыто без однозначного совпадения — {page.excluded}</span>}</div>
   {page.warnings.map(text=><p role="status" key={text}>{text}</p>)}
   {!page.rows.length&&<p>За этот период совпадений нет. Попробуйте полный номер с кодом страны или название из телефонии.</p>}
   <div className="phone-results">{page.rows.map(row=>{
    const checked=chosen.includes(row.id);
    const reason=row.unavailable||(!page.speech&&row.kind==='call'?'Распознавание отключено':'');
    return <div key={row.id} className="phone-row">
     <label>
      {!row.saved&&!reason&&<input type="checkbox" checked={checked} disabled={!!busy||blocked||(!checked&&chosen.length>=10)} onChange={()=>{
       setConfirmed(false);setChosen(current=>checked?current.filter(k=>k!==row.id):[...current,row.id]);
      }}/>}
      <span><strong>{subtitle(row)}</strong> · {moscowTimestamp(row.at)}
       <small>{[row.company,row.phone,row.manager].filter(Boolean).join(' · ')}</small>
       <small>{label[row.match]}{!row.saved&&reason?' · '+reason:''}</small>
       {status[row.id]&&<small role="status" className={row.saved?'':'error'}>{status[row.id]}</small>}
      </span>
     </label>
     {row.saved&&<button type="button" className="button secondary" disabled={!!busy||blocked} onClick={()=>onOpen(row.saved!)}>{row.kind==='call'?'Открыть расшифровку':'Открыть переписку'}</button>}
    </div>;
   })}</div>
   {page.next!==null&&<button className="button secondary" type="button" disabled={!!busy||blocked} onClick={()=>void search(page.next!)}>Показать ещё</button>}
   {page.rows.some(r=>!r.saved&&!r.unavailable)&&<div className="phone-confirm">
    <small>Выберите до 10 записей. Сохранённый текст увидят сотрудники с доступом к диалогам клиента. Вложения не загружаются.</small>
    {picked.some(r=>r.kind==='call')&&<small>Выбранные записи звонков отправятся в Groq для расшифровки. Аудио в РУСПЭТ не сохраняется.</small>}
    {verify&&<label><input type="checkbox" disabled={!!busy||blocked} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Проверил данные. Эти записи относятся к «{page.company}».</label>}
    <button className="button primary" type="button" disabled={!picked.length||!!busy||blocked||(verify&&!confirmed)} onClick={()=>void save()}>Сохранить в диалогах{picked.length?' · '+picked.length:''}</button>
   </div>}
  </>}
  {busy&&<p role="status">{busy}</p>}
  {error&&<p className="alert error" role="alert">{error}</p>}
 </details>;
}
