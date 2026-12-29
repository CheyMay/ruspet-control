import {readFilterSelection,writeFilterSelection} from './remembered-filter.js';
import {ActiveFilters,one,many,shortDate} from './ActiveFilters.js';
import {FilterPresets} from './TaskFilterPresets.js';
import {EmployeeFilter} from './SearchFilter.js';
import type {Task,User} from '../shared/types.js';
import {Minus,Pause,Play} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {AudioLines,Download,Mic,Square,X} from 'lucide-react';
import {meetingMaxParts,meetingPartMs,type Meeting,type MeetingListItem} from '../shared/meetings.js';
import {ApiError,api} from './api.js';
import {
 countMeetingParts,listMeetingDrafts,lockMeetingDraft,readMeetingPart,removeMeetingDraft,
 saveMeetingChunk,saveMeetingDraft,type MeetingDraft,
} from './meeting-drafts.js';
import './meetings.css';

type Capture={
 draft:MeetingDraft; unlock:()=>void; stream?:MediaStream; recorder?:MediaRecorder; timer?:number;
 ready:number; sent:number; stopped:boolean; pausedAt?:number; busy:boolean; meeting?:Meeting;
 unsaved?:{part:number;audio:Blob};
};
type MeetingsIndex={items:MeetingListItem[];enabled:boolean;hasMore?:boolean};
const path='/owner/meetings';
const mimeTypes=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'];
const date=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Moscow'});
export type MeetingRequest={meetingId?:string;task?:Pick<Task,'id'|'title'>};

function releaseMicrophone(capture:Capture){
 window.clearTimeout(capture.timer);
 capture.stream?.getTracks().forEach(track=>track.stop());
 capture.stream=undefined;
}

async function uploadPart(id:string,part:number,audio:Blob){
 try{
  const result=await fetch('/api'+path+'/'+id+'/parts/'+part,{
   method:'PUT',credentials:'same-origin',headers:{'Content-Type':audio.type},body:audio,signal:AbortSignal.timeout(45000),
  });
  const body=await result.json().catch(()=>null);
  if(!result.ok)throw new ApiError(body?.error||'Не удалось отправить часть записи.',result.status);
  const received:number=body?.received;
  if(!Number.isInteger(received)||received<=part||received>meetingMaxParts){
   throw new ApiError('Сервис не подтвердил получение части записи. Повторите отправку.');
  }
  return received;
 }catch(error){
  if(error instanceof ApiError)throw error;
  throw new ApiError('Связь прервалась или сервис не ответил. Повторите отправку записи.');
 }
}

async function openServerMeeting(draft:MeetingDraft){
 try{return await api<Meeting>(path+'/'+draft.id,'GET',undefined,{timeout:12000});}
 catch(error){
  if(!(error instanceof ApiError)||error.status!==404)throw error;
  return api<Meeting>(path,'POST',{id:draft.id,title:draft.title,ownerId:draft.ownerId,participants:draft.participants,taskId:draft.taskId},{timeout:12000});
 }
}
const audioPart=(capture:Capture,part:number)=>capture.unsaved?.part===part?capture.unsaved.audio:readMeetingPart(capture.draft.id,part);
const extension=(audio:Blob)=>audio.type.includes('mp4')?'m4a':audio.type.includes('ogg')?'ogg':'webm';

