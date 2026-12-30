import type {SharedDraft,SharedDraftRef} from '../server/shared-task-draft.js';
import type {ClientDealRef} from '../shared/client-deals.js';
import type {TaskChecklistItem} from '../shared/types.js';
import {isWorkingUser} from '../shared/work-user.js';
import {TaskId} from './TaskId.js';
import {taskNumber} from '../shared/task-number.js';
import {TaskGroupPicker} from './TaskGroups.js';
import {VoiceRecorder} from './VoiceRecorder.js';
import {transcribeVoice} from './ClientNotes.js';
import {deadlinePolicy} from '../shared/deadline-policy.js';
import {CompanyPicker,ParentTaskPicker,TaskHints,TaskTemplates,deadlineShortcut,type TemplateContent} from './TaskComposeTools.js';
import {taskPrice} from '../shared/pricing.js';
import {api} from './api.js';
import {useEffect,useId,useState,useContext} from 'react';
import {readDraft,storeDraft} from './local-drafts.js';
import {PresetOwner} from './TaskFilterPresets.js';
import type {ApprovalScope,Task,User} from '../shared/types.js';
import {bitrixAllowsDirectCompletion,canComplete,canReview} from '../shared/actions.js';
import {TaskPeople} from './TaskPeople.js';
import {EmployeeFilter} from './SearchFilter.js';
import {plannedInterval} from '../shared/analytics.js';
import {unassignedBranch} from '../shared/branches.js';
import {approvalLetter,titleForAcceptance} from '../shared/approval-policy.js';
import {formattedTaskCode,taskCode,taskRequiresResult} from '../shared/queues.js';
import {AdditionalReviewerPicker} from './TaskExecutionSettings.js';
type Act=(path:string,body?:unknown,method?:string,message?:string)=>Promise<boolean>;
const deadlineWithdrawalNote='Запрос на перенос снимется. Крайний срок останется прежним.';
export function TaskPriceEditor({task,busy,act,close}:{task:Task;busy:boolean;act:Act;close?:()=>void}){
 const [open,setOpen]=useState(!!close),[price,setPrice]=useState(String(taskPrice(task)??''));
 const done=()=>close?close():setOpen(false);
 if(!open)return <button type="button" className="text-button" onClick={()=>{setPrice(String(taskPrice(task)??''));setOpen(true);}}>Изменить цену</button>;
 return <form className="task-price-editor" onSubmit={e=>{
  e.preventDefault();
  void act('/tasks/'+task.id+'/price',{price:Number(price),expectedVersion:task.version},'PATCH','Цена задачи сохранена').then(ok=>{if(ok)done();});
 }}>
  <label>Новая цена, ₽<input autoFocus type="number" required min="0" max="999999999999.99" step="0.01" value={price}
   onChange={e=>setPrice(e.target.value)}/></label>
  <div className="task-price-actions">
   <button className="button primary" disabled={busy}>Сохранить</button>
   <button type="button" className="text-button" disabled={busy} onClick={done}>Отмена</button>
  </div>
 </form>;
}
export function ReviewActions({task,user,busy,act,scope,withdrawsDeadline=false,onCancelReturn}: {
 task:Task;user:User;busy:boolean;act:Act;scope?:ApprovalScope|null;withdrawsDeadline?:boolean;onCancelReturn:()=>void;
}){
 const [comment,setComment]=useState('');
 const submit=user.id===task.assignee_id||user.id===task.creator_id||['admin','director','sales_head','branch_manager'].includes(user.role);
 const reviewer=canReview(user,task,scope);
 if(task.status==='canceled'||task.status==='completed'||task.status==='active'&&(!submit||bitrixAllowsDirectCompletion(task)||canComplete(user,task,scope))||task.status==='review'&&!reviewer)return null;
 const returning=task.status==='review';
 const required=returning||taskRequiresResult(task);
 return <form className="review-actions" onSubmit={async event=>{
  event.preventDefault();
  if(busy||required&&comment.trim().length<5)return;
  if(await act(`/tasks/${task.id}/review`,{action:returning?'return':'submit',comment,expectedVersion:task.version})){
   setComment('');
   if(returning)onCancelReturn();
  }
 }}>
  <h3>{returning?'Вернуть на доработку':'Сдать работу на приёмку'}</h3>
  {withdrawsDeadline&&<p className="muted">{deadlineWithdrawalNote}</p>}
  <label>{returning?'Что исправить':required?'Результат работы':'Результат или комментарий · необязательно'}
   <textarea required={required} minLength={required?5:undefined} value={comment} maxLength={4000} onChange={e=>setComment(e.target.value)}
    placeholder={returning?'Укажите, что нужно доработать…':'Опишите, что выполнено, и укажите, где найти результат…'}/>
  </label>
  <div className="drawer-actions">
   {returning&&<button type="button" className="button secondary" disabled={busy} onClick={onCancelReturn}>Отмена</button>}
   <button type="submit" className="button primary" disabled={busy||required&&comment.trim().length<5}>{returning?'Вернуть в работу':'Передать на приёмку'}</button>
  </div>
 </form>;
}
export function ResultFileLinks({taskId,files}:{taskId:string;files?:{id:string;name:string}[]}){
 if(!files?.length)return null;
 return <ul className="result-files">{files.map(file=><li key={file.id}>
  <a href={'/api/tasks/'+encodeURIComponent(taskId)+'/result-files/'+file.id} download>{file.name}</a>
 </li>)}</ul>;
}

