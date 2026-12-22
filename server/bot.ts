import {changeTaskLifecycle,lifecycleInput} from './task-lifecycle.js';
import {clientRequestScreen} from './client-request-checks.js';
import {button,date,screen,type BotScreen,type Payload} from './bot-ui.js';
import {deadlineProposalButton,renderBotTask} from './bot-task.js';
import {renderBotNavigation} from './bot-navigation.js';
import {notifyTaskBranchLead,readNotifications} from './notifications.js';
import {confirmClientNote,draftClientNote,parseClientNote,saveBotClientNote} from './bot-client-notes.js';
import {findVoiceTasks} from './voice-task-search.js';
import {botDue,botTaskStatus} from './bot-presentation.js';
import {parseVoiceIntent,type VoiceIntent} from './voice-intent.js';
import {normalizeActionField,prepareVoiceAction,taskActionFields,voiceLabels,type Field} from './bot-voice-actions.js';
import {voiceExample} from '../shared/voice.js';
import {compactTaskTitle} from '../shared/task-title.js';
import {responsibilityLabels} from '../shared/company-responsibility.js';
export type {BotScreen} from './bot-ui.js';
import {lastUndo,undoLastAction} from './undo.js';
import {checkPersonalPlanDay,saveTaskPlan,taskPlanInput} from './personal-calendar.js';
import {displayTaskNumber,resolveTaskNumber} from './task-numbers.js';
import {taskNumber} from '../shared/task-number.js';
import {workQueueTitle} from '../shared/work-queue.js';
import {formatPrice,priceBand,priceLabels,parsePrice,taskPrice} from '../shared/pricing.js';
import {reportText,publicOrigin} from './report-content.js';
import {linkedText,reportLink,escapeHtml,taskLink} from '../shared/report-links.js';
import {randomBytes} from 'node:crypto';
import {pool,transaction,type Db} from './db.js';
import {acknowledgeAlert,userAlerts,listTaskReminders,saveTaskReminder,disableTaskReminder,saveOneTimeReminder,cancelOneTimeReminder} from './reminders.js';
import {assert,AppError,canRequest,canSee} from './domain.js';
import {bootstrap,detail,addComment,answerControl,requestApproval,decide,answerClarification,config,getReport,listReports,previewDeadlineApproval,previewCompletionApproval} from './service.js';
import {canEditTaskPrice} from '../shared/task-edit.js';
import {acceptCreatorHandoff,canDelegateTask,canTransferTaskRole,createTask,delegateTask,delegationClients,delegationTargets,editTask,editTaskPrice,newTaskAssignees,reviewTask,taskAssignees,transferTaskRole,type TaskInput} from './workflow.js';
import {businessDay,elapsedToday,taskQueue,taskRequiresResult} from '../shared/queues.js';
import {requiresDeadlineReason} from '../shared/approval-policy.js';
import {activeTaskApproval} from '../shared/actions.js';
import {summarize} from '../shared/analytics.js';
import {defaultReportView,reportViews,reportViewLabel,type ReportView} from '../shared/report-parameters.js';
import {isTeamScope} from '../shared/team-scopes.js';
import type {Task,User} from '../shared/types.js';
import {taskInput} from './task-input.js';
import {activeSharedDraft,publishSharedDraft,readSharedDraft,saveSharedDraft,sharedDraftData} from './shared-task-draft.js';
import {decideTaskEdit,requestTaskEdit} from './task-edit-permissions.js';
import {setApprovalWatch} from './approval-hierarchy.js';
type VoiceSelection={key:string;intent:VoiceIntent;at:string;ids:string[]};
type Dialog={payload:Payload;fields:Field[];index:number;values:Record<string,string>;voice?:VoiceSelection};
const taskScreens=['task','history','discussion','task_details','task_fields','task_edit_permission','task_result','task_approval','task_more'];
async function saveDialog(db:Db,u:User,ch:string,dialog:Dialog,minutes=60){
 await db.query("INSERT INTO bot_sessions(actor_id,channel,data,expires_at) VALUES($1,$2,$3,now()+$4*interval '1 minute') ON CONFLICT(actor_id,channel) DO UPDATE SET data=excluded.data,expires_at=excluded.expires_at",[u.id,ch,JSON.stringify(dialog),minutes]);
}
function nextMissing(dialog:Dialog){
 while(dialog.index<dialog.fields.length&&Object.hasOwn(dialog.values,dialog.fields[dialog.index].key))dialog.index++;
}
export async function clearBotDraft(u:User,ch:string){await transaction(async db=>{await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[u.id+':'+ch]);await db.query('DELETE FROM bot_sessions WHERE actor_id=$1 AND channel=$2',[u.id,ch]);await db.query("UPDATE bot_buttons SET revoked=true WHERE actor_id=$1 AND channel=$2 AND receipt IS NULL AND payload->>'op' IN ('confirm','cancel','save_shared_draft','pick_reviewers','reviewers_ready')",[u.id,ch])})}
export async function botView(u:User,ch:string,p:Payload={op:'home'}):Promise<BotScreen>{
 if(p.id&&(taskScreens.includes(p.op)||p.op==='task_reminders'))p={...p,id:await resolveTaskNumber(p.id)};
 const result=await renderView(u,ch,p);
 if(p.id&&(taskScreens.includes(p.op)||p.op==='task_reminders'))await saveDialog(pool,u,ch,{payload:{op:'context',id:p.id},fields:[],index:0,values:{}},15);
 if(p.op==='home'&&process.env.PUBLIC_ORIGIN)result.links=[...(result.links||[]),{text:'Открыть мобильную версию',url:new URL('/mobile',process.env.PUBLIC_ORIGIN).href},{text:'Клиенты',url:new URL('/?view=okb&full=1',process.env.PUBLIC_ORIGIN).href}];
 if(p.op==='home'&&(await pool.query("SELECT 1 FROM client_request_checks WHERE user_id=$1 AND day=$2",[u.id,businessDay(new Date())])).rowCount){
  result.buttons.push(...(await screen(u,ch,'',[[button('Вечерний вопрос о клиентах','client_requests')]])).buttons);
 }
 if(p.op==='home'&&await activeSharedDraft(u)){
  result.buttons.push(...(await screen(u,ch,'',[[button('Продолжить общий черновик','open_shared_draft')]])).buttons);
 }
 if(p.op==='home'||p.op==='task')result.timingKind=p.op==='home'?'menu':'task';
 return result;
}
async function renderView(u:User,ch:string,p:Payload):Promise<BotScreen>{
 if(taskScreens.includes(p.op))return renderBotTask(u,ch,p);
 if(p.op==='creator_transfer'||p.op==='creator_transfer_preview'){
  const {task}=await detail(u,p.id!);
  assert(!task.workspace_read_only&&canTransferTaskRole(u,task),403,'Нет права передавать роль постановщика.');
  const candidates=(await newTaskAssignees(u)).filter(person=>person.id!==task.creator_id);
  const back=button('К задаче','task',{id:task.id,list:p.list});
  if(p.op==='creator_transfer_preview'){
   const person=candidates.find(item=>item.id===p.target);
   assert(person&&task.version===p.version,409,'Задача или состав сотрудников изменились. Откройте карточку заново.');
   return screen(u,ch,'Передать роль постановщика по задаче #'+taskNumber(task)+' сотруднику '+person.name+'?',[
    [button('Подтвердить передачу','confirm',{kind:'transfer_creator',id:task.id,version:task.version,target:person.id,list:p.list})],[back]
   ]);
  }
  const page=Math.max(0,Math.min(p.page??0,Math.ceil(candidates.length/8)-1));
  const pageButton=(label:string,next:number)=>button(label,'creator_transfer',{id:task.id,page:next,list:p.list});
  return screen(u,ch,'Кто будет постановщиком задачи #'+taskNumber(task)+'?',[
   ...candidates.slice(page*8,page*8+8).map(person=>[button(person.name,'creator_transfer_preview',{id:task.id,version:task.version,target:person.id,list:p.list})]),
   [...(page?[pageButton('← Назад',page-1)]:[]),...((page+1)*8<candidates.length?[pageButton('Далее →',page+1)]:[])],[back]
  ]);
 }
 if(p.op==='report_pdf'){const report=await getReport(u,p.id!);return {text:'PDF · '+new Date(report.created_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}),buttons:[],document:{reportId:report.id}};}
 if(p.op==='reports'){
  const view=(p.filter||defaultReportView(u)) as ReportView;
  assert(reportViews(u).includes(view),403,'Этот раздел отчётов недоступен.');
  const page=p.page||0,report=p.id?await getReport(u,p.id):null;
  const rows:ReturnType<typeof button>[][]=[];
  if(report){
   const content=reportText(report);
   if(report.kind==='nextday')rows.push([button('Задачи из плана','plan_tasks',{target:report.id,filter:report.parameters?.view||view})]);
   rows.push([button('PDF отчёта','report_pdf',{id:report.id})],
    [button('К архиву','reports',{page,filter:report.parameters?.view||view})],[button('Меню','home')]);
   const result=await screen(u,ch,content.text.slice(0,3900),rows);
   return {...result,text:linkedText(content.text.length>3500?content.text.slice(0,3400)+'\nПолная сводка — в PDF и на сайте.':content.text,content.links),
    format:'HTML',links:[{text:'Отчёт на сайте',url:reportLink(publicOrigin(),report.id)}]};
  }
  const archive=await listReports(u,{view,page:Math.floor(page/2)});
  for(const r of archive.items.slice((page%2)*10,(page%2)*10+10))rows.push([button(date(r.summary?.to||r.created_at)+' · '+({snapshot:'Снимок',daily:'Итоги и завтра',period:'За период',today:'Сегодня',overdue:'Просрочки',review:'Приёмка',nextday:'План'} as Record<string,string>)[r.kind||'snapshot'],'reports',{id:r.id,page,filter:view})]);
  rows.push([...(page?[button('← Назад','reports',{page:page-1,filter:view})]:[]),...((page+1)*10<archive.total?[button('Далее →','reports',{page:page+1,filter:view})]:[])],
   [button('Отчёт сейчас','report_now',{filter:view}),view==='mine'?button('План на завтра','report_plan',{filter:view}):button('Итоги дня','report_evening',{filter:view})],
   reportViews(u).filter(mode=>mode!==view).map(mode=>button(reportViewLabel(u,mode),'reports',{filter:mode})),[button('Меню','home')]);
  return screen(u,ch,'Отчёты · '+reportViewLabel(u,view)+'\nСохранённых снимков: '+archive.total,rows);
 }
 if(p.op==='delegate_list'||p.op==='delegate_preview'){
  const companyId=p.values?.companyId;
  const chosen:Record<string,string>=companyId?{companyId}:{};
  const {people,version,responsibility,workload}=await delegationTargets(u,p.id!,companyId);
  const automatic=p.op==='delegate_list'&&p.filter!=='manual'&&!!responsibility.managerId;
  if(p.op==='delegate_preview'||automatic){
   const person=people.find(person=>person.id===(automatic?responsibility.managerId:p.target));
   assert(person,403,'Выберите подчинённого из доступного списка.');
   const load=workload[person.id],suggested=load?.suggestedDay;
   const days=(load?.days??[]).slice(0,5).map(day=>dayText(day.day)+' · задач '+day.tasks+
    (day.fixed.length?' · занято '+day.fixed.map(slot=>date(slot.start).slice(-5)+'–'+date(slot.end).slice(-5)).join(', '):''));
   const values=automatic?{...chosen,assignment:'auto',responsibilityToken:responsibility.token!}:chosen;
   const create=(label:string,proposedDay?:string)=>button(label,'confirm',{kind:'delegate',id:p.id,list:p.list,version,target:person.id,
    values:proposedDay?{...values,proposedDay}:values});
   return screen(u,ch,`Создать поручение по задаче #${await displayTaskNumber(p.id!)} для ${person.name}?${automatic?'\nМенеджер клиента «'+responsibility.companyName+'» · '+responsibilityLabels[responsibility.source!]:''}${days.length?'\n\nЗагрузка по дням · МСК\n'+days.join('\n'):''}`,[
    ...(suggested?[[create('Предложить '+dayText(suggested),suggested)]]:[]),
    [create('Создать поручение')],
    [button('Другой сотрудник','delegate_list',{id:p.id,list:p.list,filter:'manual',values:chosen}),button('К задаче','task',{id:p.id,list:p.list})]
   ]);
  }
  const page=Math.max(0,Math.min(p.page||0,Math.ceil(people.length/8)-1));
  return screen(u,ch,people.length?(responsibility.reason?responsibility.reason+'\n':'')+'Кому делегировать задачу #'+await displayTaskNumber(p.id!)+'?':'В вашей области нет доступных подчинённых.',[
   ...people.slice(page*8,page*8+8).map(person=>[button(person.name,'delegate_preview',{id:p.id,list:p.list,target:person.id,values:chosen})]),
   [...(page?[button('← Назад','delegate_list',{id:p.id,page:page-1,filter:'manual',values:chosen})]:[]),...((page+1)*8<people.length?[button('Далее →','delegate_list',{id:p.id,page:page+1,filter:'manual',values:chosen})]:[])],
   ...(people.length&&!responsibility.companyId?[[button('Найти клиента в ОКБ','form',{id:p.id,kind:'delegate_client'})]]:[]),
   [button('К задаче','task',{id:p.id,list:p.list})]
  ]);
 }
 if(p.op==='reminder_days'){
  await detail(u,p.id!);const selected=(p.query||'').split(',').filter(Boolean).map(Number),names=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
  const choices=names.map((name,i)=>button((selected.includes(i+1)?'✓ ':'')+name,'reminder_days',{id:p.id,query:(selected.includes(i+1)?selected.filter(d=>d!==i+1):[...selected,i+1]).join(',')}));
  return screen(u,ch,'Выберите дни напоминания по задаче #'+await displayTaskNumber(p.id!)+' · время московское',[choices.slice(0,4),choices.slice(4),...(selected.length?[[button('Далее: время и недели','form',{id:p.id,kind:'reminder',values:{days:selected.join(',')}})]]:[]),[button('К задаче','task',{id:p.id,list:p.list})]]);
 }
 if(p.op==='task_reminders'){
  const state=await listTaskReminders(u,p.id!),active=state.schedules.filter(r=>r.enabled);
  const people=active.length?(await pool.query('SELECT id,name FROM users WHERE id=ANY($1)',[active.map(r=>r.recipient_id)])).rows:[];
  const name=(id:string)=>people.find(person=>person.id===id)?.name||id;
  return screen(u,ch,'Напоминания по задаче #'+await displayTaskNumber(p.id!)+'\n'+(active.map(r=>`${name(r.recipient_id)}: дни ${r.days.join(', ')} · ${r.times.join(', ')} МСК · ${r.weeks} нед.`).join('\n')||'Расписаний нет.')+'\nБез подтверждения бот напомнит ещё раз через 30 минут.',[[button('Разовое напоминание','form',{id:p.id,kind:'reminder_once'}),button('По расписанию','reminder_days',{id:p.id})],...state.oneTime.map(r=>[button('Отменить '+date(r.due_at),'confirm',{kind:'reminder_cancel_once',id:p.id,target:r.id})]),...active.map(r=>[button('Выключить: '+r.times.join(', '),'confirm',{kind:'reminder_cancel',id:p.id,target:r.id})]),[button('К задаче','task',{id:p.id,list:p.list}),button('Ожидают подтверждения','alerts')]]);
 }
 if(p.op==='alerts'){const alerts=(await userAlerts(u)).filter(a=>!a.acknowledged_at&&!a.canceled_at&&Date.parse(a.due_at)<=Date.now()&&Date.parse(a.expires_at)>Date.now());return screen(u,ch,'Напоминания, ожидающие подтверждения: '+alerts.length, [...alerts.slice(0,15).map(a=>[button('ОК · '+(a.task_id?'#'+a.task_id:a.kind),'confirm',{kind:'alert_ack',target:a.id})]),[button('Меню','home')]]);}
 if(p.op==='edit'){const d=await detail(u,p.id!);assert(d.editAccess.canEdit,403,'Нет права редактировать задачу. Исполнитель может запросить разрешение.');return screen(u,ch,'Редактирование #'+taskNumber(d.task)+' · '+compactTaskTitle(d.task.title),[[button('Название','form',{kind:'edit_title',id:p.id,version:d.task.version})],[button('Описание','form',{kind:'edit_description',id:p.id,version:d.task.version})],[button('Цена задачи','form',{kind:'edit_price',id:p.id,version:d.task.version})],[button('Исполнитель','assignee_list',{id:p.id,version:d.task.version})],[button('Крайний срок через согласование','form',{kind:'deadline',id:p.id,version:d.task.version})],[button('К задаче','task',{id:p.id,list:p.list})]]);}
 if(p.op==='assignee_list'){const d=await detail(u,p.id!);assert(d.editAccess.canEdit,403,'Нет права редактировать задачу.');const people=await taskAssignees(u,p.id!);const page=Math.max(0,Math.min(p.page||0,Math.ceil(people.length/8)-1));return screen(u,ch,'Выберите исполнителя · страница '+(page+1),[...people.slice(page*8,page*8+8).map(person=>[button(person.name,'assignee_prepare',{id:p.id,version:d.task.version,target:person.id})]),[...(page?[button('← Назад','assignee_list',{id:p.id,page:page-1})]:[]),...((page+1)*8<people.length?[button('Далее →','assignee_list',{id:p.id,page:page+1})]:[])],[button('К задаче','task',{id:p.id,list:p.list})]]);}
 if(p.op==='brief'){
  assert(u.role!=='employee',403,'Сводка команды доступна руководителям.');
  const view=(p.filter||'team') as ReportView;
  assert(reportViews(u).includes(view),403,'Этот раздел отчётов недоступен.');
  const data=await bootstrap(u,true),now=new Date(data.serverTime),name=(id:string)=>data.users.find(person=>person.id===id)?.name||id;
  const team=new Set(data.teamIds);
  const teamTasks=isTeamScope(view)&&data.salesTeams?new Set(data.salesTeams[view]):null;
  const tasks=data.tasks.filter(task=>view==='company'||(view==='mine'?task.assignee_id===u.id:view==='created'?task.creator_id===u.id:
   teamTasks?teamTasks.has(task.id):team.has(task.assignee_id)));
  const byId=new Map(tasks.map(task=>[task.id,task]));
  const paused=new Set(data.approvals.flatMap(a=>{const task=byId.get(a.task_id);return task&&activeTaskApproval(task,a)?[task.id]:[];}));
  const totals=(subset:Task[])=>{const value=summarize(subset,now,paused);return {...value,overdue:value.overdue+value.elapsedToday,today:value.today-value.elapsedToday};};
  const s=totals(tasks);
  const urgent=tasks.filter(t=>!paused.has(t.id)&&(taskQueue(t,now)==='overdue'||elapsedToday(t,now))).sort((a,b)=>Number(!!b.customer_risk)-Number(!!a.customer_risk)||(a.deadline||'').localeCompare(b.deadline||'')).slice(0,3);
  const breakdown=data.users.map(person=>({person,...totals(tasks.filter(task=>task.assignee_id===person.id))}))
   .filter(row=>row.unfinished).sort((a,b)=>b.overdue-a.overdue||b.today-a.today);
  const lines=breakdown.slice(0,6).map(row=>row.person.name+': '+row.overdue+' просрочено · '+row.today+' сегодня · '+row.unfinished+' открыто');
  const summary=`Открыто: ${s.unfinished} · Завершено: ${s.completed}\nПросрочено: ${s.overdue} · Срок сегодня: ${s.today}\nЖдёт приёмки: ${s.review} · Без срока: ${s.no_deadline}\nСогласований: ${paused.size}`;
  const priority=urgent.map(t=>`#${taskNumber(t)} · ${compactTaskTitle(t.title,105)}\n${name(t.assignee_id)} · ${date(t.deadline)}`).join('\n\n');
  const result=await screen(u,ch,[reportViewLabel(u,view)+' · '+date(data.serverTime)+' МСК',summary,lines.join('\n'),
   breakdown.length>6?'Ещё исполнителей: '+(breakdown.length-6):'',priority].filter(Boolean).join('\n\n'),[
   [button('Отчёты','reports',{filter:view}),...(isTeamScope(view)?[button('По сотрудникам','team',{team:data.salesTeams?view:undefined})]:[])],
   ...urgent.map(t=>[button('Открыть #'+taskNumber(t),'task',{id:t.id,list:{op:'brief',filter:view}})]),[button('Меню','home')]
  ]);
  if(view==='company')result.links=[{text:'Аналитика компании на сайте',url:new URL('/?view=overview',publicOrigin()).href}];
  return result;
 }
 if(p.op==='report_now'||p.op==='report_evening'||p.op==='report_plan'){
  const view=(p.filter||defaultReportView(u)) as ReportView;
  const report=await (await import('./service.js')).makeReport(u,p.op==='report_plan'?'nextday':p.op==='report_now'?'snapshot':'daily','bot:'+randomBytes(12).toString('hex'),new Date(),{view});
  return botView(u,ch,{op:'reports',id:report.id,filter:view});
 }
 return renderBotNavigation(u,ch,p);
}
function missingLabel(d:Dialog){
 const field=d.fields[d.index];
 if(field.key==='deadline'&&d.payload.values?.dueDay)return 'Дата уже указана: '+d.payload.values.dueDay+'. Назовите время по Москве.';
 return field.label;
}
const planAction=(kind:string|undefined)=>kind==='accept_assignment'||kind==='edit_personal_plan'||kind==='personal_step';
const dayText=(day:string)=>day.split('-').reverse().join('.');
async function prompt(u:User,ch:string,d:Dialog,db:Db){
 const deadlineComment=d.payload.kind==='approve_with_deadline'&&d.fields[d.index]?.key==='comment';
 const heading=d.payload.id?'Задача #'+await displayTaskNumber(d.payload.id,db):'Новая задача';
 const cancel=button('Отменить ввод','cancel',{id:d.payload.id,list:d.payload.list});
 if(planAction(d.payload.kind)&&d.values.deferPlan!=='true'){
  const {task,personalPlan}=await detail(u,d.payload.id!,db);
  assert(personalPlan&&task.status==='active',403,'План задачи выбирает исполнитель, пока задача в работе.');
  assert(personalPlan.epoch===d.payload.version,409,'Исполнитель изменился. Откройте актуальную задачу.');
  const now=new Date(),today=businessDay(now),tomorrow=businessDay(new Date(+now+86400000));
  const lastDay=task.deadline?businessDay(task.deadline):null;
  const choose=(label:string,day:string)=>button(label,'confirm',{...d.payload,op:'confirm',values:{plannedDay:day}});
  if(task.deadline&&Date.parse(task.deadline)<=+now){
   await saveDialog(db,u,ch,{payload:{op:'context',id:d.payload.id},fields:[],index:0,values:{}},15);
   const card=await renderBotTask(u,ch,{op:'task',id:d.payload.id,list:d.payload.list},db);
   const ack=d.payload.kind==='accept_assignment' ? await screen(u,ch,'',[
    [button('Ознакомиться без плана','confirm',{...d.payload,op:'confirm',values:{skipPlan:'true'}})]
   ],db):null;
   return {...card,text:'Крайний срок прошёл '+date(task.deadline)+' МСК.\n\n'+card.text,buttons:[...(ack?.buttons??[]),...card.buttons]};
  }
  const quick=[choose('Сегодня',today)];
  if(!lastDay||tomorrow<=lastDay)quick.push(choose('Завтра',tomorrow));
  if(lastDay&&lastDay>tomorrow)quick.push(choose('В день крайнего срока',lastDay));
  const suggested=personalPlan?.suggestedDay;
  const recommendation=suggested?[[choose((personalPlan.suggestedByManager?'Рукфил предложил: ':'Рекомендуем: ')+dayText(suggested),suggested)]]:[];
  const later=button('Пока без плана','form',{...d.payload,values:{deferPlan:'true'}});
  return screen(u,ch,heading+'\n'+missingLabel(d)+(lastDay?'\nПоследний день для плана — '+dayText(lastDay)+' МСК.':''),[...recommendation,quick,[later,cancel]],db);
 }
 return screen(u,ch,heading+(deadlineComment?'\nИтоговый крайний срок: '+date(d.values.deadline)+' МСК':'')+'\n'+missingLabel(d),
  [...(deadlineComment?
   [[button('Согласовать без комментария','confirm',{...d.payload,op:'confirm',values:{...d.values,comment:''}})]]:[]),
   ...(d.payload.kind==='create_task'&&d.fields[d.index]?.key==='assignee'?
   [[button('Себе','form',{...d.payload,values:{...d.values,assignee:u.id}})]]:[]),
   ...(d.payload.kind==='create_task'?[[button('Сохранить для панели','save_shared_draft',{...d.payload,op:'save_shared_draft',values:d.values})]]:[]),
   [cancel]],db);
}
const dayNames=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
async function draftSummary(d:Dialog,db:Db){
 const result:string[]=[];
 if(d.values.assignee){
  const person=(await db.query('SELECT name FROM users WHERE id=$1',[d.values.assignee])).rows[0];
  result.push('Исполнитель: '+(person?.name||d.values.assignee));
 }
 if(d.values.days)result.push('Дни: '+d.values.days.split(',').map(day=>dayNames[Number(day)-1]).join(', '));
 for(const f of d.fields){
  if(f.key==='assignee'||f.key==='days')continue;
  const value=d.values[f.key];
  if(!value)continue;
  if(f.key==='deadline')result.push((d.payload.kind==='approve_with_deadline'?'Итоговый крайний срок: ':'Дата: ')+(value==='none'?'Без срока':date(value)+' МСК'));
  else if(f.key==='reviewOn')result.push('Повторная проверка · '+dayText(value));
  else if(f.key==='plannedDay')result.push('День работы · '+dayText(value)+' МСК');
  else if(f.key==='comment'&&d.payload.kind==='approve_with_deadline')result.push('Комментарий\n'+value);
  else result.push(f.label+'\n'+(f.key==='price'&&value==='none'?'Без цены':value));
 }
 return result.join('\n\n');
}
async function confirmation(u:User,ch:string,d:Dialog,db:Db,heading?:string,offerResult=false){
 const summary=await draftSummary(d,db);
 const action=d.values.deferPlan==='true'?'Сохранить без плана':planAction(d.payload.kind)?'Запланировать день':d.payload.kind==='answer'?'Сохранить объяснение':d.payload.kind==='deadline'?'Запросить перенос':d.payload.kind==='approve_with_deadline'?'Согласовать с новым сроком':d.payload.kind==='complete'?'Завершить задачу':'Проверьте перед отправкой';
 const title=heading??(d.payload.id?action+' · #'+await displayTaskNumber(d.payload.id,db):'Проверьте новую задачу');
 const redo={...d.payload,values:d.payload.kind==='reminder'?{days:d.values.days}:undefined};
 const withdrawsDeadline=(d.payload.kind==='submit'||d.payload.kind==='complete')&&d.payload.id&&
  (await db.query("SELECT 1 FROM approvals WHERE task_id=$1 AND type='deadline' AND state='pending' AND canceled_at IS NULL",[d.payload.id])).rowCount;
 const hint=withdrawsDeadline?'\n\nЗапрос на перенос снимется. Крайний срок останется прежним.':'';
 const canChoose=d.payload.id&&['deadline','submit','complete'].includes(d.payload.kind??'');
 const reviewerCount=d.payload.reviewerIds?.length??0;
 const route=d.payload.id&&(d.payload.kind==='submit'||d.payload.kind==='complete'&&reviewerCount)?
  (await previewCompletionApproval(u,d.payload.id,d.payload.reviewerIds)).route:[];
 const reviewHint=route.length?'\n\nПриёмка · '+route.map(step=>step.name).join(' → '):'';
 return screen(u,ch,`${title}${hint}\n\n${summary.length>3000?summary.slice(0,3000)+'\n… Введённые ответы сохранены полностью.':summary}${reviewHint||(reviewerCount?'\n\nДополнительных согласующих · '+reviewerCount:'')}`,[
  [button(planAction(d.payload.kind)?(d.values.deferPlan==='true'?'Сохранить причину':'Сохранить день'):'Подтвердить и отправить','confirm',{...d.payload,op:'confirm',values:d.values})],
  ...(canChoose?[[button('Дополнительные согласующие','pick_reviewers',{...d.payload,op:'pick_reviewers',values:d.values,page:0})]]:[]),
  ...(d.payload.kind==='create_task'?[[button('Сохранить для панели','save_shared_draft',{...d.payload,op:'save_shared_draft',values:d.values})]]:[]),
  [...(offerResult?[button('Добавить результат','form',{...redo,withResult:true})]:
   d.fields.length?[button('Ввести заново','form',redo)]:[]),button('Отмена','cancel',{id:d.payload.id,list:d.payload.list})]
 ],db);
}
async function voiceActionDraft(u:User,ch:string,intent:VoiceIntent,db:Db,at:Date):Promise<BotScreen>{
 let response:BotScreen;
 const {payload,title}=await prepareVoiceAction(u,intent,db);
 const kind=payload.kind as typeof intent.kind|'complete';
 if(intent.values.dueDay)payload.values={dueDay:intent.values.dueDay};
 const submitting=kind==='submit'||kind==='complete';
 const task=payload.id&&(submitting||kind==='deadline')?(await detail(u,payload.id,db)).task:null;
 const optionalResult=submitting&&task&&!taskRequiresResult(task);
 const fields:Field[]=optionalResult&&!intent.values.comment||!intent.values.comment&&(kind==='accept'||kind==='approve')?[]:
  taskActionFields(kind,(await config(db)).config.responseMinLength).flatMap(f=>
   kind==='deadline'&&f.key==='reason'&&task&&!requiresDeadlineReason(task)?
    intent.values.reason?[{...f,min:0}]:[]:[f]);
 const values:Record<string,string>={};
 if(kind==='create_task'){
  if(!intent.values.deadline&&!intent.values.dueDay)values.deadline='none';
  if(!intent.values.description)values.description='';
 }
 let client='';
 if(kind==='delegate'){
  if(!intent.values.instruction)values.instruction='';
  if(!intent.values.assignee||/^(?:менеджер[ау]? клиента|ответственн\p{L}* клиента)$/iu.test(intent.values.assignee)){
   const {responsibility}=await delegationTargets(u,payload.id!,undefined,db);
   if(responsibility.managerId){
    Object.assign(values,{assignee:responsibility.managerId,assignment:'auto',responsibilityToken:responsibility.token!});
    client='\nКлиент: '+responsibility.companyName+' · '+responsibilityLabels[responsibility.source!];
   }
  }
 }
 const draft:Dialog={payload,fields,index:0,values};
 for(const f of fields){
  const value=intent.values[f.key];if(!value||(f.key==='assignee'&&values.assignment==='auto'))continue;
  try{values[f.key]=await normalizeActionField(u,payload,f,value,db,at);}
  catch(error){if(!(error instanceof AppError)||error.status!==400)throw error;}
 }
 const heading=voiceLabels[kind]+(payload.id?' · #'+await displayTaskNumber(payload.id,db)+'\n'+title.slice(0,180):'')+client;
 await db.query('DELETE FROM bot_sessions WHERE actor_id=$1 AND channel=$2',[u.id,ch]);
 await db.query("UPDATE bot_buttons SET revoked=true WHERE actor_id=$1 AND channel=$2 AND receipt IS NULL AND payload->>'op' IN ('confirm','cancel')",[u.id,ch]);
 nextMissing(draft);
 if(kind==='reminder_cancel_voice'){
  const reminders=await listTaskReminders(u,payload.id!);
  const choices=[
   ...reminders.oneTime.map(r=>[button('Отменить '+date(r.due_at),'confirm',{id:payload.id,kind:'reminder_cancel_once',target:r.id})]),
   ...reminders.schedules.filter(r=>r.enabled&&r.recipient_id===u.id).map(r=>[button('Выключить '+r.times.join(', '),'confirm',{id:payload.id,kind:'reminder_cancel',target:r.id})])
  ];
  response=await screen(u,ch,choices.length?heading+'\nВыберите напоминание.':'Активных личных напоминаний по этой задаче нет.',[...choices,[button('К задаче','task',{id:payload.id})]],db);
 }else if(draft.index===fields.length)response=await confirmation(u,ch,draft,db,heading);
 else{
  await saveDialog(db,u,ch,draft);
  const summary=(await draftSummary(draft,db)).slice(0,2500);
  response=await screen(u,ch,heading+(summary?'\n\n'+summary:'')+'\n\n'+missingLabel(draft),[
   ...(kind==='delegate'&&!values.assignee?[[button('Найти клиента в ОКБ','form',{id:payload.id,kind:'delegate_client'})]]:[]),
   [button('Отменить ввод','cancel',{id:payload.id})]
  ],db);
 }
 return response;
}

