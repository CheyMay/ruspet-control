import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import type {User} from '../shared/types.js';
import type {TelephonyPage,TelephonyQuery,TelephonyResult,TelephonyRow} from '../shared/telephony.js';
import {businessDay} from '../shared/queues.js';
import {getCompany,okbPool} from './okb.js';
import {AppError,assert} from './domain.js';
import {downloadRecording,readTelephony} from './telephony.js';
import {digest,messageLines,normalized,numberOf,query,readReport,source,type Event,type Line} from './telephony-messages.js';
import {findStoredDialogue,transcribeStoredDialogue} from './client-dialogues.js';
import {browserAudioFormat} from './transcription.js';
import {groqConfigured} from './groq.js';

const preview=query.extend({offset:z.number().int().min(0).max(100000).default(0)});
const save=query.extend({id:z.string().min(1).max(200),proof:z.string().length(64),confirmed:z.boolean()});
const changed='Данные изменились. Повторите поиск и проверьте запись.';
const conflict='Запись уже связана с другим клиентом.';
const pageSize=50;
type Candidate={event:Event;key:string;row:TelephonyRow};
type Receipt={external_key:string;company_id:string;dialogue_id:string;state:string};
function recording(row:Event){
 if(!row.recording_url)return;
 try{
  const url=new URL(row.recording_url);
  if(url.origin==='https://ruspet.moizvonki.ru'&&!url.username&&!url.password)return url;
 }catch{/* an invalid recording is never requested */}
}
async function matchRows(company:{id:string;name:string;version:number},q:TelephonyQuery,events:Event[]){
 const names=new Map<string,Set<string>>(),numbers=new Map<string,Set<string>>();
 function add(map:Map<string,Set<string>>,k:string,id:string){
  if(k)map.set(k,(map.get(k)??new Set()).add(id));
 }
 // The report's content filter also searches arbitrary message text. Require a second, exact match.
 const contacts=await okbPool().query(`SELECT id,name,okb_dialogue_phone(contact) phone FROM companies WHERE bitrix_deleted_at IS NULL
  UNION ALL SELECT p.company_id,'',okb_dialogue_phone(p.phone) FROM company_people p JOIN companies c ON c.id=p.company_id
  WHERE p.archived_at IS NULL AND c.bitrix_deleted_at IS NULL`);
 for(const c of contacts.rows){add(names,normalized(c.name),c.id);add(numbers,c.phone,c.id);}
 const term=q.search||company.name,phone=q.search&&numberOf(q.search);
 const candidates:Candidate[]=[];
 for(const e of events){
  const name=normalized(e.company),num=numberOf(e.phone),date=businessDay(e.started_at);
  if(date<q.from||date>q.to||(q.type&&e.type!==q.type))continue;
  if(phone?num!==phone:(!name||name!==normalized(term)))continue;
  const byName=names.get(name),byPhone=numbers.get(num);
  if([byPhone,byName].some(ids=>ids&&(ids.size>1||!ids.has(company.id))))continue;
  const match=byPhone?'phone':byName?'name':'manual';
  const recorded=!!recording(e);
  let unavailable:string|undefined;
  if(e.type==='call'&&!recorded)unavailable=e.recording_url?'Хранилище записи не подтверждено':e.answered?'Нет записи разговора':'Без ответа';
  if(e.type==='chat'&&(!e.message_id||!e.chat_id||!(/^[\w-]{1,160}$/).test(e.chat_id)))unavailable='Нет идентификатора переписки';
  if(e.type==='sms'&&(!num||!e.direction))unavailable='Не определён номер или тип SMS';
  const key=e.type==='chat'?digest('snapshot',e.channel,e.chat_id,q.from,q.to,e.message_id,e.value):
   digest('report',e.type,e.channel,e.message_id||e.id);
  const proof=digest(company.id,company.version,term,q.from,q.to,match,key,e.id,e.started_at,e.company,e.phone,e.manager,e.direction,e.value,recorded);
  candidates.push({event:e,key,row:{id:e.id,kind:e.type,channel:e.channel,company:e.company,phone:e.phone,manager:e.manager,
   at:e.started_at,incoming:e.direction==='in',count:e.value,answered:e.answered,recorded,match,proof,unavailable}});
 }
 return candidates;
}
async function lookup(companyId:string,q:TelephonyQuery,read:typeof readTelephony,actor:User,offset:number,id?:string){
 const diff=Date.parse(q.to)-Date.parse(q.from);
 assert(diff>=0&&diff<=30*86400000,400,'Выберите от 1 до 31 дня.');
 const company=await getCompany(actor,companyId);
 const params:Record<string,string>={date_from:q.from,date_to:q.to,limit:String(pageSize),offset:String(offset)};
 if(id)params.row_id=id;
 else params.content=(q.search&&numberOf(q.search))||q.search||company.name;
 if(q.type)params.type=q.type;
 const report=await readReport(params,read);
 const items=await matchRows(company,q,report.data);
 return {company,report,items};
}
function requireOwner(actor:User){
 assert(actor.root_access,403,'Загружать звонки и сообщения может только владелец.');
}
export async function previewTelephony(actor:User,companyId:string,input:unknown,read=readTelephony):Promise<TelephonyPage>{
 requireOwner(actor);
 const q=preview.parse(input);
 const {company,report,items}=await lookup(companyId,q,read,actor,q.offset);
 const existing=await okbPool().query<Receipt>(`SELECT i.*,d.state FROM client_telephony_items i
  JOIN client_dialogues d ON (d.company_id,d.id)=(i.company_id,i.dialogue_id) WHERE external_key=ANY($1::text[])`,[items.map(i=>i.key)]);
 const saved=new Map(existing.rows.map(r=>[r.external_key,r]));
 const rows:TelephonyRow[]=[];
 for(const {row,key} of items){
  const receipt=saved.get(key);
  if(receipt&&receipt.company_id!==companyId)continue;
  if(receipt&&!['awaiting_audio','transcription_failed','transcribing'].includes(receipt.state))row.saved=receipt.dialogue_id;
  rows.push(row);
 }
 const end=q.offset+report.data.length;
 const warnings=(report.sources||[]).filter(s=>s.failed).map(s=>'Источник '+s.source+' не обновился. Данные могут быть неполными.');
 if(!report.data.length&&end<report.total_count)warnings.push('Сервис вернул неполную страницу. Повторите поиск.');
 return {company:company.name,rows,excluded:report.data.length-rows.length,speech:groqConfigured(),warnings,
  next:end<report.total_count&&report.data.length?end:null};
}

