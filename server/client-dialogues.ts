import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {AppError,assert,globalAccess} from './domain.js';
import {getCompany,okbPool} from './okb.js';
import {groqConfigured} from './groq.js';
import {browserAudioFormat,withSpeechSlot} from './transcription.js';
import {analyzeDialogue,textSegments,transcribeClientCall} from './client-dialogue-analysis.js';
import {clientAudioMaxBytes,type ClientDialogue,type DialogueCheck,type DialogueEntry} from '../shared/client-dialogues.js';
import type {User} from '../shared/types.js';

const pageSize=20;
const entry='id,kind,title,author_id,occurred_at,state,updated_at';
const detail=entry+',agenda,transcript,segments,analysis,error';
const metadata=z.strictObject({
 kind:z.enum(['call','message','email']),
 title:z.string().trim().min(1).max(200),
 occurredAt:z.iso.datetime().optional(),
 agenda:z.string().trim().max(2000).default(''),
 text:z.string().trim().min(1).max(10000).optional(),
});

export async function listClientDialogues(actor:User,companyId:string,before?:string){
 await getCompany(actor,companyId);
 const {rows}=await okbPool().query<DialogueEntry>(`SELECT ${entry} FROM client_dialogues WHERE company_id=$1
  AND ($2::uuid IS NULL OR (occurred_at,id)<(SELECT occurred_at,id FROM client_dialogues WHERE company_id=$1 AND id=$2))
  ORDER BY occurred_at DESC,id DESC LIMIT $3`,[companyId,before??null,pageSize+1]);
 return {items:rows.slice(0,pageSize),more:rows.length>pageSize,groq:groqConfigured()};
}

async function findDialogue(companyId:string,id:string){
 const {rows}=await okbPool().query<ClientDialogue>(`SELECT ${detail} FROM client_dialogues WHERE company_id=$1 AND id=$2`,[companyId,id]);
 const row=rows[0];
 assert(row,404,'Диалог не найден.');
 return row;
}

export async function getClientDialogue(actor:User,companyId:string,id:string){
 await getCompany(actor,companyId);
 return findDialogue(companyId,id);
}

export async function createClientDialogue(actor:User,companyId:string,id:string,input:unknown){
 await getCompany(actor,companyId);
 const value=metadata.parse(input);
 const text=value.text??null;
 assert(value.kind==='call'?!text:!!text,400,'Добавьте текст переписки или загрузите запись звонка.');
 if(value.kind==='call')assert(groqConfigured(),503,'Распознавание звонков пока недоступно.');
 const {rows}=await okbPool().query<ClientDialogue>(`INSERT INTO client_dialogues
  (company_id,id,author_id,kind,title,occurred_at,agenda,transcript,segments,state)
  VALUES($1,$2,$3,$4,$5,COALESCE($6,clock_timestamp()),$7,$8,$9,$10)
  ON CONFLICT(company_id,id) DO NOTHING RETURNING ${detail}`,
 [companyId,id,actor.id,value.kind,value.title,value.occurredAt??null,value.agenda,text,
  JSON.stringify(text?textSegments(text):[]),text?'ready':'awaiting_audio']);
 const row=rows[0]??await findDialogue(companyId,id);
 assert(row.author_id===actor.id,409,'Запись с таким номером уже существует.');
 return row;
}

export async function checkDialogueAudio(actor:User,companyId:string,id:string){
 const row=await getClientDialogue(actor,companyId,id);
 assert(row.kind==='call'&&(row.author_id===actor.id||globalAccess(actor)),403,'Загрузить запись может её автор или руководитель с полным доступом.');
 return row;
}

async function claim(companyId:string,id:string,operation:'transcribing'|'analyzing'){
 const attempt=randomUUID();
 const allowed=operation==='transcribing'?['awaiting_audio','transcription_failed']:['ready','analysis_failed'];
 const result=await okbPool().query(`UPDATE client_dialogues SET state=$3,attempt_id=$4,error=NULL,updated_at=clock_timestamp()
  WHERE company_id=$1 AND id=$2 AND (state=ANY($5) OR (state=$3 AND updated_at<clock_timestamp()-interval '90 seconds'))`,
 [companyId,id,operation,attempt,allowed]);
 return result.rowCount?attempt:null;
}

async function fail(companyId:string,id:string,attempt:string,stage:'transcription_failed'|'analysis_failed',error:unknown){
 const message=error instanceof AppError?error.message:'Сервис временно недоступен. Попробуйте ещё раз.';
 await okbPool().query(`UPDATE client_dialogues SET state=$4,attempt_id=NULL,error=$5,updated_at=clock_timestamp()
  WHERE company_id=$1 AND id=$2 AND attempt_id=$3`,[companyId,id,attempt,stage,message]);
}

