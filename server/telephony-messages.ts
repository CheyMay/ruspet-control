import {createHash} from 'node:crypto';
import {z} from 'zod';
import {businessDay} from '../shared/queues.js';
import type {TelephonyQuery} from '../shared/telephony.js';
import {AppError,assert} from './domain.js';
import {readTelephony} from './telephony.js';

const time=z.iso.datetime({offset:true});
const kind=z.enum(['call','chat','sms']);
const event=z.object({
 id:z.string().min(1).max(200),type:kind,channel:z.string(),chat_id:z.string().nullish().default(''),
 message_id:z.string().nullish().default(''),started_at:time,direction:z.enum(['in','out','']),
 phone:z.string(),company:z.string(),value:z.number().int().nonnegative(),answered:z.boolean(),
 recording_url:z.string().nullish(),manager:z.string()
});
export type Event=z.infer<typeof event>;
export const query=z.strictObject({from:z.iso.date(),to:z.iso.date(),search:z.string().trim().max(250).optional(),type:kind.optional()});
const report=z.object({total_count:z.number().int().nonnegative(),data:z.array(event).max(100),
 sources:z.array(z.object({source:z.string(),failed:z.boolean()})).optional()});

export const digest=(...args:unknown[])=>createHash('sha256').update(JSON.stringify(args)).digest('hex');
export const normalized=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[«»"“”]/g,'').trim().replace(/\s+/g,' ');
export function numberOf(s:string){
 if(!/^\+?[\d ().-]+$/.test(s))return '';
 const n=s.replace(/\D/g,'');
 if(/^8\d{10}$/.test(n)&&!s.startsWith('+'))return '7'+n.slice(1);
 if(/^[3489]\d{9}$/.test(n)&&!s.startsWith('+'))return '7'+n;
 return /^[1-9]\d{7,14}$/.test(n)?n:'';
}
export async function source<T>(fn:()=>Promise<T>){
 try{return await fn();}
 catch(e){
  if(e instanceof AppError)throw e;
  const code=e instanceof Error&&/^HTTP \d{3}$/.test(e.message)?' ('+e.message+')':'';
  throw new AppError(502,'Не удалось получить данные телефонии'+code+'. Повторите поиск позже.');
 }
}
export const readReport=(params:Record<string,string>,read=readTelephony)=>
 source(async()=>report.parse(await read('telephony/report',params)));

const message=z.object({id:z.string().min(1),at:time,direction:z.enum(['in','out']),text:z.string().nullish()});
const chatPage=z.object({data:z.array(message).max(100),has_more:z.boolean()});
const managers=z.array(z.object({manager_id:z.coerce.string().regex(/^\d+$/),name:z.string()}));
const smsPage=z.array(z.object({id:z.number().int(),direction:z.union([z.literal(0),z.literal(1)]),message_text:z.string(),created_at:time})).max(100);
export type Line={key:string;at:string;incoming:boolean;text:string};
const reducePeriod='Не удалось получить переписку целиком. Выберите более короткий период.';
async function chatLines(row:Event,q:TelephonyQuery,read:typeof readTelephony){
 const seen=new Map<string,Line>();
 let before='';
 for(let i=0;i<8;i++){
  const paging:Record<string,string>=before?{before}:{anchor:row.message_id!};
  const page=chatPage.parse(await read(`telephony/chats/${row.chat_id}/messages`,{limit:'100',...paging}));
  assert(i||page.data.some(m=>m.id===row.message_id),409,'Переписка изменилась. Повторите поиск.');
  for(const m of page.data){
   const date=businessDay(m.at);
   if(date<q.from||date>q.to)continue;
   seen.set(m.id,{key:digest('chat-message',row.channel,row.chat_id,m.id),at:m.at,incoming:m.direction==='in',text:m.text?.trim()||''});
  }
  const first=page.data[0];
  if(!page.has_more||!first||businessDay(first.at)<q.from||seen.size>=row.value)break;
  assert(first.id!==before,409,reducePeriod);
  before=first.id;
 }
 assert(seen.size===row.value,409,reducePeriod);
 const lines=[...seen.values()].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).filter(m=>m.text);
 assert(lines.length,422,'В этом чате нет текстовых сообщений. Вложения пока не загружаются.');
 assert(lines.reduce((n,m)=>n+m.text.length,0)<=40000,422,reducePeriod);
 return lines;
}
async function smsLines(row:Event,read:typeof readTelephony):Promise<Line[]>{
 const people=managers.parse(await read('moizvonki/sms/managers')).filter(m=>normalized(m.name)===normalized(row.manager));
 assert(people.length===1&&row.manager.trim()&&numberOf(row.phone),409,'Не удалось однозначно определить сотрудника или телефон для SMS.');
 const id=people[0].manager_id,second=(date:string)=>Math.floor(Date.parse(date)/1000);
 const matches=[];
 for(let offset=0;offset<800;offset+=100){
  const page=smsPage.parse(await read(`moizvonki/sms/managers/${id}/messages`,{client_number:numberOf(row.phone),limit:'100',offset:String(offset)}));
  matches.push(...page.filter(m=>second(m.created_at)===second(row.started_at)&&m.direction===Number(row.direction==='out')));
  if(page.length<100||second(page[page.length-1].created_at)<second(row.started_at))break;
  assert(offset<700,409,'Не удалось проверить точное время SMS.');
 }
 assert(matches.length===1&&matches[0].message_text.trim(),409,'Не удалось однозначно найти SMS у оператора.');
 const m=matches[0];
 return [{key:digest('sms',id,m.id),incoming:!m.direction,at:m.created_at,text:m.message_text.trim()}];
}
export const messageLines=(row:Event,q:TelephonyQuery,read:typeof readTelephony)=>
 source(()=>row.type==='chat'?chatLines(row,q,read):smsLines(row,read));
