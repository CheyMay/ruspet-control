import {createHash,timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import express from 'express';
import {z} from 'zod';
import {assert,AppError} from './domain.js';
import {clientAudioMaxBytes} from '../shared/client-dialogues.js';
import {dialogueAudioTarget,dialogueImportStatus,dialogueSourceConfig,importDialogueAudio,receiveDialogue,type DialogueSource} from './dialogue-ingestion.js';

const digest=(token:string)=>createHash('sha256').update(token).digest();

async function authenticate(header:string|undefined){
 const file=process.env.DIALOGUE_SOURCE_CONFIG_FILE;
 assert(file,404,'Импорт диалогов не включён.');
 const key=/^Bearer ([!-~]{1,256})$/i.exec(header??'')?.[1];
 assert(key,401,'Нужен ключ источника.');
 let config:z.output<typeof dialogueSourceConfig>;
 try{config=dialogueSourceConfig.parse(JSON.parse(await readFile(file,'utf8')));}
 catch{throw new AppError(503,'Настройки источника диалогов недоступны.');}
 assert(timingSafeEqual(digest(key),digest(config.token)),401,'Ключ источника недействителен.');
 return {id:config.id,operators:config.operators};
}

export function dialogueSourceRouter(){
 const router=express.Router();
 router.use(async(req,res,next)=>{
  res.setHeader('Cache-Control','no-store');
  res.locals.dialogueSource=await authenticate(req.get('authorization'));
  next();
 });
 router.post('/',express.json({limit:'256kb',inflate:false}),async(req,res)=>{
  const source:DialogueSource=res.locals.dialogueSource;
  res.status(202).json(await receiveDialogue(source,req.body));
 });
 router.get('/:id',async(req,res)=>res.json(await dialogueImportStatus(res.locals.dialogueSource.id,z.uuid().parse(req.params.id))));
 router.put('/:id/audio',async(req,res,next)=>{
  await dialogueAudioTarget(res.locals.dialogueSource.id,z.uuid().parse(req.params.id));
  next();
 },express.raw({type:['audio/*','video/mp4'],limit:clientAudioMaxBytes,inflate:false}),async(req,res)=>{
  res.json(await importDialogueAudio(res.locals.dialogueSource.id,z.uuid().parse(req.params.id),req.get('content-type')??'',req.body));
 });
 router.use((_req,res)=>res.status(404).json({error:'Маршрут источника не найден.'}));
 return router;
}
