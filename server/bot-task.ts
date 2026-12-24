import {assignmentPlanLabel} from '../shared/personal-calendar.js';
import {approvalReminderMinutes} from '../shared/task-defaults.js';
import {isWorkingUser} from '../shared/work-user.js';
import {resolveBranchApprovalLead} from './branch-approvals.js';
import {AppError} from './domain.js';
import {canForwardDeadlineToBranch} from '../shared/actions.js';
import {approvalChangeLines} from '../shared/approval-changes.js';
import {canEditTaskPrice} from '../shared/task-edit.js';
import {button,htmlScreen as baseHtmlScreen,date,type Payload} from './bot-ui.js';
import {botExcerpt,botTaskStatus,botTextPages} from './bot-presentation.js';
import {taskNumber} from '../shared/task-number.js';
import {compactTaskTitle} from '../shared/task-title.js';
import {escapeHtml as h} from '../shared/report-links.js';
import {formatPrice,priceBand,priceLabels} from '../shared/pricing.js';
import {canRequest} from './domain.js';
import {activeTaskApproval,bitrixAllowsDirectCompletion,canComplete,canSetApprovedDeadline,canReview,completionBlockedByAcceptance,requiresTaskReview,taskNextAction} from '../shared/actions.js';
import {discussionMessages} from '../shared/task-discussion.js';
import {detail,config,taskBitrixDiscussion,taskBitrixResults} from './service.js';
import {canDelegateTask,canTransferTaskRole} from './workflow.js';
import {lastUndo} from './undo.js';
import {taskIntegration} from './bitrix-fields.js';
import {integrationLabels} from '../shared/integration-status.js';
import {elapsedToday,taskQueue,taskRequiresResult} from '../shared/queues.js';
import {pool,type Db} from './db.js';
import type {ControlRequest,Task,User} from '../shared/types.js';

export function deadlineProposalButton(task:Task,list:Payload['list'],explanation?:Pick<ControlRequest,'reason'>){
 const values=explanation?.reason?{reason:explanation.reason}:undefined;
 return button('Предложить новый срок','form',{id:task.id,kind:'deadline',version:task.version,list,values});
}

