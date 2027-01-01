import {preferenceRouter} from './workspace-preferences.js';
import {bitrixStaffSettings,bitrixStaffSettingsInput,linkBitrixStaffProfile,requestBitrixStaffSync,saveBitrixStaffSettings} from './bitrix-staff-settings.js';
import {canComplete} from '../shared/actions.js';
import {acceptCreatorHandoff,decideAssigneeChange,requestAssigneeChange,transferTaskRole} from './workflow.js';
import {createCalendarReminder,removeCalendarReminder} from './calendar-reminders.js';
import {applyTaskBatch,taskBatchInput} from './task-batch.js';
import {applyTaskImport,previewTaskImport,readTaskSpreadsheet,taskImportPreviewInput,taskImportInput} from './task-import.js';
import {changeClientDeal,clientDealChange,clientDealTasks,createClientDeal,newClientDeal,setClientDealTasks} from './client-deals.js';
import {dailyPlanFact} from './daily-plan-fact.js';
import {changeTaskLifecycle,lifecycleInput} from './task-lifecycle.js';
import {fixedTimeInput,saveFixedTime} from './fixed-task-time.js';
import {reviewers,replaceCurrentReviewer,reviewerInput,reviewerReplacementInput,setTaskReviewers} from './task-reviewers.js';
import {addChecklistItem,addChecklistItems,checklistItemUpdate,checklistRevision,newChecklistItem,newChecklistItems,removeChecklistItem,updateChecklistItem} from './task-checklist.js';
import {creatorViewGrants,listCreatorTasks,setCreatorView} from './task-creator-views.js';
import {exchangeComparison,exchangeOperations,exchangeQueues,manageExchangeOperation} from './bitrix-monitoring.js';
import {delegationIntake,pilotMonitoring} from './pilot-monitoring.js';
import {notifyTaskBranchLead} from './notifications.js';
import {branchApprovalLeads,saveBranchApprovalLeads} from './branch-approvals.js';
import {importStaff,staffSummary} from './staff-import.js';
import {listRegistrations,reviewRegistration} from './telegram-onboarding.js';
import {telegramLoginRouter,sessionUser,clearBrowserLogin,setTelegramBinding,readCookie,sessionCookieOptions,sessionIdleInterval,touchSession} from './telegram-login.js';
import {receiveBitrixEvent} from './bitrix-events.js';
import {archiveStatus} from './bitrix-archive.js';
import {selectedPilotManagers} from './pilot-selection.js';
import {companyResponsibility,syncCompanySnapshots} from './company-responsibility.js';
import {myDelegations,orgDirectory,setManager,saveSubstitution,revokeSubstitution} from './org.js';
import {companyWork,companyWorkQuery,listTaskTemplates,saveTaskTemplate,removeTaskTemplate} from './task-workspace.js';
import {dadataConfigured,suggestCompanies} from './dadata.js';
import {clientPeople,saveClientPerson,archiveClientPerson,listProducts,saveProduct,portfolioOverview} from './crm.js';
import {listCompanies,saveCompany,getCompany,companyContacts,recordCompanyContact} from './okb.js';
import {saveSchedule,listSchedules,toggleSchedule,saveProcess,listProcesses,previewProcess,toggleProcess} from './work-design.js';
import {taskInput,taskPriceInput} from './task-input.js';
import {activeSharedDraft,publishSharedDraft,saveSharedDraft,sharedDraftData,sharedDraftRef} from './shared-task-draft.js';
import {formatPrice,priceLabels,priceBand} from '../shared/pricing.js';
import {defaultDeadlineTime} from '../shared/task-defaults.js';
import {changeUserAccount,createUserAccount,ownAccounts,staffAccounts,updateOwnAccount} from './account-access.js';
import {createEmployeeProfile,linkStaffProfile,updateEmployeeProfile} from './employee-profiles.js';
import {setStaffRollout,setStaffWorkOverride,staffRolloutStatus} from './staff-rollout.js';
import {setNotificationLock,notificationPreference,notificationPreferenceInput,personalNotifications,readNotifications,saveNotificationPreference} from './notifications.js';
import {setOwnerBitrixExchange,updateOwnerControls,updateStaffPermissions,employeeSkins,petRecipients} from './owner-operations.js';
import {ownerControls} from './owner-controls.js';
import {addMeetingPart,createMeeting,finishMeeting,listMeetings,makeMeetingSummary,meetingDetail,meetingDirectory,shareMeeting,removeMeeting} from './meetings.js';
import {meetingMaxParts} from '../shared/meetings.js';
import {requestTaskReconciliation,taskIntegration,taskReconciliationStatus} from './bitrix-fields.js';
import {bitrixTaskDetails} from './bitrix-task-details.js';
import {bitrixChecklistChange,bitrixMemberChange,queueBitrixChecklistChange,queueBitrixMemberChange} from './bitrix-task-content.js';
import {taskBitrixFile} from './bitrix-task-files.js';
import {readResultFile,removeResultFileDraft,resultFileIds,resultFileName,uploadResultFile} from './task-result-files.js';
import {pilotReadiness,pilotQueue} from './pilot-readiness.js';
import {managementProgress,resetObservation,setNudgePreference,nudgeTeam} from './management.js';
import {lastUndo,staffUndoHistory,undoLastAction,undoStaffAction} from './undo.js';
import {listJournal} from './journal.js';
import {reportPdf} from './report-pdf.js';
import {taskSyncStatus} from './task-sync.js';
import {reminderInput,listTaskReminders,saveTaskReminder,disableTaskReminder,acknowledgeAlert,userAlerts} from './reminders.js';
import {botView,botClick,botText,clearBotDraft,botVoiceDraft,savedVoiceDraft,type BotScreen} from './bot.js';
import {taskGroups,createTaskGroup,groupTask,groupCompanyTask} from './task-groups.js';
import {clientNotes,addClientNote} from './client-notes.js';
import {checkDialogueAudio,createClientDialogue,evaluateClientDialogue,getClientDialogue,listClientDialogues,uploadDialogueAudio} from './client-dialogues.js';
import {clientAudioMaxBytes} from '../shared/client-dialogues.js';
import {previewTelephony,importTelephony} from './client-telephony.js';
import {dialogueSourceRouter} from './dialogue-source-api.js';
import {listDialogueImportReview,resolveDialogueImport} from './dialogue-ingestion.js';
import {createDialogueTask,listDialogueTasks} from './client-dialogue-tasks.js';
import {parseVoiceIntent} from './voice-intent.js';
import {taskCommand} from './task-command.js';
import {parseMoscowInput,resolveAssignee} from './bot-voice-actions.js';
import {browserAudioFormat,transcribeAudio,voiceEnabled} from './transcription.js';
import {voiceMaxBytes} from '../shared/voice.js';
import {pilotStatus,pairPilot,configurePilot} from './telegram-pilot.js';
import {removeWebPush,saveWebPush,webPushEndpoint,webPushStatus,webPushSubscription,testDevicePush} from './web-push.js';
import {printReport} from './report-print.js';
import express from 'express';
import compression from 'compression';
import {constants as zlib} from 'node:zlib';
import {verifyPassword} from './passwords.js';
import {AuthAttempts} from './auth-attempts.js';
import {demoAuthAllowed} from './demo-auth.js';
import {isIP} from 'node:net';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { z, ZodError } from 'zod';
import { pool } from './db.js';
import {resolveTaskNumber} from './task-numbers.js';
import {workspaceSearch,workspaceSearchInput} from './workspace-search.js';
import { AppError, assert } from './domain.js';
import * as service from './service.js';
import {accessDirectory,systemStatus} from './system-status.js';
import {ownerTimeRouter} from './owner-time.js';
import {bulkPlanInput,bulkPlanTasks,calendarMonthInput,personalCalendar,personalPlanningQueues,saveStaffWork,saveTaskPlan,staffWorkInput,taskPlanInput} from './personal-calendar.js';
import {analyticsOverview} from './team-analytics.js';
import {analyticsAccess} from './analytics-scope.js';
import {analyticsColumns,analyticsMetrics,waitingStages} from '../shared/team-analytics.js';
import {workspaceLabelKeys} from '../shared/workspace-labels.js';
import {operationsStatus,saveAutomation,retryJob,tick} from './automation.js';
import {classifyTaskBranch,createTask,createTaskCopy,delegateTask,delegateTasks,takeDelegation,delegationClients,delegationLinks,delegationTargets,editTask,editTaskPrice,newTaskAssignees,requestDelegationClarification,reviewTask,taskAssignees} from './workflow.js';
import {decideTaskEdit,requestTaskEdit} from './task-edit-permissions.js';
import {approvalScope,approvalHierarchy,setApprovalHierarchy,setApprovalWatch} from './approval-hierarchy.js';
import {directorBatchStatus,directorBatchTasks,sendDirectorBatch,weeklyDirectorTasks} from './management-notices.js';
import {taskWrite} from './task-write.js';
import {partnerPath,partnerTaskRouter} from './partner-task-api.js';
import {partnerExchangeJournal} from './partner-exchange.js';
import {externalKey} from './partner-tasks.js';
import {workspaceChanges} from './workspace-changes.js';
import {incomingStatus} from './incoming-status.js';
import {partnerLogin} from './partner-login.js';
import {syncPartnerStaff,staffLinks,decideStaff} from './partner-staff.js';
import {directoryCheck,endPartnerSession,handoff,mappedId,ssoConfigured,ssoSettings} from './partner-sso.js';
import {trainingMaterials} from '../shared/training-materials.js';
import {listProjectDocuments,projectDocumentFile} from './project-documents.js';
import {workingUser} from './owner-work-profile.js';
import {accountUserId} from '../shared/work-user.js';
import type { Task,User } from '../shared/types.js';
declare global { namespace Express { interface Request { actor:User } } }
const text=z.string().trim().min(1).max(4000), date=z.iso.datetime({offset:true});
const selector=z.enum(['branchManager','salesHead','director','creator']);
const rules=z.object({defaultDeadlineTime:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),approvalReminderMinutes:z.number().int().min(5).max(1440).optional(),lowBudgetApprovalLimit:z.number().int().min(0).max(999999999).optional(),requiredPrice:z.boolean().optional(),showPlanning:z.boolean().optional(),writtenRules:z.array(z.object({text:z.string().trim().min(1).max(500),severity:z.enum(['critical','warning','info'])})).max(30).optional(),overdue:z.boolean(),missingDeadline:z.boolean(),plannedOverdue:z.boolean(),requiredFields:z.boolean(),code:z.boolean(),planning:z.boolean().optional(),responseMinLength:z.number().int().min(5).max(200),reminderMinutes:z.number().int().min(1).max(1440),maxReminders:z.number().int().min(0).max(10),routes:z.object({deadline:z.array(selector).min(1).max(4),completion:z.array(selector).min(1).max(4)})});
const reportView=z.enum(['mine','created','team','sales','company']);
const reportParameters=z.object({view:reportView.optional(),actorId:z.string().max(100).optional(),from:date.optional(),to:date.optional(),assigneeId:z.string().max(100).optional(),creatorId:z.string().max(100).optional(),priceBand:z.enum(['low','medium','high','premium','unknown']).optional(),queue:z.enum(['all','front','overdue','today','review','completed','no_deadline']).optional()});
const viewAsHeader='X-Ruspet-View-As';
const viewAsReads=new Set(['/bootstrap','/journal','/management/progress','/alerts','/delegations','/reports','/workspace-search']);
const viewAsTaskRead=/^\/tasks\/[^/]+(?:\/(?:integration|delegation|reminders|discussion|results))?$/;
const viewAsReportRead=/^\/reports\/[a-f0-9-]{36}$/i;
const workRoutes=new Set(['alerts','approvals','bootstrap','bot','controls','delegations','director-approval-batches',
 'director-weekly-tasks','journal','notifications','okb','personal-calendar','reminders','reports','task-assignees',
 'task-creator-views','task-groups','task-templates','tasks','undo','voice','work-design','workspace-search']);
