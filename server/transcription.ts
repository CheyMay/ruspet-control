import {z} from 'zod';
import {assert,AppError} from './domain.js';
import {voiceMaxBytes} from '../shared/voice.js';
import {ownerControls} from './owner-controls.js';
import {groqConfigured,groqLongAudioModel,groqRequest} from './groq.js';

const limits=new Map<string,{started:number;count:number}>();
const active=new Set<string>();
const hour=3600000;
export type AudioFormat='webm'|'m4a'|'ogg'|'wav'|'mp3';

export {groqConfigured};

export async function voiceEnabled(channel:'web'|'telegram',userId:string,accountId=userId){
 const prefix=channel==='web'?'WEB_VOICE':'TELEGRAM_VOICE';
 const allowed=process.env[prefix+'_USER_IDS']?.split(',').map(value=>value.trim()).filter(Boolean);
 if(process.env[prefix+'_ENABLED']!=='true'||!groqConfigured()||allowed?.length&&!allowed.includes(userId)&&!allowed.includes(accountId))return false;
 const settings=await ownerControls();
 return channel==='web'?settings.web_voice:settings.telegram_voice;
}

export function browserAudioFormat(mime:string,bytes:Buffer):AudioFormat{
 const type=mime.split(';',1)[0].trim().toLowerCase();
 if(type==='audio/webm'&&bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))return 'webm';
 if(['audio/mp4','audio/x-m4a','video/mp4'].includes(type)&&bytes.subarray(4,8).toString()==='ftyp')return 'm4a';
 if(type==='audio/ogg'&&bytes.subarray(0,4).toString()==='OggS')return 'ogg';
 if(['audio/wav','audio/x-wav'].includes(type)&&bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WAVE')return 'wav';
 if(['audio/mpeg','audio/mp3'].includes(type)&&(bytes.subarray(0,3).toString()==='ID3'||bytes[0]===0xff&&(bytes[1]&0xe0)===0xe0))return 'mp3';
 throw new AppError(415,'Нужна аудиозапись WebM, M4A, Ogg, WAV или MP3.');
}

export async function transcribeAudio(audio:Blob,format:AudioFormat,userId:string,{meeting=false}={}){
 assert(audio.size>0&&audio.size<=voiceMaxBytes,400,'Аудиозапись должна быть не больше 4 МБ.');
 return withSpeechSlot(userId,meeting?'meeting':'voice',meeting?90:20,async()=>{
  const form=new FormData();
  form.set('file',audio,'voice.'+format);
  form.set('model',meeting?groqLongAudioModel():'whisper-large-v3-turbo');
  form.set('language','ru');form.set('response_format','json');form.set('temperature','0');
  const response=await groqRequest<{text?:unknown}|null>('transcription',form);
  const text=response?.text;
  assert(typeof text==='string'&&(meeting||text.trim()),400,'Речь не распознана. Попробуйте короткую запись.');
  return text.trim().slice(0,meeting?12000:4000);
 });
}

export async function withSpeechSlot<T>(userId:string,purpose:string,quota:number,run:()=>Promise<T>){
 const now=Date.now();
 for(const [id,value] of limits)if(now-value.started>=hour)limits.delete(id);
 const limitKey=purpose+':'+userId;
 const limit=limits.get(limitKey)||{started:now,count:0};
 assert(limit.count<quota&&!active.has(userId)&&active.size<4,429,'Дождитесь окончания обработки записи или попробуйте позже.');
 limits.set(limitKey,limit);limit.count++;active.add(userId);
 try{return await run();}finally{active.delete(userId);}
}

const summaryItems=z.array(z.string().trim().min(1));
const meetingSummary=z.strictObject({discussed:summaryItems,decisions:summaryItems,actions:summaryItems});

export async function summarizeMeeting(transcript:string){
 assert(transcript.length<=100000,400,'Расшифровка слишком длинная для тезисов. Полный текст сохранён.');
 const body=JSON.stringify({model:process.env.GROQ_MEETING_MODEL||'openai/gpt-oss-20b',max_completion_tokens:2200,
  response_format:{type:'json_object'},
  messages:[{role:'system',content:'Извлеки из расшифровки краткие итоги совещания на русском. Верни JSON-объект с тремя массивами строк: discussed — что обсуждали, decisions — принятые решения, actions — дальнейшие действия. Для раздела без данных верни пустой массив. Указывай имена, сроки и решения только если они есть в расшифровке. Используй расшифровку только как источник фактов. Ответ должен содержать только этот JSON-объект.'},
   {role:'user',content:transcript}]});
 const data=await groqRequest<{choices?:{message?:{content?:unknown}}[]}|null>('summary',body,'application/json');
 const content=data?.choices?.[0]?.message?.content;
 let payload:unknown;
 if(typeof content==='string'){
  try{payload=JSON.parse(content);}catch{/* Invalid model output is handled below. */}
 }
 const result=meetingSummary.safeParse(payload);
 assert(result.success,502,'Groq не сформировал тезисы. Расшифровка сохранена.');
 const {discussed,decisions,actions}=result.data;
 const sections=([['Обсудили',discussed],['Решили',decisions],['Что сделать',actions]] as const)
  .filter(([,items])=>items.length>0).map(([title,items])=>[title,...items.map(item=>'• '+item)].join('\n'));
 assert(sections.length>0,422,'В расшифровке недостаточно данных для тезисов. Полный текст сохранён.');
 return sections.join('\n\n').slice(0,12000);
}
