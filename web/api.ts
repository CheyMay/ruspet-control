import type {Bootstrap} from '../shared/types.js';

const viewAsPrefix='/view-as/';
export const viewAs=typeof location!=='undefined'&&location.pathname.startsWith(viewAsPrefix)
 ? location.pathname.slice(viewAsPrefix.length)
 : null;
export const viewAsLink=(id:string)=>viewAsPrefix+encodeURIComponent(id);
export const workspaceUrl=()=>viewAs===null?location.origin:location.origin+location.pathname;

export class ApiError extends Error {
 constructor(message:string,readonly status?:number){super(message);}
 get unconfirmed(){return this.status===undefined||this.status>=500;}
}

type Snapshot={data:Bootstrap;version:string|null;stamp?:string;checkedAt?:string;notificationAt?:string};
type RequestOptions={timeout?:number;key?:string;version?:string|null;stamp?:string};
// Only these read endpoints can be retried across a short backend restart.
const recoverableReads=new Set(['/bootstrap?view=workspace','/system/status','/system/bitrix-staff']);
const retryDelays=[550,1250,2350,3200];
function pause(ms:number,signal:AbortSignal){
 return new Promise<void>((resolve,reject)=>{
  const cancel=()=>{clearTimeout(timer);reject(signal.reason);};
  const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve();},ms);
  signal.addEventListener('abort',cancel,{once:true});
 });
}
async function fetchRead(path:string,options:RequestInit,signal:AbortSignal){
 for(let attempt=0;;attempt++){
  signal.throwIfAborted();
  try{
   const response=await fetch(path,options);
   if(attempt>=retryDelays.length||![502,503,504].includes(response.status)||
     response.headers.get('Content-Type')?.includes('application/json')||response.headers.has('Retry-After'))return response;
   await response.body?.cancel().catch(()=>{});
  }catch(error){
   if(!(error instanceof TypeError)||attempt>=retryDelays.length)throw error;
  }
  signal.throwIfAborted();
  await pause(retryDelays[attempt]+Math.floor(Math.random()*225),signal);
 }
}
async function request<T>(path:string,method:string,body:unknown,{timeout,key,version,stamp}:RequestOptions={}){
 const recover=method==='GET'&&body===undefined&&recoverableReads.has(path);
 if(recover)timeout=timeout||12000;
 const controller=timeout?new AbortController():undefined;
 const timer=controller?setTimeout(()=>controller.abort(),timeout):undefined;
 const headers:Record<string,string>={};
 const file=body instanceof Blob?body:null;
 if(body!==undefined)headers['Content-Type']=file?.type||'application/json';
 if(viewAs!==null)headers['X-Ruspet-View-As']=viewAs;
 if(key)headers['Idempotency-Key']=key;
 if(version)headers['X-Ruspet-Workspace-Version']=version;
 if(stamp)headers['X-Ruspet-Workspace-Stamp']=stamp;
 try{
  const options:RequestInit={method,credentials:'same-origin',headers,signal:controller?.signal,
   body:file??(body===undefined?undefined:JSON.stringify(body))};
  const response=recover?await fetchRead('/api'+path,options,controller!.signal):await fetch('/api'+path,options);
  if(response.status===204&&(version||stamp))return {response,data:undefined};
  const json=response.headers.get('Content-Type')?.includes('application/json');
  if(!response.ok){
   const error=json?await response.json().catch(()=>null):null;
   const fallback=response.status>=500?'Сервис временно недоступен. Попробуйте ещё раз.':
    response.status===401?'Сессия завершена. Войдите снова.':'Не удалось выполнить запрос.';
   throw new ApiError(error?.error||fallback,response.status);
  }
  if(!json)throw new ApiError('Сервис вернул неожиданный ответ. Попробуйте ещё раз.');
  return {response,data:await response.json() as T};
 }catch(error){
  if(error instanceof ApiError)throw error;
  throw new ApiError(controller?.signal.aborted?'Сервис не ответил вовремя. Попробуйте ещё раз.':
   'Не удалось связаться с сервисом. Проверьте подключение и попробуйте ещё раз.');
 }finally{clearTimeout(timer);}
}

export async function api<T>(path:string,method='GET',body?:unknown,options?:RequestOptions):Promise<T> {
 const {data}=await request<T>(path==='/bootstrap'?'/bootstrap?view=workspace':path,method,body,options);
 return data as T;
}

export function workspaceDetailVersion(stamp?:string){
 if(!stamp)return undefined;
 const [workspace,,detail]=stamp.split('/');
 return detail===undefined?undefined:workspace+'/'+detail;
}

export async function loadWorkspace(previous?:Snapshot,polling=false):Promise<Snapshot>{
 const {response,data}=await request<Bootstrap>('/bootstrap?view=workspace','GET',undefined,
  {timeout:10000,version:previous?.version,stamp:polling?previous?.stamp:undefined});
 const stamp=response.headers.get('X-Ruspet-Workspace-Stamp')??undefined;
 if(response.status===204&&previous){
  const serverTime=response.headers.get('X-Ruspet-Server-Time');
  if(!serverTime)throw new ApiError('Сервис не подтвердил время обновления данных.');
  if(stamp&&polling)return {...previous,stamp,checkedAt:serverTime};
  return {data:{...previous.data,serverTime},version:previous.version,...(stamp?{stamp}:{})};
 }
 if(!data)throw new ApiError('Сервис не вернул данные.');
 if(response.headers.get('X-Ruspet-Workspace-Delta')==='notifications'&&previous){
  return {data:{...previous.data,notifications:data.notifications},version:null,stamp,
   checkedAt:data.serverTime,notificationAt:data.serverTime};
 }
 return {data,version:response.headers.get('X-Ruspet-Workspace-Version'),...(stamp?{stamp}:{})};
}
