import {pool,transaction,type Db} from './db.js';
import {assert,canSee} from './domain.js';
import {ownerControls} from './owner-controls.js';
import {browserAudioFormat,groqConfigured,summarizeMeeting,transcribeAudio} from './transcription.js';
import type {Task,User} from '../shared/types.js';
import type {Meeting,MeetingListItem} from '../shared/meetings.js';

const fields=`m.id,m.title,m.created_at,m.finished_at,m.summary IS NOT NULL AS has_summary,
 (SELECT count(*)::int FROM owner_meeting_parts p WHERE p.meeting_id=m.id) AS part_count`;
const summaries=new Map<string,Promise<void>>();
const emptyRecordingPhrase=/^продолжение\s+следует[\s.!?…]*$/iu;

async function assertRecordingEnabled(){
 assert((await ownerControls()).meetings&&groqConfigured(),409,'Запись совещаний пока недоступна.');
}

const readableMeeting=`(m.owner_id=$1 OR m.finished_at IS NOT NULL AND EXISTS(
 SELECT 1 FROM owner_meeting_participants mp WHERE mp.meeting_id=m.id AND mp.user_id=$1))`;
async function assertMeetingTask(actor:User,taskId:string,db:Db){
 const {rows:[task]}=await db.query<Task>('SELECT * FROM ruspet_work_tasks WHERE id=$1',[taskId]);
 assert(task&&canSee(actor,task),404,'Задача недоступна.');
}

export async function meetingDirectory(){
 return (await pool.query<Pick<User,'id'|'name'|'position'|'branch_id'>>(`SELECT u.id,u.name,u.position,u.branch_id FROM users u
  JOIN ruspet_active_staff s ON s.id=u.id WHERE EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id AND a.enabled)
  ORDER BY u.name,u.id`)).rows;
}

async function replaceMeetingParticipants(db:Db,id:string,owner:string,participants:string[]){
 const ids=[...new Set(participants)].filter(userId=>userId!==owner);
 const active=(await db.query(`SELECT u.id FROM ruspet_active_staff u WHERE u.id=ANY($1)
  AND (EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id AND a.enabled) OR
   EXISTS(SELECT 1 FROM owner_meeting_participants mp WHERE mp.meeting_id=$2 AND mp.user_id=u.id))`,[ids,id])).rows;
 assert(active.length===ids.length,400,'Выберите сотрудников с действующим доступом.');
 await db.query('DELETE FROM owner_meeting_participants WHERE meeting_id=$1 AND NOT(user_id=ANY($2))',[id,ids]);
 await db.query('INSERT INTO owner_meeting_participants(meeting_id,user_id) SELECT $1,id FROM unnest($2::text[]) id ON CONFLICT DO NOTHING',[id,ids]);
}

export async function shareMeeting(actor:User,id:string,participants:string[]){
 return transaction(async db=>{
  const locked=await db.query('SELECT id FROM owner_meetings WHERE id=$1 AND owner_id=$2 FOR UPDATE',[id,actor.id]);
  assert(locked.rowCount,404,'Совещание не найдено.');
  await replaceMeetingParticipants(db,id,actor.id,participants);
  return meetingDetail(actor,id,db);
 });
}

type MeetingFilters={q?:string;person?:string|string[];title?:string;participant?:string;day?:string;summary?:'summary'|'no-summary'|'all';page?:number};
const words=(s='')=>s.normalize('NFKC').toLowerCase().replace(/ё/g,'е').split(/\s+/).filter(Boolean);
const normalizedSql=(column:'m.title'|'u.name')=>`translate(lower(${column}),'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯё','абвгдеежзийклмнопрстуфхцчшщъыьэюяе')`;
export async function listMeetings(actor:User,taskId?:string,filters:MeetingFilters={}){
 if(taskId)await assertMeetingTask(actor,taskId,pool);
 const {rows}=await pool.query<MeetingListItem>(`SELECT `+fields+`
  FROM owner_meetings m WHERE ${readableMeeting}
  AND ($2::text IS NULL OR m.task_id=$2)
  AND ($3::date IS NULL OR (m.created_at AT TIME ZONE 'Europe/Moscow')::date=$3)
  AND ($4::boolean IS NULL OR (m.summary IS NOT NULL)=$4)
  AND NOT EXISTS (SELECT 1 FROM unnest($5::text[]) word WHERE strpos(${normalizedSql('m.title')},word)=0)
  AND (cardinality($6::text[])=0 OR EXISTS (SELECT 1 FROM users u WHERE
   (u.id=m.owner_id OR u.id IN (SELECT mp.user_id FROM owner_meeting_participants mp WHERE mp.meeting_id=m.id))
   AND NOT EXISTS (SELECT 1 FROM unnest($6::text[]) word WHERE strpos(${normalizedSql('u.name')},word)=0)))
  AND (cardinality($8::text[])=0 OR m.owner_id=ANY($8) OR EXISTS (
   SELECT 1 FROM owner_meeting_participants mp WHERE mp.meeting_id=m.id AND mp.user_id=ANY($8)))
  AND (NOT EXISTS (SELECT 1 FROM unnest($9::text[]) word WHERE strpos(${normalizedSql('m.title')},word)=0)
   OR EXISTS (SELECT 1 FROM users u WHERE (u.id=m.owner_id OR u.id IN (
     SELECT mp.user_id FROM owner_meeting_participants mp WHERE mp.meeting_id=m.id))
    AND NOT EXISTS (SELECT 1 FROM unnest($9::text[]) word WHERE strpos(${normalizedSql('u.name')},word)=0)))
  ORDER BY m.created_at DESC,m.id DESC LIMIT 101 OFFSET $7`,[actor.id,taskId??null,filters.day??null,
   !filters.summary||filters.summary==='all'?null:filters.summary==='summary',words(filters.title),words(filters.participant),(filters.page??0)*100,
   typeof filters.person==='string'?[filters.person]:filters.person??[],words(filters.q)]);
 return {items:rows.slice(0,100),...(rows.length>100?{hasMore:true}:{}),enabled:(await ownerControls()).meetings&&groqConfigured()};
}