async function storeDialogue(actor:User,companyId:string,item:Candidate,lines:Line[]):Promise<TelephonyResult>{
 const {event:e,key}=item,call=e.type==='call',db=await okbPool().connect();
 const lock=e.type==='chat'?digest(e.channel,e.chat_id):key;
 try{
  await db.query('BEGIN');
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[lock]);
  const keys=[key,...lines.map(m=>m.key)];
  const receipts=await db.query<Receipt>('SELECT * FROM client_telephony_items WHERE external_key=ANY($1::text[]) ORDER BY imported_at DESC',[keys]);
  assert(receipts.rows.every(r=>r.company_id===companyId),409,conflict);
  const known=new Map(receipts.rows.map(r=>[r.external_key,r.dialogue_id]));
  const fresh=lines.filter(m=>!known.has(m.key));
  let id=known.get(key)??receipts.rows[0]?.dialogue_id,count=0;
  if(!id||fresh.length){
   id=randomUUID();
   count=call?1:fresh.length;
   const title=[call?(e.direction==='in'?'Входящий звонок':'Исходящий звонок'):e.channel.toUpperCase()||'Переписка',e.manager,e.phone].filter(Boolean).join(' · ');
   const segments=fresh.map(m=>({at:null,speaker:m.incoming?'client':'operator',
    text:new Date(m.at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'})+
     (m.incoming?' Клиент — ':' Сотрудник — ')+m.text}));
   await db.query(`INSERT INTO client_dialogues(company_id,id,author_id,kind,title,occurred_at,transcript,segments,state)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[companyId,id,actor.id,call?'call':'message',title.slice(0,200),
     fresh.at(-1)?.at??e.started_at,call?null:segments.map(s=>s.text).join('\n'),JSON.stringify(segments),call?'awaiting_audio':'ready']);
  }
  const unseen=keys.filter(k=>!known.has(k));
  if(unseen.length)await db.query(`INSERT INTO client_telephony_items(external_key,company_id,dialogue_id)
   SELECT k,$2,$3 FROM unnest($1::text[]) AS k`,[unseen,companyId,id]);
  await db.query('COMMIT');
  return {id,count};
 }catch(err){
  await db.query('ROLLBACK');
  if((err as {code?:string}).code==='23505')throw new AppError(409,changed);
  throw err;
 }finally{db.release();}
}

export async function importTelephony(actor:User,companyId:string,input:unknown,read=readTelephony,download=fetch):Promise<TelephonyResult>{
 requireOwner(actor);
 const q=save.parse(input);
 const {items}=await lookup(companyId,q,read,actor,0,q.id);
 const item=items.find(i=>i.event.id===q.id&&i.row.proof===q.proof);
 assert(item,409,changed);
 assert(item.row.match==='phone'||q.confirmed,409,'Подтвердите, что запись относится к этому клиенту.');
 assert(!item.row.unavailable,422,item.row.unavailable||'Запись недоступна.');
 const existing=(await okbPool().query<Receipt>('SELECT * FROM client_telephony_items WHERE external_key=$1',[item.key])).rows[0];
 if(existing){
  assert(existing.company_id===companyId,409,conflict);
  const saved=await findStoredDialogue(companyId,existing.dialogue_id);
  if(saved.transcript!==null)return {id:existing.dialogue_id,count:0};
 }
 if(item.event.type!=='call'){
  const lines=await messageLines(item.event,q,read);
  const result=await storeDialogue(actor,companyId,item,lines);
  if(item.event.type==='chat'&&lines.length<item.event.value)result.warning='Сообщения без текста пропущены.';
  return result;
 }
 assert(groqConfigured(),503,'Распознавание звонков пока недоступно.');
 const {mime,bytes}=await source(()=>downloadRecording(recording(item.event)!,download));
 assert(bytes.length,422,'Получена пустая запись звонка.');
 browserAudioFormat(mime,bytes);
 const result=await storeDialogue(actor,companyId,item,[]);
 const row=await findStoredDialogue(companyId,result.id);
 try{
  const ready=await transcribeStoredDialogue(row,companyId,actor.id,mime,bytes);
  assert(ready.transcript!==null,409,'Запись уже обрабатывается. Обновите список через минуту.');
 }catch(e){
  if(e instanceof AppError&&[409,429].includes(e.status))throw e;
  throw new AppError(502,'Звонок добавлен без расшифровки. Повторите загрузку для распознавания. Дубля не будет.');
 }
 return result;
}
