import {pool} from './db.js';
import {partnerRequest,ssoConfigured,ssoSettings} from './partner-sso.js';

// Both the HTTP notifier and the peer's socket use the same persistent changeId.
// Only the partner can acknowledge the exact revision after reading /state.
export async function deliverPartnerSignal(){
 const settings=await ssoSettings(),from=settings.auth.notifyFrom;
 if(!from||settings.source.setup)return false;
 const {rows:[change]}=await pool.query(`WITH ready AS (
  SELECT task_id,change_id FROM partner_tasks
  WHERE source=$1 AND change_id IS NOT NULL AND changed_at>=$2
   AND (offered_at IS NULL OR offered_at<changed_at OR offered_at<now()-interval '2 minutes')
  ORDER BY greatest(changed_at,offered_at),task_id LIMIT 1 FOR UPDATE SKIP LOCKED
 ), sent AS (
  UPDATE partner_tasks p SET offered_at=clock_timestamp() FROM ready r
   WHERE p.task_id=r.task_id AND p.change_id=r.change_id RETURNING p.*
 )
 SELECT 'task.changed' AS type,p.external_id AS "externalId",p.change_id AS "changeId",
  p.revision,p.changed_at AS "changedAt",t.version,t.status,t.id AS "taskId"
  FROM sent p JOIN tasks t ON t.id=p.task_id`,[settings.source.id,from]);
 if(!change)return false;
 await partnerRequest(settings,'/tasks/changed',change);
 return true;
}
export function startPartnerSignals(){
 let stopping=false,active:Promise<void>|undefined,timer:NodeJS.Timeout|undefined;
 async function tick(){
  let delay=15000;
  try{if(await deliverPartnerSignal())delay=1000;}
  catch{delay=60000;console.warn('Partner change signal unavailable. Waiting for the next delivery window.');}
  if(!stopping)timer=setTimeout(()=>{active=tick();},delay);
 }
 if(ssoConfigured())active=tick();
 return async()=>{stopping=true;clearTimeout(timer);await active;};
}
