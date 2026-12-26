import {pool} from './db.js';
import {assert} from './domain.js';
import {taskNumber} from '../shared/task-number.js';
import {taskIntegration,requestTaskReconciliation} from './bitrix-fields.js';
import {retryBitrixOperation} from './bitrix-live.js';
import type {User} from '../shared/types.js';

export const exchangeQueues=['inboundWaiting','inboundErrors','outboundWaiting','outboundErrors','outboundUncertain','conflicts'] as const;
type ExchangeQueue=typeof exchangeQueues[number];
type Row={key:string;task_id:string|null;title:string|null;external_id:string|null;local_number:string|null;
 state:string;phase:string|null;error:string|null;at:string|null;verifying:boolean;
 kind?:string;attempts?:number;retry_at?:string|null;blocked_by?:{kind:string;state:string;error:string|null}|null;
 current_version?:number;queued_version?:number|null};
const pageSize=30;
const access=(actor:User)=>assert(actor.role==='admin',403,'Очередь обмена доступна администратору.');

export async function inboundExchangeFailures(portal?:string){
 type Reason={resource:string;state:string;error:string|null;count:number};
 const {rows:[result]}=await pool.query<{operations:number;tasks:number;reasons:Reason[]}>(`WITH failures AS (
  SELECT resource,external_id,state,error FROM bitrix_refresh_queue
  WHERE resource LIKE 'task_inbound%' AND state IN ('failed','blocked') AND ($1::text IS NULL OR portal=$1)
 ), reasons AS (
  SELECT resource,state,error,count(*)::int AS count FROM failures GROUP BY resource,state,error
 )
 SELECT count(*)::int AS operations,count(DISTINCT split_part(external_id,':',1))::int AS tasks,
  (SELECT coalesce(jsonb_agg(reasons ORDER BY count DESC,resource,state,error),'[]'::jsonb) FROM reasons) AS reasons
 FROM failures`,[portal??null]);
 return result;
}

export async function exchangeOperations(actor:User,queue:ExchangeQueue,page:number){
 access(actor);
 const inbound=queue==='inboundWaiting'||queue==='inboundErrors';
 const states=queue==='inboundWaiting'||queue==='outboundWaiting'?['pending','processing']:
  queue==='outboundUncertain'?['uncertain']:['failed','blocked'];
 const query=inbound?`SELECT jsonb_build_array(q.portal,q.resource,q.external_id)::text AS key,t.id AS task_id,
  t.title,t.local_number,split_part(q.external_id,':',1) AS external_id,q.state,q.resource AS phase,q.error,
  q.updated_at AS at,q.retry_at,false AS verifying
  FROM bitrix_refresh_queue q LEFT JOIN bitrix_task_links l ON l.external_id::text=split_part(q.external_id,':',1)
  LEFT JOIN tasks t ON t.id=l.task_id WHERE q.resource LIKE 'task_inbound%' AND q.state=ANY($1)
  ORDER BY q.updated_at,q.portal,q.resource,q.external_id`:
  queue==='conflicts'?`SELECT t.id AS key,t.id AS task_id,t.title,t.local_number,l.external_id::text AS external_id,
   'conflict' AS state,NULL AS phase,l.conflict AS error,l.checked_at AS at,false AS verifying
   FROM bitrix_task_links l JOIN tasks t ON t.id=l.task_id
   WHERE l.conflict IS NOT NULL ORDER BY l.checked_at NULLS FIRST,t.id`:
  `SELECT o.event_id AS key,t.id AS task_id,t.title,t.local_number,COALESCE(l.external_id,o.created_external_id)::text AS external_id,
   o.state,o.phase,o.payload->>'kind' AS kind,o.error,o.created_at AS at,o.attempts,o.retry_at,
   o.verification_requested_at IS NOT NULL AS verifying,h.blocked_by,t.version AS current_version,
   CASE WHEN jsonb_typeof(o.payload#>'{data,after,version}')='number' THEN o.payload#>'{data,after,version}' END AS queued_version
   FROM bitrix_operations o JOIN tasks t ON t.id=o.task_id LEFT JOIN bitrix_task_links l ON l.task_id=o.task_id
   LEFT JOIN LATERAL (
    SELECT jsonb_build_object('kind',prior.payload->>'kind','state',prior.state,'error',prior.error) AS blocked_by
    FROM bitrix_operations prior
    WHERE prior.task_id=o.task_id AND prior.sequence<o.sequence AND prior.state NOT IN ('sent','canceled')
    ORDER BY prior.sequence LIMIT 1
   ) h ON true
   WHERE o.state=ANY($1) ORDER BY o.sequence`;
 const {rows}=queue==='conflicts'?await pool.query<Row>(query+' LIMIT $1 OFFSET $2',[pageSize+1,page*pageSize]):
  await pool.query<Row>(query+' LIMIT $2 OFFSET $3',[states,pageSize+1,page*pageSize]);
 const failures=queue==='inboundErrors'?await inboundExchangeFailures():undefined;
 return {more:rows.length>pageSize,failures,rows:rows.slice(0,pageSize).map(row=>({...row,number:row.task_id?
  taskNumber({id:row.task_id,bitrix_id:row.external_id,local_number:row.local_number}):row.external_id}))};
}

export async function exchangeComparison(actor:User,taskId:string){
 access(actor);
 const details=await taskIntegration(actor,taskId);
 return {changes:(details.changes??[]).filter(field=>!field.matched),linked:details.linked,fetchedAt:details.fetchedAt??null,
  checkedAt:details.checkedAt??null,error:details.error??null};
}

export async function manageExchangeOperation(actor:User,input:{action:'retry'|'verify';operationId:string}|{action:'refresh';taskId:string}|{action:'retryInbound';key:[string,string,string]}){
 access(actor);
 if(input.action==='refresh')return requestTaskReconciliation(actor,input.taskId);
 if(input.action==='retryInbound'){
  const result=await pool.query(`UPDATE bitrix_refresh_queue SET state='pending',retry_at=NULL,error=NULL,updated_at=now()
   WHERE portal=$1 AND resource=$2 AND external_id=$3 AND resource LIKE 'task_inbound%'
   AND state IN ('failed','blocked') AND generation>done_generation`,input.key);
  assert(result.rowCount,409,'Запись уже обработана или её состояние изменилось.');
  return {state:'pending'};
 }
 if(input.action==='retry')return retryBitrixOperation(input.operationId);
 const result=await pool.query(`UPDATE bitrix_operations SET verification_requested_at=COALESCE(verification_requested_at,now())
  WHERE event_id=$1 AND state='uncertain'`,[input.operationId]);
 assert(result.rowCount,409,'Исход этой операции уже известен. Обновите список.');
 return {state:'queued'};
}

export type ExchangeOperations=Awaited<ReturnType<typeof exchangeOperations>>;
export type ExchangeComparison=Awaited<ReturnType<typeof exchangeComparison>>;
