import {onboardingMessage} from './telegram-onboarding.js';
import {ensureLinkedAccount} from './account-access.js';
import {ownerTimeReply,sendOwnerTimePrompt} from './owner-time.js';
import {TelegramRejected,type TelegramMethod} from './telegram-errors.js';
import {telegramLoginScreen} from './telegram-login.js';
import {sendTelegramText,TelegramTextUnconfirmed,telegramRequest} from './telegram-transport.js';
import {reportPdf} from './report-pdf.js';
import {getReport} from './service.js';
import {publicOrigin} from './report-content.js';
import {escapeHtml,workdayReports} from '../shared/report-links.js';
import {businessDay} from '../shared/queues.js';
import {isMoscowWeekend,weekendNoticeSql,weekendNoticeWindow} from '../shared/notification-time.js';
import {collectWeekendReminders,weekendDigestId,weekendDigestRows,weekendDigestText,weekendDigestKey} from './weekend-digest.js';
import {visibleControlNotice} from './pending-task-work.js';
import {approvalNoticeKind,noticeDeliveryTopic,needsPush,pushInvitationPrefix,topicOn} from './notifications.js';
import {groupNotifications} from '../shared/notifications.js';
import {tickTaskReminders,pendingAlerts} from './reminders.js';
import {refreshFixedTaskAlerts} from './fixed-task-time.js';
import {claimTelegramTaskNotice,taskNoticeScreen} from './task-notices.js';
import {visibleTasksByIds} from './service.js';
import {readFile} from 'node:fs/promises';
import {mayManageStaffIdentity} from '../shared/workspace-access.js';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {pool,transaction} from './db.js';
import {assert,AppError} from './domain.js';
import {botClick,botClickError,botText,botView,clearBotDraft,alertScreen,botVoiceDraft,savedVoiceDraft,type BotScreen} from './bot.js';
import {button,screen} from './bot-ui.js';
import {voiceEnabled} from './transcription.js';
import {transcribeTelegramVoice} from './telegram-voice.js';
import type {ManagementNotice,User} from '../shared/types.js';
const digest=(v:string)=>createHash('sha256').update(v).digest('hex');
const token=async()=>process.env.TELEGRAM_BOT_TOKEN||(await readFile(process.env.TELEGRAM_BOT_TOKEN_FILE||'.local/telegram-token','utf8')).trim();
type Method=Exclude<TelegramMethod,'sendDocument'>;
async function call(method:Method,body:object={}):Promise<any>{
 let r:Response;try{r=await telegramRequest(`https://api.telegram.org/bot${await token()}/${method}`,body,method==='getUpdates'?35000:15000)}catch(e){const code=(e as {cause?:{code?:string}}).cause?.code;throw new AppError(502,code==='ECONNRESET'?'Соединение с Telegram обрывается. Нужен рабочий сетевой доступ к api.telegram.org.':'Telegram не отвечает. Проверьте сетевой доступ и настройку токена.')}
 let data:any;try{data=await r.json()}catch{throw new AppError(502,'Telegram вернул непонятный ответ.')}
 if(typeof data?.ok!=='boolean')throw new AppError(502,'Нет подтверждённого ответа Telegram. Проверьте доставку перед повтором.');
 if(!data.ok)throw new TelegramRejected(method,data,r.status);if(['sendMessage','editMessageText'].includes(method)&&!Number.isInteger(data.result?.message_id))throw new AppError(502,'Отправка не подтверждена Telegram.');return data.result;
}
let username:string|null=null,transportChecked=false;
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
export async function pilotStatus(user?:User){
 let configured=false;try{configured=!!await token()}catch{}
 const settings=(await pool.query('SELECT * FROM telegram_settings WHERE id=1')).rows[0],bound=(await pool.query('SELECT user_id,paired_at FROM telegram_binding ORDER BY id LIMIT 1')).rows[0]||null,runtime=(await pool.query('SELECT * FROM telegram_runtime WHERE id=1')).rows[0]||null;
 const delivery=(await pool.query("SELECT state,count(*)::int count FROM (SELECT d.state FROM telegram_delivery d JOIN telegram_binding b ON b.chat_id=d.chat_id WHERE ($1::text IS NULL OR b.user_id=$1) UNION ALL SELECT d.state FROM task_alert_deliveries d JOIN task_alerts a ON a.id=d.alert_id WHERE ($1::text IS NULL OR a.recipient_id=$1)) totals GROUP BY state",[user?.role==='admin'?null:user?.id||null])).rows;
 const ownBound=user?(await pool.query('SELECT user_id,paired_at FROM telegram_binding WHERE user_id=$1',[user.id])).rows[0]||null:bound;
 const runtimeName=runtime?.username||username;
 return {configured:configured||!!runtimeName,username:runtimeName,bound:ownBound,mode:settings.enabled?'personal-pilot':'disabled',settings,runtime,delivery};
}
export async function pairPilot(u:User,targetUserId=u.id){
 assert(targetUserId===u.id||u.role==='admin',403,'Другую учётную запись подключает администратор.');
 const target=(await pool.query('SELECT id,role,root_access,account_manage_access FROM users WHERE id=$1',[targetUserId])).rows[0];
 assert(target,404,'Пользователь не найден.');
 assert(targetUserId===u.id||mayManageStaffIdentity(u,target),403,'Для этого профиля ссылку создаёт владелец.');
 const cfg=(await pool.query('SELECT * FROM telegram_settings WHERE id=1')).rows[0];assert(cfg.enabled,409,'Сначала включите личный пилот.');
 const cached=(await pool.query('SELECT username FROM telegram_runtime WHERE id=1')).rows[0]?.username;
 if(cached)username=cached;else{const me=await call('getMe');username=me.username;const info=await call('getWebhookInfo');assert(!info.url,409,'У бота уже настроен webhook. Он не изменён; polling не запущен.');}
 const code=randomBytes(20).toString('hex');await transaction(async db=>{await db.query('DELETE FROM telegram_pairings WHERE user_id=$1',[targetUserId]);await db.query("INSERT INTO telegram_pairings(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '15 minutes')",[digest(code),targetUserId])});
 return {url:`https://t.me/${username}?start=${code}`,expiresInMinutes:15};
}
export async function configurePilot(u:User,input:{enabled:boolean;delivery:boolean;taskDelivery?:boolean;deadlineDelivery?:boolean;workdayDelivery?:boolean}){
 assert(u.role==='admin',403,'Подключение настраивает администратор.');
 await pool.query(`UPDATE telegram_settings SET enabled=$1,delivery=$2,
  enabled_at=CASE WHEN $1 AND NOT enabled THEN now() ELSE enabled_at END,
  task_delivery=COALESCE($3,task_delivery),
  deadline_delivery=COALESCE($4,deadline_delivery),
  workday_delivery=COALESCE($5,workday_delivery),
  task_delivery_enabled_at=CASE WHEN $1 AND COALESCE($3,task_delivery) AND (NOT enabled OR NOT task_delivery)
   THEN now() ELSE task_delivery_enabled_at END WHERE id=1`,[input.enabled,input.delivery,input.taskDelivery??null,input.deadlineDelivery??null,input.workdayDelivery??null]);
}
let lastSend=0;const chatSend=new Map<string,number>();
function telegramInlineKeyboard(screen:BotScreen){
 const keyboard:Record<string,unknown>[][]=screen.buttons.filter(row=>row.length).map(row=>row.map(button=>({text:button.text,callback_data:button.token})));
 if(screen.copyTaskNumber&&screen.copyTaskNumber.length<=256){
  keyboard.push([{text:'Скопировать #'+screen.copyTaskNumber,copy_text:{text:screen.copyTaskNumber}}]);
 }
 for(const link of screen.links??[])keyboard.push([{text:link.text,url:link.url}]);
 return keyboard;
}
async function send(chat:string,s:BotScreen,message?:number){const slot=Math.max(Date.now(),lastSend+80,(chatSend.get(chat)||0)+1050);lastSend=slot;chatSend.set(chat,slot);if(slot>Date.now())await sleep(slot-Date.now());if(s.document){const user=(await pool.query('SELECT u.* FROM telegram_binding b JOIN users u ON u.id=b.user_id WHERE b.chat_id=$1',[chat])).rows[0];assert(user,403,'Чат не привязан.');const report=await getReport(user,s.document.reportId),bytes=await reportPdf(report);const form=new FormData();form.set('chat_id',chat);form.set('caption',s.text.slice(0,1000));form.set('document',new Blob([new Uint8Array(bytes)],{type:'application/pdf'}),`ruspet-${report.day}.pdf`);let response:Response;try{response=await telegramRequest(`https://api.telegram.org/bot${await token()}/sendDocument`,form,35000)}catch{throw new AppError(502,'Не получено подтверждение отправки PDF. Проверьте чат перед повтором.');}const data=await response.json() as any;if(typeof data?.ok!=='boolean')throw new AppError(502,'Отправка PDF не подтверждена мостом.');if(!data.ok)throw new TelegramRejected('sendDocument',data,response.status);if(!Number.isInteger(data.result?.message_id))throw new AppError(502,'Нет подтверждения отправки PDF.');return data.result;}const body={chat_id:chat,text:s.text,...(s.format==='HTML'?{parse_mode:'HTML'}:{}),reply_markup:s.replyKeyboard==='contact'?{keyboard:[[{text:'Поделиться своим номером',request_contact:true}],[{text:'Не могу поделиться номером'}]],resize_keyboard:true,one_time_keyboard:true}:s.replyKeyboard==='remove'?{remove_keyboard:true}:{inline_keyboard:telegramInlineKeyboard(s)},link_preview_options:{is_disabled:true}};return sendTelegramText(call,body,s.replyKeyboard?undefined:message)}
async function reply(chat:string,s:BotScreen,started:number,message?:number){
 const kind=s.document?'pdf':s.timingKind;
 let ok=false;
 try{await send(chat,s,message);ok=true;}finally{
  if(kind)try{await pool.query('INSERT INTO telegram_response_times(kind,ok,duration_ms) VALUES($1,$2,$3)',[kind,ok,Math.round(performance.now()-started)]);}catch{console.error('Telegram response timing unavailable');}
 }
}
export async function handlePilotUpdate(update:any){
 const started=performance.now();
 const c=update.callback_query,m=update.message||c?.message;if(!m||m.chat?.type!=='private')return;const chat=String(m.chat.id);
 const login=typeof m.text==='string'&&!c?m.text.match(/^\/start login_([A-Za-z0-9_-]{32})$/)?.[1]:null;
 const loginCallback=typeof c?.data==='string'?c.data.match(/^ql_([ad])_([A-Za-z0-9_-]{32})$/):null;
 if(login||loginCallback){
  const sender=c?.from||m.from;
  if(!sender||sender.is_bot||String(sender.id)!==chat||!(/^[1-9][0-9]{0,15}$/.test(chat)))return;
  const acknowledged=c?call('answerCallbackQuery',{callback_query_id:c.id}).catch(()=>{}):Promise.resolve();
  try{await reply(chat,await telegramLoginScreen(login||loginCallback![2],chat,loginCallback?(loginCallback[1]==='a'?'approve':'deny'):undefined),started,c?m.message_id:undefined);}
  catch(e){
   if(e instanceof TelegramTextUnconfirmed)throw e;
   await send(chat,{text:e instanceof AppError?e.message:'Не удалось обработать вход. Начните вход заново на сайте.',buttons:[]},c?m.message_id:undefined);
  }
  finally{await acknowledged;}return;
 }
 const code=typeof m.text==='string'&&!c?m.text.match(/^\/start ([a-f0-9]{40})$/)?.[1]:null;
 if(code&&m.from&&(m.from.is_bot||String(m.from.id)!==chat))return;
 if(code){
  const error=await transaction(async db=>{
   await db.query('SELECT pg_advisory_xact_lock(431008)');
   const p=(await db.query(`SELECT p.*,u.root_access FROM telegram_pairings p JOIN users u ON u.id=p.user_id
    WHERE p.token_hash=$1 AND p.expires_at>now() FOR UPDATE OF p`,[digest(code)])).rows[0];
   if(!p)return;
   if(p.root_access&&!m.from)return 'Откройте ссылку владельца в личном чате с ботом.';
   const old=(await db.query('SELECT chat_id,user_id FROM telegram_binding WHERE chat_id=$1 OR user_id=$2',[chat,p.user_id])).rows[0];
   if(old&&(old.chat_id!==chat||old.user_id!==p.user_id)){
    if(p.root_access)return 'Этот Telegram или аккаунт владельца уже привязан. Сначала отключите прежнюю привязку в «Доступах сотрудников» и запросите новую ссылку в планере.';
    return;
   }
   if(!old)await db.query('INSERT INTO telegram_binding(chat_id,user_id) VALUES($1,$2)',[chat,p.user_id]);
   await db.query('DELETE FROM telegram_registration_blocks WHERE chat_id=$1',[chat]);
   await db.query("UPDATE telegram_registrations SET state='cancelled' WHERE chat_id=$1 AND state IN ('name','contact','review')",[chat]);
   await db.query('DELETE FROM telegram_pairings WHERE token_hash=$1',[digest(code)]);
  });
  if(error){await reply(chat,{text:error,buttons:[]},started);return;}
 }
 const u=(await pool.query(`SELECT u.*,EXISTS(SELECT 1 FROM ruspet_active_staff s WHERE s.id=u.id)
  AND (NOT EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id)
  OR EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id AND a.enabled)) AS account_active
  FROM telegram_binding b JOIN users u ON u.id=b.user_id WHERE b.chat_id=$1`,[chat])).rows[0] as (User&{account_active:boolean})|undefined;
 if(u&&!u.account_active){if(c)await call('answerCallbackQuery',{callback_query_id:c.id,text:'Вход приостановлен администратором.'});return;}
 if(!u){
  if(!c){
   const response=await onboardingMessage(m).catch(e=>({
    text:e instanceof AppError?e.message:'Не удалось подключить сотрудника. Попробуйте /start позже.',buttons:[]
   }));
   if(response)await reply(chat,response,started);
  }
  return;
 }
 const ch='telegram:'+chat;
 if(c){
  const acknowledged=call('answerCallbackQuery',{callback_query_id:c.id}).catch(()=>{});
  try{
   const response=await botClick(u,ch,String(c.data)).catch(error=>botClickError(u,ch,String(c.data),error));
   await reply(chat,response,started,m.message_id);
  }finally{await acknowledged;}
  return;
 }
 if(m.voice){
  let response:BotScreen,messageId:number|undefined;
  try{
   assert(m.from&&!m.from.is_bot&&String(m.from.id)===chat,403,'Голосовое можно прислать из своего личного чата.');
   assert(await voiceEnabled('telegram',u.id),409,'Голосовые команды пока недоступны. Можно написать боту текстом.');
   const key=String(update.update_id);
   const cached=await savedVoiceDraft(u,ch,key);
   if(cached)response=cached;
   else{
    const progress=await send(chat,{text:'Распознаю голосовое…',buttons:[]}).catch(()=>null);
    messageId=progress?.message_id;
    const transcript=await transcribeTelegramVoice(u.id,m.voice,id=>call('getFile',{file_id:id}),token);
    response=await botVoiceDraft(u,ch,transcript,key);
   }
  }catch(error){
   response={text:error instanceof AppError?error.message:'Голосовое не обработано. Можно написать боту текстом.',buttons:[]};
  }
  try{await reply(chat,response,started,messageId);}
  catch(error){
   if(!(error instanceof TelegramTextUnconfirmed)||error.operation!=='edit')throw error;
   // Retrying the same edit cannot create a second message.
   try{await reply(chat,response,started,messageId);}
   catch(retry){
    if(!(retry instanceof TelegramTextUnconfirmed)||retry.operation!=='edit')throw retry;
    console.error('Telegram voice reply edit unconfirmed');
   }
  }
  return;
 }
 let response:BotScreen;
 try{
  const timeReply=await ownerTimeReply(u,m);
  if(timeReply){await reply(chat,{text:timeReply,buttons:[]},started);return;}
  const text=String(m.text||'').trim();
  if(code||/^\/(start|menu|status|cancel|task|today|tasks|inbox|reports|search)(\s|$)/.test(text))await clearBotDraft(u,ch);
  if(code||text==='/start')await ensureLinkedAccount(u);
  if(code||['/start','/menu','/status'].includes(text))response=await botView(u,ch);
  else if(text==='/cancel'){await pool.query('DELETE FROM bot_sessions WHERE actor_id=$1 AND channel=$2',[u.id,ch]);await pool.query("UPDATE bot_buttons SET revoked=true WHERE actor_id=$1 AND channel=$2 AND receipt IS NULL AND payload->>'op'='confirm'",[u.id,ch]);response=await botView(u,ch)}
  else if(/^\/task\s+\S+$/.test(text))response=await botView(u,ch,{op:'task',id:text.split(/\s/)[1]});
  else if(/^\/search\s+\S/.test(text))response=await botView(u,ch,{op:'search',query:text.slice(8).trim()});
  else if(['/today','/tasks','/inbox','/reports'].includes(text))response=await botView(u,ch,{op:({'/today':'day','/tasks':'tasks','/inbox':'inbox','/reports':'reports'} as Record<string,string>)[text]});
  else if(!text)response={text:'Пока принимаются текст и ссылки на материалы. Опишите результат и добавьте ссылку; загрузка файлов будет отдельным этапом.',buttons:[]};
  else response=await botText(u,ch,text,String(update.update_id));
 }catch(e){
  if(e instanceof TelegramTextUnconfirmed||e instanceof TelegramRejected)throw e;
  response={text:e instanceof AppError?e.message:'Не удалось обработать сообщение. Попробуйте ещё раз или откройте /menu.',buttons:[]};
 }
 await reply(chat,response,started);
}
export async function pendingOutbox(user:User,enabledAt:string|null,pairedAt:string,limit:number|null=null,now=new Date(),approvalOnly=false){
 const {rows}=await pool.query<{id:string;task_id:string|null;created_at:string;body:string}>(`SELECT o.id,o.task_id,o.created_at,o.body FROM outbox o LEFT JOIN delivery_preferences p ON p.user_id=o.recipient_id
  WHERE o.withdrawn_at IS NULL AND o.read_at IS NULL AND NOT o.task_assignment AND o.task_notice IS NULL AND o.management_notice IS NULL AND o.dedupe_key NOT LIKE 'staff-review:%' AND o.personal_plan_alert_id IS NULL
   AND o.dedupe_key NOT LIKE 'enable-push:%' AND o.dedupe_key NOT LIKE 'weekend-digest:%' AND NOT (${weekendNoticeSql('o.created_at')})
   AND o.recipient_id=$1 AND ${visibleControlNotice}
   AND (o.dedupe_key NOT LIKE 'approval:%' OR NOT EXISTS(SELECT 1 FROM approval_hierarchy h WHERE h.creator_first AND h.sales_head_id=o.recipient_id))
   AND CASE WHEN ${approvalNoticeKind} THEN ${noticeDeliveryTopic('telegram')} ELSE NOT $5 AND ${topicOn('telegram','updates')} END
   AND o.created_at BETWEEN greatest($2::timestamptz,$3::timestamptz,$4::timestamptz-interval '2 days') AND $4
   AND NOT EXISTS(SELECT 1 FROM telegram_delivery d WHERE d.outbox_ids ? o.id::text)
  ORDER BY o.created_at,o.id`,[user.id,enabledAt,pairedAt,now.toISOString(),approvalOnly]);
 const ids=[...new Set(rows.flatMap(row=>row.task_id?[row.task_id]:[]))];
 const allowed=new Set((await visibleTasksByIds(user,ids)).map(task=>task.id));
 const visible=rows.filter(row=>!row.task_id||allowed.has(row.task_id));
 return limit===null?visible:visible.slice(0,limit);
}
export async function deliver(now=new Date()){
 const cfg=(await pool.query('SELECT * FROM telegram_settings WHERE id=1')).rows[0];if(!cfg.enabled)return;
 await deliverCalendarReminders(now);
 if(isMoscowWeekend(now)){
  await tickTaskReminders(now);
  return;
 }
 const weekend=weekendNoticeWindow(now);
 if(weekend)await collectWeekendReminders(weekend);
 if(cfg.delivery)await deliverPushInvitations(now);
 await refreshFixedTaskAlerts(now);
 const personal=cfg.delivery?null:(await pool.query(`SELECT
  EXISTS(SELECT 1 FROM task_reminders WHERE enabled AND personal_delivery) AS schedules,
  EXISTS(SELECT 1 FROM task_alerts WHERE (dedupe_key LIKE 'task-once:%' OR dedupe_key LIKE 'fixed-task:%' OR personal_plan_epoch IS NOT NULL)
   AND due_at<=$1 AND expires_at>$1 AND acknowledged_at IS NULL AND canceled_at IS NULL) AS due`,[now.toISOString()])).rows[0];
 const hasAlerts=cfg.delivery||personal?.schedules||personal?.due;
 if(cfg.delivery||personal?.schedules)await tickTaskReminders(now);
 const bindings=(await pool.query(`SELECT b.*,u.name,u.role,u.branch_id,u.position,u.company_branch_access,COALESCE(p.telegram_digest,true) AS telegram_digest,
  ${topicOn('telegram','updates')} AS updates_enabled,${topicOn('telegram','reminders')} AS reminders_enabled,
  ${topicOn('telegram','fixed')} AS fixed_enabled,${topicOn('telegram','digests')} AS digests_enabled,${topicOn('telegram','morning')} AS morning_enabled,
  ${topicOn('telegram','deadlines')} AS deadlines_enabled,
  (${topicOn('telegram','approvals')} OR ${topicOn('telegram','acceptance')} OR ${topicOn('telegram','changes')} OR ${topicOn('telegram','assignments')}) AS approvals_enabled
  FROM telegram_binding b JOIN users u ON u.id=b.user_id JOIN ruspet_active_staff s ON s.id=u.id LEFT JOIN delivery_preferences p ON p.user_id=u.id
  CROSS JOIN (SELECT staff_work_ids() ids) scope
  WHERE ($1 OR $5::timestamptz IS NOT NULL AND COALESCE(p.telegram_digest,true) AND EXISTS(
    SELECT 1 FROM outbox o WHERE o.recipient_id=u.id AND o.created_at>=greatest($5::timestamptz,b.paired_at) AND o.created_at<$6
     AND o.read_at IS NULL AND o.withdrawn_at IS NULL
   ) OR EXISTS(SELECT 1 FROM outbox o WHERE o.recipient_id=u.id AND (o.management_notice->>'kind'='work-plan' OR o.management_notice ? 'workPlanDay')
   AND o.created_at>=greatest(b.paired_at,now()-interval '24 hours')) OR u.role IN ('admin','branch_manager','sales_head','director') OR EXISTS(
    SELECT 1 FROM outbox o WHERE o.recipient_id=u.id AND o.read_at IS NULL AND o.withdrawn_at IS NULL
     AND o.created_at>now()-interval '2 days' AND (${approvalNoticeKind})
   ) OR $2 AND
    (scope.ids IS NULL OR u.id=ANY(scope.ids))
   OR $3 AND EXISTS(SELECT 1 FROM outbox o WHERE o.recipient_id=u.id AND o.dedupe_key IN ('workday:'||$4||':'||u.id,'client-requests:'||$4||':'||u.id) AND o.created_at>=b.paired_at))
   AND (NOT EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id)
   OR EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id AND a.enabled))
  ORDER BY b.id`,[!!(hasAlerts||cfg.task_delivery),cfg.deadline_delivery,cfg.workday_delivery,businessDay(now),weekend?.start??null,weekend?.end??null])).rows;
 for(const binding of bindings){
 const user={...binding,id:binding.user_id} as User;
 if(!binding.telegram_digest)continue;
 if(weekend)await deliverWeekendDigest(user,binding,cfg,weekend,now);
 if(user.role==='admin'&&binding.updates_enabled)await deliverStaffReview(user,binding.chat_id,binding.paired_at,now);
 const leader=['branch_manager','sales_head','director','admin'].includes(user.role);
 const management=binding.updates_enabled&&leader;
 if(management||cfg.workday_delivery&&binding.updates_enabled||binding.morning_enabled||binding.digests_enabled)
  await deliverManagementNotices(user,binding.chat_id,now,management,cfg.workday_delivery&&binding.updates_enabled,binding.paired_at,binding.digests_enabled,binding.morning_enabled,leader);
 for(const alert of hasAlerts&&(binding.reminders_enabled||binding.fixed_enabled||binding.morning_enabled||binding.deadlines_enabled)?await pendingAlerts(user,now,5,cfg.delivery):[]){
  const slot=Math.floor((now.getTime()-Date.parse(alert.due_at))/1800000);
  const claimed=await pool.query("INSERT INTO task_alert_deliveries(alert_id,slot,state,created_at) VALUES($1,$2,'sending',$3) ON CONFLICT DO NOTHING",[alert.id,slot,now.toISOString()]);if(!claimed.rowCount)continue;
  try{const result=await send(binding.chat_id,await alertScreen(user,'telegram:'+binding.chat_id,alert));await pool.query("UPDATE task_alert_deliveries SET state='sent',message_id=$3 WHERE alert_id=$1 AND slot=$2",[alert.id,slot,result.message_id]);}
  catch(e){await pool.query('UPDATE task_alert_deliveries SET state=$3 WHERE alert_id=$1 AND slot=$2',[alert.id,slot,e instanceof TelegramRejected?'failed':'uncertain']);}
 }

 if(cfg.task_delivery||cfg.deadline_delivery){
  const notice=await claimTelegramTaskNotice(user,binding.chat_id,now);
  if(notice){
   try{
    const sent=await send(binding.chat_id,await taskNoticeScreen(user,'telegram:'+binding.chat_id,notice,now));
    await pool.query("UPDATE telegram_delivery SET state='sent',message_id=$2,sent_at=now() WHERE id=$1",[notice.id,sent.message_id]);
   }catch(error){
    const rejected=error instanceof TelegramRejected;
    await pool.query('UPDATE telegram_delivery SET state=$2,error=$3 WHERE id=$1',[notice.id,rejected?'failed':'uncertain',
     rejected?error.message:'Нет подтверждения Telegram. Следующая сводка формируется по актуальным задачам.']);
   }
  }
 }
 const hour=new Date(now.getTime()+10800000).getUTCHours();
 if(hour<9||hour>=19||!binding.approvals_enabled&&!(cfg.delivery&&binding.updates_enabled))continue;
 const rows=await pendingOutbox(user,cfg.enabled_at,binding.paired_at,60,now,!cfg.delivery);if(!rows.length)continue;
 const id=randomUUID(),slot=Math.floor(now.getTime()/1800000);
 const claim=await pool.query(`INSERT INTO telegram_delivery(id,chat_id,outbox_ids,state,batch_slot,created_at)
  SELECT $1,$2,$3,'sending',$4,$5 WHERE NOT EXISTS(
   SELECT 1 FROM telegram_delivery WHERE chat_id=$2 AND batch_slot IS NOT NULL
    AND created_at>$5::timestamptz-interval '30 minutes')
  ON CONFLICT DO NOTHING`,[id,binding.chat_id,JSON.stringify(rows.map(r=>r.id)),slot,now.toISOString()]);
 if(!claim.rowCount)continue;
 const groups=groupNotifications(rows);
 const lines=groups.slice(0,5).map(group=>escapeHtml(group[0].body.slice(0,160))+(group.length>1?' · ещё '+(group.length-1):''));
 if(groups.length>5)lines.push('Другие события доступны в «Уведомлениях».');
 try{
  const links=[{text:'Уведомления на сайте',url:new URL('/?view=notifications',publicOrigin()).href}];
  const next=await botView(user,'telegram:'+binding.chat_id,{op:'notice_menu'});
  const sent=await send(binding.chat_id,{text:'<b>РУСПЭТ · новые события</b>\n\n'+lines.join('\n\n'),format:'HTML',buttons:next.buttons,links});
  await pool.query("UPDATE telegram_delivery SET state='sent',message_id=$2,sent_at=now() WHERE id=$1",[id,sent.message_id]);
 }
 catch{await pool.query("UPDATE telegram_delivery SET state='uncertain',error='Нет подтверждения Telegram. Автоповтор остановлен, чтобы не дублировать возможную доставку.' WHERE id=$1",[id])}
 }
}
async function deliverCalendarReminders(now:Date){
 const {rows}=await pool.query<{id:string;chat_id:string;body:string;day:string}>(`SELECT o.id,b.chat_id,o.body,o.management_notice->>'day' AS day
  FROM outbox o JOIN telegram_binding b ON b.user_id=o.recipient_id
  JOIN ruspet_active_staff s ON s.id=o.recipient_id LEFT JOIN delivery_preferences p ON p.user_id=o.recipient_id
  WHERE o.dedupe_key LIKE 'calendar-reminder:%' AND o.withdrawn_at IS NULL AND ${topicOn('telegram','reminders')}
   AND o.created_at BETWEEN $1::timestamptz-interval '12 hours' AND $1 AND b.paired_at<=o.created_at
   AND NOT EXISTS(SELECT 1 FROM telegram_delivery d WHERE d.outbox_ids ? o.id::text)
  ORDER BY o.created_at LIMIT 20`,[now.toISOString()]);
 for(const row of rows){
  const id=randomUUID();
  const claimed=await transaction(async db=>{
   const active=await db.query('SELECT id FROM outbox WHERE id=$1 AND withdrawn_at IS NULL FOR UPDATE',[row.id]);
   if(!active.rowCount)return false;
   return (await db.query(`INSERT INTO telegram_delivery(id,chat_id,outbox_ids,state,created_at)
    SELECT $1,$2,$3,'sending',$4 WHERE NOT EXISTS(SELECT 1 FROM telegram_delivery WHERE outbox_ids ? $5)`,
   [id,row.chat_id,JSON.stringify([row.id]),now.toISOString(),row.id])).rowCount;
  });
  if(!claimed)continue;
  try{
   const sent=await send(row.chat_id,{text:'Личное напоминание\n\n'+row.body,buttons:[],links:[
    {text:'Календарь в РУСПЭТ',url:new URL('/?view=calendar&date='+row.day,publicOrigin()).href}]});
   await pool.query("UPDATE telegram_delivery SET state='sent',message_id=$2,sent_at=now() WHERE id=$1",[id,sent.message_id]);
  }catch(error){
   await pool.query("UPDATE telegram_delivery SET state=$2 WHERE id=$1",[id,error instanceof TelegramRejected?'failed':'uncertain']);
  }
 }
}
async function deliverWeekendDigest(user:User,binding:{id:number;chat_id:string;paired_at:Date},
 cfg:{enabled_at:Date|null;delivery:boolean;task_delivery:boolean;workday_delivery:boolean},
 window:NonNullable<ReturnType<typeof weekendNoticeWindow>>,now:Date){
 const id=randomUUID();
 const rows=await transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['telegram-weekend:'+user.id]);
  const sent=await db.query(`SELECT 1 FROM outbox o JOIN telegram_delivery d ON d.outbox_ids ? o.id::text
   WHERE o.dedupe_key=$1 AND o.recipient_id=$2`,[weekendDigestKey(user.id,window),user.id]);
  if(sent.rowCount)return [];
  const since=new Date(Math.max(+new Date(binding.paired_at),cfg.enabled_at?+new Date(cfg.enabled_at):0)).toISOString();
  const entries=await weekendDigestRows(db,user,window,'telegram',{since,updates:cfg.delivery,assignments:cfg.task_delivery,workday:cfg.workday_delivery});
  if(!entries.length)return [];
  const digest=await weekendDigestId(db,user.id,window,now);
  const claim=await db.query(`INSERT INTO telegram_delivery(id,chat_id,outbox_ids,state,created_at)
   SELECT $1,b.chat_id,$3,'sending',$4 FROM telegram_binding b
   LEFT JOIN delivery_preferences p ON p.user_id=b.user_id
   WHERE b.user_id=$5 AND b.chat_id=$2 AND b.id=$6 AND COALESCE(p.telegram_digest,true)`,
  [id,binding.chat_id,JSON.stringify([digest,...entries.map(entry=>entry.id)]),now.toISOString(),user.id,binding.id]);
  return claim.rowCount?entries:[];
 });
 if(!rows.length)return;
 try{
  const sent=await send(binding.chat_id,{text:weekendDigestText(rows),buttons:[],links:[
   {text:'Уведомления на сайте',url:new URL('/?view=notifications',publicOrigin()).href}]});
  await pool.query("UPDATE telegram_delivery SET state='sent',message_id=$2,sent_at=now() WHERE id=$1",[id,sent.message_id]);
 }catch(error){
  await pool.query('UPDATE telegram_delivery SET state=$2,error=$3 WHERE id=$1',[id,error instanceof TelegramRejected?'failed':'uncertain',
   error instanceof TelegramRejected?error.message:'Нет подтверждения Telegram. Сводка доступна на сайте.']);
 }
}
async function deliverPushInvitations(now:Date){
 const hour=new Date(+now+3*3600000).getUTCHours();
 if(hour<10||hour>=19)return;
 const rows=(await pool.query<{id:string;chat_id:string;body:string}>(`SELECT o.id,b.chat_id,o.body
  FROM outbox o JOIN telegram_binding b ON b.user_id=o.recipient_id JOIN ruspet_active_staff s ON s.id=o.recipient_id
  LEFT JOIN delivery_preferences p ON p.user_id=o.recipient_id
  WHERE o.dedupe_key LIKE $1 AND o.withdrawn_at IS NULL AND o.read_at IS NULL AND ${needsPush('o.recipient_id')}
   AND COALESCE(p.telegram_digest,true) AND ${topicOn('telegram','updates')}
   AND (NOT EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=o.recipient_id)
    OR EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=o.recipient_id AND a.enabled))
   AND NOT EXISTS(SELECT 1 FROM telegram_delivery d WHERE d.outbox_ids ? o.id::text)
  ORDER BY o.created_at,o.id LIMIT 20`,[pushInvitationPrefix+businessDay(now)+':%'])).rows;
 for(const row of rows){
  const id=randomUUID();
  const claimed=await transaction(async db=>{
   await db.query('SELECT 1 FROM outbox WHERE id=$1 FOR UPDATE',[row.id]);
   return (await db.query(`INSERT INTO telegram_delivery(id,chat_id,outbox_ids,state,created_at)
    SELECT $1,b.chat_id,jsonb_build_array(o.id::text),'sending',$4
    FROM outbox o JOIN telegram_binding b ON b.user_id=o.recipient_id AND b.chat_id=$2 JOIN ruspet_active_staff s ON s.id=o.recipient_id
    LEFT JOIN delivery_preferences p ON p.user_id=o.recipient_id
    WHERE o.id=$3 AND o.withdrawn_at IS NULL AND o.read_at IS NULL AND ${needsPush('o.recipient_id')}
     AND COALESCE(p.telegram_digest,true) AND ${topicOn('telegram','updates')}
     AND NOT EXISTS(SELECT 1 FROM telegram_delivery d WHERE d.outbox_ids ? o.id::text)`,[id,row.chat_id,row.id,now.toISOString()])).rowCount;
  });
  if(!claimed)continue;
  try{
   const url=new URL('/?view=notifications&setup=1&full=1',publicOrigin()).href;
   const sent=await send(row.chat_id,{text:row.body,buttons:[],links:[{text:'Включить уведомления',url}]});
   await pool.query("UPDATE telegram_delivery SET state='sent',message_id=$2,sent_at=now() WHERE id=$1",[id,sent.message_id]);
  }catch(error){
   await pool.query('UPDATE telegram_delivery SET state=$2 WHERE id=$1',[id,error instanceof TelegramRejected?'failed':'uncertain']);
  }
 }
}
async function deliverManagementNotices(user:User,chatId:string,now:Date,management:boolean,workday:boolean,pairedAt:string,digests:boolean,morning:boolean,leader:boolean){
 const rows=(await pool.query<{id:string;body:string;management_notice:ManagementNotice}>(`SELECT o.id,o.body,o.management_notice
  FROM outbox o WHERE o.recipient_id=$1 AND o.management_notice IS NOT NULL AND o.withdrawn_at IS NULL
  AND o.dedupe_key NOT LIKE 'calendar-reminder:%'
  AND NOT (${weekendNoticeSql('o.created_at')})
  AND o.created_at BETWEEN $2::timestamptz-interval '24 hours' AND $2
  AND (($8 AND $9 AND o.management_notice->>'kind'='morning-report')
   OR ($3 AND o.management_notice->>'kind' NOT IN ('workday','client-requests','work-plan','morning-report')) OR ($4 AND NOT (o.management_notice ? 'workPlanDay') AND o.management_notice->>'kind' IN ('workday','client-requests')
   AND (staff_work_ids() IS NULL OR o.recipient_id=ANY(staff_work_ids()))
   AND o.dedupe_key=(o.management_notice->>'kind')||':'||$5||':'||$1 AND o.created_at>=$6::timestamptz) OR
   ((CASE WHEN o.dedupe_key LIKE 'work-plan:morning:%' THEN $8::boolean ELSE $7::boolean END)
     AND (o.management_notice->>'kind'='work-plan' OR o.management_notice ? 'workPlanDay') AND o.created_at>=$6::timestamptz))
  AND (o.management_notice->>'kind'<>'approval-batch-ready' OR
   (o.created_at AT TIME ZONE 'Europe/Moscow')::date=($2::timestamptz AT TIME ZONE 'Europe/Moscow')::date
   AND ($2::timestamptz AT TIME ZONE 'Europe/Moscow')::time<'15:00')
  AND NOT EXISTS(SELECT 1 FROM telegram_delivery d WHERE d.outbox_ids ? o.id::text)
  ORDER BY o.created_at LIMIT 5`,[user.id,now.toISOString(),management,workday,businessDay(now),pairedAt,digests,morning,leader])).rows;
 for(const row of rows){
  const notice=row.management_notice;
  const id=randomUUID();
  const claimed=await transaction(async db=>{
   await db.query('SELECT 1 FROM outbox WHERE id=$1 FOR UPDATE',[row.id]);
   return (await db.query(`INSERT INTO telegram_delivery(id,chat_id,outbox_ids,state,created_at)
    SELECT $1,$2,$3,'sending',$4 WHERE NOT EXISTS(SELECT 1 FROM telegram_delivery WHERE outbox_ids ? $5)`,
   [id,chatId,JSON.stringify([row.id]),now.toISOString(),row.id])).rowCount;
  });
  if(!claimed)continue;
  try{
   const path=notice.kind==='director-approvals'?'/?view=approvals&batch='+notice.batchId:notice.kind==='approval-batch-ready'?'/?view=approvals':
    notice.kind==='morning-report'?'/?view=reports&report='+notice.reportId:notice.kind==='weekly-deadline-watch'?'/?view=approvals&weekly='+notice.week:
    notice.kind==='work-plan'?'/?view=calendar&date='+notice.day:notice.kind==='plan-review'?'/?view=calendar&plan=today':'/?view=tasks&scope=team&filter=overdue';
   const workdayButtons=workdayReports(notice).map(report=>[button(report.label,'reports',{id:report.id,filter:report.view})]);
   const actions=notice.kind==='client-requests'?[[button('Новых просьб нет','client_requests',{target:notice.day,values:{answer:'no'}}),
    button('Есть просьбы','client_requests',{target:notice.day,values:{answer:'yes'}})]]:notice.kind==='director-approvals'?[[button('Открыть пакет','director_batch',{target:notice.batchId})]]:
    notice.kind==='weekly-deadline-watch'?[[button('Выбрать задачи','director_weekly',{target:notice.week})]]:workdayButtons;
   const planDay=notice.kind==='workday'?notice.workPlanDay:notice.kind==='work-plan'?notice.day:null;
   if(planDay){
    const voice=await voiceEnabled('telegram',user.id);
    actions.push([button('Задачи в боте','tasks',{filter:'my_due'}),...(voice?[button('Работать голосом','voice_work')]:[])]);
   }
   const buttons=actions.length?(await screen(user,'telegram:'+chatId,'',actions)).buttons:[];
   const links=planDay?[
    {text:'Календарь в РУСПЭТ',url:new URL('/?view=calendar&date='+planDay,publicOrigin()).href},
    {text:'Сроки сегодня и просрочки в РУСПЭТ',url:new URL('/?view=tasks&scope=mine&filter=my_due',publicOrigin()).href},
    ...('needsApproval' in notice&&notice.needsApproval?[{text:'Согласования в РУСПЭТ',url:new URL('/?view=approvals',publicOrigin()).href}]:[])
   ]:notice.kind==='workday'||notice.kind==='client-requests'?undefined:[{text:'Открыть в РУСПЭТ',url:new URL(path,publicOrigin()).href}];
   const sent=await send(chatId,{text:row.body,buttons,links});
   await pool.query("UPDATE telegram_delivery SET state='sent',message_id=$2,sent_at=now() WHERE id=$1",[id,sent.message_id]);
  }catch(error){
   await pool.query('UPDATE telegram_delivery SET state=$2,error=$3 WHERE id=$1',[id,error instanceof TelegramRejected?'failed':'uncertain',
    error instanceof TelegramRejected?error.message:'Нет подтверждения Telegram. Событие доступно на сайте.']);
  }
 }
}
async function deliverStaffReview(user:User,chatId:string,pairedAt:string,now:Date){
 const id=randomUUID(),stamp=now.toISOString();
 const claimed=await transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['staff-review-delivery:'+user.id]);
  const rows=(await db.query<{id:string}>(`SELECT o.id FROM outbox o JOIN telegram_registrations r ON r.id::text=split_part(o.dedupe_key,':',2)
   WHERE o.recipient_id=$1 AND o.dedupe_key LIKE 'staff-review:%' AND o.read_at IS NULL AND o.withdrawn_at IS NULL
    AND NOT (${weekendNoticeSql('o.created_at')})
    AND o.created_at BETWEEN $2 AND $3 AND r.state='review' AND r.expires_at>$3
    AND NOT EXISTS(SELECT 1 FROM telegram_delivery d WHERE d.outbox_ids ? o.id::text)
   ORDER BY o.created_at LIMIT 40`,[user.id,pairedAt,stamp])).rows;
  if(!rows.length)return 0;
  await db.query("INSERT INTO telegram_delivery(id,chat_id,outbox_ids,state,created_at) VALUES($1,$2,$3,'sending',$4)",[id,chatId,JSON.stringify(rows.map(row=>row.id)),stamp]);
  return rows.length;
 });
 if(!claimed)return;
 try{
  const sent=await send(chatId,{text:'Заявки на подключение · '+claimed,buttons:[],links:[{text:'Открыть заявки',url:new URL('/?view=registrations',publicOrigin()).href}]});
  await pool.query("UPDATE telegram_delivery SET state='sent',message_id=$2,sent_at=now() WHERE id=$1",[id,sent.message_id]);
 }catch(error){
  await pool.query('UPDATE telegram_delivery SET state=$2,error=$3 WHERE id=$1',[id,error instanceof TelegramRejected?'failed':'uncertain',
   error instanceof TelegramRejected?error.message:'Нет подтверждения Telegram. Заявка доступна в панели.']);
 }
}
export function startPilot(){if(process.env.TELEGRAM_WORKER_DISABLED==='true')return ()=>{};let stopped=false,lastCleanup=0,nextDelivery=0;const run=async()=>{while(!stopped){let lock;try{
  if(Date.now()-lastCleanup>3600000){await pool.query('DELETE FROM bot_buttons WHERE expires_at<now()');await pool.query('DELETE FROM bot_sessions WHERE expires_at<now()');await pool.query("DELETE FROM bot_inputs WHERE created_at<now()-interval '7 days'");await pool.query("DELETE FROM telegram_response_times WHERE created_at<now()-interval '7 days'");lastCleanup=Date.now()}
  const cfg=(await pool.query('SELECT enabled FROM telegram_settings WHERE id=1')).rows[0];if(!cfg.enabled){await sleep(3000);continue}
  lock=await pool.connect();if(!(await lock.query('SELECT pg_try_advisory_lock(431009) ok')).rows[0].ok){lock.release();lock=undefined;await sleep(3000);continue}
  if(!transportChecked){const me=await call('getMe'),info=await call('getWebhookInfo');assert(!info.url,409,'Есть webhook: polling не запущен.');username=me.username;await pool.query('INSERT INTO telegram_runtime(id,heartbeat_at,username) VALUES(1,now(),$1) ON CONFLICT(id) DO UPDATE SET username=excluded.username',[username]);transportChecked=true}
  await pool.query("UPDATE task_alert_deliveries SET state='uncertain' WHERE state='sending'");
  await pool.query("UPDATE telegram_delivery SET state='uncertain',error='Процесс прерван во время отправки. Требуется проверка доставки.' WHERE state='sending'");
  await pool.query('INSERT INTO telegram_runtime(id,heartbeat_at,error) VALUES(1,now(),NULL) ON CONFLICT(id) DO UPDATE SET heartbeat_at=now(),error=NULL');
  await sendOwnerTimePrompt(new Date(),async(chat,text)=>{
   const message=await call('sendMessage',{chat_id:chat,text,reply_markup:{force_reply:true,input_field_placeholder:'7:30'}});
   return message.message_id;
  });
  const delivery=Date.now()>=nextDelivery?deliver().then(()=>({ok:true as const}),error=>({ok:false as const,error})):null;
  if(delivery)nextDelivery=Date.now()+20_000;
  try{
  const offset=Number((await pool.query('SELECT next_update FROM telegram_cursor WHERE id=1')).rows[0].next_update);
  const updates=await call('getUpdates',{offset,timeout:20,limit:10,allowed_updates:['message','callback_query']});
  assert(Array.isArray(updates),502,'Telegram вернул неожиданный ответ при опросе.');
  await pool.query('UPDATE telegram_runtime SET last_poll_at=now(),heartbeat_at=now() WHERE id=1');
  for(const update of updates){
   if(stopped)break;
   const enabled=(await pool.query('SELECT enabled FROM telegram_settings WHERE id=1')).rows[0].enabled;
   if(!enabled)break;
   try{await handlePilotUpdate(update);}
   catch(error){
    const unconfirmedSend=error instanceof TelegramTextUnconfirmed&&error.operation==='send';
    const rejectedReply=error instanceof TelegramRejected&&['sendMessage','editMessageText','answerCallbackQuery'].includes(error.method)
     &&[400,403].includes(error.telegramCode);
    if(!unconfirmedSend&&!rejectedReply)throw error;
    console.error(error.message);
   }
   await pool.query('UPDATE telegram_cursor SET next_update=$1 WHERE id=1',[update.update_id+1]);
  }
  }finally{const result=await delivery;if(result&&!result.ok)throw result.error;}
 }catch(e){transportChecked=false;if(!stopped){if(e instanceof TelegramRejected)console.error(e.message);try{await pool.query("INSERT INTO telegram_runtime(id,heartbeat_at,error) VALUES(1,now(),$1) ON CONFLICT(id) DO UPDATE SET heartbeat_at=now(),error=excluded.error",[e instanceof AppError?e.message:'Telegram недоступен. Повтор через 10 секунд.'])}catch{}await sleep(10000)}}finally{
  if(lock){
   let discard=false;
   try{await lock.query('SELECT pg_advisory_unlock(431009)');}catch{discard=true;}
   lock.release(discard);
  }
 }}};void run();return()=>{stopped=true};}
