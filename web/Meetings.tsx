import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {AudioLines,Mic,Square,X} from 'lucide-react';
import {meetingMaxParts,meetingPartMs,type Meeting,type MeetingListItem} from '../shared/meetings.js';
import {api} from './api.js';
import './meetings.css';

type Capture={
 id:string; stream:MediaStream; recorder?:MediaRecorder; timer?:number;
 parts:Blob[]; sent:number; stopped:boolean; busy:boolean;
};
type MeetingsIndex={items:MeetingListItem[];enabled:boolean};
const path='/owner/meetings';
const mimeTypes=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'];
const date=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Moscow'});

function release(capture:Capture){
 window.clearTimeout(capture.timer);
 capture.stream.getTracks().forEach(track=>track.stop());
}

async function uploadPart(id:string,part:number,audio:Blob){
 const result=await fetch('/api'+path+'/'+id+'/parts/'+part,{
  method:'PUT',credentials:'same-origin',headers:{'Content-Type':audio.type},body:audio,signal:AbortSignal.timeout(45000),
 });
 if(!result.ok){
  const body=await result.json().catch(()=>null);
  throw new Error(body?.error||'Не удалось отправить часть записи.');
 }
}

export function MeetingsButton({mobile=false}:{mobile?:boolean}){
 const [open,setOpen]=useState(false),[index,setIndex]=useState<MeetingsIndex|null>(null);
 const [current,setCurrent]=useState<Meeting|null>(null),[title,setTitle]=useState('');
 const [recording,setRecording]=useState(false),[waiting,setWaiting]=useState(false),[summarizing,setSummarizing]=useState(false);
 const [elapsed,setElapsed]=useState(0),[received,setReceived]=useState(0),[error,setError]=useState('');
 const session=useRef<Capture|null>(null),started=useRef(0);

 useEffect(()=>{
  const blocked=(event:BeforeUnloadEvent)=>{if(session.current){event.preventDefault();event.returnValue='';}};
  window.addEventListener('beforeunload',blocked);
  return()=>{
   window.removeEventListener('beforeunload',blocked);
   const active=session.current;session.current=null;
   if(active){
    if(active.recorder?.state==='recording')active.recorder.stop();
    release(active);
   }
  };
 },[]);
 useEffect(()=>{
  if(!recording)return;
  const timer=window.setInterval(()=>setElapsed(Math.floor((Date.now()-started.current)/1000)),1000);
  return()=>window.clearInterval(timer);
 },[recording]);

 const load=()=>api<MeetingsIndex>(path).then(setIndex);
 function show(){
  setOpen(true);setError('');void load().catch(e=>setError(e.message));
 }
 function close(){
  if(session.current||waiting||summarizing)return;
  setOpen(false);
 }
 async function summary(id:string){
  setSummarizing(true);setError('');
  try{setCurrent(await api<Meeting>(path+'/'+id+'/summary','POST',{}, {timeout:45000}));}
  catch(e){setError((e as Error).message);}
  finally{setSummarizing(false);}
 }
 async function flush(active:Capture){
  if(active.busy||session.current!==active)return;
  active.busy=true;setError('');
  try{
   while(active.sent<active.parts.length){
    await uploadPart(active.id,active.sent,active.parts[active.sent]);
    active.parts[active.sent]=new Blob();
    setReceived(++active.sent);
   }
   if(active.stopped&&!active.recorder){
    if(!active.sent)throw new Error('В записи нет звука. Можно закрыть её и попробовать снова.');
    const saved=await api<Meeting>(path+'/'+active.id+'/finish','POST',{parts:active.sent});
    if(session.current!==active)return;
    session.current=null;setWaiting(false);setCurrent(saved);
    if(saved.transcript)void summary(saved.id);
    void load().catch(()=>{});
   }
  }catch(e){if(session.current===active)setError((e as Error).message);}
  finally{active.busy=false;}
 }
 function stop(active:Capture){
  active.stopped=true;setRecording(false);setWaiting(true);
  window.clearTimeout(active.timer);
  if(active.recorder?.state==='recording')active.recorder.stop();
  else if(!active.recorder){release(active);void flush(active);}
 }
 function segment(active:Capture){
  try{
   const mime=mimeTypes.find(type=>MediaRecorder.isTypeSupported(type));
   const recorder=new MediaRecorder(active.stream,{...(mime?{mimeType:mime}:{}),audioBitsPerSecond:32000});
   active.recorder=recorder;
   const chunks:Blob[]=[];
   recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
   recorder.onerror=()=>stop(active);
   recorder.onstop=()=>{
    if(session.current!==active)return;
    window.clearTimeout(active.timer);
    active.recorder=undefined;
    if(chunks.length)active.parts.push(new Blob(chunks,{type:recorder.mimeType||chunks[0]?.type||'audio/webm'}));
    if(active.parts.length>=meetingMaxParts){active.stopped=true;setRecording(false);setWaiting(true);}
    if(active.stopped)release(active);
    else segment(active);
    void flush(active);
   };
   recorder.start(1000);
   active.timer=window.setTimeout(()=>{if(recorder.state==='recording')recorder.stop();},meetingPartMs);
  }catch{
   active.recorder=undefined;
   stop(active);setError('Не удалось продолжить запись. Уже отправленные части сохранены.');
  }
 }
 async function start(){
  setError('');setWaiting(true);
  let stream:MediaStream|undefined;
  try{
   if(typeof MediaRecorder==='undefined'||!navigator.mediaDevices?.getUserMedia)throw new Error('Запись с микрофона недоступна в этом браузере.');
   stream=await navigator.mediaDevices.getUserMedia({audio:true});
   const created=await api<Meeting>(path,'POST',{id:crypto.randomUUID(),title:title.trim()||'Совещание '+date.format(new Date())});
   const active:Capture={id:created.id,stream,parts:[],sent:0,stopped:false,busy:false};
   session.current=active;
   stream.getAudioTracks().forEach(track=>track.addEventListener('ended',()=>{if(session.current===active&&!active.stopped)stop(active);}));
   setCurrent(created);setReceived(0);setElapsed(0);started.current=Date.now();
   setWaiting(false);setRecording(true);segment(active);
  }catch(e){
   stream?.getTracks().forEach(track=>track.stop());
   setWaiting(false);setError(e instanceof DOMException&&e.name==='NotAllowedError'?'Разрешите доступ к микрофону.':(e as Error).message);
  }
 }
 async function read(id:string){
  setError('');
  try{setCurrent(await api<Meeting>(path+'/'+id));}catch(e){setError((e as Error).message);}
 }
 async function finishSaved(meeting:Meeting){
  setWaiting(true);setError('');
  try{
   const saved=await api<Meeting>(path+'/'+meeting.id+'/finish','POST',{parts:meeting.part_count});
   setCurrent(saved);if(saved.transcript)void summary(saved.id);void load().catch(()=>{});
  }catch(e){setError((e as Error).message);}
  finally{setWaiting(false);}
 }
 async function discardUnsent(active:Capture){
  if(active.busy||!window.confirm('Закрыть запись? На сервере останется только уже распознанный текст.'))return;
  release(active);session.current=null;setWaiting(false);setError('');void read(active.id);void load().catch(()=>{});
 }
 async function remove(meeting:Meeting){
  if(!window.confirm('Удалить расшифровку и тезисы этого совещания?'))return;
  try{await api(path+'/'+meeting.id,'DELETE');setCurrent(null);await load();}
  catch(e){setError((e as Error).message);}
 }
 const active=session.current;
 return <>
  <button type="button" className={mobile?'icon-button meeting-trigger':'button secondary meeting-trigger'}
   aria-label="Совещание" onClick={show}><Mic size={17}/>{!mobile&&<span>Совещание</span>}</button>
  {open&&createPortal(<div className="voice-overlay">
   <section role="dialog" aria-modal="true" aria-labelledby="meeting-title" className="voice-sheet meeting-sheet">
    <div className="voice-heading"><h2 id="meeting-title">Совещание</h2><button type="button" disabled={!!active||waiting||summarizing}
     className="icon-button" aria-label="Закрыть" onClick={close}><X size={21}/></button></div>
    {!active&&!waiting&&!summarizing&&<div className="meeting-start">
     {index?.enabled?<><label>Название<input value={title} maxLength={200} onChange={event=>setTitle(event.target.value)} placeholder="Например, продажи и сроки"/></label>
      <button type="button" className="button primary" onClick={()=>void start()}><Mic size={17}/> Начать запись</button></>:index&&<p>Запись выключена в настройках или не подключён Groq.</p>}
    </div>}
    {recording&&active&&<div role="status" className="voice-live"><AudioLines size={22}/> Идёт запись <strong>{Math.floor(elapsed/60)}:{String(elapsed%60).padStart(2,'0')}</strong>
     <button type="button" className="button secondary" onClick={()=>stop(active)}><Square size={16}/> Остановить</button></div>}
    {active&&<p role="status">Сохранено частей: {received}. {waiting&&!error?'Заканчиваем обработку.':''}</p>}
    {error&&<p className="alert error" role="alert">{error}</p>}
    {active&&error&&<div className="drawer-actions">
     <button type="button" className="button secondary" onClick={()=>void flush(active)}>Повторить отправку</button>
     {active.stopped&&<button type="button" className="text-button" onClick={()=>void discardUnsent(active)}>Оставить сохранённый текст</button>}
    </div>}
    {!active&&waiting&&<p role="status">Подготавливаем запись…</p>}
    {summarizing&&<p role="status">Составляем тезисы…</p>}
    {current&&!active&&<article className="meeting-detail">
     <h3>{current.title}</h3>
     {current.summary&&<><h4>Тезисы</h4><div className="meeting-text">{current.summary}</div></>}
     {current.transcript&&<><h4>Расшифровка</h4><div className="meeting-text">{current.transcript}</div></>}
     {!current.transcript&&<p>Распознанного текста пока нет.</p>}
     <div className="drawer-actions">
      {!current.finished_at&&current.part_count>0&&<button type="button" className="button secondary" disabled={waiting} onClick={()=>void finishSaved(current)}>Завершить по сохранённым частям</button>}
      {current.finished_at&&current.transcript&&!current.summary&&<button type="button" className="button secondary" disabled={summarizing} onClick={()=>void summary(current.id)}>Составить тезисы</button>}
      <button type="button" className="text-button" disabled={waiting||summarizing} onClick={()=>void remove(current)}>Удалить</button>
     </div>
    </article>}
    {!active&&!waiting&&!summarizing&&!!index?.items.length&&<details className="meeting-library"><summary>Прошлые совещания</summary>
     <ul>{index.items.map(meeting=><li key={meeting.id}><button type="button" className="text-button" onClick={()=>void read(meeting.id)}>{meeting.title} · {date.format(new Date(meeting.created_at))}</button></li>)}</ul>
    </details>}
   </section>
  </div>,document.body)}
 </>;
}