export function CompleteTaskDialog({task,users,busy,error,save,close,withdrawsDeadline=false,action='complete',result,resultFiles,inline=false,returnResult,onUploading}:{
 task:Task;users:User[];busy:boolean;error:string;save:(comment:string,fileIds:string[],reviewers:string[],reuseResultId?:string)=>Promise<boolean>;close?:()=>void;
 withdrawsDeadline?:boolean;action?:'complete'|'submit'|'accept'|'record';result?:string;resultFiles?:{id:string;name:string}[];
 inline?:boolean;returnResult?:(comment:string)=>Promise<boolean>;onUploading?:(value:boolean)=>void;
}){
 const owner=useContext(PresetOwner);
 const [draftKey]=useState(()=>owner?JSON.stringify([owner,action,task.id,task.version]):'');
 const [restored]=useState(()=>readDraft<{text:string}>(draftKey).text??'');
 const [comment,setComment]=useState(restored);
 const [typed,markTyped]=useState(false);
 useEffect(()=>{if(typed)storeDraft(draftKey,comment?{text:comment}:undefined);},[comment,draftKey,typed]);
 const [files,setFiles]=useState<{id:string;file:File}[]>([]);
 const [uploading,setUploading]=useState(false),[fileError,setFileError]=useState('');
 const [voice,setVoice]=useState(false);
 const [reviewers,setReviewers]=useState<string[]>([]);
 const [reviewerOptions,setReviewerOptions]=useState<{route:{name:string}[];candidates:{id:string;name:string}[];remaining:number}>();
 const [latest,setLatest]=useState<import('../shared/types.js').Submission>();
 const [savedResult,setSavedResult]=useState<import('../shared/types.js').Submission>();
 const [reuse,setReuse]=useState(false);
 useEffect(()=>{
  let live=true;
  if(action==='accept'){
   if(!inline)void api<import('../shared/types.js').TaskDetail>('/tasks/'+encodeURIComponent(task.id))
    .then(detail=>{if(live)setLatest(detail.submissions.find(item=>item.state==='review'));}).catch(()=>{});
  }else{
   void api<{enabled:boolean}>('/bot/voice').then(value=>{if(live)setVoice(value.enabled);}).catch(()=>{});
   if(action!=='record')void api<import('../shared/types.js').TaskDetail>('/tasks/'+encodeURIComponent(task.id))
    .then(detail=>{if(live)setSavedResult(detail.submissions.find(item=>
     ['recorded','returned','accepted'].includes(item.state)&&(item.result.trim()||item.files?.length)));}).catch(()=>{});

  }
  return()=>{live=false;};
 },[task.id,task.status,task.reviewer_revision,action,inline]);
 const [routeReady,setRouteReady]=useState(false);
 useEffect(()=>{
  if(action==='record'||action==='accept'||task.status!=='active')return;
  let live=true;
  const query=new URLSearchParams(reviewers.map(id=>['reviewer',id])).toString();
  setRouteReady(false);
  void api<typeof reviewerOptions>('/tasks/'+encodeURIComponent(task.id)+'/completion-route'+(query?'?'+query:''))
   .then(value=>{if(live){setReviewerOptions(value);setRouteReady(true);}}).catch(()=>{});
  return()=>{live=false;};
 },[task.id,task.status,task.version,task.reviewer_revision,task.approval_watch_required,action,reviewers]);
 const useSaved=reuse&&!!savedResult;
 const requiresResult=action==='record'||action!=='accept'&&!useSaved&&taskRequiresResult(task);
 const submits=action==='submit'||reviewers.length>0;
 const title=action==='record'?'Добавить результат':action==='accept'?'Принять задачу':submits?'Передать на приёмку':'Завершить задачу';
 const headingId=useId();
 const filePath='/tasks/'+encodeURIComponent(task.id)+'/result-files/';
 async function submit(){
  if(busy||uploading)return;
  setUploading(true);onUploading?.(true);setFileError('');
  try{
   for(const {id,file} of useSaved?[]:files){
    const response=await fetch('/api'+filePath+id+'?'+new URLSearchParams({name:file.name}),{
     method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:file,signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw new Error((await response.json().catch(()=>null))?.error??'Не удалось загрузить файл.');
   }
   if(await save(useSaved?'':comment.trim(),useSaved?[]:files.map(file=>file.id),reviewers,useSaved?savedResult.id:undefined)){storeDraft(draftKey);close?.();}
  }catch(e){setFileError(e instanceof Error?e.message:'Не удалось сохранить результат.');}
  finally{setUploading(false);onUploading?.(false);}
 }
 const reviewerPicker=action!=='accept'&&reviewerOptions&&<AdditionalReviewerPicker people={reviewerOptions.candidates} ids={reviewers}
  change={setReviewers} limit={reviewerOptions.remaining} disabled={busy||uploading}/>;
 const form=<form className={inline?'quick-review-form':'modal task-editor task-action-dialog'} role={inline?undefined:'dialog'}
  aria-modal={inline?undefined:true} aria-labelledby={headingId}
  onSubmit={event=>{event.preventDefault();void submit();}}>
  <div className="panel-heading"><h2 id={headingId}>{title}</h2>
   {!inline&&<button className="icon-button" type="button" disabled={busy||uploading} onClick={close} aria-label="Закрыть">✕</button>}</div>
  {!inline&&<><p className="eyebrow"><TaskId number={taskNumber(task)}/></p><h3>{task.title}</h3>
   <TaskPeople task={task} users={users}/>
   {action==='accept'&&(result??latest?.result)&&<blockquote className="task-action-result">{result??latest?.result}</blockquote>}
   {action==='accept'&&<ResultFileLinks taskId={task.id} files={resultFiles??latest?.files}/>}</>}
  {submits&&<p className="muted" aria-live="polite">{routeReady&&reviewerOptions?.route?.length?
   'Приёмка · '+reviewerOptions.route.map(step=>step.name).join(' → '):'Задача будет передана на проверку.'}</p>}
  {withdrawsDeadline&&<p className="muted">{deadlineWithdrawalNote}</p>}
  {savedResult&&<div className="calendar-actions" aria-label="Какой результат использовать">
   <button type="button" className={'button '+(useSaved?'primary':'secondary')} aria-pressed={useSaved} onClick={()=>setReuse(true)}>Последний результат</button>
   <button type="button" className={'button '+(!useSaved?'primary':'secondary')} aria-pressed={!useSaved} onClick={()=>setReuse(false)}>Написать новый</button>
  </div>}
  {restored&&!useSaved&&comment===restored&&<small>Текст восстановлен. Если были файлы, прикрепите их снова.</small>}
  {useSaved?<div className="task-action-result">
   {savedResult.result&&<blockquote>{savedResult.result}</blockquote>}
   <ResultFileLinks taskId={task.id} files={savedResult.files}/>
  </div>:<label>{requiresResult?'Результат работы · текст или файл':returnResult?'Комментарий · для возврата от 5 символов':
   action==='accept'?'Комментарий к приёмке':'Результат или комментарий · необязательно'}<textarea required={requiresResult&&!files.length} minLength={requiresResult&&!files.length?5:undefined} maxLength={4000} value={comment} readOnly={busy||uploading} onChange={event=>{markTyped(true);setComment(event.target.value);}}/></label>}
  {action!=='accept'&&!useSaved&&<>
   {voice&&<VoiceRecorder label="Записать результат голосом" hint="Проверьте текст перед отправкой." disabled={busy||uploading}
    onSend={async audio=>{const {transcript}=await transcribeVoice(audio);markTyped(true);setComment(previous=>[previous,transcript].filter(Boolean).join('\n').slice(0,4000));}}/>}
   <label>Файлы · до 5 файлов по 5 МБ<input type="file" multiple disabled={busy||uploading||files.length>=5} onChange={event=>{
    setFileError('');
    const selected=[...event.target.files??[]];event.target.value='';
    if(selected.length+files.length>5||selected.some(file=>!file.size||file.size>5242880||file.name.length>200)){
     setFileError('Проверьте число файлов, размеры и длину имени.');return;
    }
    setFiles(previous=>[...previous,...selected.map(file=>({id:crypto.randomUUID(),file}))]);
   }}/></label>
   {!!files.length&&<ul className="result-files">{files.map(({id,file})=><li key={id}>{file.name} <button type="button"
    disabled={busy||uploading} className="text-button" onClick={()=>{setFiles(items=>items.filter(item=>item.id!==id));void api(filePath+id,'DELETE').catch(()=>{});}}>Убрать</button></li>)}</ul>}
  </>}
  {inline&&reviewerPicker&&reviewerOptions.remaining>0&&reviewerOptions.candidates.length>0?
   <details><summary>Дополнительные согласующие{reviewers.length?' · '+reviewers.length:''}</summary>{reviewerPicker}</details>:reviewerPicker}
  {(fileError||error)&&<p className="alert error" role="alert">{fileError||error}</p>}
  <div className="drawer-actions">
   {!inline&&<button type="button" className="button secondary" disabled={busy||uploading} onClick={close}>Отмена</button>}
   <button type="submit" className="button primary" disabled={busy||uploading||task.status==='completed'}>{uploading?'Сохраняем…':title}</button>
   {returnResult&&<button type="button" className="button reject" disabled={busy||uploading||comment.trim().length<5}
    onClick={()=>void returnResult(comment.trim()).then(ok=>{if(ok)storeDraft(draftKey);})}>Вернуть с замечаниями</button>}
  </div>
 </form>;
 return inline?form:<div className="modal-backdrop">{form}</div>;
}
const localDate=(value:string|null|undefined)=>value?new Date(new Date(value).getTime()+10800000).toISOString().slice(0,16):'';
type TaskDraft={
 title:string;description:string;price:string;owner:string;deadline:string;branch:string;companyId:string|null;
 important:boolean|null;risk:boolean|null;mode:string;fields:NonNullable<Task['custom_fields']>;
 schedule:Record<string,string>;extra:Record<string,string>;copyRequestId?:string;handoff?:SharedDraftRef;
};
export function TaskEditor({task,quote,copyOf,parent,step,users,user,busy,save,saveError,close,showPlanning,deadlineTime,onConditional,companyId:initialCompany,deal,canLink,availableTasks}:{
 task:Task|null;showPlanning:boolean;deadlineTime:string;users:User[];user:User;busy:boolean;save:Act;close:()=>void;
 copyOf?:Task;parent?:Task;step?:TaskChecklistItem;quote?:{id:string;text:string};
 saveError?:string;
 onConditional?:(draft:import('./WorkDesign.js').ProcessDraft)=>void;
 companyId?:string|null;deal?:ClientDealRef;canLink:boolean;availableTasks:Task[];
}){
 const initial=task??copyOf;
 const draftOwner=useContext(PresetOwner);
 const draftKey=!draftOwner?'':'ruspet-task-draft:'+(draftOwner===user.id?user.id:draftOwner+':'+user.id)+':'+(quote?'quote:'+quote.id:task?'edit:'+task.id+':'+task.version:copyOf?'copy:'+copyOf.id:'new:'+(step?.id??parent?.id??deal?.id??initialCompany??''));
 const [draft]=useState(()=>readDraft<TaskDraft>(draftKey));
 const [copyRequestId]=useState(()=>copyOf?draft.copyRequestId??crypto.randomUUID():undefined);
 const [error,setError]=useState(''),[assignees,setAssignees]=useState<User[]|null>(null),[assigneeRetry,setAssigneeRetry]=useState(0);
 const [title,setTitle]=useState(draft.title??initial?.title??step?.title??quote?.text.split('\n')[0].trim().slice(0,160)??''),[description,setDescription]=useState(draft.description??initial?.description??(quote&&(quote.text.length>160||quote.text.includes('\n'))?quote.text.slice(0,10000):''));
 const [price,setPrice]=useState(draft.price??(initial?String(taskPrice(initial)??''):step&&parent?String(taskPrice(parent)??''):''));
 const [owner,setOwner]=useState(draft.owner??initial?.assignee_id??user.id),[deadline,setDeadline]=useState(draft.deadline??(step?.dueDay?[step.dueDay+'T'+deadlineTime,localDate(parent?.deadline)||'9999'].sort()[0]:localDate(step?parent?.deadline:copyOf?.deadline)));
 const [branch,setBranch]=useState(draft.branch??(initial&&initial.branch_id!==unassignedBranch?initial.branch_id:''));
 const [companyId,setCompanyId]=useState(()=>{
  if(deal)return deal.companyId;
  if(draft.companyId!==undefined&&(!parent||draft.extra?.companyChosen||draft.companyId!==parent.company_id))return draft.companyId;
  return initial?.company_id??initialCompany??null;
 });
 const [companySaving,setCompanySaving]=useState(false);
 const [important,setImportant]=useState(draft.important===undefined?initial?.important??null:draft.important);
 const [risk,setRisk]=useState(draft.risk===undefined?initial?.customer_risk??null:draft.risk);
 const [mode,setMode]=useState(step||deal?'once':draft.mode==='conditional'&&!onConditional?'once':draft.mode??'once'),[fields,setFields]=useState(draft.fields??initial?.custom_fields??[]);
 const [schedule,setSchedule]=useState(draft.schedule??{});
 const [extra,setExtra]=useState(draft.extra??{});
 const [handoff,setHandoff]=useState<SharedDraftRef|undefined>(draft.handoff);
 const [handoffBusy,setHandoffBusy]=useState(false),[handoffMessage,setHandoffMessage]=useState('');
 const [edited,setEdited]=useState(false),[voice,setVoice]=useState(false),[voiceHint,setVoiceHint]=useState(''),[voiceTranscript,setVoiceTranscript]=useState('');
 useEffect(()=>{
  if(initial)return;
  let live=true;
  void api<{enabled:boolean}>('/bot/voice').then(value=>{if(live)setVoice(value.enabled);}).catch(()=>{});
  return()=>{live=false;};
 },[initial]);
 useEffect(()=>{
  if(edited)storeDraft(draftKey,{title,description,price,owner,deadline,branch,companyId,important,risk,mode,fields,schedule,extra,copyRequestId,handoff});
 },[edited,draftKey,title,description,price,owner,deadline,branch,companyId,important,risk,mode,fields,schedule,extra,copyRequestId,handoff]);
 useEffect(()=>{
  let live=true;
  setError('');setAssignees(null);
  api<User[]>(task?`/tasks/${encodeURIComponent(task.id)}/assignees`:'/task-assignees')
   .then(options=>{if(live)setAssignees(options);}).catch(e=>{if(live)setError(e.message);});
  return()=>{live=false;};
 },[task?.id,user.id,assigneeRetry]);
 function applyTemplate(value:TemplateContent){
  setEdited(true);
  if(!title.trim())setTitle(value.title);
  if(!description.trim())setDescription(value.description);
  if(price===''&&value.price!==undefined)setPrice(String(value.price));
  const known=new Set(fields.map(f=>f.label.toLocaleLowerCase('ru-RU')));
  setFields([...fields,...value.customFields.filter(f=>!known.has(f.label.toLocaleLowerCase('ru-RU')))].slice(0,12));
  if(important===null&&value.important!==undefined)setImportant(value.important);
  if(risk===null&&value.customerRisk!==undefined)setRisk(value.customerRisk);
 }
 const plan=initial?plannedInterval(initial):{start:null,end:null};
 const canSetBranch=['admin','director','sales_head'].includes(user.role);
 const allowedOwners=assignees??users.filter(person=>person.id===owner);
 const branches=[...new Set(users.map(person=>person.branch_id).filter(id=>id&&id!==unassignedBranch))].sort((a,b)=>a.localeCompare(b,'ru'));
 const ownerAllowed=!!assignees?.some(person=>person.id===owner);
 const assignedToCreator=mode!=='conditional'&&owner===(task?.creator_id??user.id);
 const editLetter=approvalLetter({title});
 const acceptanceChoice=extra.acceptanceRequired??(editLetter?String(editLetter!=='З'):
  initial?.acceptance_required==null?'auto':String(initial.acceptance_required));
 const canSetAcceptance=!task||user.role==='admin'||isWorkingUser(user,task.creator_id);
 const [addBitrixCode,setAddBitrixCode]=useState(false);
 const [bitrixFrequency,setBitrixFrequency]=useState<'once'|'repeat'>('once');
 const canAddBitrixCode=!!task?.bitrix_id&&canSetAcceptance&&!taskCode(task.title).valid;
 const currentResultRequirement=taskRequiresResult({...initial,title:task?.title??title,assignee_id:owner,
  creator_id:assignedToCreator?owner:task?.creator_id??user.id});
 const resultRequired=(extra.resultRequired??String(task?currentResultRequirement:initial?.result_requirement_override??false))==='true';
 const codePrefix=taskCode(initial?.title??title).code;
 const inheritedRoute=codePrefix.match(/^[РЕП]([ВПЗ])/u)?.[1];
 const codeRoute=((extra.route||undefined)??inheritedRoute??(assignedToCreator||acceptanceChoice==='false'?'З':'П')) as 'В'|'П'|'З';
 const size=(extra.size??codePrefix.match(/^[РЕП][ВПЗ]([БМ])/u)?.[1]??'М') as 'Б'|'М';
 const frequency=task?bitrixFrequency:mode==='repeat'?'repeat':'once';
 const explicitAcceptance=codeRoute!=='З'||important===true;
 const canChooseResult=!task||task.creator_id===user.id||user.role==='admin';
 const priceRequired=(extra.priceRequired??String(copyOf?.price_required===true))==='true';
 const policy=!task&&mode==='once'?deadlinePolicy(deadline&&deadline+':00+03:00'):'normal';
 const taskLinks=parent&&!availableTasks.some(item=>item.id===parent.id)?[parent,...availableTasks]:availableTasks;
 const heading=task?'Редактировать задачу':copyOf?'Копия задачи':parent?'Новая подзадача':'Новая задача';
 const shareable=!initial&&!step&&!deal&&!parent&&mode==='once';
 function composeTask(f:FormData){
  const date=(key:string,original?:string|null)=>{
   const value=f.get(key);
   return value?original&&localDate(original)===value?original:new Date(String(value)+':00+03:00').toISOString():null;
  };
  const common={price:price===''?undefined:Number(price),...(!task?{priceRequired}:{}),title:String(f.get('title')),description:String(f.get('description')),
   assigneeId:owner,customFields:fields,priority:extra.priority??initial?.priority??'normal',
   critical:(extra.critical??String(initial?.critical??false))==='true',
   ...(canChooseResult&&(!task||extra.resultRequired!==undefined)?{resultRequirementOverride:resultRequired}:{}),
   ...(!task&&mode!=='conditional'||canAddBitrixCode&&addBitrixCode?{codeOptions:{frequency,route:codeRoute,size}}:{}),
   ...(canSetAcceptance&&(!task||extra.acceptanceRequired!==undefined||editLetter!==approvalLetter(task))?
    {acceptanceRequired:task?(acceptanceChoice==='auto'?null:acceptanceChoice==='true'):explicitAcceptance}:{}),
   ...(canLink||deal?{companyId}:{}),...(canSetBranch&&branch&&mode!=='conditional'?{branchId:branch}:{})};
  const body={...common,deadlineReason:String(f.get('deadlineReason')??''),deadline:task?task.deadline:date('deadline',copyOf?.deadline),plannedStart:showPlanning?date('plannedStart',plan.start):initial?.planned_start||null,
   plannedEnd:showPlanning?date('plannedEnd',plan.end):initial?.planned_end||null,important,customerRisk:risk,
   parentId:(step?parent?.id:extra.parentId??parent?.id??initial?.parent_id) || null,
   ...(!task&&assignedToCreator&&mode==='once'&&extra.ownPlan==='day'&&extra.workDay?{workDay:extra.workDay}:{}),
   ...(!task&&assignedToCreator&&mode==='once'&&extra.ownPlan==='fixed'&&extra.fixedStart&&extra.fixedEnd?
    {fixedTime:{start:extra.fixedStart+':00+03:00',end:extra.fixedEnd+':00+03:00'}}:{}),
   ...(step?{checklistItemId:step.id}:{}),
   ...(deal?{clientDealId:deal.id}:{}),
   ...(!task&&mode==='once'&&extra.groupId?{groupId:extra.groupId}:{}),
   ...(!task&&mode==='once'&&extra.companyEpicId?{companyEpicId:extra.companyEpicId}:{}),
   ...(task?{expectedVersion:task.version,reason:f.get('reason')}:copyOf?{requestId:copyRequestId}:{})};
  return {body,common,date};
 }
 async function shareDraft(form:HTMLFormElement){
  setHandoffBusy(true);setError('');setHandoffMessage('');
  try{
   const {body}=composeTask(new FormData(form));
   const {title,description,assigneeId,price,deadline,...settings}=body;
   const saved=await api<SharedDraft>('/shared-task-draft','PUT',{ref:handoff,data:{
    values:{title,description,assignee:assigneeId,price:price===undefined&&!priceRequired?'none':price===undefined?undefined:String(price),deadline:deadline??'none'},settings
   }});
   setHandoff({id:saved.id,revision:saved.revision});setEdited(true);
   setHandoffMessage('Черновик сохранён. В меню Telegram выберите «Продолжить общий черновик».');
  }catch(e){setError((e as Error).message);}finally{setHandoffBusy(false);}
 }
 async function loadSharedDraft(){
  setHandoffBusy(true);setError('');setHandoffMessage('');
  try{
   const saved=await api<SharedDraft|null>('/shared-task-draft');
   if(!saved){setHandoffMessage('Общего черновика пока нет.');return;}
   if((edited||draft.title!==undefined)&&saved.id!==handoff?.id&&
    !window.confirm('Заменить текущую форму общим черновиком?'))return;
   const {values,settings}=saved.data;
   setHandoff({id:saved.id,revision:saved.revision});
   setTitle(values.title??'');setDescription(values.description??'');setOwner(values.assignee??user.id);
   setPrice(values.price==='none'?'':values.price??'');setDeadline(localDate(values.deadline==='none'?null:values.deadline));
   setBranch(settings?.branchId??'');setCompanyId(settings?.companyId??null);setImportant(settings?.important??null);
   setRisk(settings?.customerRisk??null);setFields(settings?.customFields??[]);
   setExtra({route:settings?.codeOptions?.route??'',size:settings?.codeOptions?.size??'М',
    priceRequired:String(settings?.priceRequired??false),
    ...(settings?.resultRequirementOverride==null?{}:{resultRequired:String(settings.resultRequirementOverride)}),
    priority:settings?.priority??'normal',critical:String(settings?.critical??false),
    parentId:settings?.parentId??'',groupId:settings?.groupId??'',companyEpicId:settings?.companyEpicId??'',
    plannedStart:localDate(settings?.plannedStart),plannedEnd:localDate(settings?.plannedEnd),deadlineReason:settings?.deadlineReason??'',
    ...(settings?.workDay?{ownPlan:'day',workDay:settings.workDay}:settings?.fixedTime?{
     ownPlan:'fixed',fixedStart:localDate(settings.fixedTime.start),fixedEnd:localDate(settings.fixedTime.end)
    }:{})});
   setEdited(true);setHandoffMessage('Общий черновик открыт.');
  }catch(e){setError((e as Error).message);}finally{setHandoffBusy(false);}
 }
 return <div className="modal-backdrop"><form className="modal task-editor task-compose-editor" role="dialog" aria-modal="true" aria-label={heading}
  onChangeCapture={()=>setEdited(true)}
  onInvalid={event=>{const section=(event.target as HTMLElement).closest('details');if(section)section.open=true;}}
  onSubmit={async e=>{
  e.preventDefault();
  if(busy||handoffBusy||!ownerAllowed||companySaving||policy==='excessive')return;
  const f=new FormData(e.currentTarget);
  const {body,common,date}=composeTask(f);
  if(mode==='conditional'&&onConditional){storeDraft(draftKey);onConditional({...common,price:Number(price)});return;}
  if(copyRequestId)storeDraft(draftKey,{title,description,price,owner,deadline,branch,companyId,important,risk,mode,fields,schedule,extra,copyRequestId,handoff});
  const success=mode==='repeat'?await save('/work-design/schedules',{
   template:body,frequency:f.get('frequency'),every:Number(f.get('every')),startsAt:date('startsAt'),
   deadlineHours:f.get('deadlineHours')?Number(f.get('deadlineHours')):null
  },'POST','Расписание сохранено'):await save(task?`/tasks/${encodeURIComponent(task.id)}`:copyOf?`/tasks/${encodeURIComponent(copyOf.id)}/copy`:'/tasks',handoff&&shareable?{...body,sharedDraft:handoff}:body,task?'PUT':'POST',copyOf?'Копия создана':undefined);
  if(success){storeDraft(draftKey);close();}
 }}>
  <div className="panel-heading"><div><h2>{heading}</h2>{copyOf&&<p>Исходная задача <TaskId number={taskNumber(copyOf)}/></p>}</div><button type="button" className="icon-button" disabled={busy||companySaving} onClick={close} aria-label="Закрыть">✕</button></div>
  <div className="task-compose-body" inert={busy||handoffBusy}>
  {draft.title!==undefined&&<div className="task-draft-banner"><span>Черновик восстановлен на этом устройстве</span><button type="button" className="text-button" onClick={()=>{storeDraft(draftKey);close();}}>Удалить черновик</button></div>}
  {saveError&&<p className="alert error" role="alert">{saveError}</p>}
  <div className="compose-toolbar">
  {!initial&&!step&&!deal&&<fieldset className="task-mode"><legend className="visually-hidden">Тип задачи</legend><div>
   {([{id:'once',label:'Разовая'},{id:'repeat',label:'По расписанию'},
    ...(onConditional?[{id:'conditional',label:'По условию'}]:[])]).map(item=><label key={item.id}>
    <input type="radio" name="createMode" value={item.id} disabled={!!handoff} checked={mode===item.id} onChange={()=>setMode(item.id)}/>
    <span>{item.label}</span>
   </label>)}
  </div></fieldset>}
  {shareable&&<details className="compose-drafts"><summary>Черновик в Telegram</summary>
   <div className="task-draft-banner">
    <button type="button" className="text-button" onClick={e=>{if(e.currentTarget.form)void shareDraft(e.currentTarget.form);}}>Сохранить для Telegram</button>
    <button type="button" className="text-button" onClick={()=>void loadSharedDraft()}>Загрузить общий черновик</button>
   </div>
  </details>}
  </div>
  {shareable&&handoffMessage&&<p role="status">{handoffMessage}</p>}
  {voice&&!initial&&<div className="task-voice-draft">
   <div className="drawer-actions"><VoiceRecorder label="Заполнить голосом" hint="Например: «Поставь мне задачу сверить договор до пятницы в 16:00. Цена 1500»." disabled={busy} onSend={async audio=>{
    const draft=await transcribeVoice(audio,'task'),values=draft.values??{};
    setEdited(true);setVoiceTranscript(draft.transcript);
    if(values.title)setTitle(values.title.slice(0,500));
    if(values.description)setDescription(values.description.slice(0,10000));
    if(values.price&&Number.isFinite(Number(values.price)))setPrice(values.price);
    if(draft.deadline)setDeadline(localDate(draft.deadline));
    else if(values.deadline)setDeadline('');
    if(values.assignee){setOwner(draft.assigneeId??'');setBranch('');}
    setVoiceHint(draft.fieldsToCheck?.length?'Уточните '+draft.fieldsToCheck.join(', ')+'.':'Проверьте поля перед созданием.');
   }}/></div>
   {voiceHint&&<small role="status">{voiceHint}</small>}
   {voiceTranscript&&<details><summary>Что распозналось</summary><p>{voiceTranscript}</p></details>}
  </div>}
  <label>Название<input autoFocus name="title" required minLength={3} maxLength={500} value={title} onChange={e=>{
   const next=e.target.value;
   if(task&&canSetAcceptance&&approvalLetter({title:next})!==editLetter){
    const letter=approvalLetter({title:next});
    setExtra({...extra,acceptanceRequired:letter?String(letter!=='З'):'auto'});
   }
   setTitle(next);
  }}/></label>
  <div className="editor-grid compose-core">
   <div>
    <EmployeeFilter caption="Исполнитель" label="Исполнитель задачи" value={owner} people={allowedOwners} disabled={!assignees} onChange={value=>{
     setEdited(true);setOwner(value);setBranch(value===initial?.assignee_id&&initial.branch_id!==unassignedBranch?initial.branch_id:'');
    }}/>
    {!assignees&&(error?<div className="alert error" role="alert">Не удалось загрузить список сотрудников. <button type="button" className="text-button" onClick={()=>setAssigneeRetry(n=>n+1)}>Повторить</button></div>:
     <small className="muted" role="status">Загружаем сотрудников…</small>)}
    {assignees&&!ownerAllowed&&<small className="muted">Выберите доступного исполнителя.</small>}
   </div>
   {task?<div className="compose-deadline"><label>Крайний срок · МСК<input type="datetime-local" readOnly value={localDate(task.deadline)}/></label>
    <small className="muted">Перенос через согласование</small></div>:
    mode==='once'?<div className="compose-deadline">
     <label>Крайний срок · МСК<input type="datetime-local" name="deadline" max={step?localDate(parent?.deadline)||undefined:undefined} value={deadline} onChange={e=>setDeadline(e.target.value)}/></label>
     <div className="compose-deadline-shortcuts" aria-label="Быстрые сроки">{[[0,'Сегодня'],[1,'Завтра'],[7,'Через неделю']].map(([days,label])=>
      <button className="text-button" key={days} type="button" title={'В '+deadlineTime+' МСК'} disabled={new Date(deadlineShortcut(Number(days),deadlineTime)+':00+03:00')<=new Date()}
       onClick={()=>{setEdited(true);setDeadline(deadlineShortcut(Number(days),deadlineTime));}}>{label} · {deadlineTime}</button>)}</div>
     {deadline&&new Date(deadline+':00+03:00')<new Date()&&<small className="muted">Этот срок уже прошёл</small>}
    </div>:mode==='repeat'&&<label>Первый запуск · МСК<input type="datetime-local" name="startsAt" required value={schedule.startsAt??''} onChange={e=>setSchedule({...schedule,startsAt:e.target.value})}/></label>}
  </div>
  {policy==='explanation'&&<label>Причина срока свыше трёх месяцев<textarea name="deadlineReason" required minLength={12} maxLength={1000} rows={2}
   value={extra.deadlineReason??''} onChange={e=>setExtra({...extra,deadlineReason:e.target.value})}/></label>}
  {policy==='excessive'&&<p className="alert error" role="alert">Выберите срок в пределах шести месяцев.</p>}
  <label>Описание<textarea name="description" rows={3} maxLength={10000} placeholder="Что нужно сделать и какой результат ожидается" value={description} onChange={e=>setDescription(e.target.value)}/></label>
  <div className="editor-grid compose-core">
   <label>Цена задачи · ₽<input name="price" type="number" required={mode==='conditional'||!task&&priceRequired} min="0" max="999999999999.99" step="0.01" value={price} onChange={e=>setPrice(e.target.value)}/></label>
   {canSetBranch&&mode!=='conditional'&&<label>Филиал или подразделение<select value={branch} onChange={e=>setBranch(e.target.value)}>
    <option value="">По умолчанию · {initial?.assignee_id===owner?initial.branch_id:allowedOwners.find(person=>person.id===owner)?.branch_id??unassignedBranch}</option>
    {branch&&!branches.includes(branch)&&<option value={branch}>{branch}</option>}
    {branches.map(id=><option key={id} value={id}>{id}</option>)}
   </select></label>}
  </div>
  {mode!=='conditional'&&<fieldset className="compose-flags"><legend className="visually-hidden">Параметры задачи</legend>
   {canChooseResult&&<label><input type="checkbox" checked={resultRequired}
    onChange={e=>setExtra({...extra,resultRequired:String(e.target.checked)})}/>Обязателен результат</label>}
   {canSetAcceptance&&!(canAddBitrixCode&&addBitrixCode)&&(!task?<label><input type="checkbox" checked={explicitAcceptance} disabled={!!important}
    onChange={event=>{
     const checked=event.target.checked;
     setTitle(titleForAcceptance(title,checked));
     setExtra({...extra,route:checked?'П':'З'});
    }}/>Обязательна приёмка задачи</label>:
    editLetter?<label><input type="checkbox" checked={!!important||editLetter!=='З'} disabled={!!important}
     onChange={event=>{
      const checked=event.target.checked;
      setTitle(titleForAcceptance(title,checked));
      setExtra({...extra,acceptanceRequired:String(checked)});
     }}/>Обязательна приёмка задачи · код меняет и согласование переносов</label>:
    <label>Приёмка задачи<select value={acceptanceChoice} onChange={event=>setExtra({...extra,acceptanceRequired:event.target.value})}>
     <option value="auto">По правилам задачи</option><option value="true">Обязательна</option><option value="false">Прямое завершение</option>
    </select></label>)}
  </fieldset>}
  {canAddBitrixCode&&<label><input type="checkbox" checked={addBitrixCode}
   onChange={event=>setAddBitrixCode(event.target.checked)}/> Добавить буквенный код к задаче из Битрикс24</label>}
  {(!task&&mode!=='conditional'||canAddBitrixCode&&addBitrixCode)&&<div className="editor-grid compose-core">
   {task&&<label>Вид задачи в коде<select value={bitrixFrequency}
    onChange={event=>setBitrixFrequency(event.target.value==='repeat'?'repeat':'once')}>
    <option value="once">Разовая</option><option value="repeat">Повторяющаяся</option>
   </select></label>}
   <label>Кто согласует<select value={codeRoute} onChange={event=>setExtra({...extra,route:event.target.value})}>
    <option value="З">Исполнитель сам</option><option value="П">Постановщик</option><option value="В">Руководитель продаж</option>
   </select></label>
   <label>Размер задачи<select value={size} onChange={event=>setExtra({...extra,size:event.target.value})}>
    <option value="М">Небольшая задача или подзадача</option><option value="Б">Большая задача</option>
   </select></label>
   <p className="muted">Буквенный код · <strong>{formattedTaskCode(frequency,codeRoute,size)}</strong>{(important||codeRoute==='В')&&!assignedToCreator&&' · приёмка у постановщика, затем у руководителя продаж'}</p>
  </div>}
  {!task&&assignedToCreator&&mode==='once'&&<div className="editor-grid compose-core">
   <label>Планирование<select value={extra.ownPlan??''} onChange={event=>setExtra({...extra,ownPlan:event.target.value})}>
    <option value="">Выбрать позже</option><option value="day">Планируемый день работы</option><option value="fixed">Фиксированное время</option>
   </select></label>
   {extra.ownPlan==='day'&&<label>Планируемый день работы<input required type="date" max={deadline.slice(0,10)||undefined}
    value={extra.workDay??''} onChange={event=>setExtra({...extra,workDay:event.target.value})}/></label>}
   {extra.ownPlan==='fixed'&&<>
    <label>Начало · МСК<input required type="datetime-local" value={extra.fixedStart??''} onChange={event=>setExtra({...extra,fixedStart:event.target.value})}/></label>
    <label>Окончание · МСК<input required type="datetime-local" value={extra.fixedEnd??''} onChange={event=>setExtra({...extra,fixedEnd:event.target.value})}/></label>
   </>}
  </div>}
  {mode==='repeat'&&<div className="editor-grid compose-core">
   <label>Повторять<select name="frequency" value={schedule.frequency??'daily'} onChange={e=>setSchedule({...schedule,frequency:e.target.value})}><option value="daily">По дням</option><option value="weekly">По неделям</option><option value="monthly">По месяцам</option></select></label>
   <label>Интервал<input name="every" type="number" required min="1" max="30" value={schedule.every??'1'} onChange={e=>setSchedule({...schedule,every:e.target.value})}/></label>
   <label>Срок после запуска · часов<input name="deadlineHours" type="number" min="1" max="8760" placeholder="Без срока" value={schedule.deadlineHours??''} onChange={e=>setSchedule({...schedule,deadlineHours:e.target.value})}/></label>
  </div>}
  <div className="editor-grid compose-links">
   {deal?<div className="inline-note">Сделка · {deal.name}</div>:canLink&&<CompanyPicker value={companyId} linkedNames={task&&!task.company_id?task.client_names:undefined} allowRegistry disabled={busy} onSaving={setCompanySaving} onChange={value=>{setEdited(true);setCompanyId(value);setExtra(current=>({...current,companyChosen:'true'}));}}/>}
   {!step&&mode!=='conditional'&&<ParentTaskPicker tasks={taskLinks} taskId={task?.id} value={extra.parentId??parent?.id??initial?.parent_id??''}
    onChange={id=>{setEdited(true);setExtra(current=>({...current,parentId:id}));}}/>}
  </div>
  {!initial&&<TaskTemplates user={user} canShare={canLink} read={()=>({title,description,price:price===''?undefined:Number(price),customFields:fields,important,customerRisk:risk})} apply={applyTemplate}/>}
  <details className="compose-extra"><summary>Дополнительные параметры{fields.length?' · '+fields.length+' доп. полей':''}</summary>
  {mode!=='conditional'&&<>
   {!task&&<label className="toggle-row"><span>Обязательна цена задачи</span>
    <input type="checkbox" checked={priceRequired} onChange={event=>setExtra({...extra,priceRequired:String(event.target.checked)})}/></label>}
   <fieldset className="compose-flags"><legend>Приоритет задачи</legend>
   <label><input type="checkbox" checked={(extra.priority??initial?.priority)==='high'} onChange={e=>setExtra({...extra,priority:e.target.checked?'high':'normal'})}/>Высокий приоритет</label>
   <label><input type="checkbox" checked={(extra.critical??String(initial?.critical??false))==='true'} onChange={e=>setExtra({...extra,critical:String(e.target.checked)})}/>Критичная задача</label>
   </fieldset>
   <div className="editor-grid compose-core">{showPlanning&&mode==='once'&&<><label>Плановое начало · МСК<input name="plannedStart" type="datetime-local" value={extra.plannedStart??localDate(plan.start)} onChange={e=>setExtra({...extra,plannedStart:e.target.value})}/></label><label>Плановое окончание · МСК<input name="plannedEnd" type="datetime-local" value={extra.plannedEnd??localDate(plan.end)} onChange={e=>setExtra({...extra,plannedEnd:e.target.value})}/></label></>}
    {[{name:'important',label:'Важная задача',value:important,set:setImportant},{name:'customerRisk',label:'Риск потери клиента',value:risk,set:setRisk}].map(v=><label key={v.name}>{v.label}<select name={v.name} value={v.value===true?'yes':v.value===false?'no':'unknown'} onChange={e=>v.set(e.target.value==='unknown'?null:e.target.value==='yes')}><option value="unknown">Не указано</option><option value="yes">Да</option><option value="no">Нет</option></select></label>)}
   </div>
   {!task&&mode==='once'&&<div className="editor-grid compose-core">
    <TaskGroupPicker value={extra.groupId??''} onChange={id=>{setEdited(true);setExtra(current=>({...current,groupId:id}));}}/>
    <TaskGroupPicker company value={extra.companyEpicId??''} canCreate={user.role==='admin'} onChange={id=>{setEdited(true);setExtra(current=>({...current,companyEpicId:id}));}}/>
   </div>}
  </>}
  <fieldset className="task-custom-fields"><legend>Дополнительные поля</legend>
   {fields.map((field,index)=><div className="field-row" key={index}>
    <input aria-label={'Название поля '+(index+1)} placeholder="Поле, например номер заказа" required maxLength={80} value={field.label} onChange={e=>setFields(fields.map((item,i)=>i===index?{...item,label:e.target.value}:item))}/>
    <input aria-label={'Значение поля '+(index+1)} placeholder="Значение" maxLength={500} value={field.value} onChange={e=>setFields(fields.map((item,i)=>i===index?{...item,value:e.target.value}:item))}/>
    <button className="icon-button" aria-label={'Удалить поле '+(index+1)} type="button" onClick={()=>{setEdited(true);setFields(fields.filter((_,i)=>i!==index));}}>✕</button>
   </div>)}
   <button className="text-button" type="button" disabled={fields.length>=12} onClick={()=>{setEdited(true);setFields([...fields,{label:'',value:''}]);}}>+ Добавить поле</button>
  </fieldset>
  </details>
  {!initial&&<TaskHints title={title} description={description} companyId={companyId} tasks={availableTasks} users={users} owner={owner}/>}
  {task&&<label>Причина изменения<textarea name="reason" required minLength={5} maxLength={4000} placeholder="Что меняется и почему" value={extra.reason??''} onChange={e=>setExtra({...extra,reason:e.target.value})}/></label>}
  </div>
  <div className="drawer-actions task-editor-actions"><button type="button" className="button secondary" disabled={busy||companySaving} onClick={close}>Отмена</button><button disabled={busy||handoffBusy||companySaving||!ownerAllowed||policy==='excessive'} className="button primary">{busy?'Сохраняем…':mode==='conditional'?'Настроить условие':mode==='repeat'?'Сохранить расписание':copyOf?'Создать копию':task?'Сохранить изменения':'Создать задачу'}</button></div>
 </form></div>;
}
