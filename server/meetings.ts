import {pool,transaction,type Db} from './db.js';
import {assert} from './domain.js';
import {ownerControls} from './owner-controls.js';
import {browserAudioFormat,groqConfigured,summarizeMeeting,transcribeAudio} from './transcription.js';
import type {User} from '../shared/types.js';
import type {Meeting,MeetingListItem} from '../shared/meetings.js';

const fields=`m.id,m.title,m.created_at,m.finished_at,m.summary IS NOT NULL AS has_summary,
 (SELECT count(*)::int FROM owner_meeting_parts p WHERE p.meeting_id=m.id) AS part_count`;
const summaries=new Map<string,Promise<void>>();
const emptyRecordingPhrase=/^продолжение\s+следует[\s.!?…]*$/iu;

function assertOwner(actor:User){
 assert(actor.root_access,403,'Совещания пока доступны только владельцу.');
}

async function assertRecordingEnabled(){
 assert((await ownerControls()).meetings&&groqConfigured(),409,'Запись совещаний пока недоступна.');
}

export async function listMeetings(actor:User){
 assertOwner(actor);
 const {rows}=await pool.query<MeetingListItem>(`SELECT `+fields+` FROM owner_meetings m WHERE m.owner_id=$1
  ORDER BY m.created_at DESC,m.id DESC LIMIT 100`,[actor.id]);
 return {items:rows,enabled:(await ownerControls()).meetings&&groqConfigured()};
}

export async function meetingDetail(actor:User,id:string,db:Db=pool){
 assertOwner(actor);
 const {rows:[result]}=await db.query<Omit<Meeting,'transcript'>&{parts:string[]}>(`SELECT `+fields+`,m.summary,
  ARRAY(SELECT p.transcript FROM owner_meeting_parts p WHERE p.meeting_id=m.id ORDER BY p.part) AS parts
  FROM owner_meetings m WHERE m.id=$1 AND m.owner_id=$2`,[id,actor.id]);
 assert(result,404,'Совещание не найдено.');
 const {parts,...meeting}=result;
 const transcript=parts.map(part=>part.trim()).filter(part=>part&&!emptyRecordingPhrase.test(part)).join('\n\n');
 const summary=transcript?meeting.summary:null;
 return {...meeting,transcript,summary,has_summary:summary!==null};
}

export async function createMeeting(actor:User,id:string,title:string){
 assertOwner(actor);
 await assertRecordingEnabled();
 await pool.query('INSERT INTO owner_meetings(id,owner_id,title) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING',[id,actor.id,title]);
 return meetingDetail(actor,id);
}

export async function addMeetingPart(actor:User,id:string,part:number,bytes:Buffer,mime:string){
 assertOwner(actor);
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
 assertOwner(actor);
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
 assert(current.finished_at,409,'Сначала завершите запись.');
 assert(current.transcript,422,'В записи не удалось распознать речь.');
 if(current.summary)return current;
 let work=summaries.get(id);
 if(!work){
  work=summarizeMeeting(current.transcript).then(async summary=>{
   await pool.query('UPDATE owner_meetings SET summary=$3 WHERE id=$1 AND owner_id=$2 AND summary IS NULL',[id,actor.id,summary]);
  }).finally(()=>summaries.delete(id));
  summaries.set(id,work);
 }
 await work;
 return meetingDetail(actor,id);
}

export async function removeMeeting(actor:User,id:string){
 assertOwner(actor);
 const result=await pool.query('DELETE FROM owner_meetings WHERE id=$1 AND owner_id=$2',[id,actor.id]);
 assert(result.rowCount,404,'Совещание не найдено.');
 return {ok:true};
}
