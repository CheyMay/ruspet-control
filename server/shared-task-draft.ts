import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {pool,transaction,type Db} from './db.js';
import {assert} from './domain.js';
import {taskInput} from './task-input.js';
import {createTask} from './workflow.js';
import {accountUserId} from '../shared/work-user.js';
import type {User} from '../shared/types.js';

export const sharedDraftRef=z.object({id:z.uuid(),revision:z.number().int().positive()});
export const sharedDraftData=z.object({
 values:z.object({
  title:z.string().max(500).optional(),description:z.string().max(10000).optional(),
  assignee:z.string().min(1).max(100).optional(),price:z.string().max(40).optional(),
  deadline:z.union([z.literal('none'),z.iso.datetime({offset:true})]).optional(),
 }),
 settings:taskInput.omit({title:true,description:true,assigneeId:true,price:true,deadline:true}).partial().optional(),
});
export type SharedDraftRef=z.infer<typeof sharedDraftRef>;
export type SharedDraftData=z.infer<typeof sharedDraftData>;
export type SharedDraft=SharedDraftRef&{data:SharedDraftData;task_id:string|null};

export async function activeSharedDraft(actor:User,db:Db=pool){
 return (await db.query<SharedDraft>(`SELECT id,revision,data,task_id FROM shared_task_drafts
  WHERE owner_id=$1 AND task_id IS NULL AND updated_at>now()-interval '7 days' ORDER BY updated_at DESC,id LIMIT 1`,
  [accountUserId(actor)])).rows[0]??null;
}

export async function saveSharedDraft(actor:User,data:SharedDraftData,ref?:SharedDraftRef){
 return transaction(async db=>{
  const owner=accountUserId(actor);
  if(!ref)return (await db.query<SharedDraft>(`INSERT INTO shared_task_drafts(id,owner_id,data) VALUES($1,$2,$3)
   RETURNING id,revision,data,task_id`,[randomUUID(),owner,data])).rows[0];
  const {rows:[updated]}=await db.query<SharedDraft>(`UPDATE shared_task_drafts SET data=$4,revision=revision+1,updated_at=now()
   WHERE id=$1 AND owner_id=$2 AND revision=$3 AND task_id IS NULL AND updated_at>now()-interval '7 days'
   RETURNING id,revision,data,task_id`,[ref.id,owner,ref.revision,data]);
  assert(updated,409,'Черновик изменился или уже отправлен. Откройте свежий черновик.');
  return updated;
 });
}

export async function readSharedDraft(actor:User,ref:SharedDraftRef,db:Db=pool){
 const {rows:[draft]}=await db.query<SharedDraft>(`SELECT id,revision,data,task_id FROM shared_task_drafts
  WHERE id=$1 AND owner_id=$2 AND updated_at>now()-interval '7 days'`,[ref.id,accountUserId(actor)]);
 assert(draft,404,'Черновик не найден или срок хранения истёк.');
 assert(draft.task_id||draft.revision===ref.revision,409,'Черновик изменился. Откройте свежий черновик.');
 return draft;
}

export async function publishSharedDraft(actor:User,ref:SharedDraftRef,input:Parameters<typeof createTask>[1]){
 return transaction(async db=>{
  await db.query('SELECT id FROM shared_task_drafts WHERE id=$1 AND owner_id=$2 FOR UPDATE',[ref.id,accountUserId(actor)]);
  const draft=await readSharedDraft(actor,ref,db);
  if(draft.task_id)return {id:draft.task_id};
  const created=await createTask(actor,input,undefined,db);
  await db.query('UPDATE shared_task_drafts SET task_id=$2,updated_at=now() WHERE id=$1',[ref.id,created.id]);
  return created;
 });
}
