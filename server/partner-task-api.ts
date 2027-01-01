import {createHash,timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import type {Server} from 'node:http';
import express from 'express';
import {WebSocket,WebSocketServer} from 'ws';
import {z} from 'zod';
import {AppError,assert} from './domain.js';
import {externalKey,PartnerTaskConflict,partnerConfig,receivePartnerEvent,uploadPartnerFile,type Partner} from './partner-tasks.js';
import {acknowledgePartnerChange,partnerChanges,partnerFile,partnerTaskState} from './partner-task-state.js';
import {resultFileName} from './task-result-files.js';
import {recordPartnerFailure} from './partner-exchange.js';

import {taskSource} from './partner-staff.js';

export const partnerPath='/api/integrations/v1/tasks';
const maxPayload=128*1024;
const digest=(token:string)=>createHash('sha256').update(token).digest();
const ack=z.strictObject({type:z.literal('change.ack'),changeId:z.uuid()});

async function authenticate(header:string|undefined):Promise<Partner>{
 const file=process.env.TASK_PARTNER_CONFIG_FILE;
 assert(file,404,'Интеграция задач отключена.');
 const token=/^Bearer ([!-~]{32,256})$/i.exec(header??'')?.[1];
 assert(token,401,'Нужен ключ интеграции.');
 let config:z.output<typeof partnerConfig>;
 try{config=partnerConfig.parse(JSON.parse(await readFile(file,'utf8')));}
 catch{throw new AppError(503,'Настройки интеграции недоступны.');}
 assert(timingSafeEqual(digest(token),digest(config.token)),401,'Ключ интеграции недействителен.');
 return taskSource(config);
}

// During setup only the authenticated transport handshake is available. The peer
// retries 503 with the same eventId, but permanently discards 4xx responses.
function requireDirectory(source:Partner){
 assert(Object.keys(source.users).length>0,503,'Сотрудники ещё не сопоставлены. Повторите отправку позже.');
}

function failure(error:unknown){
 if(error instanceof PartnerTaskConflict)return {status:error.status,code:error.code,error:error.message,taskId:error.taskId};
 if(error instanceof AppError)return {status:error.status,error:error.message};
 if(error instanceof z.ZodError)return {status:400,error:'Проверьте поля события.',fields:error.issues.map(i=>i.path.join('.'))};
 const {code,status}=error as {code?:string;status?:number};
 if(code==='40001'||code==='40P01')return {status:503,code:'retry_event',error:'Временный конфликт записи. Повторите исходное событие с тем же eventId.'};
 if(code==='23505')return {status:409,error:'Конфликт данных. Сверьте задачу по externalId.'};
 if(status===413)return {status,error:'Превышен размер запроса.'};
 if(status===400||error instanceof SyntaxError)return {status:400,error:'Некорректный JSON.'};
 console.error('Partner task exchange failed',code??'unknown');
 return {status:500,error:'Событие не обработано. Повторите с тем же eventId.'};
}

async function handlePartnerEvent(source:Partner,payload:unknown){
 try{
  requireDirectory(source);
  return {status:200,body:await receivePartnerEvent(source,payload)};
 }catch(error){
  const problem=failure(error);
  await recordPartnerFailure(source.id,payload,problem);
  return {status:problem.status,body:problem};
 }
}

export function partnerTaskRouter(){
 const router=express.Router();
 router.use(async(req,res,next)=>{
  res.setHeader('Cache-Control','no-store');
  res.locals.partner=await authenticate(req.get('authorization'));
  if(!Object.keys(res.locals.partner.users).length){
   if(req.method==='GET'&&req.path==='/changes'){res.json({changes:[]});return;}
   if(req.method!=='POST'||req.path!=='/events')requireDirectory(res.locals.partner);
  }
  next();
 });
 router.post('/events',express.json({limit:maxPayload,inflate:false}),async(req,res)=>{
  const result=await handlePartnerEvent(res.locals.partner,req.body);
  res.status(result.status).json(result.body);
 });
 router.get('/changes',async(_req,res)=>res.json({changes:await partnerChanges(res.locals.partner)}));
 router.post('/changes/:id/ack',async(req,res)=>res.json(await acknowledgePartnerChange(res.locals.partner,z.uuid().parse(req.params.id))));
 router.get('/state/:externalId',async(req,res)=>res.json(await partnerTaskState(res.locals.partner,externalKey.parse(req.params.externalId))));
 router.put('/:externalId/files/:id',express.raw({type:'application/octet-stream',limit:'5mb',inflate:false}),async(req,res)=>{
  assert(Buffer.isBuffer(req.body),400,'Передайте содержимое файла.');
  res.json(await uploadPartnerFile(res.locals.partner,externalKey.parse(req.params.externalId),externalKey.parse(req.query.actorId),
   z.uuid().parse(req.params.id),resultFileName.parse(req.query.name),req.body));
 });
 router.get('/:externalId/files/:id',async(req,res)=>{
  const file=await partnerFile(res.locals.partner,externalKey.parse(req.params.externalId),z.uuid().parse(req.params.id));
  res.setHeader('X-Content-Type-Options','nosniff');
  res.attachment(file.name).type('application/octet-stream').send(file.content);
 });
 router.use((_req,res)=>res.status(404).json({error:'Маршрут интеграции не найден.'}));
 router.use((error:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{
  const problem=failure(error);
  res.status(problem.status).json(problem);
 });
 return router;
}

export function attachPartnerSocket(server:Server){
 const sockets=new WebSocketServer({noServer:true,maxPayload,perMessageDeflate:false});
 let stopping=false;
 server.on('upgrade',async(request,socket,head)=>{
  socket.on('error',()=>socket.destroy());
  try{
   assert(request.url===partnerPath+'/ws'&&!stopping,404,'Нет маршрута.');
   assert(!request.headers.origin,403,'Только серверное подключение.');
   const header=request.headers.authorization;
   const source=await authenticate(header);
   assert(sockets.clients.size<8&&!stopping,503,'Слишком много подключений.');
   sockets.handleUpgrade(request,socket,head,ws=>serveConnection(ws,source.id,header));
  }catch(error){
   const status=error instanceof AppError?error.status:400;
   socket.end('HTTP/1.1 '+status+' Rejected\r\nConnection: close\r\n\r\n');
  }
 });
 return ()=>{
  stopping=true;
  for(const client of sockets.clients)client.terminate();
  sockets.close();
 };
}

function serveConnection(ws:WebSocket,id:string,header:string|undefined){
 let alive=true,polling=false;
 const pending:string[]=[];
 const sent=new Map<string,number>();
 const send=(data:unknown)=>{
  if(ws.readyState!==WebSocket.OPEN)return;
  if(ws.bufferedAmount>512*1024){ws.terminate();return;}
  ws.send(JSON.stringify(data));
 };
 const currentSource=async()=>{
  const source=await authenticate(header);
  assert(source.id===id,401,'Источник изменился.');
  return source;
 };
 const poll=async()=>{
  if(polling||pending.length||ws.readyState!==WebSocket.OPEN)return;
  polling=true;
  try{
   const now=Date.now();
   for(const [key,at] of sent)if(now-at>=30_000)sent.delete(key);
   const source=await currentSource();
   if(!Object.keys(source.users).length)return;
   const changes=await partnerChanges(source,[...sent.keys()]);
   for(const change of changes){
    send(change);
    sent.set(change.changeId,now);
   }
  }catch{ws.close(1011,'Reconnect');}
  finally{polling=false;}
 };
 ws.on('error',()=>ws.terminate());
 ws.on('pong',()=>{alive=true;});
 const handle=async(data:string)=>{
  let payload:unknown;
  try{
   const source=await currentSource();
   payload=JSON.parse(data);
   const receipt=ack.safeParse(payload);
   if(receipt.success){
    requireDirectory(source);
    send(await acknowledgePartnerChange(source,receipt.data.changeId));
   }else{
    const result=await handlePartnerEvent(source,payload);
    if(result.status===200)send(result.body);
    else send({type:'error',eventId:externalKey.safeParse((payload as {eventId?:string}|null)?.eventId).data,...result.body});
   }
  }catch(error){
   const eventId=externalKey.safeParse((payload as {eventId?:string}|null)?.eventId);
   send({type:'error',eventId:eventId.data,...failure(error)});
  }
 };
 ws.on('message',async(data,binary)=>{
  if(binary){ws.close(1003,'JSON only');return;}
  if(pending.length>=64){ws.close(1013,'Retry later');return;}
  pending.push(data.toString());
  if(pending.length>1)return;
  // pause() may still leave several frames from the same TCP packet in the receiver.
  ws.pause();
  while(pending.length&&ws.readyState===WebSocket.OPEN){
   await handle(pending[0]);
   pending.shift();
  }
  if(ws.readyState===WebSocket.OPEN)ws.resume();
 });
 const heartbeat=setInterval(()=>{
  if(!alive){ws.terminate();return;}
  alive=false;
  if(ws.readyState===WebSocket.OPEN)ws.ping();
 },25_000);
 const timer=setInterval(()=>void poll(),2000);
 ws.once('close',()=>{clearInterval(timer);clearInterval(heartbeat);});
 void poll();
}