const hash=(token:string)=>createHash('sha256').update(token).digest('hex');
const accountUsername=z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,32}$/);
const missingAccountHash='scrypt:'+'00'.repeat(16)+':'+'00'.repeat(64);
const webBotChannel=(req:express.Request)=>(req.query.channel==='mobile'?'mobile':'preview')+(req.actor.owner_account_id?':owner':'');
export function createApp({managerPreview=false,allowLocalDemo=true,projectDocumentsDir=resolve('.secrets/project-documents')}:
 {managerPreview?:boolean;allowLocalDemo?:boolean;projectDocumentsDir?:string}={}) {
 const app=express(); app.disable('x-powered-by');
 if(process.env.TRUST_LOOPBACK_PROXY==='true')app.set('trust proxy','loopback');
 const compress=compression({level:3,brotli:{params:{[zlib.BROTLI_PARAM_QUALITY]:3}}});
 const voiceInputs=new Map<string,Promise<BotScreen>>();
 const allowDemo=(req:express.Request)=>allowLocalDemo&&!managerPreview&&demoAuthAllowed(req);
 app.use('/api',async(req,res,next)=>{
  const target=req.get(viewAsHeader);
  if(target===undefined)return next();
  res.setHeader('Cache-Control','no-store');
  const token=req.headers.cookie?.split('; ').find(value=>value.startsWith('ruspet_session='))?.slice(15);
  const administrator=token?await sessionUser(token,allowDemo(req)):null;
  assert(administrator,401,'Войдите в систему.');
  assert(administrator.role==='admin',403,'Просмотр от имени сотрудника доступен администратору.');
  assert(req.method==='GET'&&(viewAsReads.has(req.path)||viewAsTaskRead.test(req.path)||viewAsReportRead.test(req.path)),403,'В режиме просмотра доступны только рабочие данные для чтения.');
  let id:string;
  try{id=decodeURIComponent(target);}catch{throw new AppError(400,'Некорректный ID сотрудника.');}
  assert(id.length>0&&id.length<=100,400,'Некорректный ID сотрудника.');
  const user=(await pool.query<User>('SELECT u.* FROM users u JOIN ruspet_active_staff s USING(id) WHERE u.id=$1',[id])).rows[0];
  assert(user,404,'Сотрудник не найден.');
  assert(!user.root_access,403,'Для доступа владельца нужен отдельный вход.');
  req.actor=user;
  next();
 });
 app.use(partnerPath,partnerTaskRouter());
 app.use('/api/integrations/v1/dialogues',dialogueSourceRouter());
 app.use('/api/integrations/v1/companies/batch',express.json({limit:'512kb'}));
 app.use('/api/workspace-preferences',express.json({limit:'256kb'}));
 app.use('/api/tasks/import',express.json({limit:'3mb'}));
 app.use(express.json({limit:'32kb'}));
 app.post(['/api/bitrix/events','/integrations/bitrix/events'],express.urlencoded({extended:true,limit:'128kb',parameterLimit:1000}),express.json({limit:'128kb'}),async(req,res)=>{res.setHeader('Cache-Control','no-store');res.json(await receiveBitrixEvent(req.body));});
 const loginAttempts=new AuthAttempts(),credentialChanges=new AuthAttempts();
 app.use((req,res,next)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'self'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'");next();});
 app.use('/api',(req,res,next)=>{res.setHeader('Cache-Control','no-store');if(!['GET','HEAD','OPTIONS'].includes(req.method)&&req.get('origin')){const allowed=[`http://${req.get('host')}`,'http://127.0.0.1:5173','http://localhost:5173'];if(process.env.PUBLIC_ORIGIN)allowed.push(new URL(process.env.PUBLIC_ORIGIN).origin);if(!allowed.includes(req.get('origin')!))return res.status(403).json({error:'Запрос с другого сайта запрещён.'});}next();});
 app.get('/api/health',async(_req,res)=>{await pool.query('SELECT 1');res.json({ok:true,database:'postgresql',taskProvider:'mock',telegram:(await pool.query('SELECT enabled FROM telegram_settings WHERE id=1')).rows[0]?.enabled?'personal-pilot':'disabled'});});
 app.get('/api/auth/mode',(req,res)=>res.json({demo:allowDemo(req)}));
 app.use('/api/auth/qr',telegramLoginRouter());
 if(!managerPreview)app.use('/sso',partnerLogin());
 app.get('/api/auth/partner',async(_req,res)=>{
  const enabled=!managerPreview&&ssoConfigured()&&await ssoSettings().then(s=>!s.source.setup&&!s.source.taskDirectory).catch(()=>false);
  res.json({enabled});
 });
 app.get('/api/demo/users',async(req,res)=>{assert(allowDemo(req),403,'Демонстрационный вход отключён.');res.json((await pool.query('SELECT u.* FROM users u JOIN ruspet_active_staff s USING(id) WHERE NOT u.root_access ORDER BY u.id')).rows);});
 app.post('/api/demo/login',async(req,res)=>{
  assert(allowDemo(req),403,'Демонстрационный вход отключён.');
  const {userId}=z.object({userId:text}).parse(req.body);const user=(await pool.query('SELECT u.* FROM users u JOIN ruspet_active_staff s USING(id) WHERE u.id=$1',[userId])).rows[0];assert(user,400,'Пользователь не найден.');
  assert(!user.root_access,403,'Для доступа владельца нужен отдельный вход.');
  const old=req.headers.cookie?.split('; ').find(v=>v.startsWith('ruspet_session='))?.slice(15);if(old)await pool.query('DELETE FROM sessions WHERE token_hash=$1',[hash(old)]);
  const token=randomBytes(32).toString('hex');await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at,auth_method) VALUES($1,$2,now()+$3::interval,'demo')",[hash(token),userId,sessionIdleInterval]);
  res.cookie('ruspet_session',token,sessionCookieOptions());res.json({user});
 });
 app.post('/api/auth/login',async(req,res)=>{
  const {username,password}=z.object({username:z.string().trim().toLowerCase().min(3).max(32),password:z.string().min(1).max(200)}).parse(req.body);
  const ip=req.ip??'',source=isIP(ip)?ip:'unknown';
  const attempt=loginAttempts.enter([{key:source,attempts:60},{key:source+'/'+username,attempts:8}]);
  if('retryAfter' in attempt){
   res.set('Retry-After',String(attempt.retryAfter));
   if(attempt.report)console.warn('[auth] password login throttled',JSON.stringify({source,retryAfter:attempt.retryAfter}));
   throw new AppError(429,'Слишком много попыток. Повторите через минуту.');
  }
  let account:(User&{password_hash:string})|undefined,failed=false;
  try{
   account=(await pool.query<User&{password_hash:string}>('SELECT a.password_hash,u.* FROM login_accounts a JOIN users u ON u.id=a.user_id JOIN ruspet_active_staff s ON s.id=u.id WHERE a.username=$1 AND a.enabled AND a.password_login',[username])).rows[0];
   const verified=await verifyPassword(password,account?.password_hash??missingAccountHash);
   failed=!account||!verified;
  }finally{attempt.finish(failed);}
  assert(account&&!failed,401,'Неверный логин или пароль.');
  const {password_hash:storedHash,...user}=account;
  const token=randomBytes(32).toString('hex');
  const session=await pool.query(`INSERT INTO sessions(token_hash,user_id,expires_at)
   SELECT $1,user_id,now()+$3::interval FROM login_accounts
   WHERE user_id=$2 AND username=$4 AND password_hash=$5 AND enabled AND password_login
   AND EXISTS(SELECT 1 FROM ruspet_active_staff s WHERE s.id=user_id) FOR SHARE`,[hash(token),user.id,sessionIdleInterval,username,storedHash]);
  assert(session.rowCount,401,'Данные входа изменились. Войдите снова.');
  res.cookie('ruspet_session',token,sessionCookieOptions());
  await clearBrowserLogin(req,res);
  res.json({user:await workingUser(user)});
 });
 app.get('/api/auth/me',async(req,res)=>{const token=readCookie(req,'ruspet_session');if(!token)return res.status(401).json({error:'Войдите в систему.'});const user=await sessionUser(token,allowDemo(req));if(!user)return res.status(401).json({error:'Сессия завершена.'});res.json(await workingUser(user));});
 app.post('/api/auth/logout',async(req,res)=>{
  const token=readCookie(req,'ruspet_session');
  if(token){
   const deleted=await pool.query('DELETE FROM sessions WHERE token_hash=$1 RETURNING partner_session',[hash(token)]);
   const sealed=deleted.rows[0]?.partner_session;
   if(sealed)await endPartnerSession(token,sealed).catch(()=>console.warn('Partner logout unavailable. Local session revoked.'));
  }
  await clearBrowserLogin(req,res);res.clearCookie('ruspet_session',{path:'/'});res.json({ok:true});
 });
 app.use('/api',async(req,_res,next)=>{
  if(req.actor)return next();
  const token=readCookie(req,'ruspet_session');assert(token,401,'Выберите пользователя для входа.');
  const user=await sessionUser(token,allowDemo(req));assert(user,401,'Сессия завершена. Войдите снова.');
  req.actor=workRoutes.has(req.path.split('/')[1]?.toLowerCase())?await workingUser(user):user;next();
 });
 app.use('/api/workspace-preferences',preferenceRouter());
 app.get('/api/auth/partner/access',async(req,res)=>{
  const settings=!req.actor.root_access&&!managerPreview&&ssoConfigured()?await ssoSettings().catch(()=>null):null;
  res.json({enabled:!!settings&&!!mappedId(settings,req.actor.id)});
 });
 app.post('/api/auth/partner/handoff',async(req,res)=>{
  assert(!managerPreview&&!req.actor.root_access,403,'Используйте личный вход сотрудника.');
  const login=await pool.query("SELECT 1 FROM sessions WHERE token_hash=$1 AND user_id=$2 AND auth_method<>'demo' AND expires_at>now()",
   [hash(readCookie(req,'ruspet_session')!),req.actor.id]);
  assert(login.rowCount,403,'Войдите под своей учётной записью.');
  res.json({url:await handoff(req.actor.id)});
 });
 app.post('/api/auth/activity',async(req,res)=>{
  await touchSession(readCookie(req,'ruspet_session')!,res);
  res.json({ok:true});
 });
 app.get('/api/auth/accounts',async(req,res)=>res.json(await ownAccounts(req.actor,hash(readCookie(req,'ruspet_session')!))));
 app.put('/api/auth/accounts/:username',async(req,res)=>{
  const input=z.object({username:accountUsername,password:z.string().min(10).max(200).optional(),
   currentPassword:z.string().min(1).max(200).optional()}).strict().parse(req.body);
  const attempt=credentialChanges.enter([{key:req.actor.id,attempts:8}]);
  if('retryAfter' in attempt){
   res.set('Retry-After',String(attempt.retryAfter));
   throw new AppError(429,'Слишком много попыток. Повторите через минуту.');
  }
  let failed=true;
  try{
   const result=await updateOwnAccount(req.actor,hash(readCookie(req,'ruspet_session')!),accountUsername.parse(req.params.username),input);
   failed=false;
   res.json(result);
  }finally{attempt.finish(failed);}
 });
 app.get('/api/bootstrap',compress,async(req,res)=>{
  const compact=req.query.view==='workspace',includePrivate=req.get(viewAsHeader)===undefined;
  const now=new Date();
  const stamp=compact?workspaceChanges.stamp(req.actor,JSON.stringify([includePrivate,managerPreview]),now):null;
  const previousStamp=req.get('X-Ruspet-Workspace-Stamp');
  if(stamp){
   res.set('X-Ruspet-Workspace-Stamp',stamp);
   const [workspace,notices]=stamp.split('/'),[previousWorkspace,previousNotices]=previousStamp?.split('/')??[];
   if(previousWorkspace===workspace){
    res.set('X-Ruspet-Server-Time',now.toISOString());
    if(previousNotices===notices){res.status(204).end();return;}
    res.set('X-Ruspet-Workspace-Delta','notifications');
    res.json({notifications:await service.workspaceNotifications(req.actor,includePrivate,now),serverTime:now.toISOString()});
    return;
   }
  }
  const {serverTime,...workspace}=await service.bootstrap(req.actor,false,compact,includePrivate);
  const snapshot={...workspace,managerPreview:managerPreview||undefined};
  if(compact){
   const version=createHash('sha256').update(JSON.stringify(snapshot)).digest('base64url');
   res.set({'X-Ruspet-Workspace-Version':version,'X-Ruspet-Server-Time':serverTime});
   if((!stamp||!previousStamp)&&req.get('X-Ruspet-Workspace-Version')===version){res.status(204).end();return;}
  }
  res.json({...snapshot,serverTime});
 });
 app.get('/api/undo/last',async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.json(await lastUndo(req.actor,z.string().min(1).max(100).optional().parse(req.query.taskId)));
 });
 app.get('/api/workspace-search',compress,async(req,res)=>{
  const input=workspaceSearchInput.parse(req.query);
  res.json(await workspaceSearch(req.actor,input,req.get(viewAsHeader)!==undefined));
 });
 app.get('/api/journal',async(req,res)=>res.json(await listJournal(req.actor,z.object({from:z.iso.date().optional(),to:z.iso.date().optional(),actor:z.string().max(100).optional(),kind:z.string().max(100).optional(),q:z.string().max(200).optional(),team:z.enum(['team','sales']).optional(),page:z.coerce.number().int().min(0).max(10000).default(0)}).parse(req.query))));
 app.post('/api/undo',async(req,res)=>{const input=z.object({id:z.uuid(),confirmed:z.literal(true)}).parse(req.body);res.json(await undoLastAction(req.actor,input.id));});
 app.get('/api/tasks/:id/staff-undo',async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.json(await staffUndoHistory(req.actor,String(req.params.id)));
 });
 app.post('/api/undo/staff',async(req,res)=>{
  const {id,reason}=z.object({id:z.uuid(),confirmed:z.literal(true),reason:z.string().trim().min(5).max(1000)}).parse(req.body);
  res.json(await undoStaffAction(req.actor,id,reason));
 });
 app.get('/api/management/progress',async(req,res)=>res.json(await managementProgress(req.actor,z.object({from:z.iso.date().optional(),to:z.iso.date().optional(),owner:z.string().max(100).optional(),team:z.enum(['team','sales']).optional()}).parse(req.query))));
 const analyticsQuery=z.object({period:z.enum(['day','week']).default('day'),
  employee:z.preprocess(v=>typeof v==='string'?[v]:v,z.array(z.string().min(1).max(150)).max(100).default([])),
  group:z.preprocess(v=>typeof v==='string'?[v]:v,z.array(z.string().min(1).max(200)).max(3).default([]))});
 app.get('/api/analytics/overview',compress,async(req,res)=>{
  const query=analyticsQuery.parse(req.query);
  res.json(await analyticsOverview(req.actor,query.group,query.period,new Date(),undefined,query.employee));
 });
 app.get('/api/analytics/drilldown',compress,async(req,res)=>{
  const query=analyticsQuery.extend({metric:z.enum(analyticsMetrics),person:z.string().max(150).optional(),
   stage:z.enum(waitingStages).optional()}).parse(req.query);
  assert(query.metric!=='waiting'||query.person&&query.stage,400,'Выберите сотрудника и действие.');
  res.json((await analyticsOverview(req.actor,query.group,query.period,new Date(),query,query.employee)).selection);
 });
 app.get('/api/analytics/layout',async(req,res)=>{
  assert(await analyticsAccess(req.actor,pool),403,'Аналитика недоступна.');
  res.json((await pool.query('SELECT widths FROM analytics_layouts WHERE user_id=$1',[req.actor.id])).rows[0]?.widths??{});
 });
 app.put('/api/analytics/layout',async(req,res)=>{
  assert(await analyticsAccess(req.actor,pool),403,'Аналитика недоступна.');
  const {column,width}=z.object({column:z.enum(analyticsColumns).nullable(),width:z.number().int().min(64).max(600).nullable()}).parse(req.body);
  if(column&&width)await pool.query(`INSERT INTO analytics_layouts(user_id,widths) VALUES($1,jsonb_build_object($2::text,$3::integer))
   ON CONFLICT(user_id) DO UPDATE SET widths=analytics_layouts.widths||excluded.widths`,[req.actor.id,column,width]);
  else await pool.query('DELETE FROM analytics_layouts WHERE user_id=$1',[req.actor.id]);
  res.json({ok:true});
 });
 app.get('/api/workspace/labels',async(_req,res)=>{
  const {rows}=await pool.query<{key:string;label:string}>('SELECT key,label FROM workspace_labels');
  res.json(Object.fromEntries(rows.map(row=>[row.key,row.label])));
 });
 app.put('/api/workspace/labels',async(req,res)=>{
  assert(req.actor.root_access,403,'Названия меняет владелец.');
  const {key,label}=z.object({key:z.enum(workspaceLabelKeys),label:z.string().trim().min(1).max(100)}).parse(req.body);
  await pool.query('INSERT INTO workspace_labels(key,label) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET label=excluded.label',[key,label]);
  res.json({key,label});
 });
 app.post('/api/management/observation',async(req,res)=>{const input=z.object({confirmed:z.literal(true),expected:z.iso.datetime({offset:true}).nullable()}).parse(req.body);res.json(await resetObservation(req.actor,input.expected));});
 app.put('/api/management/preferences',async(req,res)=>res.json(await setNudgePreference(req.actor,z.object({enabled:z.boolean()}).parse(req.body).enabled)));
 app.post('/api/management/nudge',async(req,res)=>res.json(await nudgeTeam(req.actor,z.object({confirmed:z.literal(true)}).parse(req.body).confirmed)));
 app.param('id',async(req,_res,next,id:string)=>{
  if(req.path.startsWith('/api/tasks/'))req.params.id=await resolveTaskNumber(id);
  next();
 });
 app.get('/api/tasks/:id/bitrix-activity',async(req,res)=>{assert(req.actor.role==='admin',403,'История интеграции доступна администратору.');res.json((await pool.query('SELECT kind,external_id,occurred_at,author,body FROM bitrix_task_activity WHERE task_id=$1 AND kind=$2 ORDER BY occurred_at DESC,external_id DESC LIMIT 100',[req.params.id,req.query.kind==='history'?'history':'comment'])).rows);});
 app.get('/api/tasks/:id/discussion',compress,async(req,res)=>res.json(
  await service.taskBitrixDiscussion(req.actor,String(req.params.id),req.get(viewAsHeader)===undefined,z.string().regex(/^[1-9]\d{0,17}$/).optional().parse(req.query.focus))));
 app.patch('/api/tasks/:id/comments/:comment',async(req,res)=>taskWrite(req,res,200,()=>{
  const {revision,body}=z.object({revision:z.number().int().positive(),body:z.string().trim().min(1).max(4000).nullable()}).parse(req.body);
  return service.changeOwnComment(req.actor,String(req.params.id),z.uuid().parse(req.params.comment),revision,body);
 }));
 app.get('/api/tasks/:id/results',compress,async(req,res)=>res.json(
  await service.taskBitrixResults(req.actor,String(req.params.id),req.get(viewAsHeader)===undefined)));
 app.get('/api/tasks/:id/integration',async(req,res)=>res.json(await taskIntegration(req.actor,String(req.params.id))));
 app.get('/api/tasks/:id/bitrix-details',compress,async(req,res)=>res.json(await bitrixTaskDetails(
  req.actor,String(req.params.id),req.get(viewAsHeader)===undefined,req.query.expanded==='1')));
 app.post('/api/tasks/:id/bitrix-checklist',async(req,res)=>taskWrite(req,res,202,()=>
  queueBitrixChecklistChange(req.actor,String(req.params.id),bitrixChecklistChange.parse(req.body))));
 app.put('/api/tasks/:id/bitrix-members',async(req,res)=>taskWrite(req,res,202,()=>
  queueBitrixMemberChange(req.actor,String(req.params.id),bitrixMemberChange.parse(req.body))));
 app.get('/api/tasks/:id/bitrix-files/:source/:owner/:file',async(req,res)=>{
  const source=z.enum(['task','chat','result']).parse(req.params.source);
  const reference=z.string().regex(/^[1-9]\d{0,17}$/);
  const download=req.query.download==='1';
  const file=await taskBitrixFile(req.actor,String(req.params.id),{source,owner:reference.parse(req.params.owner),
   fileId:reference.parse(req.params.file)},req.get(viewAsHeader)===undefined,download);
  if(file.state==='ready'&&download){
   res.setHeader('X-Content-Type-Options','nosniff');
   res.download(file.path,file.name,{dotfiles:'allow',cacheControl:false});
  }else res.status(file.state==='ready'?200:202).json({state:file.state});
 });
 app.post('/api/tasks/:id/integration/refresh',async(req,res)=>{
  res.status(202).json(await requestTaskReconciliation(req.actor,String(req.params.id)));
 });
 app.get('/api/tasks/:id/integration/refresh',async(req,res)=>{
  res.json(await taskReconciliationStatus(req.actor,String(req.params.id)));
 });
 app.get('/api/pilot/monitoring',async(req,res)=>res.json(await pilotMonitoring(req.actor,z.iso.date().optional().parse(req.query.day))));
 app.get('/api/pilot/monitoring/exchange',async(req,res)=>{
  const {queue,page}=z.object({queue:z.enum(exchangeQueues),page:z.coerce.number().int().min(0).max(10000).default(0)}).parse(req.query);
  res.json(await exchangeOperations(req.actor,queue,page));
 });
 app.get('/api/pilot/monitoring/exchange/tasks/:id',async(req,res)=>res.json(await exchangeComparison(req.actor,String(req.params.id))));
 app.post('/api/pilot/monitoring/exchange',async(req,res)=>{
  const input=z.discriminatedUnion('action',[
   z.object({action:z.literal('retry'),operationId:z.uuid()}),
   z.object({action:z.literal('verify'),operationId:z.uuid()}),
   z.object({action:z.literal('refresh'),taskId:z.string().min(1).max(100)}),
   z.object({action:z.literal('retryInbound'),key:z.tuple([z.string().max(253),z.string().max(80),z.string().max(100)])}),
  ]).parse(req.body);
  res.status(202).json(await manageExchangeOperation(req.actor,input));
 });
 app.get('/api/task-sync',async(req,res)=>{assert(req.actor.role==='admin',403,'Состояние интеграции доступно администратору.');res.json(await taskSyncStatus());});
 app.get('/api/alerts',async(req,res)=>res.json(await userAlerts(req.actor,req.get(viewAsHeader)===undefined)));
 app.get('/api/notifications',async(req,res)=>res.json(await personalNotifications(req.actor,req.query.unread==='true')));
 app.post('/api/notifications/read',async(req,res)=>{
  const {ids}=z.object({ids:z.array(z.uuid()).min(1).max(150)}).parse(req.body);
  res.json(await readNotifications(req.actor,ids));
 });
 app.put('/api/notifications/locks',async(req,res)=>res.json(await setNotificationLock(req.actor,req.body)));
 app.get('/api/notifications/preferences',async(req,res)=>res.json(await notificationPreference(req.actor)));
 const pushSession=(req:express.Request)=>{
  const token=req.headers.cookie?.split('; ').find(value=>value.startsWith('ruspet_session='))?.slice(15);
  assert(token,401,'Войдите в систему.');
  return hash(token);
 };
 app.get('/api/notifications/push',async(req,res)=>res.json(await webPushStatus(req.actor,pushSession(req))));
 app.post('/api/notifications/push',async(req,res)=>res.json(await saveWebPush(req.actor,pushSession(req),webPushSubscription.parse(req.body))));
 app.delete('/api/notifications/push',async(req,res)=>res.json(await removeWebPush(req.actor,webPushEndpoint.parse(req.body).endpoint)));
 app.post('/api/notifications/push/test',async(req,res)=>res.json(await testDevicePush(req.actor,pushSession(req),webPushEndpoint.parse(req.body).endpoint)));
 app.put('/api/notifications/preferences',async(req,res)=>{
  res.json(await saveNotificationPreference(req.actor,notificationPreferenceInput.parse(req.body)));
 });
 app.post('/api/alerts/:id/ack',async(req,res)=>res.json(await acknowledgeAlert(req.actor,String(req.params.id))));
 app.get('/api/org',async(req,res)=>res.json(await orgDirectory(req.actor)));
 app.put('/api/org/reporting/:id',async(req,res)=>{await setManager(req.actor,String(req.params.id),req.body);res.json({ok:true});});
 app.post('/api/org/substitutions',async(req,res)=>res.status(201).json(await saveSubstitution(req.actor,req.body)));
 app.delete('/api/org/substitutions/:id',async(req,res)=>{await revokeSubstitution(req.actor,z.uuid().parse(req.params.id));res.json({ok:true});});
 app.get('/api/delegations/intake',async(req,res)=>res.json(await delegationIntake(req.actor)));
 app.get('/api/delegations',async(req,res)=>res.json(await myDelegations(req.actor)));
 app.get('/api/tasks/:id/delegation',async(req,res)=>res.json(await delegationLinks(req.actor,String(req.params.id))));
 app.get('/api/tasks/:id/delegation-targets',async(req,res)=>res.json(await delegationTargets(req.actor,String(req.params.id),z.uuid().optional().parse(req.query.companyId),pool,req.query.allStaff==='1')));
 app.get('/api/tasks/:id/delegation-clients',async(req,res)=>res.json(await delegationClients(req.actor,String(req.params.id),z.string().trim().min(2).max(150).parse(req.query.q))));
 app.post('/api/tasks/:id/delegation-clarification',async(req,res)=>{
  const {expectedVersion,reason}=z.object({expectedVersion:z.number().int().positive(),reason:z.string().trim().min(5).max(1000)}).parse(req.body);
  res.json(await requestDelegationClarification(req.actor,String(req.params.id),expectedVersion,reason));
 });
 app.post('/api/tasks/:id/delegate',async(req,res)=>res.status(201).json(await delegateTask(req.actor,String(req.params.id),z.object({
  assigneeId:z.string().trim().min(1).max(100).optional(),companyId:z.uuid().optional(),responsibilityToken:z.string().regex(/^[a-f0-9]{64}$/).optional(),expectedVersion:z.number().int().positive(),
  instruction:z.string().trim().max(2000).optional(),deadline:date.nullable().optional(),proposedDay:z.iso.date().optional(),
  deadlineReason:z.string().trim().max(1000).optional(),chooseDeadline:z.boolean().optional()
 }).parse(req.body))));
 app.post('/api/tasks/:id/delegate/batch',async(req,res)=>{
  const part=z.object({assigneeId:z.string().trim().min(1).max(100).optional(),title:z.string().trim().min(1).max(300).optional(),
   instruction:z.string().trim().max(2000).optional(),deadline:date.nullable().optional(),proposedDay:z.iso.date().optional(),
   deadlineReason:z.string().trim().max(1000).optional(),checklistItemId:z.uuid().optional(),chooseDeadline:z.boolean().optional()});
  const input=z.object({expectedVersion:z.number().int().positive(),companyId:z.uuid().optional(),
   responsibilityToken:z.string().regex(/^[a-f0-9]{64}$/).optional(),parts:z.array(part).min(1).max(20)}).parse(req.body);
  await taskWrite(req,res,201,()=>delegateTasks(req.actor,String(req.params.id),input));
 });
 app.post('/api/tasks/:id/delegation/take',async(req,res)=>{
  const {expectedVersion}=z.object({expectedVersion:z.number().int().positive()}).parse(req.body);
  await taskWrite(req,res,200,()=>takeDelegation(req.actor,String(req.params.id),expectedVersion));
 });
 app.get('/api/tasks/:id/assignees',async(req,res)=>res.json(await taskAssignees(req.actor,String(req.params.id))));
 app.get('/api/task-assignees',async(req,res)=>res.json(await newTaskAssignees(req.actor)));
 app.get('/api/tasks/:id/reminders',async(req,res)=>res.json(await listTaskReminders(req.actor,String(req.params.id))));
 app.post('/api/tasks/:id/reminders',async(req,res)=>res.status(201).json(await saveTaskReminder(req.actor,String(req.params.id),reminderInput.parse(req.body))));
 app.delete('/api/reminders/:id',async(req,res)=>res.json(await disableTaskReminder(req.actor,String(req.params.id))));
 app.get('/api/system/bitrix-archive',async(req,res)=>res.json(await archiveStatus(req.actor)));
 app.get('/api/system/selected-managers',async(req,res)=>res.json(await selectedPilotManagers(req.actor)));
 app.get('/api/system/status',async(req,res)=>res.json(await systemStatus(req.actor)));
 app.get('/api/system/bitrix-staff',async(req,res)=>res.json(await bitrixStaffSettings(req.actor)));
 app.put('/api/system/bitrix-staff',async(req,res)=>res.json(await saveBitrixStaffSettings(req.actor,bitrixStaffSettingsInput.parse(req.body))));
 app.post('/api/system/bitrix-staff/refresh',async(req,res)=>res.status(202).json(await requestBitrixStaffSync(req.actor)));
 app.post('/api/system/bitrix-staff/link',async(req,res)=>{
  const {externalId,userId}=z.object({externalId:z.string().regex(/^[1-9]\d{0,17}$/),userId:z.string().min(1).max(100),confirmed:z.literal(true)}).parse(req.body);
  res.json(await linkBitrixStaffProfile(req.actor,externalId,userId));
 });
 app.get('/api/system/staff',async(req,res)=>res.json(await staffSummary(req.actor)));
 app.post('/api/system/staff/import',express.raw({type:'application/octet-stream',limit:'3mb'}),async(req,res)=>{assert(Buffer.isBuffer(req.body),400,'Нужен файл XLSX.');const expected=req.query.confirmed===undefined?undefined:z.string().regex(/^[a-f0-9]{64}$/).parse(req.query.confirmed);res.json(await importStaff(req.actor,req.body,expected));});
 app.get('/api/system/registrations',async(req,res)=>res.json(await listRegistrations(req.actor)));
 app.post('/api/system/registrations/:id',async(req,res)=>{const input=z.object({action:z.enum(['approve','reject']),staffId:z.uuid().optional(),userId:z.string().max(100).optional(),forceNew:z.boolean().optional(),confirmed:z.literal(true)}).parse(req.body);res.json(await reviewRegistration(req.actor,z.uuid().parse(req.params.id),input));});
 app.get('/api/system/access',async(req,res)=>res.json(await accessDirectory(req.actor)));
 app.get('/api/system/accounts',async(req,res)=>res.json(await staffAccounts(req.actor)));
 app.post('/api/system/access',async(req,res)=>res.status(201).json(await createEmployeeProfile(req.actor,req.body)));
 app.put('/api/system/staff-directory/:id/profile',async(req,res)=>{
  const {userId}=z.object({userId:z.string().min(1).max(100)}).parse(req.body);
  res.json(await linkStaffProfile(req.actor,z.uuid().parse(req.params.id),userId));
 });
 app.get('/api/system/staff-rollout',async(req,res)=>res.json(await staffRolloutStatus(req.actor)));
 app.put('/api/system/staff-rollout',async(req,res)=>{
  const {enabled}=z.object({enabled:z.boolean(),confirmed:z.literal(true)}).parse(req.body);
  res.json(await setStaffRollout(req.actor,enabled));
 });
 app.put('/api/system/access/:id/work-control',async(req,res)=>{
  const {enabled}=z.object({enabled:z.boolean().nullable()}).parse(req.body);
  res.json(await setStaffWorkOverride(req.actor,String(req.params.id),enabled));
 });
 app.patch('/api/system/access/:id',async(req,res)=>res.json(await updateEmployeeProfile(req.actor,String(req.params.id),req.body)));
 app.put('/api/system/access/:id/account/:username',async(req,res)=>{
  const input=z.discriminatedUnion('action',[
   z.object({action:z.enum(['enable','disable','reset']),confirmed:z.literal(true)}),
   z.object({action:z.literal('rename'),username:accountUsername,confirmed:z.literal(true)}),
  ]).parse(req.body);
  res.json(await changeUserAccount(req.actor,String(req.params.id),accountUsername.parse(req.params.username),input));
 });
 app.put('/api/owner/bitrix/exchange',async(req,res)=>{
  const {enabled}=z.object({enabled:z.boolean(),confirmed:z.literal(true)}).parse(req.body);
  res.json(await setOwnerBitrixExchange(req.actor,enabled));
 });
 app.put('/api/system/access/:id/telegram',async(req,res)=>{const input=z.object({telegramId:z.string().trim().max(16).nullable(),confirmed:z.literal(true)}).parse(req.body);res.json(await setTelegramBinding(req.actor,String(req.params.id),input.telegramId));});
 app.get('/api/system/pilot',async(req,res)=>{assert(req.actor.role==='admin',403,'Подготовку пилота видит администратор.');res.json(await pilotReadiness());});
 app.get('/api/system/pilot/queue',async(req,res)=>{assert(req.actor.role==='admin',403,'Очередь пилота видит администратор.');res.json(await pilotQueue());});
 app.post('/api/system/access/:id/account',async(req,res)=>{const input=z.object({username:accountUsername}).parse(req.body);res.status(201).json(await createUserAccount(req.actor,String(req.params.id),input.username));});
 app.get('/api/operations',async(req,res)=>{assert(req.actor.role!=='employee',403,'Расписание доступно руководителю.');res.json(await operationsStatus());});
 app.put('/api/operations',async(req,res)=>{const time=z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);await saveAutomation(req.actor,z.object({enabled:z.boolean(),morning:time,evening:time,plan_review_lead_minutes:z.number().int().min(0).max(240).optional()}).parse(req.body));await tick();res.json({ok:true});});
 app.post('/api/operations/retry',async(req,res)=>{await retryJob(req.actor,z.object({key:text}).parse(req.body).key);await tick();res.json({ok:true});});
 app.get('/api/telegram/status',async(req,res)=>{res.json(await pilotStatus(req.actor));});
 app.post('/api/telegram/pairing',async(req,res)=>res.json(await pairPilot(req.actor,z.object({userId:z.string().max(100).optional()}).parse(req.body||{}).userId)));
 app.put('/api/telegram/settings',async(req,res)=>{await configurePilot(req.actor,z.object({enabled:z.boolean(),delivery:z.boolean(),taskDelivery:z.boolean().optional(),deadlineDelivery:z.boolean().optional(),workdayDelivery:z.boolean().optional()}).parse(req.body));res.json({ok:true})});
 app.post('/api/bot/screen',async(req,res)=>{
  const {screen,scope}=z.object({screen:z.enum(['home','tasks','notices','inbox','search_prompt']).default('home'),
   scope:z.enum(['mine','created']).optional()}).parse(req.body||{});
  const channel=webBotChannel(req);
  await clearBotDraft(req.actor,channel);
  res.json(await botView(req.actor,channel,{op:screen,...(screen==='tasks'&&scope?{filter:scope}:{})}));
 });
 app.post('/api/bot/click',async(req,res)=>res.json(await botClick(req.actor,webBotChannel(req),z.object({token:z.string().max(64)}).parse(req.body).token)));
 app.post('/api/bot/text',async(req,res)=>{const input=z.object({text:z.string().min(1).max(4000),inputId:z.uuid()}).parse(req.body);res.json(await botText(req.actor,webBotChannel(req),input.text,input.inputId));});
 app.post('/api/bot/text-draft',async(req,res)=>{
  const {text,inputId}=z.object({text:z.string().trim().min(1).max(4000),inputId:z.uuid()}).parse(req.body);
  res.json(await botVoiceDraft(req.actor,webBotChannel(req),text,inputId,new Date(),'text'));
 });
 app.get('/api/owner/incoming-status',async(req,res)=>{
  assert(req.actor.root_access,403,'Состояние входящих подключений доступно владельцу.');
  res.setHeader('Cache-Control','no-store');
  res.json(await incomingStatus());
 });
 app.get('/api/owner/partner-exchange',async(req,res)=>{
  assert(req.actor.root_access,403,'Журнал обмена доступен владельцу.');
  res.json(await partnerExchangeJournal(externalKey.optional().parse(req.query.externalId)??null));
 });
 app.get('/api/owner/partner-directory',async(req,res)=>{
  assert(req.actor.root_access,403,'Проверка справочника доступна владельцу.');
  res.setHeader('Cache-Control','no-store');
  const {source}=await ssoSettings();
  res.json(source.taskDirectory?await staffLinks():await directoryCheck());
 });
 app.post('/api/owner/partner-directory',async(req,res)=>{
  assert(req.actor.root_access,403,'Сверка доступна владельцу.');
  res.setHeader('Cache-Control','no-store');
  await syncPartnerStaff();
  res.json(await staffLinks());
 });
 app.put('/api/owner/partner-directory',async(req,res)=>{
  assert(req.actor.root_access,403,'Изменение привязки доступно владельцу.');
  res.setHeader('Cache-Control','no-store');
  await decideStaff(req.actor.id,req.body);
  res.json(await staffLinks());
 });
 app.get('/api/owner/controls',async(req,res)=>{
  assert(req.actor.root_access,403,'Эти настройки доступны владельцу.');res.json(await ownerControls());
 });
 app.put('/api/owner/controls',async(req,res)=>res.json(await updateOwnerControls(req.actor,req.body)));
 app.get('/api/owner/pet-skins',async(req,res)=>res.json(await petRecipients(req.actor)));
 app.get('/api/owner/pet-skins/:id',async(req,res)=>res.json(await employeeSkins(req.actor,req.params.id)));
 app.put('/api/owner/pet-skins/:id',async(req,res)=>res.json(await employeeSkins(req.actor,req.params.id,{body:req.body})));
 app.put('/api/owner/staff-permissions/:id',async(req,res)=>res.json(await updateStaffPermissions(req.actor,req.params.id,req.body)));
 // Use the authenticated account here, even when root and a staff login share a working profile.
 app.get('/api/owner/meetings',async(req,res)=>{
  const {task,...filters}=z.object({task:z.string().trim().min(1).max(100).optional(),title:z.string().max(250).optional(),
   q:z.string().max(250).optional(),person:z.union([z.string().min(1).max(100),z.array(z.string().min(1).max(100)).max(150)]).optional(),
   participant:z.string().max(250).optional(),day:z.iso.date().optional(),summary:z.enum(['all','summary','no-summary']).optional(),
   page:z.coerce.number().int().min(0).max(100000).optional()}).parse(req.query);
  res.json(await listMeetings(req.actor,task,filters));
 });
 const meetingParticipants=z.array(z.string().trim().min(1).max(100)).max(50);
 app.get('/api/owner/meetings/people',async(_req,res)=>res.json(await meetingDirectory()));
 app.put('/api/owner/meetings/:id/participants',async(req,res)=>{
  const {participants}=z.object({participants:meetingParticipants}).parse(req.body);
  res.json(await shareMeeting(req.actor,z.uuid().parse(req.params.id),participants));
 });
 app.post('/api/owner/meetings',async(req,res)=>{
  const {id,title,ownerId,participants,taskId}=z.object({id:z.uuid(),title:z.string().trim().min(1).max(200),ownerId:z.string().optional(),participants:meetingParticipants.optional(),
   taskId:z.string().trim().min(1).max(100).optional()}).strict().parse(req.body);
  assert(ownerId===undefined||ownerId===req.actor.id,403,'Войдите в аккаунт, в котором началась запись.');
  res.status(201).json(await createMeeting(req.actor,id,title,participants,taskId));
 });
 app.get('/api/owner/meetings/:id',async(req,res)=>res.json(await meetingDetail(req.actor,z.uuid().parse(req.params.id))));
 app.put('/api/owner/meetings/:id/parts/:part',express.raw({type:['audio/*','video/mp4'],limit:voiceMaxBytes,inflate:false}),async(req,res)=>{
  const id=z.uuid().parse(req.params.id),part=z.coerce.number().int().min(0).max(meetingMaxParts-1).parse(req.params.part);
  assert(Buffer.isBuffer(req.body)&&req.body.length>0,415,'Не удалось прочитать часть записи.');
  res.json(await addMeetingPart(req.actor,id,part,req.body,req.get('Content-Type')||''));
 });
 app.post('/api/owner/meetings/:id/finish',async(req,res)=>{
  const {parts}=z.object({parts:z.number().int().min(1).max(meetingMaxParts)}).parse(req.body);
  res.json(await finishMeeting(req.actor,z.uuid().parse(req.params.id),parts));
 });
 app.post('/api/owner/meetings/:id/summary',async(req,res)=>res.json(await makeMeetingSummary(req.actor,z.uuid().parse(req.params.id))));
 app.delete('/api/owner/meetings/:id',async(req,res)=>res.json(await removeMeeting(req.actor,z.uuid().parse(req.params.id))));
 app.get('/api/bot/voice',async(req,res)=>res.json({enabled:await voiceEnabled('web',req.actor.id,accountUserId(req.actor))}));
 app.post('/api/bot/voice',express.raw({type:['audio/*','video/mp4'],limit:voiceMaxBytes,inflate:false}),async(req,res)=>{
  assert(await voiceEnabled('web',req.actor.id,accountUserId(req.actor)),409,'Голосовые команды пока недоступны. Можно написать ответ текстом.');
  const inputId=z.uuid().parse(req.get('X-Voice-Input-Id')),channel=webBotChannel(req);
  const cached=await savedVoiceDraft(req.actor,channel,inputId);if(cached){res.json(cached);return;}
  assert(Buffer.isBuffer(req.body)&&req.body.length>0,415,'Запишите голосовое или выберите аудиофайл.');
  const format=browserAudioFormat(req.get('Content-Type')||'',req.body);
  const key=JSON.stringify([req.actor.id,channel,inputId]);
  let pending=voiceInputs.get(key);
  if(!pending){
   const audio=new Blob([new Uint8Array(req.body)]);
   pending=transcribeAudio(audio,format,req.actor.id)
    .then(transcript=>botVoiceDraft(req.actor,channel,transcript,inputId))
    .finally(()=>voiceInputs.delete(key));
   voiceInputs.set(key,pending);
  }
  res.json(await pending);
 });
 app.post('/api/voice/transcript',express.raw({type:['audio/*','video/mp4'],limit:voiceMaxBytes,inflate:false}),async(req,res)=>{
  assert(await voiceEnabled('web',req.actor.id,accountUserId(req.actor)),409,'Голосовой ввод недоступен. Можно ввести текст.');
  assert(Buffer.isBuffer(req.body)&&req.body.length>0,415,'Запишите голосовое или выберите аудиофайл.');
  const format=browserAudioFormat(req.get('Content-Type')||'',req.body);
  const transcript=await transcribeAudio(new Blob([new Uint8Array(req.body)]),format,req.actor.id);
  if(req.query.mode==='command'){
   res.json({transcript,command:taskCommand(transcript,defaultDeadlineTime((await service.config()).config))});return;
  }
  if(req.query.mode!=='task'){res.json({transcript});return;}
  const now=new Date(),direct=parseVoiceIntent(transcript,now);
  const intent=direct?.kind==='create_task'?direct:parseVoiceIntent('Создай задачу. '+transcript,now);
  const values=intent?.values??{};
  const person=values.assignee?await resolveAssignee(req.actor,{op:'form',kind:'create_task'},values.assignee,pool):null;
  let deadline:string|undefined;
  const fieldsToCheck:string[]=[];
  if(!values.title)fieldsToCheck.push('название');
  if(values.assignee&&!person)fieldsToCheck.push('исполнителя');
  if(values.deadline&&!/^без срока$/iu.test(values.deadline)){
   try{deadline=parseMoscowInput(values.deadline,now,{defaultTime:defaultDeadlineTime((await service.config()).config)});}catch{fieldsToCheck.push('крайний срок');}
  }
  res.json({transcript,values,deadline,assigneeId:person?.id,fieldsToCheck});
 });
 app.get('/api/task-groups',async(req,res)=>res.json(await taskGroups(req.actor)));
 app.post('/api/task-groups',async(req,res)=>{
  const input=z.object({name:z.string().trim().min(1).max(80),company:z.boolean().optional()}).parse(req.body);
  res.status(201).json(await createTaskGroup(req.actor,input.name,input.company));
 });
 app.put('/api/tasks/:id/company-epic',async(req,res)=>res.json(await groupCompanyTask(req.actor,String(req.params.id),z.object({epicId:z.uuid().nullable()}).parse(req.body).epicId)));
 app.put('/api/tasks/:id/group',async(req,res)=>res.json(await groupTask(req.actor,String(req.params.id),z.object({groupId:z.uuid().nullable()}).parse(req.body).groupId)));
 app.get('/api/okb/companies/:id/notes',async(req,res)=>res.json(await clientNotes(req.actor,{companyId:z.uuid().parse(req.params.id),taskId:z.string().max(100).optional().parse(req.query.task)},z.uuid().optional().parse(req.query.before))));
 app.post('/api/okb/companies/:id/notes',async(req,res)=>res.status(201).json(await addClientNote(req.actor,{companyId:z.uuid().parse(req.params.id),taskId:z.string().max(100).optional().parse(req.query.task)},z.object({body:z.string().trim().min(1).max(20000)}).parse(req.body).body)));
 app.post('/api/integrations/v1/companies/batch',async(req,res)=>res.json(await syncCompanySnapshots(req.actor,req.body)));
 app.get('/api/okb/companies/:id/responsibility',async(req,res)=>res.json(await companyResponsibility(req.actor,z.uuid().parse(req.params.id))));
 app.get('/api/okb/registry',async(_req,res)=>res.json({enabled:dadataConfigured()}));
 app.post('/api/okb/registry/search',async(req,res)=>res.json(await suggestCompanies(req.actor,z.object({query:z.string().trim().min(3).max(250)}).parse(req.body).query)));
 app.get('/api/okb/companies',async(req,res)=>res.json(await listCompanies(req.actor,typeof req.query.q==='string'?req.query.q:'',req.query.scope==='mine'?'mine':req.query.scope==='unassigned'?'unassigned':'accessible')));
 app.get('/api/okb/companies/:id/people',async(req,res)=>res.json(await clientPeople(req.actor,z.uuid().parse(req.params.id))));
 app.post('/api/okb/companies/:id/people',async(req,res)=>res.status(201).json(await saveClientPerson(req.actor,z.uuid().parse(req.params.id),req.body)));
 app.put('/api/okb/companies/:id/people/:personId',async(req,res)=>res.json(await saveClientPerson(req.actor,z.uuid().parse(req.params.id),req.body,z.uuid().parse(req.params.personId))));
 app.delete('/api/okb/companies/:id/people/:personId',async(req,res)=>res.json(await archiveClientPerson(req.actor,z.uuid().parse(req.params.id),z.uuid().parse(req.params.personId))));
 app.get('/api/catalog',async(req,res)=>res.json(await listProducts(req.actor,typeof req.query.q==='string'?req.query.q:'',req.query.archived==='1')));
 app.post('/api/catalog',async(req,res)=>res.status(201).json(await saveProduct(req.actor,req.body)));
 app.put('/api/catalog/:id',async(req,res)=>res.json(await saveProduct(req.actor,req.body,z.uuid().parse(req.params.id))));
 app.get('/api/analytics/clients',async(req,res)=>res.json(await portfolioOverview(req.actor)));
 app.get('/api/okb/companies/:id',async(req,res)=>res.json(await getCompany(req.actor,z.uuid().parse(req.params.id),'view')));
 app.get('/api/okb/companies/:id/work',async(req,res)=>res.json(await companyWork(req.actor,z.uuid().parse(req.params.id),companyWorkQuery.parse(req.query))));
 app.post('/api/okb/companies/:id/deals',async(req,res)=>taskWrite(req,res,201,()=>
  createClientDeal(req.actor,z.uuid().parse(req.params.id),newClientDeal.parse(req.body))));
 app.put('/api/okb/companies/:id/deals/:dealId',async(req,res)=>res.json(await changeClientDeal(req.actor,
  z.uuid().parse(req.params.id),z.uuid().parse(req.params.dealId),clientDealChange.parse(req.body))));
 app.put('/api/okb/companies/:id/deals/:dealId/tasks',async(req,res)=>taskWrite(req,res,200,()=>
  setClientDealTasks(req.actor,z.uuid().parse(req.params.id),z.uuid().parse(req.params.dealId),clientDealTasks.parse(req.body))));
 app.get('/api/okb/companies/:id/contacts',async(req,res)=>res.json(await companyContacts(req.actor,z.uuid().parse(req.params.id))));
 app.post('/api/okb/companies/:id/contacts',async(req,res)=>res.status(201).json(await recordCompanyContact(req.actor,z.uuid().parse(req.params.id),req.body)));
 app.post('/api/okb/companies/:id/telephony/preview',async(req,res)=>res.json(await previewTelephony(req.actor,z.uuid().parse(req.params.id),req.body)));
 app.post('/api/okb/companies/:id/telephony/import',async(req,res)=>res.json(await importTelephony(req.actor,z.uuid().parse(req.params.id),req.body)));
 app.get('/api/okb/companies/:id/dialogues',async(req,res)=>res.json(await listClientDialogues(
  req.actor,z.uuid().parse(req.params.id),z.uuid().optional().parse(req.query.before))));
 app.get('/api/okb/dialogue-imports',async(req,res)=>res.json(await listDialogueImportReview(req.actor)));
 app.post('/api/okb/dialogue-imports/:id/resolve',async(req,res)=>res.json(await resolveDialogueImport(
  req.actor,z.uuid().parse(req.params.id),z.strictObject({companyId:z.uuid().optional()}).parse(req.body).companyId)));
 app.route('/api/okb/companies/:id/dialogues/:dialogue')
  .get(async(req,res)=>res.json(await getClientDialogue(req.actor,z.uuid().parse(req.params.id),z.uuid().parse(req.params.dialogue))))
  .put(async(req,res)=>res.json(await createClientDialogue(req.actor,z.uuid().parse(req.params.id),z.uuid().parse(req.params.dialogue),req.body)));
 app.put('/api/okb/companies/:id/dialogues/:dialogue/audio',async(req,_res,next)=>{
  await checkDialogueAudio(req.actor,z.uuid().parse(req.params.id),z.uuid().parse(req.params.dialogue));
  next();
 },express.raw({type:['audio/*','video/mp4'],limit:clientAudioMaxBytes,inflate:false}),async(req,res)=>{
  res.json(await uploadDialogueAudio(req.actor,z.uuid().parse(req.params.id),z.uuid().parse(req.params.dialogue),req.get('content-type')??'',req.body));
 });
 app.post('/api/okb/companies/:id/dialogues/:dialogue/analysis',async(req,res)=>res.json(await evaluateClientDialogue(
  req.actor,z.uuid().parse(req.params.id),z.uuid().parse(req.params.dialogue))));
 app.get('/api/okb/companies/:id/dialogues/:dialogue/tasks',async(req,res)=>res.json(await listDialogueTasks(
  req.actor,z.uuid().parse(req.params.id),z.uuid().parse(req.params.dialogue))));
 app.post('/api/okb/companies/:id/dialogues/:dialogue/tasks/:proposal',async(req,res)=>res.json(await createDialogueTask(
  req.actor,z.uuid().parse(req.params.id),z.uuid().parse(req.params.dialogue),z.uuid().parse(req.params.proposal),req.body)));
 app.get('/api/task-templates',async(req,res)=>res.json(await listTaskTemplates(req.actor)));
 app.post('/api/task-templates',async(req,res)=>res.status(201).json(await saveTaskTemplate(req.actor,req.body)));
 app.delete('/api/task-templates/:id',async(req,res)=>{await removeTaskTemplate(req.actor,z.uuid().parse(req.params.id));res.json({ok:true});});
 app.post('/api/okb/companies',async(req,res)=>res.status(201).json(await saveCompany(req.actor,req.body)));
 app.put('/api/okb/companies/:id',async(req,res)=>res.json(await saveCompany(req.actor,req.body,z.uuid().parse(req.params.id))));
 app.get('/api/work-design/schedules',async(req,res)=>res.json(await listSchedules(req.actor)));
 app.post('/api/work-design/schedules',async(req,res)=>res.status(201).json(await saveSchedule(req.actor,req.body)));
 app.patch('/api/work-design/schedules/:id',async(req,res)=>{await toggleSchedule(req.actor,z.uuid().parse(req.params.id),z.object({enabled:z.boolean()}).parse(req.body).enabled);res.json({ok:true});});
 app.get('/api/work-design/processes',async(req,res)=>res.json(await listProcesses(req.actor)));
 app.post('/api/work-design/processes',async(req,res)=>res.status(201).json(await saveProcess(req.actor,req.body)));
 app.post('/api/work-design/processes/preview',async(req,res)=>res.json(await previewProcess(req.actor,req.body)));
 app.put('/api/work-design/processes/:id',async(req,res)=>res.json(await saveProcess(req.actor,req.body,z.uuid().parse(req.params.id))));
 app.patch('/api/work-design/processes/:id',async(req,res)=>{
  const change=z.object({enabled:z.boolean(),expectedRevision:z.number().int().positive().optional()}).parse(req.body);
  await toggleProcess(req.actor,z.uuid().parse(req.params.id),change.enabled,change.expectedRevision);res.json({ok:true});
 });
 app.get('/api/shared-task-draft',async(req,res)=>res.json(await activeSharedDraft(req.actor)));
 app.put('/api/shared-task-draft',async(req,res)=>{
  const {data,ref}=z.object({data:sharedDraftData,ref:sharedDraftRef.optional()}).parse(req.body);
  res.json(await saveSharedDraft(req.actor,data,ref));
 });
 app.post('/api/tasks',async(req,res)=>taskWrite(req,res,201,()=>{
  const {sharedDraft,...input}=taskInput.extend({checklistItemId:z.uuid().optional(),clientDealId:z.uuid().optional(),sharedDraft:sharedDraftRef.optional()}).parse(req.body);
  return sharedDraft?publishSharedDraft(req.actor,sharedDraft,input):createTask(req.actor,input);
 }));
 app.post('/api/tasks/:id/copy',async(req,res)=>{
  const {requestId,...input}=taskInput.extend({requestId:z.uuid()}).parse(req.body);
  res.status(201).json(await createTaskCopy(req.actor,String(req.params.id),requestId,input));
 });
 app.put('/api/tasks/:id/approval-watch',async(req,res)=>{
  const {enabled}=z.object({enabled:z.boolean()}).parse(req.body);
  res.json(await setApprovalWatch(req.actor,String(req.params.id),enabled));
 });
 app.get('/api/approval-branch-leads',async(req,res)=>{
  assert(req.actor.role==='admin',403,'Назначения филиалов видит администратор.');
  res.json(await branchApprovalLeads(pool));
 });
 app.put('/api/approval-branch-leads',async(req,res)=>{
  const rows=z.array(z.object({branchId:z.string().trim().min(1).max(100),userId:z.string().min(1).max(100).nullable()})).min(1).max(100).parse(req.body);
  res.json(await saveBranchApprovalLeads(req.actor,rows));
 });
 app.get('/api/approval-hierarchy',async(req,res)=>{
  assert(req.actor.role==='admin',403,'Маршрут настраивает администратор.');
  res.json(await approvalHierarchy(pool));
 });

 app.get('/api/director-approval-batches',async(req,res)=>res.json(await directorBatchStatus(req.actor)));
 app.post('/api/director-approval-batches',async(req,res)=>res.json(await sendDirectorBatch(req.actor)));
 app.get('/api/director-weekly-tasks',async(req,res)=>res.json(await weeklyDirectorTasks(req.actor,z.iso.date().parse(req.query.week))));
 app.get('/api/director-approval-batches/:id',async(req,res)=>res.json(await directorBatchTasks(req.actor,z.uuid().parse(req.params.id))));
 app.put('/api/approval-hierarchy',async(req,res)=>{
  const input=z.object({branchId:z.string().min(1).max(100),salesId:z.string().min(1).max(100),approveAll:z.boolean().optional(),
   directAssigneeIds:z.array(z.string().min(1).max(100)).min(1).max(500).nullable().optional(),
   creatorApproverId:z.string().min(1).max(100).nullable().optional(),extraDeadlineAssigneeIds:z.array(z.string().min(1).max(100)).max(500).optional(),
   onlySelfDirect:z.boolean().optional()}).parse(req.body);
  res.json(await setApprovalHierarchy(req.actor,input.branchId,input.salesId,input.approveAll,input.directAssigneeIds,input));
 });
 app.post('/api/tasks/:id/edit-permissions',async(req,res)=>{
  const {expectedVersion,reason}=z.object({expectedVersion:z.number().int().positive(),reason:z.string().trim().min(5).max(4000)}).parse(req.body);
  res.status(201).json(await requestTaskEdit(req.actor,String(req.params.id),expectedVersion,reason));
 });
 app.post('/api/tasks/:id/edit-permissions/:requestId/decision',async(req,res)=>{
  const {decision,comment}=z.object({decision:z.enum(['approve','reject']),comment:z.string().trim().max(4000).default('')}).parse(req.body);
  res.json(await decideTaskEdit(req.actor,String(req.params.id),z.uuid().parse(req.params.requestId),decision,comment));
 });
 app.put('/api/tasks/:id/fixed-time',async(req,res)=>res.json(await saveFixedTime(req.actor,String(req.params.id),fixedTimeInput.parse(req.body))));
 app.put('/api/tasks/:id/reviewers',async(req,res)=>res.json(await setTaskReviewers(req.actor,String(req.params.id),reviewerInput.parse(req.body))));
 app.post('/api/tasks/:id/checklist',async(req,res)=>taskWrite(req,res,201,()=>
  addChecklistItem(req.actor,String(req.params.id),newChecklistItem.parse(req.body))));
 app.post('/api/tasks/:id/checklist/batch',async(req,res)=>taskWrite(req,res,201,()=>
  addChecklistItems(req.actor,String(req.params.id),newChecklistItems.parse(req.body))));
 app.patch('/api/tasks/:id/checklist/:item',async(req,res)=>res.json(await updateChecklistItem(
  req.actor,String(req.params.id),z.uuid().parse(req.params.item),checklistItemUpdate.parse(req.body))));
 app.delete('/api/tasks/:id/checklist/:item',async(req,res)=>res.json(await removeChecklistItem(
  req.actor,String(req.params.id),z.uuid().parse(req.params.item),checklistRevision.parse(req.body).revision)));
 app.put('/api/tasks/:id',async(req,res)=>{
  const input=taskInput.extend({reason:z.string().trim().min(5).max(4000),expectedVersion:z.number().int().positive()}).parse(req.body);
  await taskWrite(req,res,200,()=>editTask(req.actor,String(req.params.id),input,input.expectedVersion,input.reason));
 });
 app.patch('/api/tasks/:id/price',async(req,res)=>{
  const {price,expectedVersion}=z.object({price:taskPriceInput,expectedVersion:z.number().int().positive()}).parse(req.body);
  await taskWrite(req,res,200,()=>editTaskPrice(req.actor,String(req.params.id),price,expectedVersion));
 });
 app.put('/api/tasks/:id/branch',async(req,res)=>{
  const {branchId,expectedVersion}=z.object({branchId:z.string().trim().min(1).max(100),expectedVersion:z.number().int().positive()}).parse(req.body);
  await taskWrite(req,res,200,()=>classifyTaskBranch(req.actor,String(req.params.id),branchId,expectedVersion));
 });
 app.post('/api/tasks/batch',async(req,res)=>taskWrite(req,res,200,()=>applyTaskBatch(req.actor,taskBatchInput.parse(req.body))));
 app.post('/api/tasks/import/file',express.raw({type:'application/octet-stream',limit:'3mb',inflate:false}),async(req,res)=>{
  assert(Buffer.isBuffer(req.body),400,'Выберите CSV или XLSX.');
  const columns={recognized:[] as string[],unknown:[] as string[],reference:[] as string[]};
  const mapping=typeof req.query.map==='string'?req.query.map.split(','):undefined;
  const rows=await readTaskSpreadsheet(req.body,req.query.format==='xlsx',req.query.report==='1'?columns:undefined,mapping);
  res.json(req.query.report==='1'?{rows,columns}:rows);
 });
 app.post('/api/tasks/import/preview',async(req,res)=>res.json(await previewTaskImport(req.actor,taskImportPreviewInput.parse(req.body).map(item=>item.row))));
 app.post('/api/tasks/import/apply',async(req,res)=>taskWrite(req,res,200,()=>applyTaskImport(req.actor,taskImportInput.parse(req.body))));
 app.post('/api/tasks/bulk-accept-results',async(req,res)=>{
  const items=z.array(z.object({id:z.string().trim().min(1).max(100),version:z.number().int().positive(),
   approval:z.object({id:z.uuid(),step:z.number().int().nonnegative(),revision:z.number().int().nonnegative()}).nullable().optional()
  })).min(1).max(30).parse(req.body);
  const results=[];
  for(const item of new Map(items.map(item=>[item.id,item])).values()){
   try{
    const result=await reviewTask(req.actor,item.id,'accept','',item.version,[],[],item.approval);
    results.push({id:item.id,state:result.state});
   }catch(error){
    if(!(error instanceof AppError))throw error;
    results.push({id:item.id,error:error.message});
   }
  }
  res.json({results});
 });
 app.post('/api/tasks/:id/transfer-role',async(req,res)=>{
  const {role,userId,version}=z.object({role:z.enum(['assignee','creator']),userId:z.string().trim().min(1).max(100),version:z.number().int().positive()}).parse(req.body);
  await taskWrite(req,res,200,()=>transferTaskRole(req.actor,String(req.params.id),role,userId,version));
 });
 app.post('/api/tasks/:id/accept-creator-role',async(req,res)=>res.json(await acceptCreatorHandoff(req.actor,String(req.params.id))));
 app.post('/api/tasks/:id/assignee-change',async(req,res)=>{
  const {userId,version,reason}=z.object({userId:z.string().trim().min(1).max(100),version:z.number().int().positive(),
   reason:z.string().trim().min(5).max(2000)}).parse(req.body);
  await taskWrite(req,res,200,()=>requestAssigneeChange(req.actor,String(req.params.id),userId,version,reason));
 });
 app.post('/api/tasks/:id/assignee-change/decision',async(req,res)=>{
  const {revision,decision}=z.object({revision:z.uuid(),decision:z.enum(['approve','reject'])}).parse(req.body);
  await taskWrite(req,res,200,()=>decideAssigneeChange(req.actor,String(req.params.id),revision,decision));
 });
 app.post('/api/tasks/:id/lifecycle',async(req,res)=>{
  await taskWrite(req,res,200,()=>changeTaskLifecycle(req.actor,String(req.params.id),lifecycleInput.parse(req.body)));
 });
 app.post('/api/tasks/:id/review',async(req,res)=>{
  const input=z.object({action:z.enum(['submit','accept','return','complete','record']),comment:z.string().trim().max(4000),
   expectedVersion:z.number().int().positive(),fileIds:resultFileIds.optional(),additionalReviewerIds:reviewers.optional(),reuseResultId:z.uuid().optional()}).parse(req.body);
  await taskWrite(req,res,200,()=>reviewTask(req.actor,String(req.params.id),input.action,input.comment,input.expectedVersion,input.fileIds,input.additionalReviewerIds,undefined,input.reuseResultId));
 });
 app.put('/api/tasks/:id/result-files/:file',express.raw({type:'application/octet-stream',limit:'5mb',inflate:false}),async(req,res)=>{
  assert(Buffer.isBuffer(req.body),400,'Выберите файл.');
  res.json(await uploadResultFile(req.actor,String(req.params.id),z.uuid().parse(req.params.file),resultFileName.parse(req.query.name),req.body));
 });
 app.delete('/api/tasks/:id/result-files/:file',async(req,res)=>res.json(await removeResultFileDraft(req.actor,String(req.params.id),z.uuid().parse(req.params.file))));
 app.get('/api/tasks/:id/result-files/:file',async(req,res)=>{
  const file=await readResultFile(req.actor,String(req.params.id),z.uuid().parse(req.params.file));
  res.setHeader('X-Content-Type-Options','nosniff');
  res.attachment(file.name).type('application/octet-stream').send(file.content);
 });
 app.get('/api/task-creator-views/:id/tasks',compress,async(req,res)=>{
  res.json(await listCreatorTasks(req.actor,z.string().trim().min(1).max(100).parse(req.params.id)));
 });
 app.get('/api/task-creator-views',async(req,res)=>res.json(await creatorViewGrants(req.actor)));
 app.put('/api/task-creator-views',async(req,res)=>{
  const id=z.string().trim().min(1).max(100);
  const {viewerId,creatorId,enabled}=z.object({viewerId:id,creatorId:id,enabled:z.boolean()}).parse(req.body);
  res.json(await setCreatorView(req.actor,viewerId,creatorId,enabled));
 });
 app.get('/api/tasks/:id/peek',async(req,res)=>res.set('Cache-Control','private, no-store').json(await service.lastDiscussionText(req.actor,String(req.params.id))));
 app.get('/api/tasks/:id',compress,async(req,res)=>res.json(await service.detail(req.actor,String(req.params.id),pool,true,req.get(viewAsHeader)===undefined)));
 app.get('/api/personal-calendar',compress,async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.json(await personalCalendar(req.actor,calendarMonthInput.parse(req.query.month)));
 });
 app.get('/api/personal-calendar/fact',compress,async(req,res)=>{
  const {day,person}=z.object({day:z.iso.date(),person:z.string().min(1).max(100).optional()}).parse(req.query);
  res.setHeader('Cache-Control','no-store');
  res.json(await dailyPlanFact(req.actor,day,person));
 });
 app.post('/api/tasks/:id/defer-review',async(req,res)=>{
  const {key,version}=z.strictObject({key:z.string().min(1).max(200),version:z.number().int().positive()}).parse(req.body);
  res.json(await service.deferQuickReview(req.actor,String(req.params.id),key,version));
 });
 app.get('/api/personal-calendar/queues',compress,async(req,res)=>res.json(await personalPlanningQueues(req.actor)));
 app.post('/api/personal-calendar/reminders',async(req,res)=>{
  const {id,title,dueAt}=z.object({id:z.uuid(),title:z.string().trim().min(2).max(400),dueAt:z.iso.datetime({offset:true})}).parse(req.body);
  res.status(201).json(await createCalendarReminder(req.actor,id,title,dueAt));
 });
 app.delete('/api/personal-calendar/reminders/:id',async(req,res)=>res.json(await removeCalendarReminder(req.actor,z.uuid().parse(req.params.id))));
 app.get('/api/personal-calendar/work.csv',async(req,res)=>{
  const month=calendarMonthInput.parse(req.query.month),calendar=await personalCalendar(req.actor,month);
  assert(calendar.canLogWork,403,'Учёт часов недоступен для вашей должности.');
  const clock=(m:number)=>Math.floor(m/60)+':'+String(m%60).padStart(2,'0');
  const text=(s:string)=>'"'+(/^[\s]*[=+@-]/.test(s)?"'":"")+s.replaceAll('"','""')+'"';
  const rows=[['Дата','Отработано (ч:мин)','Что сделано'],
   ...calendar.work.map(w=>[w.date,w.minutes===null?'':clock(w.minutes),w.note]),
   ['Итого',clock(calendar.work.reduce((sum,w)=>sum+(w.minutes??0),0)),'']];
  res.attachment('ruspet-hours-'+month+'.csv').type('text/csv').send('\uFEFF'+rows.map(row=>row.map(text).join(';')).join('\r\n'));
 });
 app.put('/api/personal-calendar/work/:date',async(req,res)=>{
  res.json(await saveStaffWork(req.actor,z.iso.date().parse(req.params.date),staffWorkInput.parse(req.body)));
 });
 app.put('/api/tasks/:id/personal-plan',async(req,res)=>{
  res.json(await saveTaskPlan(req.actor,String(req.params.id),taskPlanInput.parse(req.body)));
 });
 app.post('/api/personal-calendar/bulk-plan',async(req,res)=>res.json({results:await bulkPlanTasks(req.actor,bulkPlanInput.parse(req.body))}));
 app.post('/api/personal-calendar/bulk-complete',async(req,res)=>{
  const ids=[...new Set(z.array(z.string().trim().min(1).max(100)).min(1).max(30).parse(req.body))];
  const actor=req.actor;
  const {rows}=await pool.query<Task>(`SELECT * FROM tasks WHERE id=ANY($1) AND assignee_id=$2 AND status='active'`,[ids,actor.id]);
  const scope=approvalScope(await approvalHierarchy(pool));
  const tasks=new Map(rows.map(task=>[task.id,task]));
  const results=[];
  for(const id of ids){
   try{
    const task=tasks.get(id);
    assert(task,404,'Задача недоступна для завершения.');
    const saved=await reviewTask(actor,id,canComplete(actor,task,scope)?'complete':'submit','',task.version);
    results.push({id,state:saved.state});
   }catch(error){
    if(!(error instanceof AppError))throw error;
    results.push({id,error:error.message});
   }
  }
  res.json({results});
 });

 app.post('/api/tasks/:id/notify-branch-lead',async(req,res)=>{
  const {expectedVersion,note}=z.object({expectedVersion:z.number().int().positive(),note:z.string().trim().max(500).default('')}).parse(req.body);
  res.json(await notifyTaskBranchLead(req.actor,String(req.params.id),expectedVersion,note));
 });
 app.post('/api/tasks/:id/comments',async(req,res)=>{
  const input=z.object({body:text,approvalId:z.uuid().optional()}).parse(req.body);
  await taskWrite(req,res,200,async()=>{await service.addComment(req.actor,String(req.params.id),input.body,input.approvalId);return {ok:true};});
 });
 app.get('/api/tasks/:id/deadline-route',async(req,res)=>res.json(await service.previewDeadlineApproval(req.actor,String(req.params.id),
  reviewers.parse(req.query.reviewer===undefined?[]:Array.isArray(req.query.reviewer)?req.query.reviewer:[req.query.reviewer]))));
 app.get('/api/tasks/:id/completion-route',async(req,res)=>res.json(await service.previewCompletionApproval(req.actor,String(req.params.id),
  reviewers.parse(req.query.reviewer===undefined?[]:Array.isArray(req.query.reviewer)?req.query.reviewer:[req.query.reviewer]))));
 app.post('/api/tasks/:id/approvals',async(req,res)=>taskWrite(req,res,201,()=>service.requestApproval(req.actor,String(req.params.id),z.object({
  type:z.enum(['deadline','completion']),reason:z.string().trim().max(4000).default(''),plan:z.string().trim().max(4000).optional(),plannedDay:z.iso.date().optional(),
  proposedDeadline:date.optional(),moveLinked:z.boolean().optional(),expectedVersion:z.number().int().positive(),additionalReviewerId:z.string().min(1).max(100).optional(),
  additionalReviewerIds:reviewers.optional(),expectedRoute:z.array(z.string().min(1).max(100)).max(32).optional(),
 }).parse(req.body))));
 app.post('/api/approvals/history-refresh',async(req,res)=>res.json(await service.queueApprovalHistories(req.actor)));
 app.put('/api/approvals/:id/reviewer',async(req,res)=>{
  res.json(await replaceCurrentReviewer(req.actor,z.uuid().parse(req.params.id),reviewerReplacementInput.parse(req.body)));
 });
 app.post('/api/approvals/:id/decision',async(req,res)=>taskWrite(req,res,200,()=>service.decide(req.actor,z.uuid().parse(req.params.id),z.object({decision:z.enum(['approve','reject','later','clarify']),comment:z.string().trim().max(4000).default(''),expectedStep:z.number().int().min(0).optional(),expectedRevision:z.number().int().positive().optional(),approvedDeadline:date.optional(),forwardToBranch:z.boolean().optional(),remindMinutes:z.number().int().min(5).max(1440).optional()}).parse(req.body))));
 app.post('/api/approvals/:id/clarification',async(req,res)=>{
  const {answer,expectedRevision}=z.object({answer:z.string().trim().min(5).max(4000),expectedRevision:z.number().int().positive().optional()}).parse(req.body);
  await taskWrite(req,res,200,()=>service.answerClarification(req.actor,z.uuid().parse(req.params.id),answer,expectedRevision));
 });
 app.post('/api/controls/:id/answer',async(req,res)=>{await service.answerControl(req.actor,z.uuid().parse(req.params.id),z.object({reason:text,progress:text,plan:text}).parse(req.body));res.json({ok:true});});
 app.post('/api/checks/run',async(req,res)=>res.json(await service.runChecks(req.actor)));
 app.post('/api/reminders/run',async(req,res)=>res.json(await service.remind(req.actor)));
 app.post('/api/reports',async(req,res)=>{const input=z.object({kind:z.enum(['snapshot','period','today','overdue','review','daily','nextday']).default('snapshot'),parameters:reportParameters.optional(),requestId:z.uuid().optional()}).parse(req.body||{});res.json(await service.makeReport(req.actor,input.kind,'manual:'+ (input.requestId||randomUUID()),new Date(),input.parameters));});
 app.get('/api/reports',async(req,res)=>{const input=z.object({view:reportView.optional(),kind:z.string().max(40).optional(),from:z.iso.date().optional(),to:z.iso.date().optional(),page:z.coerce.number().int().min(0).max(100000).default(0)}).parse(req.query);assert(!input.from||!input.to||input.from<=input.to,400,'Дата начала позже даты окончания.');res.json(await service.listReports(req.actor,input));});
 app.get('/api/reports/:id',async(req,res)=>res.json(await service.getReport(req.actor,z.uuid().parse(req.params.id))));
 app.put('/api/rules',async(req,res)=>{const data=z.object({rules,expectedVersion:z.number().int().positive()}).parse(req.body);res.json(await service.saveRules(req.actor,data.rules,data.expectedVersion));});
 app.post('/api/tasks/:id/mock-change',async(req,res)=>{assert(allowDemo(req),404,'Действие недоступно.');await service.simulateExternalChange(req.actor,String(req.params.id),z.object({expectedVersion:z.number().int().positive()}).parse(req.body).expectedVersion);res.json({ok:true});});
 app.get('/api/reports/:id/pdf',async(req,res)=>{const report=await service.getReport(req.actor,z.uuid().parse(req.params.id));const bytes=await reportPdf(report);res.setHeader('Content-Disposition',`inline; filename=ruspet-${report.day}.pdf`);res.type('application/pdf').send(bytes);});
 app.get('/api/reports/:id/print',async(req,res)=>{const report=await service.getReport(req.actor,z.uuid().parse(req.params.id));res.type('html').send(printReport(report));});
 app.get('/api/reports/:id/csv',async(req,res)=>{const report=await service.getReport(req.actor,z.uuid().parse(req.params.id));const data={users:(await pool.query('SELECT id,name FROM users')).rows};const cell=(v:unknown)=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};const rows=[['ID','Задача','Ответственный','Цена','Категория цены','Срок','Статус','Переносов'],...report.rows.map((t:any)=>[t.id,t.title,report.analysis?.team.find((u:{id:string;name:string})=>u.id===t.assignee_id)?.name||data.users.find(u=>u.id===t.assignee_id)?.name||t.assignee_id,formatPrice(t),priceLabels[priceBand(t)],t.deadline?new Date(t.deadline).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}):'Без срока',({active:'В работе',review:'Ждёт приёмки',completed:'Завершена'} as Record<string,string>)[t.status],t.transfer_count])];res.setHeader('Content-Disposition',`attachment; filename="ruspet-${report.day}.csv"`);res.type('text/csv').send('\uFEFF'+rows.map(row=>row.map(cell).join(';')).join('\r\n'));});
 app.use('/api/time',ownerTimeRouter());
 app.get('/api/owner/work-log.xlsx',(req,res)=>{
  assert(req.actor.root_access,403,'Хронология работ доступна владельцу.');
  res.setHeader('Cache-Control','private, no-store');
  res.download(resolve('.secrets/ruspet-work-log.xlsx'),'РУСПЭТ — хронология работ.xlsx',{dotfiles:'allow'});
 });
 app.get('/api/owner/training/:id',(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  assert(req.actor.root_access,403,'Материалы доступны владельцу.');
  const material=trainingMaterials.find(item=>item.id===req.params.id);
  assert(material,404,'Такого материала нет.');
  res.download(fileURLToPath(new URL('./training/'+material.file,import.meta.url)),material.download);
 });
 app.get('/api/owner/project-documents',async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  res.json(await listProjectDocuments(req.actor,projectDocumentsDir));
 });
 app.get('/api/owner/project-documents/:id',async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  const {path,download}=await projectDocumentFile(req.actor,projectDocumentsDir,req.params.id);
  res.download(path,download,{dotfiles:'allow',cacheControl:false});
 });
 app.use('/api',(_req,res)=>res.status(404).json({error:'Маршрут API не найден.'}));
 app.get('/time',async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  const token=req.headers.cookie?.split('; ').find(value=>value.startsWith('ruspet_session='))?.slice(15);
  const user=token?await sessionUser(token,allowDemo(req)):null;
  if(!user?.root_access)return res.status(user?403:401).sendFile(resolve('server/time/locked.html'));
  await touchSession(token!,res);
  res.sendFile(resolve('server/time/plan.html'));
 });
 app.use('/assets',compress,express.static(resolve('dist/assets'),{maxAge:'1y',immutable:true}));
 app.get('/manifest.webmanifest',async(req,res,next)=>{
  const color=req.query.color;
  if(typeof color!=='string'||!(/^[a-f0-9]{6}$/i.test(color)))return next();
  const manifest=JSON.parse(await readFile(resolve('dist/manifest.webmanifest'),'utf8'));
  const tint='#'+color;
  res.type('application/manifest+json').json({...manifest,theme_color:tint,background_color:tint});
 });
 app.use(express.static(resolve('dist')));app.get('/{*path}',(_req,res)=>res.sendFile(resolve('dist/index.html')));
 app.use((error:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{
  if(error instanceof ZodError)return res.status(400).json({error:'Проверьте заполнение полей.',fields:error.issues.map(i=>({path:i.path,message:i.message}))});
  if(error instanceof AppError)return res.status(error.status).json({error:error.message});
  const code=(error as {code?:string}).code;if(code==='23505'||code==='40001'||code==='40P01')return res.status(409).json({error:'Данные уже изменены другим действием. Обновите страницу.'});
  if(error instanceof Error&&['task_fixed_overlap','task_fixed_deadline','task_delegation_deadline'].includes((error as Error&{constraint?:string}).constraint??''))return res.status(409).json({error:error.message});
  if((error as {status?:number}).status===400)return res.status(400).json({error:'Некорректный запрос.'});
  if((error as {status?:number}).status===413)return res.status(413).json({error:'Файл превышает допустимый размер.'});
  console.error('Request failed',error instanceof Error?error.message:'unknown');res.status(500).json({error:'Не удалось выполнить действие. Попробуйте ещё раз.'});
 });return app;
}