async function chooseVoiceTask(u:User,ch:string,selection:VoiceSelection,db:Db,page=0,allowDirect=true){
 const {intent,key}=selection;
 const query=intent.lookup?.trim()??'';
 const now=new Date();
 const found=query?await findVoiceTasks(u,query,intent.kind,db):[];
 const rows=found.slice(page*5,page*5+5);
 if(allowDirect&&found.length===1&&found[0].score>=95){
  try{return await voiceActionDraft(u,ch,{...intent,id:found[0].task.id},db,new Date(selection.at));}
  catch(error){if(!(error instanceof AppError)||![403,404,409].includes(error.status))throw error;}
 }
 selection.ids=rows.map(item=>item.task.id);
 await saveDialog(db,u,ch,{payload:{op:'voice_lookup'},fields:[],index:0,values:{},voice:selection},15);
 const label=voiceLabels[intent.kind];
 const listing=rows.map(({task,company,pending})=>
  '#'+taskNumber(task)+' · '+compactTaskTitle(task.title,128)+'\n'+[company.slice(0,65),botTaskStatus(task,now,pending),task.status==='completed'?'':botDue(task,now)].filter(Boolean).join(' · ')).join('\n\n');
 const help=query?'По «'+query+'» подходящих задач не нашёл. Напишите название клиента, часть названия задачи или её номер.':
  'Напишите название клиента, часть названия задачи или её номер.';
 return screen(u,ch,label+'\n\n'+(rows.length?'Выберите задачу'+(found.length>5?' · '+(page*5+1)+'–'+(page*5+rows.length)+' из '+found.length:'')+'\n\n'+listing+'\n\nМожно уточнить поиск сообщением.':help),[
  ...rows.map(({task})=>[button('#'+taskNumber(task)+' · '+compactTaskTitle(task.title,39),'voice_select',{id:task.id,target:key})]),
  [...(page>0?[button('← Назад','voice_page',{target:key,page:page-1})]:[]),
   ...((page+1)*5<found.length?[button('Дальше →','voice_page',{target:key,page:page+1})]:[])],
  [button('Отмена','cancel')]
 ],db);
}
export async function savedVoiceDraft(u:User,ch:string,inputId:string,db:Db=pool){
 return (await db.query('SELECT screen FROM bot_inputs WHERE actor_id=$1 AND channel=$2 AND input_id=$3',[u.id,ch,'voice:'+inputId])).rows[0]?.screen as BotScreen|undefined;
}
export async function botVoiceDraft(u:User,ch:string,transcript:string,inputId:string,at=new Date(),source:'voice'|'text'='voice'):Promise<BotScreen>{
 return transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[u.id+':'+ch]);
  const key=(source==='voice'?'voice:':'text-draft:')+inputId;
  const cached=(await db.query<{screen:BotScreen}>('SELECT screen FROM bot_inputs WHERE actor_id=$1 AND channel=$2 AND input_id=$3',[u.id,ch,key])).rows[0]?.screen;
  if(cached)return cached;
  const existing=(await db.query('SELECT data FROM bot_sessions WHERE actor_id=$1 AND channel=$2 AND expires_at>now()',[u.id,ch])).rows[0]?.data as Dialog|undefined;
  const context=existing?.payload.op==='context'?existing.payload.id:undefined;
  const note=parseClientNote(transcript);
  const intent=note?null:parseVoiceIntent(transcript,at,context);
  if(source==='voice'&&!note&&!intent&&existing&&!['context','search'].includes(existing.payload.op))return handleBotText(db,u,ch,transcript,key);
  let response:BotScreen;
  if(note)response=await draftClientNote(u,ch,note,db);
  else if(!intent){
   const help=source==='text'?'Укажите конкретное действие и, если нужно, название клиента или номер задачи.':'Распознал: '+transcript.slice(0,600)+'\n\nНазовите действие и клиента или номер задачи.';
   response=await screen(u,ch,help+' Например: «'+voiceExample+'»',[[button('Мои задачи','tasks'),button('Меню','home')]],db);
  }else if(intent.id||intent.kind==='create_task'){
   response=await voiceActionDraft(u,ch,intent,db,at);
  }else{
   await db.query("UPDATE bot_buttons SET revoked=true WHERE actor_id=$1 AND channel=$2 AND receipt IS NULL AND payload->>'op' IN ('confirm','cancel')",[u.id,ch]);
   response=await chooseVoiceTask(u,ch,{key:randomBytes(12).toString('hex'),intent,at:at.toISOString(),ids:[]},db);
  }
  await db.query('INSERT INTO bot_inputs(actor_id,channel,input_id,screen) VALUES($1,$2,$3,$4)',[u.id,ch,key,JSON.stringify(response)]);
  return response;
 });
}
export async function botClickError(u:User,ch:string,token:string,error:unknown):Promise<BotScreen>{
 const message=error instanceof AppError?error.message:'Не удалось завершить действие. Откройте задачу и проверьте историю.';
 if(error instanceof AppError&&[403,409].includes(error.status)){
  const task=(await pool.query<Task>(`SELECT t.* FROM bot_buttons b JOIN tasks t ON t.id=b.payload->>'id'
   WHERE b.token=$1 AND b.actor_id=$2 AND b.channel=$3`,[token,u.id,ch])).rows[0];
  if(task&&canSee(u,task))return screen(u,ch,message,[[button('Открыть актуальную задачу','task',{id:task.id}),button(workQueueTitle,'inbox')]]);
 }
 return {text:message,buttons:(await botView(u,ch)).buttons};
}
export async function botClick(u:User,ch:string,token:string):Promise<BotScreen>{
 const b=(await pool.query('SELECT * FROM bot_buttons WHERE token=$1 AND actor_id=$2 AND channel=$3 AND expires_at>now()',[token,u.id,ch])).rows[0];assert(b,409,'Кнопка устарела. Откройте меню заново.');const p=b.payload as Payload;
 if(p.op==='client_requests'||p.op==='client_request_task')return clientRequestScreen(u,ch,p);
 if(p.op==='notices_read'){
  await readNotifications(u,p.noticeIds||[]);
  return botView(u,ch,{op:'notices',filter:p.filter});
 }
 if(p.op==='approval_watch'){await setApprovalWatch(u,p.id!,p.values?.enabled==='true');return botView(u,ch,{op:'task_more',id:p.id,list:p.list});}
 if(p.op==='director_weekly_toggle'){
  await setApprovalWatch(u,p.id!,p.values?.enabled==='true');
  return botView(u,ch,{op:'director_weekly',target:p.target,page:p.page});
 }
 if(!['form','confirm','pick_reviewers','reviewers_ready','save_shared_draft','open_shared_draft','ack_assignment','cancel','accept_prepare','approval_accept_prepare','approval_deadline_prepare','assignee_prepare','undo_prepare','voice_select','voice_page','client_note_pick'].includes(p.op)){await clearBotDraft(u,ch);return botView(u,ch,p)}
 return transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[u.id+':'+ch]);
  const record=(await db.query('SELECT * FROM bot_buttons WHERE token=$1 FOR UPDATE',[token])).rows[0];if(record.receipt)return record.receipt as BotScreen;assert(!record.revoked,409,'Этот ввод отменён или заменён новым. Откройте актуальную задачу.');
  if(p.op==='save_shared_draft'||p.op==='open_shared_draft'){
   await db.query("UPDATE bot_buttons SET revoked=true WHERE actor_id=$1 AND channel=$2 AND token<>$3 AND receipt IS NULL AND (payload->>'kind'='create_task' OR payload->>'op'='cancel')",[u.id,ch,token]);
   let response:BotScreen;
   if(p.op==='save_shared_draft'){
    const old=p.sharedDraft?await readSharedDraft(u,p.sharedDraft,db):null;
    await saveSharedDraft(u,sharedDraftData.parse({values:p.values,settings:old?.data.settings}),p.sharedDraft);
    await db.query('DELETE FROM bot_sessions WHERE actor_id=$1 AND channel=$2',[u.id,ch]);
    response=await screen(u,ch,'Черновик сохранён. Откройте «Новая задача» в панели и нажмите «Загрузить общий черновик».',[
     [button('Продолжить здесь','open_shared_draft')],[button('Меню','home')]
    ],db);
    if(process.env.PUBLIC_ORIGIN)response.links=[{text:'Открыть форму задачи',url:new URL('/?view=tasks&compose=1&full=1',process.env.PUBLIC_ORIGIN).href}];
    await db.query('UPDATE bot_buttons SET receipt=$2 WHERE token=$1',[token,JSON.stringify(response)]);
   }else{
    const draft=await activeSharedDraft(u,db);
    assert(draft,404,'Активный черновик не найден.');
    const dialog:Dialog={payload:{op:'form',kind:'create_task',sharedDraft:{id:draft.id,revision:draft.revision}},
     fields:taskActionFields('create_task',1),index:0,values:{...draft.data.values}};
    nextMissing(dialog);
    if(dialog.index===dialog.fields.length)response=await confirmation(u,ch,dialog,db);
    else {await saveDialog(db,u,ch,dialog);response=await prompt(u,ch,dialog,db);}
   }
   return response;
  }
  if(p.op==='pick_reviewers'||p.op==='reviewers_ready'){
   const {task}=await detail(u,p.id!,db);
   assert(task.version===p.version,409,'Задача изменилась. Откройте карточку заново.');
   const {candidates,remaining=0}=p.kind==='deadline'?await previewDeadlineApproval(u,task.id):await previewCompletionApproval(u,task.id);
   const chosen=new Set(p.reviewerIds??[]);
   assert(chosen.size<=remaining&&[...chosen].every(id=>candidates.some(person=>person.id===id)),409,'Состав согласующих изменился. Откройте задачу заново.');
   await db.query("UPDATE bot_buttons SET revoked=true WHERE actor_id=$1 AND channel=$2 AND token<>$3 AND receipt IS NULL AND payload->>'id'=$4 AND payload->>'op' IN ('confirm','pick_reviewers','reviewers_ready')",[u.id,ch,token,task.id]);
   let response:BotScreen;
   if(p.op==='reviewers_ready'){
    const fields=taskActionFields(p.kind,(await config(db)).config.responseMinLength);
    response=await confirmation(u,ch,{payload:p,fields,index:fields.length,values:p.values??{}},db,undefined,
     p.kind!=='deadline'&&!p.values?.comment&&!taskRequiresResult(task));
   }else{
    const page=Math.max(0,Math.min(p.page??0,Math.ceil(candidates.length/8)-1));
    const pageButton=(label:string,next:number)=>button(label,'pick_reviewers',{...p,page:next});
    response=await screen(u,ch,'Дополнительные согласующие · '+chosen.size+' из '+remaining+'\n'+[...chosen].map(id=>candidates.find(person=>person.id===id)!.name).join(', '),[
     ...candidates.slice(page*8,page*8+8).filter(person=>chosen.has(person.id)||chosen.size<remaining).map(person=>[
      button((chosen.has(person.id)?'✓ ':'')+person.name,'pick_reviewers',{...p,page,reviewerIds:chosen.has(person.id)?[...chosen].filter(id=>id!==person.id):[...chosen,person.id]})
     ]),
     [...(page?[pageButton('← Назад',page-1)]:[]),...((page+1)*8<candidates.length?[pageButton('Далее →',page+1)]:[])],
     [button('К подтверждению','reviewers_ready',{...p,op:'reviewers_ready'})]
    ],db);
   }
   await db.query('UPDATE bot_buttons SET receipt=$2 WHERE token=$1',[token,JSON.stringify(response)]);
   return response;
  }
  if(planAction(p.kind)&&['ack_assignment','form','confirm'].includes(p.op)){
   await db.query("UPDATE bot_buttons SET revoked=true WHERE actor_id=$1 AND channel=$2 AND token<>$3 AND receipt IS NULL AND payload->>'op' IN ('confirm','cancel')",[u.id,ch,token]);
   const accept=p.kind==='accept_assignment';
   const detailPlan=accept&&p.op==='ack_assignment'?await detail(u,p.id!,db):null;
   const fixed=detailPlan?.task.fixed_start;
   const fixedDay=fixed&&detailPlan?.task.fixed_end&&Date.parse(detailPlan.task.fixed_end)>Date.now()?businessDay(fixed):undefined;
   const plannedDay=fixedDay??p.values?.plannedDay??(p.values?.deadline?businessDay(p.values.deadline):undefined);
   const defer=p.values?.deferPlan==='true';
   if(!fixed&&(p.op!=='confirm'||!plannedDay&&!defer&&p.values?.skipPlan!=='true')){
    const d:Dialog={payload:{...p,op:'form',values:undefined},
     fields:taskActionFields(defer?'defer_plan':p.kind,1),index:0,values:defer?{deferPlan:'true'}:{}};
    await saveDialog(db,u,ch,d);
    return prompt(u,ch,d,db);
   }
   const saved=await saveTaskPlan(u,p.id!,taskPlanInput.parse({epoch:p.version,revision:p.revision,accept,plannedDay,deferral:defer?{reason:p.values?.reason,reviewOn:p.values?.reviewOn}:undefined}));
   const card=await renderBotTask(u,ch,{op:'task',id:p.id,list:p.list},db);
   const text=(accept?'Ознакомление подтверждено. ':'')+(saved.plannedDay?'День в календаре — '+dayText(saved.plannedDay)+' МСК.':saved.reviewOn?'Повторная проверка — '+dayText(saved.reviewOn)+'.':'');
   const response={...card,text:text.trim()+'\n\n'+card.text};
   await db.query('UPDATE bot_buttons SET receipt=$2 WHERE token=$1',[token,JSON.stringify(response)]);
   await saveDialog(db,u,ch,{payload:{op:'context',id:p.id},fields:[],index:0,values:{}},15);
   return response;
  }
  if(p.op==='client_note_pick'){
   await db.query("UPDATE bot_buttons SET revoked=true WHERE actor_id=$1 AND channel=$2 AND token<>$3 AND receipt IS NULL AND payload->>'op' IN ('client_note_pick','confirm')",[u.id,ch,token]);
   const response=await confirmClientNote(u,ch,p,db);
   await db.query('UPDATE bot_buttons SET receipt=$2 WHERE token=$1',[token,JSON.stringify(response)]);
   return response;
  }
  if(p.op==='voice_select'||p.op==='voice_page'){
   const current=(await db.query('SELECT data FROM bot_sessions WHERE actor_id=$1 AND channel=$2 AND expires_at>now()',[u.id,ch])).rows[0]?.data as Dialog|undefined;
   const selection=current?.voice;
   assert(selection&&selection.key===p.target,409,'Этот список задач устарел. Используйте последний ответ бота.');
   if(p.op==='voice_page')return chooseVoiceTask(u,ch,selection,db,p.page??0,false);
   assert(p.id&&selection.ids.includes(p.id),409,'Эта задача больше не в текущем списке.');
   let response:BotScreen;
   try{response=await voiceActionDraft(u,ch,{...selection.intent,id:p.id},db,new Date(selection.at));}
   catch(error){
    if(!(error instanceof AppError)||![403,404,409].includes(error.status))throw error;
    const next=await chooseVoiceTask(u,ch,selection,db,0,false);
    return {...next,text:error.message+'\n\n'+next.text};
   }
   await db.query('UPDATE bot_buttons SET receipt=$2 WHERE token=$1',[token,JSON.stringify(response)]);
   return response;
  }
  if(p.op==='cancel'||p.op==='form')await db.query("UPDATE bot_buttons SET revoked=true WHERE actor_id=$1 AND channel=$2 AND receipt IS NULL AND payload->>'op' IN ('confirm','cancel','save_shared_draft','pick_reviewers','reviewers_ready')",[u.id,ch]);
  if(p.op==='cancel'){
   await db.query('DELETE FROM bot_sessions WHERE actor_id=$1 AND channel=$2',[u.id,ch]);
   if(p.id)await saveDialog(db,u,ch,{payload:{op:'context',id:p.id},fields:[],index:0,values:{}},15);
   return screen(u,ch,'Ввод отменён. Изменения не отправлены.',[[...(p.id?[button('К задаче','task',{id:p.id,list:p.list})]:[]),button('Меню','home')]],db);
  }
  if(p.op==='assignee_prepare'){const d=await detail(u,p.id!,db);assert(d.editAccess.canEdit,403,'Нет права редактировать задачу.');const person=(await db.query('SELECT name FROM users WHERE id=$1',[p.target])).rows[0];assert(person,400,'Исполнитель не найден.');return screen(u,ch,'Назначить исполнителем: '+person.name+'?',[[button('Указать причину','form',{kind:'edit_assignee',id:p.id,version:p.version,target:p.target})],[button('Отмена','cancel')]],db);}
  if(p.op==='accept_prepare')return screen(u,ch,`Принять результат по задаче #${await displayTaskNumber(p.id!,db)} без комментария?`,[[button('Да, принять результат','confirm',{kind:'accept',id:p.id,list:p.list,version:p.version,values:{comment:''}})],[button('Отмена','cancel')]],db);
  if(p.op==='approval_deadline_prepare')return screen(u,ch,`${p.values?.forwardToBranch==='true'?'Согласовать перенос и передать руководителю филиала':'Согласовать перенос'} задачи #${await displayTaskNumber(p.id!,db)} на ${date(p.values?.deadline??null)} МСК?`,[
   [button(p.values?.forwardToBranch==='true'?'Да, передать рукфилу':'Да, согласовать','confirm',{...p,op:'confirm',values:{...p.values,comment:''}})],
   [button('К согласованию','task_approval',{id:p.id,list:p.list})]
  ],db);
  if(p.op==='approval_accept_prepare'){
   const cancelTask=(await db.query<{cancel_task:boolean}>('SELECT cancel_task FROM approvals WHERE id=$1 AND task_id=$2',[p.target,p.id])).rows[0]?.cancel_task;
   return screen(u,ch,`${cancelTask?'Согласовать отмену задачи':'Принять результат по задаче'} #${await displayTaskNumber(p.id!,db)} без комментария?`,[
    [button(cancelTask?'Да, согласовать отмену':'Да, принять результат','confirm',{...p,op:'confirm',values:{comment:''}})],
    [button('К согласованию','task_approval',{id:p.id,list:p.list})]
   ],db);
  }
  if(p.op==='undo_prepare'){const last=await lastUndo(u,p.id,db);assert(last&&last.id===p.target,409,'Отмена недоступна: действие изменилось или прошло пять минут.');return screen(u,ch,`Отменить «${last.label}» по задаче #${await displayTaskNumber(last.task_id,db)}? История сохранится, участники получат уточнение.`,[[button('Да, отменить действие','confirm',{kind:'undo',id:last.task_id,list:p.list,target:last.id})],[button('Оставить действие','cancel')]],db);}
  if(p.op==='form'){
   const min=(await config(db)).config.responseMinLength;
   if(p.kind?.startsWith('edit_')){const d=await detail(u,p.id!,db);assert(d.editAccess.canEdit||p.kind==='edit_price'&&canEditTaskPrice(u,d.task),403,'Нет права редактировать задачу.');}
   const submitting=p.kind==='complete'||p.kind==='submit';
   const task=p.id&&(submitting||p.kind==='deadline')?(await detail(u,p.id,db)).task:null;
   const optionalResult=submitting&&task&&!taskRequiresResult(task);
   const skipResult=!!optionalResult&&!p.withResult;
   const fields=skipResult?[]:taskActionFields(p.kind,min,!p.target).map(f=>
    p.kind==='deadline'&&f.key==='reason'&&task&&!requiresDeadlineReason(task)?
     {...f,min:0,label:'Причина переноса (необязательно). Напишите «пропустить», чтобы продолжить.'}:f);
   const values={...p.values};
   if(p.kind==='deadline')delete values.plan;
   const d:Dialog={payload:p,fields,index:0,values};nextMissing(d);
   if(d.index===fields.length)return confirmation(u,ch,d,db,p.kind==='permission_approve'?'Разрешить одно редактирование задачи #'+await displayTaskNumber(p.id!,db)+'?':undefined,skipResult);
   await saveDialog(db,u,ch,d);return prompt(u,ch,d,db);
  }
  const v=p.values||{};let result='Действие сохранено.',resultTask:string|undefined;
  const nextActions:ReturnType<typeof button>[][]=[];
  if(p.kind==='create_task'){
   const draft=p.sharedDraft?await readSharedDraft(u,p.sharedDraft,db):null;
   const input=taskInput.parse({plannedStart:null,plannedEnd:null,important:null,customerRisk:null,parentId:null,...draft?.data.settings,
    title:v.title,description:v.description||'',deadlineReason:draft?.data.settings?.deadlineReason||v.description?.slice(0,1000),
    assigneeId:v.assignee,price:v.price==='none'?undefined:Number(v.price),deadline:v.deadline==='none'?null:v.deadline});
   const created=await (p.sharedDraft?publishSharedDraft(u,p.sharedDraft,input):createTask(u,input));resultTask=created.id;
   const integration=(await db.query<{number:string|null}>(`SELECT CASE WHEN state='sent' THEN created_external_id::text END AS number FROM bitrix_operations
    WHERE task_id=$1 AND payload->>'kind'='created' AND state<>'canceled' LIMIT 1`,[created.id])).rows[0];
   result=integration&&!integration.number?'Задача поставлена. Номер появится после подтверждения в Битрикс24.':
    'Задача #'+(integration?.number??await displayTaskNumber(created.id,db))+' поставлена.';
  }
  else if(p.kind==='withdraw_submission'||p.kind==='cancel_task'||p.kind==='reopen_task'){
   const action=p.kind==='withdraw_submission'?'withdraw':p.kind==='cancel_task'?'cancel':'reopen';
   const changed=await changeTaskLifecycle(u,p.id!,lifecycleInput.parse({action,version:p.version,reason:v.reason}));
   result=changed.state==='pending'?'Отмена задачи отправлена на согласование.':action==='cancel'?'Задача отменена.':action==='withdraw'?'Сдача отозвана.':'Задача снова в работе.';
  }
  else if(p.kind==='notify_branch_lead'){
   const notice=await notifyTaskBranchLead(u,p.id!,p.version!,v.note);
   result=(notice.sent?'Уведомление отправлено · ':'Руководитель уже уведомлён · ')+notice.recipient;
  }
  else if(p.kind==='client_note'){await saveBotClientNote(u,p,db);result='Заметка сохранена в карточке клиента.';}
  else if(p.kind==='undo'){await undoLastAction(u,p.target!);result='Действие отменено. Исходная запись и отмена сохранены в истории.'}
  else if(p.kind==='delegate'){
   const copy=await delegateTask(u,p.id!,{...(v.assignment==='auto'?{responsibilityToken:v.responsibilityToken}:{assigneeId:v.assignee||p.target!}),
    companyId:v.companyId,expectedVersion:p.version!,instruction:v.instruction||undefined,proposedDay:v.proposedDay});
   resultTask=copy.id;result='Поручение #'+await displayTaskNumber(copy.id,db)+' создано. После приёмки поручений основная задача продолжит свой маршрут.';
  }
  else if(p.kind==='comment'){await addComment(u,p.id!,v.comment,p.target);result='Комментарий сохранён в обсуждении задачи и доступен руководителю.'}
  else if(p.kind==='reminder'){await saveTaskReminder(u,p.id!,{recipientId:u.id,days:v.days.split(',').map(Number),times:v.times.split(',').map(s=>s.trim()),weeks:Number(v.weeks)},true);result='Напоминание сохранено. Время московское. Для доставки привяжите свой чат в панели.'}
  else if(p.kind==='reminder_once'){await saveOneTimeReminder(u,p.id!,v.deadline);result='Разовое напоминание сохранено на '+date(v.deadline)+' МСК. Доставка в личный чат подключённого бота.';}
  else if(p.kind==='reminder_cancel_once'){await cancelOneTimeReminder(u,p.target!);result='Разовое напоминание отменено.';}
  else if(p.kind==='reminder_cancel'){await disableTaskReminder(u,p.target!);result='Расписание выключено.'}
  else if(p.kind==='alert_ack'){await acknowledgeAlert(u,p.target!);result='ОК, получение напоминания подтверждено. Это не завершает задачу.'}
  else if(p.kind==='accept_creator_handoff'){await acceptCreatorHandoff(u,p.id!);result='Ознакомление постановщика подтверждено.';}
  else if(p.kind==='transfer_creator'){await transferTaskRole(u,p.id!,'creator',p.target!,p.version!);result='Роль постановщика передана. Новому постановщику нужно ознакомиться с задачей.';}
  else if(p.kind==='record'){await reviewTask(u,p.id!,'record',v.comment,p.version!);result='Результат добавлен. Задача остаётся в работе.';}
  else if(p.kind?.startsWith('edit_')){const d=await detail(u,p.id!,db),t=d.task;const input:TaskInput={title:t.title,description:t.description,assigneeId:t.assignee_id,deadline:t.deadline,plannedStart:t.planned_start||null,plannedEnd:t.planned_end,important:t.important,customerRisk:t.customer_risk,parentId:t.parent_id||null};if(p.kind==='edit_title'){assert(v.value.length<=500,400,'Название не длиннее 500 символов.');input.title=v.value;}else if(p.kind==='edit_description')input.description=v.value;else if(p.kind==='edit_price'){const price=parsePrice(v.price);assert(price!==null,400,'Укажите корректную цену в рублях.');input.price=price;}else input.assigneeId=v.assignee||p.target!;if(p.kind==='edit_price'&&canEditTaskPrice(u,t))await editTaskPrice(u,t.id,input.price!,p.version!,v.reason);
   else await editTask(u,t.id,input,p.version!,v.reason);
   result='Изменение сохранено в задаче и истории.'}
  else if(p.kind==='permission_request'){await requestTaskEdit(u,p.id!,p.version!,v.reason);result='Запрос отправлен постановщику задачи.';}
  else if(p.kind==='permission_approve'||p.kind==='permission_reject'){
   const approved=p.kind==='permission_approve';
   await decideTaskEdit(u,p.id!,p.target!,approved?'approve':'reject',v.comment||'');
   result=approved?'Исполнителю разрешено одно сохранение карточки.':'Запрос на редактирование отклонён.';
  }
  else if(p.kind==='answer'){
   await answerControl(u,p.target!,{reason:v.reason,progress:v.progress,plan:v.plan});
   const task=(await db.query<Task&{pending:boolean}>(`SELECT t.*,EXISTS(
    SELECT 1 FROM approvals a WHERE a.task_id=t.id AND a.state='pending') AS pending
    FROM tasks t JOIN control_requests c ON c.task_id=t.id WHERE c.id=$1`,[p.target])).rows[0];
   result='Объяснение сохранено.';
   if(task&&canSee(u,task)){
    const status=botTaskStatus(task,new Date(),task.pending);
    result+='\n'+status+(task.deadline&&(task.status==='active'||task.status==='review')?' · крайний срок '+date(task.deadline)+' МСК':'');
    if(task.pending)nextActions.push([button('Посмотреть согласование','task_approval',{id:task.id,list:p.list})]);
    else if(task.status==='active'&&canRequest(u,task)){
     if(!task.fixed_start)nextActions.push([deadlineProposalButton(task,p.list,{reason:v.reason})]);
     nextActions.push([button('Сдать результат','form',{id:task.id,kind:'submit',list:p.list,version:task.version})]);
    }
   }
  }
  else if(p.kind==='deadline'){const outcome=await requestApproval(u,p.id!,{type:'deadline',reason:v.reason??'',proposedDeadline:v.deadline,plannedDay:v.plannedDay,expectedVersion:p.version!,additionalReviewerIds:p.reviewerIds});result=outcome.applied?'Крайний срок изменён.':'Новый срок предложен. Текущий крайний срок изменится после согласования.'}
  else if(p.kind==='clarification'){
   await answerClarification(u,p.target!,v.answer,p.revision);
   result='Ответ добавлен в обсуждение. Запрос вернулся на решение тому же согласующему.';
   nextActions.push([button('Посмотреть согласование','task_approval',{id:p.id,list:p.list})]);
  }
  else if(['approve','approve_with_deadline','reject','later','clarify'].includes(p.kind!)){
   const adjusted=p.kind==='approve_with_deadline';
   const r=await decide(u,p.target!,{decision:adjusted?'approve':p.kind as 'approve'|'reject'|'later'|'clarify',
    comment:v.comment||'',expectedStep:p.step,expectedRevision:p.revision,remindMinutes:p.minutes,forwardToBranch:v.forwardToBranch==='true',approvedDeadline:adjusted?v.deadline:undefined});result=r.state==='stale'?'Задача изменилась. Нужен новый запрос.':p.kind==='clarify'?'Вопрос добавлен в обсуждение. Решение на этом этапе ждёт ответа автора.':p.kind==='later'?'Напоминание назначено.':r.state==='pending'?'Ваш этап согласован. Запрос передан следующему руководителю.':p.kind==='reject'?'Запрос отклонён. Причина сохранена.':adjusted?'Срок согласован на '+date(v.deadline)+' МСК.':'Согласование завершено.'}
  else{
   const review=await reviewTask(u,p.id!,p.kind as 'submit'|'accept'|'return'|'complete',v.comment||'',p.version!,[],p.reviewerIds);
   result=review.state==='review'?(p.kind==='submit'?'Результат передан на приёмку.':'Задача на приёмке.')+' Текущий согласующий указан в карточке.':
    review.state==='active'?'Задача возвращена. Замечания сохранены для исполнителя.':'Задача завершена.';
  }
  const undo=await lastUndo(u,undefined,db);
  if(p.id&&(await db.query("SELECT 1 FROM bitrix_operations WHERE task_id=$1 AND payload->>'actorId'=$2 AND created_at>=transaction_timestamp() AND state='pending' LIMIT 1",[p.id,u.id])).rowCount)result+='\n\nДействие сохранено в РУСПЭТ. Обмен с Битрикс24 выполняется по очереди; состояние видно в карточке задачи.';
  if(resultTask&&p.kind==='delegate')result+='\nПоручение создано локально: автоматическое создание задач в Битрикс24 пока не включено.';
  const response=await screen(u,ch,result,[...(p.filter==='client-requests'&&p.kind==='create_task'?[[button('К вечернему вопросу','client_requests',{target:p.target})]]:[]),...nextActions,...(resultTask?[[button(p.kind==='create_task'?'Открыть задачу':'Открыть поручение','task',{id:resultTask})]]:[]),[...(p.id?[button('К задаче','task',{id:p.id,list:p.list})]:[]),button(workQueueTitle,'inbox')],...(undo?[[button('Отменить последнее действие','undo_prepare',{id:undo.task_id,target:undo.id})]]:[])],db);
  await db.query('UPDATE bot_buttons SET receipt=$2 WHERE token=$1',[token,JSON.stringify(response)]);
  const context=resultTask||p.id;
  if(context)await saveDialog(db,u,ch,{payload:{op:'context',id:context},fields:[],index:0,values:{}},15);
  else await db.query('DELETE FROM bot_sessions WHERE actor_id=$1 AND channel=$2',[u.id,ch]);
  return response;
 });
}
export async function botText(u:User,ch:string,text:string,inputId:string):Promise<BotScreen>{
 return transaction(db=>handleBotText(db,u,ch,text,inputId));
}
async function handleBotText(db:Db,u:User,ch:string,text:string,inputId:string):Promise<BotScreen>{
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[u.id+':'+ch]);const old=(await db.query('SELECT screen FROM bot_inputs WHERE actor_id=$1 AND channel=$2 AND input_id=$3',[u.id,ch,inputId])).rows[0];if(old)return old.screen;
  const note=parseClientNote(text);
  if(note){
   const response=await draftClientNote(u,ch,note,db);
   await db.query('INSERT INTO bot_inputs(actor_id,channel,input_id,screen) VALUES($1,$2,$3,$4)',[u.id,ch,inputId,JSON.stringify(response)]);
   return response;
  }
  const row=(await db.query('SELECT * FROM bot_sessions WHERE actor_id=$1 AND channel=$2 AND expires_at>now() FOR UPDATE',[u.id,ch])).rows[0];
  const d=row?.data as Dialog|undefined;
  if(d?.voice){
   const selection={...d.voice,key:randomBytes(12).toString('hex'),intent:{...d.voice.intent,lookup:text.trim().slice(0,150)}};
   await db.query("UPDATE bot_buttons SET revoked=true WHERE actor_id=$1 AND channel=$2 AND receipt IS NULL AND payload->>'op'='cancel'",[u.id,ch]);
   const response=await chooseVoiceTask(u,ch,selection,db);
   await db.query('INSERT INTO bot_inputs(actor_id,channel,input_id,screen) VALUES($1,$2,$3,$4)',[u.id,ch,inputId,JSON.stringify(response)]);
   return response;
  }
  if(!d||['search','context'].includes(d.payload.op)){
   const response=await renderBotNavigation(u,ch,{op:'search',query:text.trim()},db);
   if(d)await db.query('DELETE FROM bot_sessions WHERE actor_id=$1 AND channel=$2',[u.id,ch]);
   await db.query('INSERT INTO bot_inputs(actor_id,channel,input_id,screen) VALUES($1,$2,$3,$4)',[u.id,ch,inputId,JSON.stringify(response)]);
   return response;
  }
  const f=d.fields[d.index];
  d.values[f.key]=await normalizeActionField(u,d.payload,f,text,db);
  if(d.payload.kind==='create_task')await db.query(`UPDATE bot_buttons SET revoked=true WHERE actor_id=$1 AND channel=$2
   AND receipt IS NULL AND payload->>'kind'='create_task' AND payload->>'op' IN ('save_shared_draft','form')`,[u.id,ch]);
  if(planAction(d.payload.kind)&&f.key==='plannedDay'){
   const {task,approvals}=await detail(u,d.payload.id!,db);
   const day=d.values.plannedDay,now=new Date();
   if(task.deadline&&!task.fixed_start&&canRequest(u,task)&&day>=businessDay(now)&&
    (day>businessDay(task.deadline)||Date.parse(task.deadline)<=+now)){
    const pending=approvals.some(approval=>approval.type==='deadline'&&activeTaskApproval(task,approval));
    const message='День работы '+dayText(day)+' требует переноса крайнего срока. ';
    const next=pending?button('Открыть согласование','task_approval',{id:task.id,list:d.payload.list}):
     button('Запросить перенос крайнего срока','form',{kind:'deadline',id:task.id,list:d.payload.list,version:task.version,values:{plannedDay:day,dueDay:day}});
    const response=await screen(u,ch,message+(pending?'Перенос уже согласуют. Можно ввести другую дату или открыть запрос.':'Можно ввести другую дату или запросить перенос.'),[
     [next],
     [button('Отменить ввод','cancel',{id:task.id,list:d.payload.list})]
    ],db);
    await db.query('INSERT INTO bot_inputs(actor_id,channel,input_id,screen) VALUES($1,$2,$3,$4)',[u.id,ch,inputId,JSON.stringify(response)]);
    return response;
   }
   checkPersonalPlanDay(day,task.deadline,now);
  }
  if(d.payload.kind==='delegate_client'){
   const id=d.payload.id!,clients=await delegationClients(u,id,d.values.client,db);
   if(clients.length)await db.query('DELETE FROM bot_sessions WHERE actor_id=$1 AND channel=$2',[u.id,ch]);
   const response=await screen(u,ch,clients.length?'Выберите клиента.':'Клиенты по этому запросу не найдены. Введите другое название или ИНН.',[
    ...clients.map(company=>[button(company.name.slice(0,55),'delegate_list',{id,values:{companyId:company.id}})]),
    [button('К поручению','delegate_list',{id})]
   ],db);
   await db.query('INSERT INTO bot_inputs(actor_id,channel,input_id,screen) VALUES($1,$2,$3,$4)',[u.id,ch,inputId,JSON.stringify(response)]);
   return response;
  }
  d.index++;nextMissing(d);
  let response:BotScreen;if(d.index<d.fields.length){await db.query('UPDATE bot_sessions SET data=$3 WHERE actor_id=$1 AND channel=$2',[u.id,ch,JSON.stringify(d)]);response=await prompt(u,ch,d,db)}else{
   // The draft is now immutable and bound to a one-time confirmation button.
   if(d.payload.kind==='approve_with_deadline'||planAction(d.payload.kind))await db.query("UPDATE bot_buttons SET revoked=true WHERE actor_id=$1 AND channel=$2 AND receipt IS NULL AND payload->>'op'='confirm'",[u.id,ch]);
   await db.query('DELETE FROM bot_sessions WHERE actor_id=$1 AND channel=$2',[u.id,ch]);response=await confirmation(u,ch,d,db);
  }
  await db.query('INSERT INTO bot_inputs(actor_id,channel,input_id,screen) VALUES($1,$2,$3,$4)',[u.id,ch,inputId,JSON.stringify(response)]);return response;
}

export async function alertScreen(u:User,ch:string,alert:{id:string;task_id:string|null;body:string;links?:{text:string;url:string}[];report_id?:string|null}):Promise<BotScreen>{const result=await screen(u,ch,alert.body,[[button('ОК, увидел','confirm',{kind:'alert_ack',target:alert.id,id:alert.task_id||undefined})],...(alert.task_id?[[button('Открыть задачу','task',{id:alert.task_id}),button('Новое напоминание','reminder_days',{id:alert.task_id})]]:[]),...(alert.report_id?[[button('Открыть отчёт','reports',{id:alert.report_id}),button('PDF','report_pdf',{id:alert.report_id})]]:[]),[button('Мои задачи','tasks')]]);return {...result,text:linkedText(alert.body,alert.links||[]),format:'HTML'};}
