import {lstat,readFile} from 'node:fs/promises';
import {extname,resolve} from 'node:path';
import {z} from 'zod';
import {AppError,assert} from './domain.js';
import type {ProjectDocument} from '../shared/project-documents.js';
import type {User} from '../shared/types.js';

const manifest=z.array(z.object({
 id:z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
 file:z.string().regex(/^[a-z0-9][a-z0-9_-]{0,100}\.(?:zip|pdf|mmap|opml|md|xlsx)$/i),
 download:z.string().trim().min(1).max(200).regex(/^[^/\\\u0000-\u001f\u007f]+$/u),
 title:z.string().trim().min(1).max(120),
 detail:z.string().trim().max(400),
}).strict()).max(50).refine(items=>new Set(items.map(item=>item.id)).size===items.length);

async function documents(actor:User,directory:string){
 assert(actor.root_access,403,'Документы проекта доступны только владельцу.');
 let json:string;
 try{json=await readFile(resolve(directory,'manifest.json'),'utf8');}
 catch(error){
  if((error as NodeJS.ErrnoException).code==='ENOENT')return [];
  throw new AppError(503,'Документы проекта временно недоступны.');
 }
 try{return manifest.parse(JSON.parse(json));}
 catch{throw new AppError(503,'Список документов проекта не удалось прочитать.');}
}

export async function listProjectDocuments(actor:User,directory:string):Promise<ProjectDocument[]>{
 return (await documents(actor,directory)).map(({id,title,detail,file})=>({id,title,detail,format:extname(file).slice(1).toUpperCase()}));
}

export async function projectDocumentFile(actor:User,directory:string,id:string){
 const entry=(await documents(actor,directory)).find(item=>item.id===id);
 assert(entry,404,'Такого документа нет.');
 const path=resolve(directory,entry.file);
 assert((await lstat(path).catch(()=>null))?.isFile(),404,'Файл документа не найден.');
 return {path,download:entry.download};
}
