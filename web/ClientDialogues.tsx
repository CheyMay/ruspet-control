import {useRef,useState,type FormEvent} from 'react';
import {api} from './api.js';
import {moscowTimestamp} from './SystemHealth.js';
import {DialogueTaskActions} from './DialogueTaskActions.js';
import {
 clientAudioMaxBytes,clientAudioTypes,type ClientDialogue,type DialogueEntry,type DialogueItem,type DialogueKind,
} from '../shared/client-dialogues.js';
import type {User} from '../shared/types.js';
import {ClientTelephony} from './ClientTelephony.js';
import './client-dialogues.css';

const labels={call:'Звонок',message:'Переписка',email:'Письмо'} satisfies Record<DialogueKind,string>;
const states:Record<DialogueEntry['state'],string>={
 awaiting_audio:'Ждёт записи',transcribing:'Распознаётся',transcription_failed:'Ошибка распознавания',
 ready:'Готов к разбору',analyzing:'Идёт разбор',analyzed:'Разбор готов',analysis_failed:'Ошибка разбора',
};
type Page={items:DialogueEntry[];more:boolean;groq:boolean};
type DialoguePage=Page&{cursor:string|undefined};

function audioBody(value:FormDataEntryValue|null){
 if(!(value instanceof File)||!value.size)throw new Error('Выберите запись звонка.');
 if(value.size>clientAudioMaxBytes)throw new Error('Максимальный размер записи — 20 МБ.');
 const extension=value.name.split('.').at(-1)?.toLowerCase()??'';
 const mime=Object.hasOwn(clientAudioTypes,extension)?clientAudioTypes[extension]:undefined;
 if(!mime)throw new Error('Поддерживаются MP3, M4A, Ogg, WAV и WebM.');
 return value.slice(0,value.size,mime);
}

function timecode(seconds:number){
 const whole=Math.floor(seconds);
 return Math.floor(whole/60)+':'+String(whole%60).padStart(2,'0');
}

function Findings({label,items}:{label:string;items:DialogueItem[]}){
 if(!items.length)return null;
 return <section><h5>{label}</h5><ul>{items.map((item,index)=><li key={index}>
  {item.text}<small>{item.at===null?'':timecode(item.at)+' · '}«{item.quote}»</small>
 </li>)}</ul></section>;
}