export async function meetingDetail(actor:User,id:string,db:Db=pool){
 const {rows:[result]}=await db.query<Omit<Meeting,'transcript'>&{parts:string[]}>(`SELECT `+fields+`,m.summary,m.owner_id=$1 AS "canManage",
  ARRAY(SELECT mp.user_id FROM owner_meeting_participants mp WHERE mp.meeting_id=m.id ORDER BY mp.user_id) AS participants,
  ARRAY(SELECT p.transcript FROM owner_meeting_parts p WHERE p.meeting_id=m.id ORDER BY p.part) AS parts
  FROM owner_meetings m WHERE m.id=$2 AND ${readableMeeting}`,[actor.id,id]);
 assert(result,404,'Совещание не найдено.');
 const {parts,...meeting}=result;
 const transcript=parts.map(part=>part.trim()).filter(part=>part&&!emptyRecordingPhrase.test(part)).join('\n\n');
 const summary=transcript?meeting.summary:null;
 return {...meeting,transcript,summary,has_summary:summary!==null};
}

export async function createMeeting(actor:User,id:string,title:string,participants:string[]=[],taskId?:string){
 await assertRecordingEnabled();
 return transaction(async db=>{
  if(taskId)await assertMeetingTask(actor,taskId,db);
  const created=await db.query('INSERT INTO owner_meetings(id,owner_id,title,task_id) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING',[id,actor.id,title,taskId??null]);
  if(created.rowCount)await replaceMeetingParticipants(db,id,actor.id,participants);
  const meeting=await meetingDetail(actor,id,db);
  assert(meeting.canManage,404,'Совещание не найдено.');
  return meeting;
 });
}

export async function addMeetingPart(actor:User,id:string,part:number,bytes:Buffer,mime:string){
 const {rows:[state]}=await pool.query<{finished_at:string|null;part_count:number}>(`SELECT m.finished_at,
  (SELECT count(*)::int FROM owner_meeting_parts WHERE meeting_id=m.id) AS part_count
  FROM owner_meetings m WHERE m.id=$1 AND m.owner_id=$2`,[id,actor.id]);
 assert(state,404,'Совещание не найдено.');
 if(part<state.part_count)return {received:state.part_count};
 assert(!state.finished_at&&part===state.part_count,409,'Сначала отправьте предыдущую часть записи.');
 const format=browserAudioFormat(mime,bytes);
 const transcript=await transcribeAudio(new Blob([new Uint8Array(bytes)]),format,actor.id,{meeting:true});
 return transaction(async db=>{
  const locked=(await db.query('SELECT finished_at FROM owner_meetings WHERE id=$1 AND owner_id=$2 FOR UPDATE',[id,actor.id])).rows[0];
  assert(locked&&!locked.finished_at,409,'Совещание уже закрыто.');
  await db.query('INSERT INTO owner_meeting_parts(meeting_id,part,transcript) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[id,part,transcript]);
  return {received:part+1};
 });
}

export async function finishMeeting(actor:User,id:string,parts:number){
 return transaction(async db=>{
  const {rows:[row]}=await db.query('SELECT id FROM owner_meetings WHERE id=$1 AND owner_id=$2 FOR UPDATE',[id,actor.id]);
  assert(row,404,'Совещание не найдено.');
  const current=await meetingDetail(actor,id,db);
  if(current.finished_at)return current;
  assert(current.part_count===parts&&parts>0,409,'Дождитесь отправки всех частей записи.');
  await db.query('UPDATE owner_meetings SET finished_at=now() WHERE id=$1',[id]);
  return meetingDetail(actor,id,db);
 });
}

export async function makeMeetingSummary(actor:User,id:string){
 const current=await meetingDetail(actor,id);
 assert(current.canManage,404,'Совещание не найдено.');
 assert(current.finished_at,409,'Сначала завершите запись.');
 assert(current.transcript,422,'В записи не удалось распознать речь.');
 if(current.summary)return current;
 const key=actor.id+':'+id;
 let work=summaries.get(key);
 if(!work){
  work=summarizeMeeting(current.transcript).then(async summary=>{
   await pool.query('UPDATE owner_meetings SET summary=$3 WHERE id=$1 AND owner_id=$2 AND summary IS NULL',[id,actor.id,summary]);
  }).finally(()=>summaries.delete(key));
  summaries.set(key,work);
 }
 await work;
 return meetingDetail(actor,id);
}

export async function removeMeeting(actor:User,id:string){
 const result=await pool.query('DELETE FROM owner_meetings WHERE id=$1 AND owner_id=$2',[id,actor.id]);
 assert(result.rowCount,404,'Совещание не найдено.');
 return {ok:true};
}
