import {createHmac} from 'node:crypto';
import {z} from 'zod';
import {clientAudioMaxBytes} from '../shared/client-dialogues.js';
import type {DialogueProvider} from './dialogue-ingestion.js';
import {ssoSettings} from './partner-sso.js';

export const endpoints=['moizvonki/employees','moizvonki/calls','moizvonki/sms/managers','telephony/chats','telephony/report','telephony/report/summary'] as const;
type Endpoint=typeof endpoints[number]|`telephony/chats/${string}/messages`|`moizvonki/sms/managers/${string}/messages`;
export async function readTelephony(path:Endpoint,query:Record<string,string>={}){
 if(!(endpoints as readonly string[]).includes(path)&&
    !/^telephony\/chats\/[a-zA-Z0-9_-]{1,160}\/messages$/.test(path)&&
    !/^moizvonki\/sms\/managers\/[0-9]{1,20}\/messages$/.test(path))throw Error('Неизвестный метод телефонии');
 const {auth}=await ssoSettings(),ts=String(Math.floor(Date.now()/1000));
 const url=new URL('/api/'+path,'https://api.ruspet-preforma.ru');
 url.search=new URLSearchParams(query).toString();
 const response=await fetch(url,{headers:{
  ApiKey:createHmac('sha256',auth.privateKey).update(auth.publicKey+':'+ts).digest('hex'),
  'X-Timestamp':ts,'x-device-id':auth.deviceId,Authorization:'Bearer '+auth.token
 },redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!response.ok){
  await response.body?.cancel();
  throw Error('HTTP '+response.status);
 }
 return await response.json() as unknown;
}

const calls=z.object({total_count:z.number().int().nonnegative(),data:z.array(z.object({
 id:z.number().int().positive(),user_id:z.number().int().positive(),client_number:z.string(),
 direction:z.union([z.literal(0),z.literal(1)]),answered:z.boolean(),start_time:z.number().int().positive(),
 recording:z.string().nullish()
})).max(50)});

// A recording URL is supplied by another service. Never forward our API credentials to it.
export function callProvider(day:string,recordingOrigin:string,read=readTelephony,download=fetch):DialogueProvider{
 z.iso.date().parse(day);
 const origin=new URL(recordingOrigin);
 if(origin.protocol!=='https:'||origin.origin!==recordingOrigin)throw Error('Нужен проверенный HTTPS-адрес хранилища');
 const recordings=new Map<string,URL>();
 return {
  async readPage(cursor){
   const offset=Number(cursor??0);
   if(!Number.isSafeInteger(offset)||offset<0)throw Error('Некорректное смещение');
   const page=calls.parse(await read('moizvonki/calls',{date_from:day,date_to:day,answered:'1',sort_dir:'asc',limit:'50',offset:String(offset)}));
   if(!page.data.length&&offset<page.total_count)throw Error('Получена неполная страница звонков');
   recordings.clear();
   const events=page.data.flatMap(c=>{
    if(!c.answered||!c.recording||!c.client_number.trim())return [];
    const url=new URL(c.recording);
    if(url.origin!==origin.origin||url.username||url.password)throw Error('Неизвестное хранилище записей');
    const externalId='mz-call-'+c.id;
    recordings.set(externalId,url);
    return [{externalId,kind:'call',phone:c.client_number,operatorRef:String(c.user_id),
     occurredAt:new Date(c.start_time*1000).toISOString(),title:c.direction?'Исходящий звонок':'Входящий звонок'}];
   });
   const next=offset+page.data.length;
   return {events,nextCursor:next<page.total_count?String(next):null};
  },
  async readRecording(id){
   const url=recordings.get(id);
   if(!url)return null;
   return downloadRecording(url,download);
  }
 };
}

export async function downloadRecording(url:URL,download=fetch){
 const res=await download(url,{redirect:'error',signal:AbortSignal.timeout(30000)});
 if(!res.ok||!res.body)throw Error('Запись недоступна');
 const reader=res.body.getReader(),chunks:Buffer[]=[];
 let size=0;
 for(;;){
  const part=await reader.read();
  if(part.done)break;
  size+=part.value.byteLength;
  if(size>clientAudioMaxBytes){await reader.cancel();throw Error('Запись слишком большая');}
  chunks.push(Buffer.from(part.value));
 }
 return {mime:res.headers.get('content-type')?.split(';')[0]??'',bytes:Buffer.concat(chunks)};
}
