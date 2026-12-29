import 'dotenv/config';
import {parseArgs} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {pool} from '../server/db.js';
import {assert,AppError} from '../server/domain.js';
import {bitrixClient,BitrixError,inboundTransportAllowed} from '../server/bitrix-rest.js';
import {fieldValue,readTaskControl} from '../server/bitrix-fields.js';
import {bitrixId} from '../server/bitrix-sync.js';
import {readEventToken,taskWebhookEvents} from '../server/bitrix-events.js';
import {backfillInboundTasks,discoverInboundTasks,enqueueInboundSnapshot,reconcileInboundTasks,tickInboundTasks} from '../server/bitrix-inbound.js';
import {auditBitrixTasks} from '../server/bitrix-audit.js';
import {inboundExchangeFailures} from '../server/bitrix-monitoring.js';
import {tickBitrixStaffSync} from '../server/bitrix-staff-settings.js';
import {syncBitrixStaff} from '../server/bitrix-staff.js';
import {configureBitrixStaffExclusions} from '../server/bitrix-people.js';

let stopped=false;
const shutdown=new AbortController();
for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>{stopped=true;shutdown.abort();});
try{
 const {positionals,values}=parseArgs({allowPositionals:true,options:{id:{type:'string'},ids:{type:'string'},since:{type:'string'},comments:{type:'boolean'},owner:{type:'string'},changed:{type:'boolean'},apply:{type:'boolean'}}});
 const [command]=positionals;
 const id=values.id;
 assert(positionals.length===1&&(!id||bitrixId(id)),400,'Команды: status [--id ID], inspect --id ID, audit [--id ID], sync-staff [--apply], exclude-staff --ids ID,ID [--apply], prepare, verify --id ID, enqueue [--id ID], discover --since DATE [--changed], backfill --ids ID,ID, watch.');
 const portal=process.env.BITRIX_PORTAL;
 assert(portal,400,'Укажите BITRIX_PORTAL.');
 if(command==='exclude-staff'){
  console.log(JSON.stringify(await configureBitrixStaffExclusions(values.ids?.split(',')??[],values.apply),null,2));
 }else if(command==='status'){
  const capture=(await pool.query('SELECT enabled,portal,verified_at FROM bitrix_event_capture WHERE id=1')).rows[0];
  const queue=(await pool.query(`SELECT resource,state,count(*)::int AS tasks FROM bitrix_refresh_queue
   WHERE portal=$1 AND resource IN ('task_inbound','task_inbound_new','task_inbound_comments','task_inbound_results') GROUP BY resource,state ORDER BY resource,state`,[portal])).rows;
  const issues=(await pool.query(`SELECT external_id AS id,resource,state,error,updated_at AS "updatedAt" FROM bitrix_refresh_queue
   WHERE portal=$1 AND resource LIKE 'task_inbound%' AND state IN ('failed','blocked')
   AND ($2::text IS NULL OR split_part(external_id,':',1)=$2) ORDER BY updated_at LIMIT 20`,[portal,id??null])).rows;
  const conflicts=(await pool.query("SELECT count(*)::int AS n FROM bitrix_task_links WHERE NOT live_enabled AND conflict IS NOT NULL")).rows[0].n;
  console.log(JSON.stringify({capture,queue,issues,conflicts,failures:await inboundExchangeFailures(portal)},null,2));
 }else{
  assert(process.env.BITRIX_INBOUND_TASKS==='true'&&process.env.BITRIX_WRITE_ENABLED==='false'&&
   inboundTransportAllowed(process.env.BITRIX_TRANSPORT),409,'Включите чтение задач по согласованному маршруту и отключите запись в этом обработчике.');
  const field=process.env.BITRIX_INBOUND_PRICE_FIELD;
  assert(!field||/^UF_[A-Z0-9_]+$/.test(field),400,'Для цены нужен точный код UF-поля.');
  const request=await bitrixClient();
  assert(request.mode==='webhook',409,'Нужен входящий вебхук Битрикс24 для чтения.');
  if(command==='sync-staff'){
   console.log(JSON.stringify(await syncBitrixStaff(request,values.apply),null,2));
  }else if(command==='audit'){
   console.log(JSON.stringify(await auditBitrixTasks(request,id,field),null,2));
  }else if(command==='inspect'){
   assert(id,400,'Укажите --id задачи Битрикс24.');
   const {task}=await request<{task?:Record<string,unknown>}>('tasks.task.get',{taskId:id,select:['ID','STATUS','TASK_CONTROL']});
   assert(task&&bitrixId(fieldValue(task,'ID'))===id,409,'Битрикс24 не подтвердил номер запрошенной задачи.');
   const control=readTaskControl(task);
   const status=fieldValue(task,'STATUS');
   console.log(JSON.stringify({id,taskControl:control===null?null:control?'Y':'N',
    status:/^\d{1,2}$/.test(String(status))?String(status):null},null,2));
  }else if(command==='verify'){
   assert(id,400,'Укажите --id известной задачи из выгрузки.');
   const result=await request<{task?:{id?:unknown;createdDate?:string}}>('tasks.task.get',{taskId:id,select:['ID','CREATED_DATE']});
   const task=(await pool.query("SELECT created_at FROM tasks WHERE id=$1 AND source_fields->>'ID'=id",[id])).rows[0];
   assert(task&&bitrixId(result.task?.id)===id&&Date.parse(result.task?.createdDate??'')===Date.parse(task.created_at),409,
    'Ответ Битрикс24 расходится с ID или датой создания задачи из выгрузки.');
   console.log({task:id,readVerified:true});
  }else if(command==='prepare'){
   const tokenFile=process.env.BITRIX_EVENT_TOKEN_FILE;
   assert(tokenFile,503,'Укажите закрытый файл токена исходящего вебхука.');
   await readEventToken(tokenFile);
   const result=await pool.query(`UPDATE bitrix_event_capture SET enabled=true,mode='online',portal=$1,coverage=$2,
    started_at=coalesce(started_at,now()) WHERE id=1 AND (portal IS NULL OR portal=$1 AND mode='online')`,
    [portal,JSON.stringify(taskWebhookEvents)]);
   assert(result.rowCount,409,'Уже настроен другой портал или режим приёма событий.');
   console.log({callback:process.env.PUBLIC_ORIGIN+'/api/bitrix/events',events:taskWebhookEvents});
  }else if(command==='enqueue'){
   console.log({queued:await enqueueInboundSnapshot(portal,id,values.comments)});
  }else if(command==='discover'){
   assert(process.env.BITRIX_INBOUND_NEW_TASKS==='true'&&values.since,400,'Включите приём новых задач и укажите --since с часовым поясом.');
   console.log({discovery:await discoverInboundTasks(request,values.since,values.owner,values.changed?'changed':'created')});
  }else if(command==='backfill'){
   assert(process.env.BITRIX_INBOUND_NEW_TASKS==='true'&&values.ids,400,'Включите приём задач и укажите --ids.');
   console.log(JSON.stringify(await backfillInboundTasks(request,values.ids.split(','))));
  }else if(command==='watch'){
   let nextSnapshot=Date.now()+10*60*1000;
   let failures=0;
   while(!stopped){
    try{
     const staff=await tickBitrixStaffSync(request);
     if(staff?.error)console.error(staff.error);
     else if(staff?.summary)console.log(JSON.stringify({staffSync:staff.summary}));
    }catch{console.error('Не удалось проверить очередь сотрудников Битрикс24.');}
    if(stopped)break;
    if(Date.now()>=nextSnapshot){
     try{
      console.log(JSON.stringify({reconciliation:await reconcileInboundTasks(request,async()=>{
       if(stopped)return;
       const result=await tickInboundTasks(request);
       if(result)console.log(JSON.stringify(result));
      },shutdown.signal)}));
      if(stopped)break;
      if(process.env.BITRIX_INBOUND_NEW_TASKS==='true'){
       const since=new Date(Date.now()-2*86400000).toISOString();
       console.log(JSON.stringify({discovery:await discoverInboundTasks(request,since,undefined,'changed',shutdown.signal)}));
      }
      nextSnapshot=Date.now()+60*60*1000;
     }catch(error){
      if(stopped)break;
      console.error(error instanceof AppError||error instanceof BitrixError?error.message:'Не удалось сверить список задач Битрикс24.');
      nextSnapshot=Date.now()+5*60*1000;
     }
    }
    if(stopped)break;
    let pause=0;
    try{
     const result=await tickInboundTasks(request);
     failures=0;
     if(result)console.log(JSON.stringify(result));
     if(!result||'transient' in result&&result.transient)pause=result?15000:4000;
    }catch(error){
     if(++failures>=3)throw error;
     console.error('Очередь входящих задач временно недоступна. Повторим проверку.');
     pause=failures*5000;
    }
    if(!stopped&&pause)await delay(pause,undefined,{signal:shutdown.signal}).catch(error=>{if(!stopped)throw error;});
   }
  }else throw new AppError(400,'Неизвестная команда.');
 }
}catch(error){
 console.error(error instanceof AppError||error instanceof BitrixError?error.message:'Операция Битрикс24 не подтверждена. Проверьте БД и закрытые настройки.');
 process.exitCode=1;
}finally{await pool.end();}
