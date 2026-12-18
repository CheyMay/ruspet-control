import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {Agent,ProxyAgent,buildConnector,type Dispatcher} from 'undici';
import {AppError} from './domain.js';

const hostname='api.groq.com';
const backupFile='.secrets/groq-fallback.key';
const minute=60_000,day=24*60*minute;
const keyState=new Map<string,{until:number;blocked:boolean}>();
const routeState=new Map<string,number>();
type Operation='transcription'|'summary';
type Slot='primary'|'fallback';
type Key={slot:Slot;value:string;id:string};
type Route={slot:Slot;kind:'tunnel'|'proxy'|'direct';address:string};
type Failure={status:number|null;connection?:'timeout'|'transport'|'invalid_response';retryAfter?:string|null};

const servicePaths:Record<Operation,string>={
 transcription:'/openai/v1/audio/transcriptions',
 summary:'/openai/v1/chat/completions',
};
const routeId=(route:Route)=>route.kind+':'+createHash('sha256').update(route.address).digest('hex');

const keyFile=(slot:Slot)=>slot==='primary'?process.env.GROQ_API_KEY_FILE:
 process.env.GROQ_FALLBACK_API_KEY_FILE||(existsSync(backupFile)?backupFile:undefined);
const inlineKey=(slot:Slot)=>slot==='primary'?process.env.GROQ_API_KEY:process.env.GROQ_FALLBACK_API_KEY;
export const groqConfigured=()=>!!(inlineKey('primary')||keyFile('primary')||inlineKey('fallback')||keyFile('fallback'));

export function groqLongAudioModel(){
 return process.env.GROQ_LONG_AUDIO_MODEL?.trim()==='whisper-large-v3-turbo'?'whisper-large-v3-turbo':'whisper-large-v3';
}

async function readKey(slot:Slot,operation:Operation):Promise<Key|null>{
 const inline=inlineKey(slot),file=keyFile(slot);
 if(!inline&&!file)return null;
 try{
  const value=(inline||await readFile(file!,'utf8')).trim();
  if(/^[A-Za-z0-9_-]+$/.test(value)){
   return {slot,value,id:operation+':'+createHash('sha256').update(value).digest('hex')};
  }
 }catch{/* The filename and error details can contain credentials. */}
 console.warn('[groq] key_unavailable',JSON.stringify({operation,key:slot}));
 return null;
}

function configuredRoute(slot:Slot,port?:string,proxy?:string):Route{
 if(port)return {slot,kind:'tunnel',address:port};
 if(proxy)return {slot,kind:'proxy',address:proxy};
 return {slot,kind:'direct',address:''};
}
function routesFor(now:number){
 const main=configuredRoute('primary',process.env.GROQ_TUNNEL_PORT,process.env.GROQ_HTTPS_PROXY);
 const port=process.env.GROQ_FALLBACK_TUNNEL_PORT,proxy=process.env.GROQ_FALLBACK_HTTPS_PROXY;
 const routes=[main];
 if(port||proxy||process.env.GROQ_FALLBACK_DIRECT==='true'){
  const alternate=configuredRoute('fallback',port,proxy);
  if(alternate.kind!==main.kind||alternate.address!==main.address)routes.push(alternate);
 }
 return routes.sort((a,b)=>Number((routeState.get(routeId(a))??0)>now)-Number((routeState.get(routeId(b))??0)>now));
}

function dispatcher(route:Route):Dispatcher|undefined{
 if(route.kind==='direct')return undefined;
 if(route.kind==='proxy')return new ProxyAgent({uri:route.address,connectTimeout:7000});
 if(!/^\d{1,5}$/.test(route.address)||Number(route.address)<1||Number(route.address)>65535){
  throw new Error('Invalid Groq tunnel configuration');
 }
 const connect=buildConnector({timeout:7000});
 return new Agent({connect:(options,callback)=>{
  if(options.hostname!==hostname||options.protocol!=='https:'){callback(new Error('Unexpected Groq host'),null);return;}
  connect({...options,hostname:'127.0.0.1',port:route.address,servername:hostname},callback);
 }});
}

async function attempt<T>(operation:Operation,key:Key,route:Route,body:BodyInit,timeout:number,contentType?:string){
 let transport:Dispatcher|undefined, response:Response|undefined;
 try{
  transport=dispatcher(route);
  const headers:Record<string,string>={Authorization:'Bearer '+key.value};
  if(contentType)headers['Content-Type']=contentType;
  const options:RequestInit&{dispatcher?:Dispatcher}={
   method:'POST',headers,body,signal:AbortSignal.timeout(timeout),redirect:'error',
   ...(transport?{dispatcher:transport}:{})
  };
  response=await fetch('https://'+hostname+servicePaths[operation],options);
  if(!response.ok){
   await response.body?.cancel().catch(()=>{});
   return {failure:{status:response.status,retryAfter:response.headers.get('retry-after')} as Failure};
  }
  return {data:await response.json() as T,headers:response.headers};
 }catch(error){
  const timeout=error instanceof Error&&['TimeoutError','AbortError'].includes(error.name);
  return {failure:{status:null,connection:timeout?'timeout':response?'invalid_response':'transport'} as Failure};
 }finally{await transport?.destroy().catch(()=>{});}
}