export function ClientDialogues({id,user,users,openTask}:{id:string;user:User;users:User[];openTask:(id:string)=>void}){
 const path='/okb/companies/'+id+'/dialogues';
 const [page,setPage]=useState<DialoguePage|null>(null);
 const [selected,setSelected]=useState<ClientDialogue|null>(null);
 const [draft,setDraft]=useState<DialogueKind|null>(null);
 const [busy,setBusy]=useState('');
 const [error,setError]=useState('');
 const draftId=useRef<string|null>(null);
 const lastRequest=useRef(false);

 async function run(label:string,action:()=>Promise<void>){
  if(lastRequest.current)return;
  lastRequest.current=true;setBusy(label);setError('');
  try{await action();}
  catch(error){setError(error instanceof Error?error.message:'Не удалось загрузить диалог.');}
  finally{lastRequest.current=false;setBusy('');}
 }
 async function load(before?:string){
  const next=await api<Page>(path+(before?'?before='+encodeURIComponent(before):''),'GET',undefined,{timeout:10000});
  const cursor=next.items.at(-1)?.id;
  setPage(current=>before&&current?{...next,cursor,items:[...new Map([...current.items,...next.items].map(item=>[item.id,item])).values()]}:
   {...next,cursor});
 }
 async function show(dialogueId:string){
  setSelected(await api<ClientDialogue>(path+'/'+dialogueId,'GET',undefined,{timeout:10000}));
 }
 function display(row:ClientDialogue,asNew=false){
  setSelected(row);
  setPage(current=>current?{...current,items:asNew?[row,...current.items.filter(item=>item.id!==row.id)]:
   current.items.map(item=>item.id===row.id?row:item)}:current);
 }
 async function process(row:ClientDialogue,stage:'audio'|'analysis',audio?:Blob){
  let next:ClientDialogue;
  try{
   next=await api<ClientDialogue>(path+'/'+row.id+'/'+stage,stage==='audio'?'PUT':'POST',audio,{timeout:85000});
  }catch(error){
   const current=await api<ClientDialogue>(path+'/'+row.id,'GET',undefined,{timeout:10000}).catch(()=>null);
   if(current){
    display(current);
    if(stage==='analysis'?current.analysis:current.transcript)next=current;
    else throw error;
   }else{
    throw error;
   }
  }
  display(next);
  if(stage==='audio'&&next.state==='ready'){
   setBusy('Анализируем разговор…');
   await process(next,'analysis');
  }
 }
 function begin(){
  draftId.current=crypto.randomUUID();
  setDraft(page?.groq?'call':'message');setError('');
 }
 function create(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const form=new FormData(event.currentTarget);
  const kind=draft,idValue=draftId.current;
  if(!kind||!idValue)return;
  void run(kind==='call'?'Распознаём запись…':'Сохраняем диалог…',async()=>{
   const audio=kind==='call'?audioBody(form.get('audio')):undefined;
   const date=String(form.get('date')||'');
   const row=await api<ClientDialogue>(path+'/'+idValue,'PUT',{
    kind,title:form.get('title'),agenda:form.get('agenda'),occurredAt:date?new Date(date).toISOString():undefined,
    text:kind==='call'?undefined:form.get('text'),
   },{timeout:10000});
   display(row,true);setDraft(null);
   if(audio)await process(row,'audio',audio);
  });
 }

 const entries=page?.items??[];
 const visible=(selected&&!entries.some(item=>item.id===selected.id)?[selected,...entries]:entries)
  .slice().sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at)||b.id.localeCompare(a.id));
 const canUpload=selected&&(selected.author_id===user.id||['admin','director','sales_head'].includes(user.role));
 const processing=selected&&['analyzing','transcribing'].includes(selected.state);
 const expired=!!(processing&&selected&&Date.now()-Date.parse(selected.updated_at)>=90000);

 function dialogueCard(row:ClientDialogue){
  return <div className="dialogue-detail">
   {row.agenda&&<p className="dialogue-agenda"><strong>План разговора</strong><br/>{row.agenda}</p>}
   {row.error&&row.error!==error&&<p className="alert error" role="status">{row.error}</p>}
   {processing&&!busy&&<button type="button" className="button secondary" onClick={()=>void run('Проверяем состояние…',()=>show(row.id))}>Обновить состояние</button>}
   {row.transcript===null&&canUpload&&page?.groq&&(!processing||expired)&&<form className="dialogue-upload" onSubmit={event=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    void run('Распознаём запись…',()=>process(row,'audio',audioBody(form.get('audio'))));
   }}>
    <label>Запись звонка<input required name="audio" type="file" accept=".mp3,.m4a,.ogg,.wav,.webm" disabled={!!busy}/></label>
    <button className="button secondary" disabled={!!busy}>Расшифровать и разобрать</button>
   </form>}
   {row.transcript&&!row.analysis&&page?.groq&&(!processing||expired)&&<button type="button" className="button secondary" disabled={!!busy}
    onClick={()=>void run('Анализируем разговор…',()=>process(row,'analysis'))}>{row.state==='analysis_failed'?'Повторить разбор':'Разобрать диалог'}</button>}
   {row.analysis&&<div className="dialogue-findings">
    <h4>Разбор Groq</h4>
    <Findings label="Что обсудили" items={row.analysis.discussed}/>
    <Findings label="Договорённости и следующие шаги" items={row.analysis.commitments}/>
    <Findings label="Открытые вопросы" items={row.analysis.openQuestions}/>
    {!!row.analysis.check.length&&<section><h5>Сверить по записи</h5><p className="muted">Groq не нашёл явного обсуждения этих тем.</p>
     <ul>{row.analysis.check.map((item,index)=><li key={index}>{item.text}
      {item.sourceId?<><small>Из предыдущего диалога · «{item.quote}»</small><button className="text-button" type="button" disabled={!!busy}
       onClick={()=>void run('Открываем предыдущий диалог…',()=>show(item.sourceId!))}>Открыть источник</button></>:<small>Из плана разговора</small>}
     </li>)}</ul></section>}
    {![row.analysis.discussed,row.analysis.commitments,row.analysis.openQuestions,row.analysis.check].some(items=>items.length>0)&&
     <p className="muted">В тексте не нашлось подтверждённых пунктов для разбора.</p>}
   </div>}
   {!!row.analysis?.actions?.length&&<DialogueTaskActions key={row.id} path={path+'/'+row.id+'/tasks'} users={users} openTask={openTask}/>}
   {row.transcript&&<details className="dialogue-transcript"><summary>{row.kind==='call'?'Расшифровка звонка':'Полный текст'}</summary>
    <div>{row.transcript}</div></details>}
  </div>;
 }
 const container=useRef<HTMLDetailsElement>(null);
 function openImported(dialogue:string){
  if(container.current)container.current.open=true;
  void run('Открываем диалог…',async()=>{
   await load();await show(dialogue);
   requestAnimationFrame(()=>{
    const text=container.current?.querySelector<HTMLDetailsElement>('.dialogue-transcript');
    if(text)text.open=true;
    (text??container.current)?.scrollIntoView({block:'center'});
   });
  });
 }
 return <>{user.root_access&&<ClientTelephony id={id} blocked={!!busy||!!draft} onOpen={openImported}
  onRefresh={()=>{if(container.current?.open)void run('Обновляем диалоги…',()=>load());}}/>}
 <details ref={container} className="automation-log client-dialogues" onToggle={event=>{
  if(event.currentTarget.open&&!page)void run('Загружаем диалоги…',()=>load());
 }}>
  <summary>Диалоги с клиентом</summary>
  <div className="dialogue-toolbar">
   {page&&<button type="button" className="button secondary" onClick={begin} disabled={!!busy||!!draft}>Добавить диалог</button>}
   {(page||error)&&<button type="button" className="button secondary" disabled={!!busy}
    onClick={()=>void run('Загружаем диалоги…',async()=>{await load();if(selected)await show(selected.id);})}>Обновить</button>}
   {busy&&<span className="muted" role="status">{busy}</span>}
  </div>
  {error&&<p className="alert error" role="alert">{error}</p>}
  {draft&&<form className="work-design-form dialogue-form" onSubmit={create}>
   <fieldset disabled={!!busy}>
    <div className="editor-grid">
     <label>Тип диалога<select value={draft} onChange={event=>setDraft(event.target.value as DialogueKind)}>
      {Object.entries(labels).filter(([kind])=>kind!=='call'||page?.groq).map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}
     </select></label>
     <label>Когда состоялся<input name="date" type="datetime-local"/></label>
    </div>
    <label>Тема<input name="title" placeholder="Например, следующая поставка" required maxLength={200}/></label>
    {draft==='call'?<><label>Запись звонка, до 20 МБ<input required name="audio" type="file" accept=".mp3,.m4a,.ogg,.wav,.webm"/></label>
     <p className="muted">Запись отправится в Groq для распознавания. В карточке сохраняются текст и разбор.</p></>:
     <label>Текст {draft==='email'?'письма':'переписки'}<textarea name="text" required maxLength={10000}/></label>}
    <label>Что планировали обсудить <small>По одному пункту на строку, по желанию</small><textarea name="agenda" maxLength={2000}/></label>
    <div className="dialogue-toolbar">
     <button className="button primary">{draft==='call'?'Расшифровать и разобрать':'Сохранить диалог'}</button>
     <button type="button" className="button secondary" onClick={()=>setDraft(null)}>Отмена</button>
    </div>
   </fieldset>
  </form>}
  {page&&!entries.length&&!draft&&<p className="muted">Диалогов пока нет.</p>}
  <div className="dialogue-list">{visible.map(entry=>{
   const row=selected?.id===entry.id?selected:null;
   return <article key={entry.id}><button className="dialogue-row" type="button" aria-expanded={!!row} disabled={!!busy}
    onClick={()=>row?setSelected(null):void run('Загружаем диалог…',()=>show(entry.id))}>
    <span><strong>{entry.title}</strong><small>{labels[entry.kind]} · {moscowTimestamp(entry.occurred_at)} · {users.find(user=>user.id===entry.author_id)?.name??(entry.author_id==='dialogue-import'?'Импорт':'Сотрудник')}</small></span>
    <span className="badge">{states[(row??entry).state]}</span>
   </button>{row&&dialogueCard(row)}</article>;
  })}</div>
  {page?.more&&<button type="button" className="button secondary dialogue-more" disabled={!!busy}
   onClick={()=>void run('Загружаем предыдущие диалоги…',()=>load(page.cursor))}>Показать ещё</button>}
 </details></>;
}