export async function uploadDialogueAudio(actor:User,companyId:string,id:string,mime:string,bytes:Buffer){
 const row=await checkDialogueAudio(actor,companyId,id);
 return transcribeStoredDialogue(row,companyId,actor.id,mime,bytes);
}

export async function transcribeStoredDialogue(row:ClientDialogue,companyId:string,quotaKey:string,mime:string,bytes:Buffer,quota=12){
 const {id}=row;
 assert(row.kind==='call',400,'Запись можно приложить только к звонку.');
 if(row.transcript!==null)return row;
 assert(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=clientAudioMaxBytes,400,'Выберите запись звонка до 20 МБ.');
 const extension=browserAudioFormat(mime,bytes);
 assert(groqConfigured(),503,'Распознавание звонков пока недоступно.');
 const attempt=await claim(companyId,id,'transcribing');
 if(!attempt)return findDialogue(companyId,id);
 try{
  const {transcript,segments}=await withSpeechSlot(quotaKey,'client-call',quota,()=>transcribeClientCall(new Blob([new Uint8Array(bytes)]),extension));
  await okbPool().query(`UPDATE client_dialogues SET transcript=$4,segments=$5,state='ready',attempt_id=NULL,updated_at=clock_timestamp()
   WHERE company_id=$1 AND id=$2 AND attempt_id=$3`,[companyId,id,attempt,transcript,JSON.stringify(segments)]);
 }catch(error){await fail(companyId,id,attempt,'transcription_failed',error);throw error;}
 return findDialogue(companyId,id);
}

async function analysisContext(companyId:string,row:ClientDialogue):Promise<DialogueCheck[]>{
 const {rows}=await okbPool().query<Pick<ClientDialogue,'id'|'analysis'>>(`SELECT id,analysis FROM client_dialogues
  WHERE company_id=$1 AND (occurred_at,id)<(SELECT occurred_at,id FROM client_dialogues WHERE company_id=$1 AND id=$2)
  AND state='analyzed' ORDER BY occurred_at DESC,id DESC LIMIT 3`,[companyId,row.id]);
 const topics=row.agenda.split('\n').map(value=>value.trim()).filter(Boolean).slice(0,8);
 const planned=topics.map(text=>({text,sourceId:null,quote:''}));
 const prior=rows.flatMap(previous=>(previous.analysis?.openQuestions??[]).slice(0,4)
  .map(item=>({text:item.text,sourceId:previous.id,quote:item.quote})));
 const unique=new Map<string,DialogueCheck>();
 for(const item of [...planned,...prior]){
  const key=item.text.toLowerCase();
  if(!unique.has(key))unique.set(key,item);
 }
 return [...unique.values()].slice(0,12);
}

export async function evaluateClientDialogue(actor:User,companyId:string,id:string){
 const row=await getClientDialogue(actor,companyId,id);
 const imported=await okbPool().query('SELECT 1 FROM client_dialogue_imports WHERE id=$1 AND company_id=$2',[id,companyId]);
 return analyzeStoredDialogue(row,companyId,actor.id,!!imported.rowCount);
}

export async function analyzeStoredDialogue(row:ClientDialogue,companyId:string,quotaKey:string,extractActions:boolean,quota=20){
 const {id}=row;
 if(row.analysis)return row;
 const transcript=row.transcript;
 assert(transcript,409,'Сначала добавьте запись или текст разговора.');
 assert(groqConfigured(),503,'Разбор диалогов пока недоступен.');
 const attempt=await claim(companyId,id,'analyzing');
 if(!attempt)return findDialogue(companyId,id);
 try{
  const context=await analysisContext(companyId,row);
  const analysis=await withSpeechSlot(quotaKey,'client-dialogue-analysis',quota,()=>analyzeDialogue(transcript,row.segments,context,extractActions));
  await okbPool().query(`UPDATE client_dialogues SET analysis=$4,state='analyzed',attempt_id=NULL,updated_at=clock_timestamp()
   WHERE company_id=$1 AND id=$2 AND attempt_id=$3`,[companyId,id,attempt,JSON.stringify(analysis)]);
 }catch(error){await fail(companyId,id,attempt,'analysis_failed',error);throw error;}
 return findDialogue(companyId,id);
}

export {findDialogue as findStoredDialogue};
