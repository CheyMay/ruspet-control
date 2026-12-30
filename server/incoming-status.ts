import {readFile} from 'node:fs/promises';
import type {IncomingChannel,IncomingStatus} from '../shared/incoming-status.js';
import {pool} from './db.js';
import {okbPool,okbConfigured} from './okb.js';
import {groqConfigured} from './groq.js';
import {partnerConfig} from './partner-tasks.js';
import {dialogueSourceConfig} from './dialogue-ingestion.js';

// Inspect local receipts only. No test events or delivery retries on a settings visit.
async function incoming(kind:'tasks'|'dialogues'):Promise<IncomingChannel>{
 const file=kind==='tasks'?process.env.TASK_PARTNER_CONFIG_FILE:process.env.DIALOGUE_SOURCE_CONFIG_FILE;
 if(!file)return {state:'off'};
 let id:string,staff=false;
 try{
  const json=JSON.parse(await readFile(file,'utf8'));
  if(kind==='tasks'){
   const config=partnerConfig.parse(json);
   if(config.setup)return {state:'setup'};
   staff=!!config.taskDirectory;
   id=config.id;
  }else id=dialogueSourceConfig.parse(json).id;
 }catch{return {state:'invalid'};}
 try{
  if(kind==='dialogues'&&!okbConfigured())return {state:'unavailable'};
  const result=kind==='tasks'?await pool.query(`SELECT max(created_at) AS "lastAt",count(*)::int AS received,
    (SELECT count(*)::int FROM partner_tasks WHERE source=$1 AND change_id IS NOT NULL) AS pending
    FROM partner_task_receipts WHERE source=$1`,[id]):
   await okbPool().query(`SELECT max(received_at) AS "lastAt",count(*)::int AS received,
    count(*) FILTER(WHERE review_reason IS NOT NULL OR error IS NOT NULL)::int AS attention,
    count(*) FILTER(WHERE finished_at IS NULL AND review_reason IS NULL AND error IS NULL)::int AS pending
    FROM client_dialogue_imports WHERE source=$1`,[id]);
  const {lastAt,received,attention,pending}=result.rows[0];
  if(staff){
   const {rows:[data]}=await pool.query(`SELECT count(*) FILTER(WHERE issue NOT IN ('','inactive'))::int attention,
    count(*) FILTER(WHERE issue='' AND checked_at>now()-interval '2 hours')::int linked FROM partner_staff WHERE source=$1`,[id]);
   return {state:received?'received':'waiting',lastAt,received,pending,attention:data.attention,linked:data.linked};
  }
  return {state:received?'received':'waiting',lastAt,received,attention,pending};
 }catch{return {state:'unavailable'};}
}
export async function incomingStatus():Promise<IncomingStatus>{
 return {tasks:await incoming('tasks'),dialogues:await incoming('dialogues'),audioConfigured:groqConfigured()};
}
