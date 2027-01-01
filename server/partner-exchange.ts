import {readFile} from 'node:fs/promises';
import {pool} from './db.js';
import {AppError} from './domain.js';
import {externalKey,partnerConfig} from './partner-tasks.js';
import type {PartnerExchangeEvent,PartnerExchangeJournal} from '../shared/partner-exchange.js';

export async function recordPartnerFailure(source:string,payload:unknown,issue:{status:number;code?:string;error:string}){
 if(typeof payload!=='object'||payload===null||Array.isArray(payload))return;
 const {externalId,eventId,type}=payload as Record<string,unknown>;
 const external=externalKey.safeParse(externalId),event=externalKey.safeParse(eventId);
 if(!external.success||!event.success)return;
 const eventType=typeof type==='string'&&/^[a-z][a-z.]{1,39}$/.test(type)?type:null;
 try{
  await pool.query(`INSERT INTO partner_task_failures(source,external_id,event_id,event_type,status,code,error)
   VALUES($1,$2,$3,$4,$5,$6,$7)
   ON CONFLICT(source,external_id,event_id) DO UPDATE SET status=excluded.status,code=excluded.code,
    error=excluded.error,attempts=partner_task_failures.attempts+1,last_at=clock_timestamp()`,
   [source,external.data,event.data,eventType,issue.status,issue.code??null,issue.error.slice(0,300)]);
 }catch{console.warn('Could not record an inbound task failure');}
}

export async function partnerExchangeJournal(externalId:string|null):Promise<PartnerExchangeJournal>{
 const file=process.env.TASK_PARTNER_CONFIG_FILE;
 if(!file)return {events:[],link:null};
 let source:string;
 try{source=partnerConfig.parse(JSON.parse(await readFile(file,'utf8'))).id;}
 catch{throw new AppError(503,'Настройки источника задач недоступны.');}

 const params=externalId?[source,externalId]:[source];
 const filter=externalId?' AND external_id=$2':'';
 const {rows:events}=await pool.query<PartnerExchangeEvent>(`WITH timeline AS (
  (SELECT external_id,event_id,event_type,created_at AS at,200 AS status,
   NULL::text AS code,NULL::text AS error,1 AS attempts FROM partner_task_receipts
   WHERE source=$1${filter} ORDER BY created_at DESC LIMIT 50)
  UNION ALL
  (SELECT external_id,event_id,event_type,last_at,status,code,error,attempts FROM partner_task_failures
   WHERE source=$1${filter} ORDER BY last_at DESC LIMIT 50)
 )
 SELECT e.external_id AS "externalId",e.event_id AS "eventId",e.event_type AS "eventType",
  e.at,e.status,e.code,e.error,e.attempts,p.task_id AS "taskId"
 FROM timeline e LEFT JOIN partner_tasks p ON p.source=$1 AND p.external_id=e.external_id
 ORDER BY e.at DESC,e.event_id,e.status LIMIT 50`,params);
 const link=externalId?(await pool.query<NonNullable<PartnerExchangeJournal['link']>>(`
  SELECT task_id AS "taskId",changed_at AS "changedAt",acknowledged_at AS "acknowledgedAt",change_id IS NOT NULL AS pending
  FROM partner_tasks WHERE source=$1 AND external_id=$2`,params)).rows[0]??null:null;
 return {events,link};
}