export function MeetingsButton({ownerId,mobile=false,request,onChange}:{ownerId:string;mobile?:boolean;request?:MeetingRequest|null;onChange?:()=>void}){
 const [paused,setPaused]=useState(false),[people,setPeople]=useState<Pick<User,'id'|'name'|'position'|'branch_id'>[]>([]);
 const [participants,setParticipants]=useState<string[]>([]),[sharing,setSharing]=useState<string[]|null>(null);
 const [open,setOpen]=useState(false),[index,setIndex]=useState<MeetingsIndex|null>(null);
 const [drafts,setDrafts]=useState<MeetingDraft[]|null>(null);
 const [current,setCurrent]=useState<Meeting|null>(null),[title,setTitle]=useState('');
 const [taskContext,setTaskContext]=useState<MeetingRequest['task']>();
 const [recording,setRecording]=useState(false),[stopping,setStopping]=useState(false);
 const [waiting,setWaiting]=useState(false),[uploading,setUploading]=useState(false),[summarizing,setSummarizing]=useState(false);
 const [elapsed,setElapsed]=useState(0),[stored,setStored]=useState(0),[received,setReceived]=useState(0),[error,setError]=useState('');
 const session=useRef<Capture|null>(null),started=useRef(0),mounted=useRef(false);

 useEffect(()=>{
  mounted.current=true;
  const blocked=(event:BeforeUnloadEvent)=>{
   const active=session.current;
   if(active&&(active.recorder||active.unsaved)){event.preventDefault();event.returnValue='';}
  };
  const online=()=>{const active=session.current;if(active?.ready)void flush(active);};
  window.addEventListener('beforeunload',blocked);
  window.addEventListener('online',online);
  return()=>{
   mounted.current=false;
   window.removeEventListener('beforeunload',blocked);
   window.removeEventListener('online',online);
   const active=session.current;session.current=null;
   if(!active)return;
   active.stopped=true;
   if(active.recorder?.state==='recording')active.recorder.stop();
   releaseMicrophone(active);
   if(!active.busy&&!active.recorder)active.unlock();
  };
 },[ownerId]);
 useEffect(()=>{
  if(!recording||paused)return;
  const timer=window.setInterval(()=>setElapsed(Math.floor((Date.now()-started.current)/1000)),1000);
  return()=>window.clearInterval(timer);
 },[recording,paused]);

 const load=()=>api<MeetingsIndex>(path,'GET',undefined,{timeout:12000}).then(setIndex);
 const loadDrafts=()=>listMeetingDrafts(ownerId).then(setDrafts);
 function show(next?:MeetingRequest){
  if(!session.current&&!waiting&&!uploading&&!summarizing){
   setTaskContext(next?.task);
   if(next?.task){setCurrent(null);setTitle(('Совещание · '+next.task.title).slice(0,200));setParticipants([]);}
   else if(taskContext){setTitle('');setParticipants([]);}
   if(next?.meetingId)void read(next.meetingId);
  }
  setOpen(true);setError('');
  void loadDrafts().catch(()=>setError('Не удалось открыть хранилище записей в браузере.'));
  void load().catch(e=>setError(e.message));
  void api<typeof people>(path+'/people').then(setPeople).catch(e=>setError(e.message));
 }
 useEffect(()=>{if(request)show(request);},[request]);
 function detach(active:Capture){
  session.current=null;
  if(!active.busy&&!active.recorder)active.unlock();
 }
 function close(){
  const active=session.current;
  if(active&&(active.recorder||active.busy||active.unsaved)||waiting||summarizing)return;
  if(active){detach(active);void loadDrafts().catch(()=>{});}
  setOpen(false);
 }
 async function summary(id:string){
  setSummarizing(true);setError('');
  try{setCurrent(await api<Meeting>(path+'/'+id+'/summary','POST',{}, {timeout:45000}));}
  catch(e){setError((e as Error).message);}
  finally{setSummarizing(false);}
 }
 async function flush(active:Capture){
  if(active.busy||session.current!==active||!active.ready&&!active.stopped)return;
  if(!active.ready){setError('В черновике пока нет звука.');return;}
  if(!navigator.onLine){setError('Нет связи. Запись можно отправить после восстановления интернета.');return;}
  active.busy=true;setUploading(true);setError('');
  try{
   const meeting=active.meeting??=await openServerMeeting(active.draft);
   active.sent=Math.max(active.sent,meeting.part_count);
   if(session.current!==active)return;
   setReceived(active.sent);
   while(session.current===active&&active.sent<active.ready){
    const audio=await audioPart(active,active.sent);
    if(!audio)throw new Error('В браузере отсутствует часть записи. Доступное аудио можно скачать.');
    if(session.current!==active)return;
    active.sent=await uploadPart(active.draft.id,active.sent,audio);
    if(session.current===active)setReceived(active.sent);
   }
   if(session.current!==active||!active.stopped||active.recorder)return;
   const saved=await api<Meeting>(path+'/'+active.draft.id+'/finish','POST',{parts:active.ready},{timeout:15000});
   if(!saved.finished_at||saved.part_count!==active.ready){
    throw new Error('На сервере завершена другая версия записи. Скачайте аудио из браузера.');
   }
   const draftCleanupFailed=!!saved.transcript&&await removeMeetingDraft(active.draft.id).then(()=>false,()=>true);
   if(session.current!==active)return;
   setUploading(false);detach(active);setCurrent(saved);onChange?.();
   if(saved.transcript)void summary(saved.id);
   if(draftCleanupFailed)setError('Расшифровка сохранена. Локальную копию можно удалить из списка черновиков.');
   void loadDrafts().catch(()=>{});void load().catch(()=>{});
  }catch(e){if(session.current===active)setError((e as Error).message);}
  finally{
   active.busy=false;
   if(session.current===active)setUploading(false);
   else if(!active.recorder)active.unlock();
  }
 }
 function stop(active:Capture){
  if(active.stopped)return;
  active.stopped=true;setRecording(false);setPaused(false);setStopping(!!active.recorder);
  window.clearTimeout(active.timer);
  if(active.recorder?.state==='recording')active.recorder.stop();
  else if(!active.recorder){releaseMicrophone(active);void flush(active);}
 }
 function pause(active:Capture){
  if(active.stopped||active.pausedAt)return;
  active.pausedAt=Date.now();setPaused(true);setStopping(!!active.recorder);
  window.clearTimeout(active.timer);
  active.stream?.getAudioTracks().forEach(track=>{track.enabled=false;});
  if(active.recorder?.state==='recording')active.recorder.stop();
 }
 function continueRecording(active:Capture){
  if(active.stopped||!active.pausedAt||active.recorder)return;
  started.current+=Date.now()-active.pausedAt;
  active.pausedAt=undefined;setPaused(false);
  active.stream?.getAudioTracks().forEach(track=>{track.enabled=true;});
  segment(active);
 }
 function segment(active:Capture){
  try{
   const mime=mimeTypes.find(type=>MediaRecorder.isTypeSupported(type));
   const recorder=new MediaRecorder(active.stream!,{...(mime?{mimeType:mime}:{}),audioBitsPerSecond:32000});
   active.recorder=recorder;
   const part=active.ready,chunks:Blob[]=[];
   let writing=Promise.resolve(),failed=false;
   recorder.ondataavailable=({data})=>{
    if(!data.size)return;
    const sequence=chunks.push(data)-1;
    writing=writing.then(async()=>{
     if(failed)return;
     try{
      await saveMeetingChunk({id:active.draft.id,part,sequence,mime:recorder.mimeType||data.type||'audio/webm',audio:data});
      if(session.current===active)setStored(part+1);
     }catch{
      failed=true;
      if(session.current===active)stop(active);
     }
    });
   };
   recorder.onerror=()=>stop(active);
   recorder.onstop=async()=>{
    window.clearTimeout(active.timer);
    await writing;
    active.recorder=undefined;
    if(chunks.length){
     active.ready=part+1;
     if(failed)active.unsaved={part,audio:new Blob(chunks,{type:recorder.mimeType||chunks[0].type||'audio/webm'})};
    }
    if(session.current!==active){
     releaseMicrophone(active);
     if(!active.busy)active.unlock();
     return;
    }
    if(active.ready>=meetingMaxParts){active.stopped=true;setRecording(false);setPaused(false);}
    if(active.stopped){releaseMicrophone(active);setStopping(false);}
    else if(active.pausedAt)setStopping(false);
    else segment(active);
    void flush(active);
   };
   recorder.start(2000);
   active.timer=window.setTimeout(()=>{if(recorder.state==='recording')recorder.stop();},meetingPartMs);
  }catch{
   active.recorder=undefined;
   stop(active);setError('Запись с микрофона прервалась. Собранные части доступны в черновике.');
  }
 }
 async function start(){
  if(session.current)return;
  setError('');setWaiting(true);
  let stream:MediaStream|undefined,unlock:(()=>void)|undefined;
  try{
   if(typeof MediaRecorder==='undefined'||!navigator.mediaDevices?.getUserMedia)throw new Error('Запись с микрофона недоступна в этом браузере.');
   stream=await navigator.mediaDevices.getUserMedia({audio:true});
   const draft={id:crypto.randomUUID(),ownerId,title:title.trim()||'Совещание '+date.format(new Date()),createdAt:new Date().toISOString(),participants,taskId:taskContext?.id};
   unlock=await lockMeetingDraft(draft.id);
   await saveMeetingDraft(draft).catch(()=>{throw new Error('Не удалось открыть хранилище аудио. Разрешите браузеру сохранять данные сайта.');});
   if(!mounted.current){stream.getTracks().forEach(track=>track.stop());unlock();return;}
   const active:Capture={draft,unlock,stream,ready:0,sent:0,stopped:false,busy:false};
   session.current=active;
   stream.getAudioTracks().forEach(track=>track.addEventListener('ended',()=>{if(session.current===active)stop(active);}));
   setTitle('');setParticipants([]);setCurrent(null);setReceived(0);setStored(0);setElapsed(0);started.current=Date.now();
   setRecording(true);segment(active);
  }catch(e){
   stream?.getTracks().forEach(track=>track.stop());
   unlock?.();setError(e instanceof DOMException&&e.name==='NotAllowedError'?'Разрешите доступ к микрофону.':(e as Error).message);
  }finally{setWaiting(false);}
 }
 async function resume(draft:MeetingDraft){
  setWaiting(true);setError('');
  let unlock:(()=>void)|undefined;
  try{
   unlock=await lockMeetingDraft(draft.id);
   const ready=await countMeetingParts(draft.id);
   if(!ready)throw new Error('В черновике пока нет звука.');
   if(!mounted.current){unlock();return;}
   const active:Capture={draft,unlock,ready,sent:0,stopped:true,busy:false};
   session.current=active;
   setCurrent(null);setStored(ready);setReceived(0);
   void flush(active);
  }catch(e){unlock?.();setError((e as Error).message);}
  finally{setWaiting(false);}
 }
 async function download(draft:MeetingDraft,active?:Capture){
  setWaiting(true);
  try{
   const count=active?.ready??await countMeetingParts(draft.id);
   const files:Record<string,Uint8Array>={};
   for(let part=0;part<count;part++){
    const audio=await (active?audioPart(active,part):readMeetingPart(draft.id,part));
    if(audio)files[String(part+1).padStart(3,'0')+'.'+extension(audio)]=new Uint8Array(await audio.arrayBuffer());
   }
   if(!Object.keys(files).length)throw new Error('В черновике пока нет звука.');
   const {zipSync}=await import('fflate');
   const url=URL.createObjectURL(new Blob([new Uint8Array(zipSync(files,{level:0}))],{type:'application/zip'}));
   const link=document.createElement('a');
   link.href=url;link.download='meeting-'+draft.createdAt.slice(0,10)+'-'+draft.id.slice(0,8)+'.zip';
   link.click();window.setTimeout(()=>URL.revokeObjectURL(url),30_000);
  }catch(e){setError((e as Error).message);}
  finally{setWaiting(false);}
 }
 async function discard(draft:MeetingDraft){
  if(!window.confirm('Удалить аудио этого черновика из браузера?'))return;
  setWaiting(true);setError('');
  let unlock:(()=>void)|undefined;
  try{
   unlock=await lockMeetingDraft(draft.id);
   await removeMeetingDraft(draft.id);await loadDrafts();
  }catch(e){setError((e as Error).message);}
  finally{unlock?.();setWaiting(false);}
 }
 async function read(id:string){
  setError('');
  try{setCurrent(await api<Meeting>(path+'/'+id));setSharing(null);}catch(e){setError((e as Error).message);}
 }
 async function finishSaved(meeting:Meeting){
  setWaiting(true);setError('');
  try{
   const saved=await api<Meeting>(path+'/'+meeting.id+'/finish','POST',{parts:meeting.part_count});
   setCurrent(saved);onChange?.();if(saved.transcript)void summary(saved.id);void load().catch(()=>{});
  }catch(e){setError((e as Error).message);}
  finally{setWaiting(false);}
 }
 async function remove(meeting:Meeting){
  if(!window.confirm('Удалить расшифровку и тезисы этого совещания?'))return;
  try{await api(path+'/'+meeting.id,'DELETE');setCurrent(null);await load();onChange?.();}
  catch(e){setError((e as Error).message);}
 }
 const active=session.current;
 const disabled=waiting||uploading||summarizing;
 const visibleDrafts=drafts?.filter(draft=>draft.id!==active?.draft.id);
 return <>
  <button type="button" className={mobile?'icon-button meeting-trigger':'button secondary meeting-trigger'}
   aria-label="Совещание" onClick={()=>show()}><Mic size={17}/>{!mobile&&<span>{paused?'Запись на паузе':recording?'Идёт запись':'Совещание'}</span>}</button>
  {open&&createPortal(<div className="meeting-dock">
   <section role="dialog" aria-modal="false" aria-labelledby="meeting-title" className="voice-sheet meeting-sheet">
    <div className="voice-heading"><h2 id="meeting-title">Совещания</h2><div className="drawer-actions">
     <button type="button" className="icon-button" aria-label="Свернуть совещание" onClick={()=>setOpen(false)}><Minus size={20}/></button>
     <button type="button" disabled={recording||stopping||disabled||!!active?.unsaved} className="icon-button" aria-label="Закрыть" onClick={close}><X size={21}/></button>
    </div></div>
    {!active&&!disabled&&<div className="meeting-start">
     {index?.enabled?<><label>Название<input value={title} maxLength={200} onChange={event=>setTitle(event.target.value)} placeholder="Например, продажи и сроки"/></label>
      <EmployeeFilter label="Участники совещания" people={people.filter(person=>person.id!==ownerId)} values={participants}
       empty={{value:'all',label:'Выбрать участников'}} onChange={setParticipants}/>
      <button type="button" className="button primary" disabled={participants.length>50} onClick={()=>void start()}><Mic size={17}/> Начать запись</button></>:index&&<p>Запись выключена в настройках или не подключён Groq.</p>}
    </div>}
    {recording&&active&&<div role="status" className="voice-live"><AudioLines size={22}/> {paused?'На паузе':'Идёт запись'} <strong>{Math.floor(elapsed/60)}:{String(elapsed%60).padStart(2,'0')}</strong>
     <button type="button" className="button secondary" disabled={stopping} onClick={()=>paused?continueRecording(active):pause(active)}>
      {paused?<><Play size={16}/> Продолжить</>:<><Pause size={16}/> Пауза</>}
     </button>
     <button type="button" className="button secondary" onClick={()=>stop(active)}><Square size={16}/> Остановить</button></div>}
    {active&&<p role="status">Частей в браузере {stored} · Обработано {received}. {stopping?'Сохраняем последнюю часть.':uploading?'Отправляем запись.':''}</p>}
    {active?.unsaved&&<p className="alert error" role="alert">Браузер не смог сохранить последнюю часть. Оставьте вкладку открытой до отправки или скачайте аудио.</p>}
    {error&&<p className="alert error" role="alert">{error}</p>}
    {active&&!recording&&!stopping&&!uploading&&<div className="drawer-actions">
     <button type="button" className="button primary" disabled={waiting||!active.ready} onClick={()=>void flush(active)}>Повторить отправку</button>
     <button type="button" className="button secondary" disabled={waiting||!active.ready} onClick={()=>void download(active.draft,active)}><Download size={16}/> Скачать аудио</button>
    </div>}
    {active&&recording&&error&&<button type="button" className="button secondary" disabled={uploading} onClick={()=>void flush(active)}>Повторить отправку</button>}
    {summarizing&&<p role="status">Составляем тезисы…</p>}
    {!active&&!!visibleDrafts?.length&&<section className="meeting-drafts">
     <h3>Записи на этом устройстве</h3>
     <ul>{visibleDrafts.map(draft=><li key={draft.id}>
      <strong>{draft.title}</strong><small>{date.format(new Date(draft.createdAt))}</small>
      <div className="drawer-actions">
       {index?.items.some(meeting=>meeting.id===draft.id&&meeting.finished_at)
        ?<button type="button" className="button secondary" disabled={disabled} onClick={()=>void read(draft.id)}>Открыть совещание</button>
        :<button type="button" className="button secondary" disabled={disabled} onClick={()=>void resume(draft)}>Продолжить обработку</button>}
       <button type="button" className="text-button" disabled={disabled} onClick={()=>void download(draft)}>Скачать аудио</button>
       <button type="button" className="text-button" disabled={disabled} onClick={()=>void discard(draft)}>Удалить черновик</button>
      </div>
     </li>)}</ul>
    </section>}
    {current&&!active&&<article className="meeting-detail">
     <h3>{current.title}</h3>
     {current.summary&&<><h4>Тезисы</h4><div className="meeting-text">{current.summary}</div></>}
     {current.transcript&&<><h4>Расшифровка</h4><div className="meeting-text">{current.transcript}</div></>}
     {!current.transcript&&<p>{current.finished_at?'Речь не удалось распознать.':'Распознанного текста пока нет.'}
      {current.finished_at&&visibleDrafts?.some(draft=>draft.id===current.id)&&' Аудио можно скачать в разделе «Записи на этом устройстве».'}</p>}
     {current.canManage&&<details className="meeting-library">
      <summary>Участники · {current.participants.length}</summary>
      <EmployeeFilter label="Кому доступна расшифровка" values={sharing??current.participants}
       empty={{value:'all',label:'Выбрать участников'}} people={people.filter(person=>person.id!==ownerId)} onChange={setSharing}/>
      <button type="button" className="button secondary" disabled={disabled||!sharing||sharing.length>50} onClick={async()=>{
       setWaiting(true);setError('');
       try{setCurrent(await api<Meeting>(path+'/'+current.id+'/participants','PUT',{participants:sharing}));setSharing(null);}
       catch(e){setError((e as Error).message);}finally{setWaiting(false);}
      }}>Сохранить участников</button>
     </details>}
     {current.canManage&&<div className="drawer-actions">
      {!current.finished_at&&current.part_count>0&&drafts&&!drafts.some(draft=>draft.id===current.id)&&<button type="button" className="button secondary" disabled={disabled} onClick={()=>void finishSaved(current)}>Завершить по сохранённым частям</button>}
      {current.finished_at&&current.transcript&&!current.summary&&<button type="button" className="button secondary" disabled={disabled} onClick={()=>void summary(current.id)}>Составить тезисы</button>}
      <button type="button" className="text-button" disabled={disabled||drafts?.some(draft=>draft.id===current.id)} onClick={()=>void remove(current)}>Удалить</button>
     </div>}
    </article>}
    {!active&&!disabled&&!!index?.items.length&&<details className="meeting-library"><summary>Прошлые совещания</summary>
     <ul>{index.items.map(meeting=><li key={meeting.id}><button type="button" className="text-button" onClick={()=>void read(meeting.id)}>{meeting.title} · {date.format(new Date(meeting.created_at))}</button></li>)}</ul>
    </details>}
   </section>
  </div>,document.body)}
 </>;
}

