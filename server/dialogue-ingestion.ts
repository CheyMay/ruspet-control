import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {DialogueImportReview,DialogueSegment} from '../shared/client-dialogues.js';
import type {User} from '../shared/types.js';
import type {Db} from './db.js';
import {AppError,assert} from './domain.js';
import {getCompany,okbConfigured,okbPool,requireOkbAccess} from './okb.js';
import {analyzeStoredDialogue,findStoredDialogue,transcribeStoredDialogue} from './client-dialogues.js';
import {textSegments} from './client-dialogue-analysis.js';
import {groqConfigured} from './groq.js';
import {saveDialogueActionProposals} from './client-dialogue-tasks.js';

const sourceId=z.string().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/);
const externalKey=z.string().trim().min(1).max(150);
const segment=z.strictObject({
 text:z.string().trim().min(1).max(1000),
 at:z.number().nonnegative().finite().nullable().default(null),
 speaker:z.enum(['operator','client','unknown']).default('unknown'),
});
const eventSchema=z.strictObject({
 externalId:externalKey,
 kind:z.enum(['call','message','email']),
 phone:z.string().trim().min(1).max(80),
 title:z.string().trim().min(1).max(200),
 occurredAt:z.iso.datetime({offset:true}).transform(value=>new Date(value).toISOString()),
 operatorRef:externalKey.optional(),
 text:z.string().trim().min(1).max(33000).optional(),
 segments:z.array(segment).min(1).max(400).optional(),
}).refine(value=>!(value.text&&value.segments)&&(value.kind==='call'||!!(value.text||value.segments))
  &&(value.segments?.reduce((sum,item)=>sum+item.text.length,0)??0)<=33000,'Укажите текст или фрагменты разговора.');

type Event=z.output<typeof eventSchema>;
export const dialogueSourceConfig=z.strictObject({
 id:sourceId,
 token:z.string().regex(/^[!-~]{32,256}$/),
 operators:z.record(externalKey,z.string().trim().min(1).max(100)).optional(),
});
export type DialogueSource=Pick<z.output<typeof dialogueSourceConfig>,'id'|'operators'>;
type Import={id:string;source:string;external_id:string;fingerprint:string;phone:string;event:Event;company_id:string|null;
 operator_id:string|null;review_reason:'no_match'|'ambiguous'|null;retry_at:string|null;lease_id:string|null;
 leased_until:string|null;attempts:number;finished_at:string|null;error:string|null};
const importFields='id,source,external_id,fingerprint,phone,event,company_id,operator_id,review_reason,retry_at,lease_id,leased_until,attempts,finished_at,error';
const maxAttempts=5;

async function inOkb<T>(run:(db:Db)=>Promise<T>){
 const db=await okbPool().connect();
 try{await db.query('BEGIN');const value=await run(db);await db.query('COMMIT');return value;}
 catch(error){await db.query('ROLLBACK');throw error;}
 finally{db.release();}
}

async function matchCompany(db:Db,phone:string){
 const {rows}=await db.query<{id:string}>(`SELECT id FROM (
  SELECT c.id FROM company_people p JOIN companies c ON c.id=p.company_id
  WHERE p.archived_at IS NULL AND c.bitrix_deleted_at IS NULL AND okb_dialogue_phone(p.phone)=$1
  UNION
  SELECT id FROM companies WHERE bitrix_deleted_at IS NULL AND okb_dialogue_phone(contact)=$1
 ) AS matches LIMIT 2`,[phone]);
 return rows.length===1?{id:rows[0].id,reason:null}:{id:null,reason:rows.length?'ambiguous':'no_match'};
}