export async function renderBotTask(u:User,ch:string,p:Payload,db:Db=pool){
 const d=await detail(u,p.id!,db,p.op==='task_approval'),t=d.task,now=new Date();
 const htmlScreen=async(user:User,channel:string,text:string,rows:Parameters<typeof baseHtmlScreen>[3])=>
  ({...await baseHtmlScreen(user,channel,text,rows,db),copyTaskNumber:taskNumber(t)});
 const taskFacts=['Создана: '+date(t.created_at)+' МСК',
  ...(t.client_names?.length?['Клиент: '+botExcerpt(t.client_names.join(' · '),240)]:[])];
 const pending=d.approvals.find(a=>activeTaskApproval(t,a)),last=d.submissions.find(item=>item.state!=='recorded');
 const next=taskNextAction(t,pending,d.approvalScope);
 const {canEdit,canRequest:canRequestEdit,canDecide,request}=d.editAccess;
 const approver=pending?.route[pending.current_step];
 const ids=[t.assignee_id,t.creator_id,next?.userId,...(pending?[pending.requester_id,approver?.userId]:[]),
  ...(p.op==='discussion'?d.comments.map(c=>c.author_id):[]),...(p.op==='history'?d.events.map(e=>e.actor_id):[])].filter(Boolean);
 const people=(await db.query('SELECT id,name FROM users WHERE id=ANY($1)',[ids])).rows;
 const name=(id:string)=>people.find(x=>x.id===id)?.name||id;
 const extra={id:t.id,list:p.list},back=[button('← К задаче','task',extra),button('Меню','home')];
 if(t.workspace_read_only&&!t.approval_access){
  const description=t.description.trim()?'\n\n'+h(botExcerpt(t.description,700)):'';
  const result=await htmlScreen(u,ch,`<b>${h(compactTaskTitle(t.title))}</b> · #${h(taskNumber(t))}\n${h(botTaskStatus(t,now,!!pending))}\n\nИсполнитель · ${h(name(t.assignee_id))}\nПостановщик · ${h(name(t.creator_id))}\nКрайний срок · ${h(date(t.deadline))}${description}`,
   [...(d.creatorHandoffPending?[[button('Принять роль постановщика','confirm',{...extra,kind:'accept_creator_handoff'})]]:[]),
    [...(p.list?[button('К списку',p.list.op,p.list)]:[]),button('Меню','home')]]);
  if(process.env.PUBLIC_ORIGIN)result.links=[{text:'Открыть карточку на сайте',url:new URL('/?view=tasks&task='+encodeURIComponent(taskNumber(t)),process.env.PUBLIC_ORIGIN).href}];
  return result;
 }
 const form=(label:string,kind:string,target?:string,step?:number)=>button(label,'form',{...extra,kind,version:t.version,target,step,revision:target===pending?.id?pending?.action_revision:undefined});
 const blockedByAcceptance=completionBlockedByAcceptance(t,d.personalPlan?.needsAcceptance,now);
 const recordButton=t.status==='active'&&canRequest(u,t)?form('Добавить результат','record'):null;
 const resultButton=t.status==='active'&&pending?.type!=='completion'&&!blockedByAcceptance&&canRequest(u,t)?
  canComplete(u,t,d.approvalScope)?form('Завершить задачу','complete'):
   bitrixAllowsDirectCompletion(t)?null:form(last?.state==='returned'?'Отправить доработку':'Сдать результат','submit'):null;
 const waiting=!!pending?.clarification_requested_at&&!pending.clarification_answered_at;
 const change=pending?.task_change;
 const approvalRows:ReturnType<typeof button>[][]=[];
 if(pending){
  if(pending.type==='deadline'&&resultButton)approvalRows.push([resultButton]);
  if(waiting&&isWorkingUser(u,pending.requester_id))approvalRows.push([form('Ответить на уточнение','clarification',pending.id,pending.current_step)]);
  if(!waiting&&!change?.routeIssue&&approver&&isWorkingUser(u,approver.userId)&&
   (pending.type==='completion'&&!pending.cancel_task||!isWorkingUser(u,pending.requester_id))){
   const settings=(await config(db)).config;
   const reminder=approvalReminderMinutes(settings);
   const resultReview=t.status==='review'&&pending.type==='completion'&&!pending.cancel_task;
   const deadline=pending.type==='deadline';
   if(deadline)approvalRows.push([
    button('Согласовать','approval_deadline_prepare',{...extra,kind:'approve',target:pending.id,step:pending.current_step,
     revision:pending.action_revision,values:pending.approved_deadline||pending.proposed_deadline?{deadline:pending.approved_deadline??pending.proposed_deadline!}:{}}),
    ...(canSetApprovedDeadline(approver.userId,pending,t,{deadlineApproverId:d.deadlineApproverId,creatorApproverId:d.approvalScope?.creatorApproverId,lowBudgetApprovalLimit:settings.lowBudgetApprovalLimit})?[form('Выбрать другой срок','approve_with_deadline',pending.id,pending.current_step)]:[])
   ]);
   if(deadline&&canForwardDeadlineToBranch(approver.userId,pending,t,settings.lowBudgetApprovalLimit)){
    let lead:User|null=null;
    try{lead=await resolveBranchApprovalLead(db,t)}catch(error){if(!(error instanceof AppError)||error.status!==422)throw error;}
    if(lead&&!isWorkingUser(u,lead.id)&&lead.id!==pending.requester_id)approvalRows.push([button('Согласовать и передать рукфилу','approval_deadline_prepare',
     {...extra,kind:'approve',target:pending.id,step:pending.current_step,revision:pending.action_revision,
      values:{deadline:pending.approved_deadline??pending.proposed_deadline??'',forwardToBranch:'true'}})]);
   }
   if(deadline)approvalRows.push([form('Согласовать с комментарием','approve',pending.id,pending.current_step)]);
   approvalRows.push([...(deadline?[]:[button(pending.cancel_task?'Согласовать отмену':'Принять без комментария','approval_accept_prepare',{...extra,kind:'approve',target:pending.id,step:pending.current_step,revision:pending.action_revision})]),
    form(resultReview?'Вернуть с замечаниями':'Отклонить','reject',pending.id,pending.current_step)],
    [form('Уточнить','clarify',pending.id,pending.current_step),button('Напомнить через '+reminder+' мин.','confirm',{...extra,kind:'later',target:pending.id,step:pending.current_step,revision:pending.action_revision,minutes:reminder,values:{}})]);
   if(!deadline)approvalRows.push([form(pending.cancel_task?'Согласовать отмену с комментарием':'Принять с комментарием','approve',pending.id,pending.current_step)]);
  }
 }
 const reviewRows=t.status==='review'&&!pending&&canReview(u,t,d.approvalScope)?[
  [button('Принять без комментария','accept_prepare',{...extra,version:t.version})],
  [form('Принять результат','accept'),form('Вернуть с замечаниями','return')]
 ]:[];
 const paged=async(label:string,text:string,rows:ReturnType<typeof button>[][]=[])=>{
  const pages=botTextPages(text),page=Math.max(0,Math.min(p.page||0,pages.length-1));
  return htmlScreen(u,ch,`<b>${h(label)} · #${h(taskNumber(t))}</b>${pages.length>1?` · ${page+1}/${pages.length}`:''}\nИсполнитель · ${h(name(t.assignee_id))}\nПостановщик · ${h(name(t.creator_id))}\n\n${h(pages[page])}`,[
   [...(page?[button('← Предыдущая часть',p.op,{...extra,page:page-1})]:[]),...(page+1<pages.length?[button('Продолжение →',p.op,{...extra,page:page+1})]:[])],...rows,back]);
 };
 if(p.op==='task_edit_permission'){
  const labels={pending:'Ожидает решения',approved:'Разрешено одно сохранение',rejected:'Отклонено',used:'Использовано'};
  const rows:ReturnType<typeof button>[][]=[];
  if(canDecide&&request)rows.push([form('Разрешить','permission_approve',request.id),form('Отклонить','permission_reject',request.id)]);
  if(canRequestEdit)rows.push([form('Запросить разрешение','permission_request')]);
  if(canEdit&&request?.state==='approved')rows.push([button('Редактировать задачу','edit',extra)]);
  return paged('Разрешение на редактирование',request?
   labels[request.state]+' · '+name(request.requesterId)+'\n\n'+request.reason+(request.decisionComment?'\n\n'+request.decisionComment:''):
   canRequestEdit?'Укажите, что нужно изменить. Запрос получит постановщик задачи.':'Активного запроса нет.',rows);
 }
 if(p.op==='task_details')return paged('Описание',t.title+'\n\n'+(t.description||'Описание пока не заполнено.'),[[button('Поля задачи','task_fields',extra)]]);
 if(p.op==='task_fields'){
  const showPlanning=(await config(db)).config.showPlanning;
  const integration=await taskIntegration(u,t.id,false);
  const lines=['Исполнитель: '+name(t.assignee_id),'Постановщик: '+name(t.creator_id),'Крайний срок: '+date(t.deadline)+(t.deadline?' МСК':''),...taskFacts,
   'Цена: '+formatPrice(t)+' · '+priceLabels[priceBand(t)],'Переносов срока: '+t.transfer_count,
   integrationLabels[integration.state],...(integration.error?[integration.error]:[]),
   ...(showPlanning?['Плановое начало: '+date(t.planned_start??null),'Плановое окончание: '+date(t.planned_end)]:[]),
   ...(t.delegated_from_id?['Поручение по задаче #'+t.delegated_from_id]:[]),
   ...(t.custom_fields?.length?['','Дополнительные поля',...t.custom_fields.map(f=>f.label+': '+(f.value||'—'))]:[])];
  return paged('Поля задачи',lines.join('\n'),[[button('Описание','task_details',extra)]]);
 }
 if(p.op==='task_result'){
  const external=d.bitrixLinked?await taskBitrixResults(u,t.id):null;
  const sections:string[]=[];
  if(last)sections.push(`Сдача №${last.round}${last.restored_from?' · восстановлена после отмены':''}\n${date(last.submitted_at)} МСК\n\n${last.result}${last.remark?'\n\nЗамечания:\n'+last.remark:''}`);
  for(const result of d.submissions.filter(item=>item.state==='recorded'))sections.push(
   ['Промежуточный результат · '+date(result.submitted_at)+' МСК',result.result,...(result.files??[]).map((file:{name:string})=>file.name)].filter(Boolean).join('\n'));
  for(const result of external?.items??[]){
   const files=result.files.map(file=>file.name??'Файл '+file.id);
   sections.push(['Битрикс24 · '+result.author+(result.occurred_at?' · '+date(result.occurred_at)+' МСК':''),result.body,...files].filter(Boolean).join('\n'));
  }
  if(external?.state==='pending')sections.push('Результат из Битрикс24 загружается.');
  if(external?.state==='unavailable')sections.push('Результат из Битрикс24 временно недоступен.');
  return paged('Результат работы',sections.join('\n\n')||'Результат ещё не сдавали.',
   [...reviewRows,...(recordButton?[[recordButton]]:[]),...(external?.state==='pending'?[[button('Обновить результат','task_result',extra)]]:[])]);
 }
 const changeText=change?[
  change.source==='bitrix'?'Изменения из Битрикс24':'Изменения в РУСПЭТ',
  ...approvalChangeLines(change,id=>people.find(x=>x.id===id)?.name),
  ...(change.routeChanged?['Маршрут пересчитан. Запрос снова на первом этапе.']:[]),
  ...(change.routeIssue?['Нужен другой согласующий.']:[])
 ].join('\n')+'\n\n':'';
 if(p.op==='task_approval')return paged('Согласование',pending?taskFacts.join('\n')+'\n\n'+
  `Запрос: ${pending.type==='deadline'?'перенос срока':pending.cancel_task?'отмена задачи':'закрытие задачи'}\nЦена задачи: ${formatPrice(t)}\nЭтап ${pending.current_step+1} из ${pending.route.length}\nАвтор: ${name(pending.requester_id)}\n${waiting?'Ждём уточнения от: '+name(pending.requester_id):(pending.clarification_answered_at?'Ответ получен. Решение за: ':'Решение за: ')+name(approver?.userId??'')}\nТекущий крайний срок: ${date(t.deadline)}${pending.proposed_deadline?'\nПредложенный крайний срок: '+date(pending.proposed_deadline):''}\n\n${changeText}Причина:\n${pending.reason}${pending.type==='completion'&&!pending.cancel_task?'\n\nРезультат работы:\n'+pending.plan:''}${pending.clarification_question?'\n\nВопрос:\n'+pending.clarification_question:''}${pending.clarification_answer?'\n\nОтвет:\n'+pending.clarification_answer:''}${d.deadlineHistory.length?'\n\nПрошлые переносы:\n'+d.deadlineHistory.map(item=>[date(item.from)+' → '+date(item.to)+' МСК · '+item.author,
   ...(item.reason?['Причина: '+item.reason]:[]),...(item.comments??[]).map(note=>(note.source==='result'?'Результат работы · ':'')+note.author+': '+note.text)].join('\n')).join('\n'):''}`:'Текущих согласований нет.',approvalRows);
 if(p.op==='discussion'){
  const external=d.bitrixLinked?await taskBitrixDiscussion(u,t.id):null;
  const list=discussionMessages(d.comments,name,external).reverse(),page=Math.max(0,Math.min(p.page||0,Math.max(0,list.length-1))),c=list[page];
  const loading=external?.state==='pending'||external?.results?.state==='pending';
  const text=c?[c.body,...(c.files??[]).map(file=>file.name??'Файл '+file.id)].filter(Boolean).join('\n')||'Сообщение без текста':
   loading?'Сообщения из Битрикс24 загружаются.':'Сообщений пока нет.';
  const parts=botTextPages(text),part=Math.max(0,Math.min(p.step||0,parts.length-1));
  return htmlScreen(u,ch,`<b>Обсуждение · #${h(taskNumber(t))}</b>\n${list.length?`Сообщение ${page+1} из ${list.length} · новые сначала`:''}\n\n${c?h(c.author)+' · '+h(c.source)+(c.at?' · '+date(c.at)+' МСК':'')+'\n':''}${h(parts[part])}${parts.length>1?`\n\nЧасть ${part+1}/${parts.length}`:''}`,[
   [...(part?[button('← Часть','discussion',{...extra,page,step:part-1})]:[]),...(part+1<parts.length?[button('Читать дальше →','discussion',{...extra,page,step:part+1})]:[])],
   [...(page?[button('← Новее','discussion',{...extra,page:page-1})]:[]),...(page+1<list.length?[button('Ранее →','discussion',{...extra,page:page+1})]:[])],
   [...(loading?[button('Обновить','discussion',extra)]:[]),form('Написать комментарий','comment',c?.approvalId||pending?.id)],back]);
 }
 if(p.op==='history'){
  const showPlanning=(await config(db)).config.showPlanning;
  const fields:Record<string,string>={title:'Название',description:'Описание',deadline:'Срок',status:'Состояние',assignee_id:'Исполнитель',planned_start:'Плановое начало',planned_end:'Плановое окончание'};
  const undone=new Set(d.events.flatMap(e=>e.kind==='action_undone'&&Array.isArray(e.data.originalEvents)?e.data.originalEvents as string[]:[]));
  const texts=d.events.flatMap(e=>{let text=date(e.created_at)+' МСК · '+(e.actor_id?name(e.actor_id):'Система')+'\n'+e.message+(undone.has(e.id)?' · действие отменено':'');const before=e.data.before as Record<string,unknown>|undefined,after=e.data.after as Record<string,unknown>|undefined;
   if(before&&after)for(const [key,label] of Object.entries(fields).filter(([key])=>showPlanning||!key.startsWith('planned_')))if(before[key]!==after[key])text+='\n'+label+': '+String(before[key]??'—')+' → '+String(after[key]??'—');
   for(const key of ['reason','progress','plan','comment','body','beforeBody','nextBody','question','answer'])if(e.data[key])text+='\n'+({reason:'Причина',progress:'Сделано',plan:'План / результат',comment:'Замечание / решение',body:'Комментарий',beforeBody:e.kind==='comment_deleted'?'Удалённый текст':'Было',nextBody:'Стало',question:'Уточнение',answer:'Ответ'} as Record<string,string>)[key]+': '+String(e.data[key]);
   return botTextPages(text);});
  const page=Math.max(0,Math.min(p.page||0,Math.max(0,texts.length-1)));
  return htmlScreen(u,ch,`<b>История · #${h(taskNumber(t))}</b> · ${page+1}/${Math.max(1,texts.length)}\n\n${h(texts[page]||'Записей пока нет.')}`,[
   [...(page?[button('← Новее','history',{...extra,page:page-1})]:[]),...(page+1<texts.length?[button('Раньше →','history',{...extra,page:page+1})]:[])],back]);
 }
 if(p.op==='task_more'){
  const rows:ReturnType<typeof button>[][]=[];
  if(d.approvalWatch?.canChange&&(t.status==='active'||t.status==='review')){
   const watch=d.approvalWatch;
   if(!watch.byCode)rows.push([button(watch.manual?'Снять с контроля':'Взять на контроль','approval_watch',{...extra,values:{enabled:String(!watch.manual)}})]);
  }
  if(canEdit)rows.push([button('Редактировать задачу','edit',extra)]);
  else if(canEditTaskPrice(u,t))rows.push([form('Изменить цену','edit_price')]);
  if(canRequestEdit||request)rows.push([button(request?'Разрешение на редактирование':'Запросить редактирование','task_edit_permission',extra)]);
  if(!pending&&!t.fixed_start&&t.status==='active'&&canRequest(u,t))rows.push([form('Предложить новый срок','deadline')]);
  if(t.creator_id===u.id)rows.push([form('Уведомить рукфила','notify_branch_lead')]);
  if(await canDelegateTask(u,t))rows.push([button('Делегировать задачу','delegate_list',extra)]);
  if(!t.workspace_read_only&&canTransferTaskRole(u,t))rows.push([button('Передать роль постановщика','creator_transfer',extra)]);
  const submission=d.submissions.find(item=>item.state==='review');
  if(t.status==='review'&&submission&&!submission.automatic&&(isWorkingUser(u,submission.author_id)||u.role==='admin')&&
   (!pending||pending.type==='completion'&&!pending.cancel_task&&pending.current_step===0))rows.push([form('Отозвать сдачу','withdraw_submission')]);
  if(isWorkingUser(u,t.creator_id)||u.role==='admin')rows.push([
   ...(t.status==='active'||t.status==='review'?[form('Отменить задачу','cancel_task')]:[form('Открыть задачу повторно','reopen_task')])
  ]);
  rows.push([button('Напоминания','task_reminders',extra)],[button('История','history',extra),button('Поля задачи','task_fields',extra)]);
  const lastAction=await lastUndo(u,t.id,db);if(lastAction)rows.push([button('Отменить последнее действие','undo_prepare',{...extra,target:lastAction.id})]);
  return htmlScreen(u,ch,`<b>Ещё действия · #${h(taskNumber(t))}</b>\n${h(compactTaskTitle(t.title))}${d.approvalWatch?.byCode?'\nКонтроль руководителя продаж по коду В.':''}`,[...rows,back]);
 }
 const context:string[]=[];
 const rows:ReturnType<typeof button>[][]=[];
 const planningRows:ReturnType<typeof button>[][]=[];
 const plan=d.personalPlan;
 if(d.creatorHandoffPending)rows.push([button('Принять роль постановщика','confirm',{...extra,kind:'accept_creator_handoff'})]);
 if(plan&&t.status==='active'){
  const next=assignmentPlanLabel(t,now);
  if(plan.needsAcceptance&&!pending&&next!=='Открыть задачу')
   rows.push([button(next,'ack_assignment',{...extra,kind:'accept_assignment',version:plan.epoch,revision:plan.revision})]);
  else if(!plan.needsAcceptance&&!t.fixed_start)
   planningRows.push([button(plan.plannedDay?'Изменить мой план':'Запланировать','form',
    {...extra,kind:'edit_personal_plan',version:plan.epoch,revision:plan.revision})]);
 }
 const control=!pending&&d.controls.find(c=>['waiting','escalated'].includes(c.state)&&(isWorkingUser(u,c.assignee_id)||u.role==='admin'));
 const overdue=taskQueue(t,now)==='overdue'||elapsedToday(t,now);
 const explained=!control?d.controls.find(c=>c.state==='answered'&&c.assignee_id===t.assignee_id):undefined;
 if(pending){
  const participant=waiting?pending.requester_id:approver?.userId;
  const mine=isWorkingUser(u,participant);
  if(participant)context.push(waiting?(mine?'От вас ждут уточнение':'Уточнение запрошено у '+name(participant)):'Решение за '+(mine?'вами':name(participant)));
  rows.push([button(mine?(waiting?'Ответить на уточнение':'Рассмотреть запрос'):'Посмотреть согласование','task_approval',extra)]);
  if(resultButton)rows.push([resultButton]);
 }else if(t.status==='active'&&canRequest(u,t)){
  if(last?.state==='returned')context.push('Есть замечания к результату');
  if(resultButton)rows.push([resultButton]);
  if(overdue){
   if(explained)context.push('Объяснение сохранено. Крайний срок истёк.');
   if(!t.fixed_start)rows.push([deadlineProposalButton(t,p.list,explained)]);
  }
 }
 rows.push(...planningRows);
 if(!plan?.needsAcceptance&&t.status==='active'&&d.assignmentReceipt?.state==='pending')context.push('Ждёт ознакомления исполнителя');
 if(t.status==='review'&&!pending&&next?.userId)context.push(isWorkingUser(u,next.userId)?'Задача ждёт вашей приёмки':'Задача на приёмке у '+name(next.userId));
 if(recordButton)rows.push([recordButton]);
 if(d.submissions.length||t.status==='review'||d.bitrixLinked)rows.push([button(t.status==='review'&&canReview(u,t,d.approvalScope)?'Открыть приёмку':last?.state==='returned'?'Результат и замечания':'Результат работы','task_result',extra)]);
 if(control){context.push('Нужно объяснение по проверке');rows.push([form('Дать объяснение','answer',control.id)]);}
 if(canDecide||request?.state==='approved'&&request.requesterId===u.id)
  rows.push([button(canDecide?'Решить запрос на редактирование':'Редактировать задачу',canDecide?'task_edit_permission':'edit',extra)]);
 const status=botTaskStatus({...t,assignment_pending:d.assignmentReceipt?.state==='pending'},now,!!pending),facts:string[]=[];
 if(t.status==='completed'&&t.completed_at)facts.push('Закрыта '+date(t.completed_at)+' МСК');
 if((t.status==='active'||t.status==='review'))facts.push(t.deadline?'Крайний срок '+date(t.deadline)+' МСК':'Без крайнего срока');
 if(t.fixed_start&&t.fixed_end)facts.push('Фиксированное время · '+date(t.fixed_start)+' — '+date(t.fixed_end)+' МСК');
 if(d.delegationClarification&&t.status==='active')facts.push('Ждёт уточнения постановщика · '+d.delegationClarification.reason);
 facts.push(...taskFacts);
 if(t.status==='active'&&canRequest(u,t))facts.push(
  'Результат · '+(taskRequiresResult(t)?'обязателен':'по желанию'),
  'Приёмка задачи · '+(requiresTaskReview(t)?'обязательна':'по правилам задачи'));
 if(!plan&&d.assignmentReceipt)facts.push(d.assignmentReceipt.state==='accepted'?'Исполнитель ознакомился':'Исполнитель ещё не ознакомился');
 if(plan?.plannedDay&&!t.fixed_start)facts.push('Мой план · '+plan.plannedDay.split('-').reverse().join('.')+' МСК');
 if(t.status==='review'&&!pending&&canComplete(u,t,d.approvalScope))rows.push([form('Завершить задачу','complete')]);
 facts.push('Исполнитель · '+name(t.assignee_id),'Постановщик · '+name(t.creator_id));
 const preview=botExcerpt(t.description,155);
 const text=[
  `<b>${h(botExcerpt(t.title,300))}</b>\n#${h(taskNumber(t))} · <b>${h(status)}</b>${t.important?' · Важно':''}`,
  h(facts.join('\n')),
  ...(context.length?[h(context.join('\n'))]:[]),
  ...(preview&&preview!==botExcerpt(t.title,155)?[h(preview)]:[])
 ].join('\n\n');
 rows.push([button('Описание','task_details',extra),button('Обсуждение'+(d.comments.length?' · '+d.comments.length:''),'discussion',extra)],
  [button('Ещё действия','task_more',extra)],
  [p.list?button('← К списку',p.list.op,p.list):button('← К задачам','tasks'),button('Меню','home')]);
 return htmlScreen(u,ch,text,rows);
}