export function MeetingList({task,refresh,open,people=[]}:{people?:User[];task?:Pick<Task,'id'|'title'>;refresh:number;open:(request:MeetingRequest)=>void}){
 const [index,setIndex]=useState<MeetingsIndex|null>(null);
 const [error,setError]=useState('');
 const [expanded,setExpanded]=useState(false);
 const [query,setQuery]=useState(''),[day,setDay]=useState(''),[type,setType]=useState('all');
 const [participant,setParticipant]=useState('');
 const [page,setPage]=useState(0),[loading,setLoading]=useState(false);
 const filtered=!!(query||participant||day||type!=='all');
 const taskId=task?.id;
 useEffect(()=>{
  if(taskId&&!expanded)return;
  let live=true;
  const params=new URLSearchParams({page:String(page)});
  if(taskId)params.set('task',taskId);
  if(day)params.set('day',day);
  if(query)params.set('q',query);
  for(const id of readFilterSelection(participant))params.append('person',id);
  if(type!=='all')params.set('summary',type);
  setLoading(true);
  const timer=setTimeout(()=>void api<MeetingsIndex>(path+'?'+params).then(value=>{if(live){setIndex(value);setError('');}})
   .catch(error=>{if(live)setError(error.message);}).finally(()=>{if(live)setLoading(false);}),query||participant?220:0);
  return()=>{live=false;clearTimeout(timer);};
 },[taskId,refresh,expanded,day,query,participant,type,page]);
 const shown=index?.items??[];
 const body=<>
  <div className="panel-heading"><h2>{task?'Совещания по задаче':'Записи совещаний'}</h2>
   {index?.enabled&&<button type="button" className="button secondary" onClick={()=>open({task})}><Mic size={16}/> Начать совещание</button>}
  </div>
  {error&&<p role="alert" className="alert error">{error}</p>}
  {!error&&!index&&<p role="status">Загружаем совещания…</p>}
  {index&&!task&&<div className="meeting-filters" onChange={()=>setPage(0)}>
   <label>Совещание<input type="search" maxLength={250} value={query} placeholder="Название или участник" onChange={event=>setQuery(event.target.value)}/></label>
   <label>Дата · МСК<input type="date" value={day} onChange={event=>setDay(event.target.value)}/></label>
   <EmployeeFilter label="Участники" caption="Участники" people={people} values={readFilterSelection(participant)}
    empty={{value:'',label:'Все участники'}} onChange={ids=>{setPage(0);setParticipant(ids.length?writeFilterSelection(ids):'');}}/>
   <label>Тезисы<select value={type} onChange={event=>setType(event.target.value)}>
    <option value="all">Все записи</option><option value="summary">Есть тезисы</option><option value="no-summary">Без тезисов</option>
   </select></label>
   <FilterPresets scope="meetings" current={{query,participant,day,type}} active={filtered}
    reset={()=>{setPage(0);setQuery('');setParticipant('');setDay('');setType('all');}}
    apply={p=>{setQuery(p.query);setParticipant(p.participant);setDay(p.day);setType(p.type);setPage(0);}}/>
  </div>}
  {!task&&<ActiveFilters changed={()=>setPage(0)} items={[
    ...one('Поиск',query,()=>setQuery('')),...one('Дата',shortDate(day),()=>setDay('')),
    ...many('Участник',participant,setParticipant,id=>people.find(person=>person.id===id)?.name??id,''),
    ...one('Тезисы',type==='all'?'':type==='summary'?'Есть':'Нет',()=>setType('all'))
   ]}/>}
  {index&&!loading&&!error&&!shown.length&&<p className="muted">{filtered?'Подходящих совещаний нет.':'Записей пока нет.'}</p>}
  {index&&loading&&<p role="status">Ищем совещания…</p>}
  {index&&(page>0||index.hasMore)&&<div className="calendar-actions meeting-pager">
   <button className="text-button" type="button" disabled={!page||loading} onClick={()=>setPage(page-1)}>Назад</button>
   Страница {page+1}
   <button className="text-button" type="button" disabled={!index.hasMore||loading} onClick={()=>setPage(page+1)}>Дальше</button>
  </div>}
  {!loading&&!error&&!!shown.length&&<ul className="meeting-list">{shown.map(meeting=><li key={meeting.id}>
   <button type="button" onClick={()=>open({meetingId:meeting.id})}>
    <span><Mic size={16} aria-hidden="true"/>{meeting.title}</span>
    <small>{meeting.has_summary&&<strong>Есть тезисы</strong>}<time dateTime={meeting.created_at}>{date.format(new Date(meeting.created_at))}</time></small>
   </button>
  </li>)}</ul>}
 </>;
 return task?<details className="card-disclosure" data-task-section="meetings" onToggle={event=>setExpanded(event.currentTarget.open)}>
  <summary><Mic size={17} aria-hidden="true"/><span>Совещания по задаче</span></summary>
  {expanded&&<div className="card-disclosure-content">{body}</div>}
 </details>:<section className="panel bi-section meeting-index">{body}</section>;
}