async function placeDialogue(db:Db,row:Import,selected?:string){
 const result=selected?{id:selected,reason:null}:await matchCompany(db,row.phone);
 if(!result.id){
  await db.query('UPDATE client_dialogue_imports SET review_reason=$2 WHERE id=$1',[row.id,result.reason]);
  return;
 }
 const active=await db.query('SELECT id FROM companies WHERE id=$1 AND bitrix_deleted_at IS NULL FOR SHARE',[result.id]);
 assert(active.rowCount,404,'Компания не найдена в ОКБ.');
 const e=row.event;
 const transcript=e.text??e.segments?.map(item=>item.text).join('\n')??null;
 const fragments:DialogueSegment[]=e.segments??(transcript?textSegments(transcript):[]);
 await db.query(`INSERT INTO client_dialogues(company_id,id,author_id,kind,title,occurred_at,transcript,segments,state)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[result.id,row.id,row.operator_id??'dialogue-import',
   e.kind,e.title,e.occurredAt,transcript,JSON.stringify(fragments),transcript?'ready':'awaiting_audio']);
 await db.query(`UPDATE client_dialogue_imports SET company_id=$2,review_reason=NULL,
  retry_at=CASE WHEN $3 THEN clock_timestamp() ELSE NULL END,event=event-'text'-'segments' WHERE id=$1`,
 [row.id,result.id,!!transcript]);
}

async function getEnvelope(source:string,id:string){
 const {rows:[row]}=await okbPool().query<Import>(`SELECT ${importFields} FROM client_dialogue_imports WHERE source=$1 AND id=$2`,[source,id]);
 assert(row,404,'Импортируемый диалог не найден.');
 return row;
}

function resultStatus(row:Import,dialogue?:Awaited<ReturnType<typeof findStoredDialogue>>){
 const state=!row.company_id?'review':row.finished_at?'done':
  !dialogue?.transcript?'awaiting_audio':row.lease_id?'processing':row.retry_at||row.attempts===0?'queued':'failed';
 return {id:row.id,status:state,reviewReason:row.review_reason,
  error:row.error??(state==='awaiting_audio'?dialogue?.error??null:null)};
}

export async function dialogueImportStatus(source:string,id:string){
 const row=await getEnvelope(source,id);
 return resultStatus(row,row.company_id?await findStoredDialogue(row.company_id,id):undefined);
}

export async function receiveDialogue(source:DialogueSource,input:unknown){
 const parsed=eventSchema.parse(input);
 const id=await inOkb(async db=>{
  const {rows:[{phone}]}=await db.query<{phone:string|null}>('SELECT okb_dialogue_phone($1) phone',[parsed.phone]);
  assert(phone,400,'Укажите номер клиента с кодом страны.');
  const data={...parsed,phone};
  const fingerprint=createHash('sha256').update(JSON.stringify(data)).digest('hex');
  const operatorId=parsed.operatorRef&&source.operators&&Object.hasOwn(source.operators,parsed.operatorRef)?source.operators[parsed.operatorRef]:null;
  const fields=[source.id,parsed.externalId,fingerprint,phone,JSON.stringify(data),operatorId];
  const {rows:[created]}=await db.query<Import>(`INSERT INTO client_dialogue_imports(source,external_id,fingerprint,phone,event,operator_id)
   VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(source,external_id) DO NOTHING RETURNING ${importFields}`,fields);
  if(created){await placeDialogue(db,created);return created.id;}
  const {rows:[existing]}=await db.query<Pick<Import,'id'|'fingerprint'>>('SELECT id,fingerprint FROM client_dialogue_imports WHERE source=$1 AND external_id=$2',
   [source.id,parsed.externalId]);
  assert(existing?.fingerprint===fingerprint,409,'Этот идентификатор уже использован для другого диалога.');
  return existing.id;
 });
 return dialogueImportStatus(source.id,id);
}

export async function dialogueAudioTarget(source:string,id:string){
 const row=await getEnvelope(source,id);
 assert(row.company_id,409,'Сначала привяжите диалог к клиенту.');
 return {companyId:row.company_id,row:await findStoredDialogue(row.company_id,id)};
}

export async function importDialogueAudio(source:string,id:string,mime:string,bytes:Buffer){
 const {companyId,row}=await dialogueAudioTarget(source,id);
 const next=await transcribeStoredDialogue(row,companyId,'dialogue-audio:'+source,mime,bytes,Infinity);
 if(next.transcript)await okbPool().query(`UPDATE client_dialogue_imports SET retry_at=clock_timestamp()
  WHERE id=$1 AND finished_at IS NULL AND retry_at IS NULL AND attempts=0`,[id]);
 return dialogueImportStatus(source,id);
}

export async function listDialogueImportReview(actor:User){
 requireOkbAccess(actor);
 const {rows}=await okbPool().query<DialogueImportReview>(`SELECT i.id,source,event->>'title' title,event->>'kind' kind,phone,
  (event->>'occurredAt')::timestamptz occurred_at,i.company_id,review_reason,coalesce(i.error,d.error) error,
  coalesce(d.kind='call' AND d.transcript IS NULL,false) waiting_audio
  FROM client_dialogue_imports i LEFT JOIN client_dialogues d ON d.id=i.id AND d.company_id=i.company_id
  WHERE i.finished_at IS NULL AND (i.review_reason IS NOT NULL OR (i.retry_at IS NULL AND coalesce(i.error,d.error) IS NOT NULL))
  ORDER BY i.received_at DESC LIMIT 50`);
 return rows;
}

export async function resolveDialogueImport(actor:User,id:string,companyId?:string){
 requireOkbAccess(actor);
 if(companyId)await getCompany(actor,companyId);
 const source=await inOkb(async db=>{
  const {rows:[row]}=await db.query<Import>(`SELECT ${importFields} FROM client_dialogue_imports WHERE id=$1 FOR UPDATE`,[id]);
  assert(row,404,'Импортируемый диалог не найден.');
  if(!row.company_id)await placeDialogue(db,row,companyId);
  else {
   assert(!companyId||row.company_id===companyId,409,'Клиент уже выбран для этого диалога.');
   if(!row.finished_at&&!row.lease_id&&row.attempts>=maxAttempts){
    await db.query('UPDATE client_dialogue_imports SET retry_at=clock_timestamp(),attempts=0,error=NULL WHERE id=$1',[id]);
   }
  }
  return row.source;
 });
 return dialogueImportStatus(source,id);
}

export async function runDialogueImportOnce(){
 if(!okbConfigured()||!groqConfigured())return false;
 const lease=randomUUID();
 const {rows:[job]}=await okbPool().query<Import>(`WITH next AS (
  SELECT i.id FROM client_dialogue_imports i WHERE company_id IS NOT NULL AND finished_at IS NULL
   AND (retry_at<=clock_timestamp() OR (retry_at IS NULL AND attempts=0 AND EXISTS(
    SELECT 1 FROM client_dialogues d WHERE d.id=i.id AND d.company_id=i.company_id AND d.transcript IS NOT NULL)))
   AND (leased_until IS NULL OR leased_until<clock_timestamp())
  ORDER BY coalesce(retry_at,received_at),received_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
 ) UPDATE client_dialogue_imports AS i SET lease_id=$1,leased_until=clock_timestamp()+interval '3 minutes'
  WHERE i.id=(SELECT id FROM next) RETURNING ${importFields}`,[lease]);
 if(!job)return false;
 const companyId=job.company_id!;
 try{
  const dialogue=await findStoredDialogue(companyId,job.id);
  const analyzed=await analyzeStoredDialogue(dialogue,companyId,'dialogue-analysis:'+job.source,true,Infinity);
  if(!analyzed.analysis)throw new AppError(409,'Диалог ещё обрабатывается.');
  await saveDialogueActionProposals(companyId,job.id,job.operator_id,analyzed.analysis.actions??[]);
  await okbPool().query(`UPDATE client_dialogue_imports SET lease_id=NULL,leased_until=NULL,
   finished_at=clock_timestamp(),retry_at=NULL,error=NULL WHERE id=$1 AND lease_id=$2`,[job.id,lease]);
 }catch(error){
  const message=error instanceof AppError?error.message:'Не удалось обработать диалог. Повторите попытку.';
  const attempts=error instanceof AppError&&error.status===422?maxAttempts:job.attempts+1;
  const delay=30*2**job.attempts;
  await okbPool().query(`UPDATE client_dialogue_imports SET lease_id=NULL,leased_until=NULL,attempts=$3::integer,error=$4,
   retry_at=CASE WHEN $3::integer<$5::integer THEN clock_timestamp()+make_interval(secs=>$6) ELSE NULL END
   WHERE id=$1 AND lease_id=$2`,[job.id,lease,attempts,message,maxAttempts,delay]);
 }
 return true;
}

export function startDialogueImports(){
 if(!process.env.DIALOGUE_SOURCE_CONFIG_FILE||!okbConfigured())return async()=>{};
 let job:Promise<boolean>|undefined;
 const timer=setInterval(()=>{
  if(!job)job=runDialogueImportOnce().catch(()=>{console.warn('[dialogue-import] queue unavailable');return false;}).finally(()=>{job=undefined;});
 },5000);
 timer.unref();
 return async()=>{clearInterval(timer);await job;};
}

// Pull-based sources can deliver a page through the same receipt and matching logic as the push API.
export interface DialogueProvider{
 readPage(cursor:string|null):Promise<{events:unknown[];nextCursor:string|null}>;
 readRecording(externalId:string):Promise<{mime:string;bytes:Buffer}|null>;
}

export async function pullDialoguePage(source:DialogueSource,provider:DialogueProvider,cursor:string|null){
 const page=await provider.readPage(cursor);
 assert(page.events.length<=50,400,'Источник должен отдавать не более 50 диалогов на страницу.');
 for(const event of page.events){
  const accepted=await receiveDialogue(source,event);
  if(accepted.status==='awaiting_audio'){
   const recording=await provider.readRecording(eventSchema.parse(event).externalId);
   assert(recording,503,'Источник ещё не выдал запись звонка.');
   const uploaded=await importDialogueAudio(source.id,accepted.id,recording.mime,recording.bytes);
   assert(uploaded.status!=='awaiting_audio',503,'Распознавание записи ещё выполняется.');
  }
 }
 return page.nextCursor;
}