function waitForRetry(value:string|null|undefined,now:number){
 const seconds=value?.trim()&&/^\d+(?:\.\d+)?$/.test(value.trim())?Number(value):NaN;
 const delay=Number.isFinite(seconds)?seconds*1000:value?Date.parse(value)-now:NaN;
 return Math.min(day,Math.max(1000,Number.isFinite(delay)?delay:minute));
}
function nearLimit(headers:Headers){
 const requests=headers.get('x-ratelimit-remaining-requests');
 return requests!==null&&/^\d+$/.test(requests)&&Number(requests)<=1||headers.get('x-ratelimit-remaining-tokens')==='0';
}

function requestError(operation:Operation,status?:number|null){
 const summary=operation==='summary';
 if(status===429)return new AppError(429,summary?'Groq достиг лимита для тезисов. Расшифровка сохранена.':
  'Лимит распознавания исчерпан. Попробуйте позже или напишите текст.');
 if(status===401||status===403)return new AppError(503,'Groq отклонил доступ. Проверьте ключ и маршрут подключения.'+(summary?' Расшифровка сохранена.':''));
 return new AppError(502,summary?'Groq не ответил или вернул ошибку. Расшифровка сохранена.':
  'Сервис распознавания не ответил или отклонил запись. Попробуйте позже или напишите текст.');
}

export async function groqRequest<T>(operation:Operation,body:BodyInit,contentType?:string):Promise<T>{
 const start=Date.now();
 for(const [id,state] of keyState)if(state.until<=start)keyState.delete(id);
 for(const [id,until] of routeState)if(until<=start)routeState.delete(id);
 const configured=await Promise.all([readKey('primary',operation),readKey('fallback',operation)]);
 const keys=configured.filter((key,index):key is Key=>!!key&&(index===0||key.id!==configured[0]?.id));
 if(!keys.length)throw new AppError(503,'Groq пока недоступен. Проверьте настройку подключения.'+
  (operation==='summary'?' Расшифровка сохранена.':''));
 const ready=keys.filter(key=>!keyState.get(key.id)?.blocked)
  .sort((a,b)=>Number(keyState.has(a.id))-Number(keyState.has(b.id)));
 if(!ready.length)throw requestError(operation,429);
 const routes=routesFor(start);
 const normalTimeout=operation==='summary'?35_000:25_000;
 const deadline=Date.now()+(ready.length>1||routes.length>1?40_000:normalTimeout);
 let keyIndex=0,routeIndex=0,lastStatus:number|null=null;

 // Each retry advances one choice. Two keys and two routes allow at most three attempts.
 while(keyIndex<ready.length&&routeIndex<routes.length){
  const key=ready[keyIndex],route=routes[routeIndex];
  const state=keyState.get(key.id);
  if(state?.blocked&&state.until>Date.now()){lastStatus=429;keyIndex++;continue;}
  const nextRoute=routeIndex+1<routes.length;
  const timeout=Math.min(normalTimeout,deadline-Date.now(),nextRoute?20_000:Infinity);
  if(timeout<=0)break;
  const result=await attempt<T>(operation,key,route,body,timeout,contentType);
  if(!result.failure){
   routeState.delete(routeId(route));
   if(keys.length>1&&nearLimit(result.headers)&&!keyState.get(key.id)?.blocked){
    const now=Date.now();
    keyState.set(key.id,{until:now+waitForRetry(result.headers.get('retry-after'),now),blocked:false});
   }
   return result.data;
  }
  const {status,connection,retryAfter}=result.failure;
  lastStatus=status;
  console.warn('[groq] request_failed',JSON.stringify({
   operation,route:route.slot,transport:route.kind,key:key.slot,status:status??connection,
  }));
  if(status===429||status===401||status===403){
   const now=Date.now();
   if(status===429||keys.length>1)keyState.set(key.id,{until:now+waitForRetry(retryAfter,now),blocked:status===429});
   keyIndex++;
   continue;
  }
  const upstreamError=status!==null&&status>=500;
  if(connection||status===407||status===408||upstreamError){
   routeState.set(routeId(route),Date.now()+minute);
   if(nextRoute){routeIndex++;continue;}
   if(upstreamError){keyIndex++;continue;}
  }
  break;
 }
 throw requestError(operation,lastStatus);
}
