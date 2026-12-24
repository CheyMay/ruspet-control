import {pool,type Db} from './db.js';
import {assert} from './domain.js';
import {bitrixId,syncActivity} from './bitrix-sync.js';
import {BitrixError,type BitrixMethod,type BitrixRequest} from './bitrix-rest.js';

const markerPattern=/\[ruspet:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\]\s*$/i;
const normalized=(value:string)=>value.replace(/\r\n/g,'\n').trim();
type CommentLink={comment_id:string;origin_event_id:string;external_id:string;chat_id:string|null};

function splitMessage(body:string,origin:string){
 const marker=markerPattern.exec(body);
 if(marker?.[1].toLowerCase()!==origin.toLowerCase())return {prefix:'',suffix:'',text:normalized(body)};
 const content=body.slice(0,marker.index).trimEnd();
 const at=content.indexOf('\nКомментарий: ');
 const start=at<0?0:at+'\nКомментарий: '.length;
 return {prefix:content.slice(0,start),suffix:'\n[ruspet:'+origin+']',text:normalized(content.slice(start))};
}

export function bitrixMessageDeleted(message:Record<string,unknown>){
 const params=message.params as Record<string,unknown>|null|undefined;
 return ['Y',true,1,'1'].includes(params?.IS_DELETED as string|boolean|number)||message.isDeleted===true;
}

export async function registerBitrixComment(db:Db,taskId:string,chatId:string|null,external:string,body:string,deleted=false){
 const args=[taskId,external,chatId];
 const {rows:[current]}=await db.query<CommentLink>(`SELECT comment_id,origin_event_id,external_id::text,chat_id::text
  FROM bitrix_comment_links WHERE task_id=$1 AND external_id=$2 AND chat_id IS NOT DISTINCT FROM $3::bigint`,args);
 let link=current;
 const origin=markerPattern.exec(body)?.[1];
 if(!link&&origin&&!deleted){
  const {rows:[created]}=await db.query<CommentLink>(`INSERT INTO bitrix_comment_links(comment_id,task_id,origin_event_id,external_id,chat_id)
   SELECT c.id,$1,o.event_id,$2,$3 FROM bitrix_operations o JOIN comments c ON c.task_id=o.task_id AND c.id::text=o.payload#>>'{data,commentId}'
   WHERE o.event_id=$4 AND o.task_id=$1 AND o.payload->>'kind'='comment' AND o.payload#>>'{data,body}'=$5
   ON CONFLICT DO NOTHING RETURNING comment_id,origin_event_id,external_id::text,chat_id::text`,[...args,origin,splitMessage(body,origin).text]);
  link=created;
 }
 if(!link)return false;
 const value=deleted?null:splitMessage(body,link.origin_event_id).text;
 await db.query(`UPDATE comments c SET body=coalesce($2,c.body),edited_at=now(),revision=revision+1,
  withdrawn_at=CASE WHEN $2 IS NULL THEN now() END
  WHERE c.id=$1 AND c.withdrawn_at IS NULL AND (c.body IS DISTINCT FROM $2)
   AND NOT EXISTS(SELECT 1 FROM bitrix_operations o WHERE o.task_id=c.task_id
    AND o.payload#>>'{data,commentId}'=c.id::text AND o.payload->>'kind' IN ('comment_edited','comment_deleted')
    AND o.state NOT IN ('sent','canceled'))`,[link.comment_id,value]);
 return true;
}

type Write=(method:BitrixMethod,body:object)=>Promise<unknown>;

async function readComment(request:BitrixRequest,externalTask:string,chatId:string|null,externalComment:string){
 if(chatId){
  const response=await request<{messages?:Record<string,unknown>[]}>('im.dialog.messages.get',{
   DIALOG_ID:'chat'+chatId,LAST_ID:(BigInt(externalComment)+1n).toString(),LIMIT:10
  });
  if(!Array.isArray(response.messages))throw new BitrixError('Битрикс не вернул страницу чата.');
  const item=response.messages.find(row=>bitrixId(row.id)===externalComment);
  return !item||bitrixMessageDeleted(item)?null:String(item.text??'');
 }
 try{
  const item=await request<Record<string,unknown>|null>('task.commentitem.get',{TASKID:externalTask,ITEMID:externalComment});
  if(!item)return null;
  assert(bitrixId(item.ID)===externalComment&&typeof item.POST_MESSAGE==='string',409,'Битрикс вернул другой комментарий.');
  return item.POST_MESSAGE;
 }catch(error){
  if(error instanceof BitrixError&&['ERROR_NOT_FOUND','NOT_FOUND'].includes(error.code??''))return null;
  throw error;
 }
}

export async function syncBitrixCommentChange(request:BitrixRequest,task:string,external:string,chatId:string|null,
 data:{commentId:string;originEventId:string;beforeBody:string;nextBody:string|null},write:Write){
 let {rows:[link]}=await pool.query<CommentLink>(`SELECT comment_id,origin_event_id,external_id::text,chat_id::text
  FROM bitrix_comment_links WHERE comment_id=$1 AND task_id=$2`,[data.commentId,task]);
 if(!link){
  // Older published messages can be adopted if the original receipt is present in the task's discussion.
  const cached=()=>pool.query<{external_id:string}>(`SELECT external_id::text FROM bitrix_task_activity
   WHERE task_id=$1 AND kind='comment' AND position($2 in body)>0 LIMIT 2`,[task,'[ruspet:'+data.originEventId+']']);
  let {rows}=await cached();
  if(!rows.length){
   await syncActivity(request,task,undefined,{commentsOnly:true,legacyFallback:true});
   ({rows}=await cached());
  }
  assert(rows.length===1,409,'Не удалось подтвердить номер сообщения в Битриксе. Обновите обсуждение и запросите сверку.');
  const {rows:[created]}=await pool.query<CommentLink>(`INSERT INTO bitrix_comment_links(comment_id,task_id,origin_event_id,external_id,chat_id)
   VALUES($1,$2,$3,$4,$5) ON CONFLICT(comment_id) DO UPDATE SET comment_id=excluded.comment_id
   RETURNING comment_id,origin_event_id,external_id::text,chat_id::text`,
  [data.commentId,task,data.originEventId,rows[0].external_id,chatId]);
  link=created;
 }
 assert(link.chat_id===chatId,409,'Чат задачи изменился. Сначала сверьте обсуждение.');
 const read=()=>readComment(request,external,chatId,link.external_id);
 const actual=await read();
 const current=actual===null?null:splitMessage(actual,data.originEventId);
 const desired=data.nextBody===null?null:normalized(data.nextBody);
 if((current?.text??null)!==desired){
  assert(current&&current.text===normalized(data.beforeBody),409,'Битрикс уже изменил комментарий. Проверьте обсуждение.');
  if(desired===null){
   if(chatId)await write('im.message.delete',{MESSAGE_ID:link.external_id});
   else await write('task.commentitem.delete',{TASKID:external,ITEMID:link.external_id});
  }else{
   const message=current.prefix+desired+(current.suffix||'\n[ruspet:'+data.originEventId+']');
   if(chatId)await write('im.message.update',{MESSAGE_ID:link.external_id,MESSAGE:message});
   else await write('task.commentitem.update',{TASKID:external,ITEMID:link.external_id,FIELDS:{POST_MESSAGE:message}});
  }
  const confirmed=await read();
  if((confirmed===null?null:splitMessage(confirmed,data.originEventId).text)!==desired)
   throw new BitrixError('Контрольное чтение Битрикса не подтвердило изменение комментария.','uncertain');
 }
 if(desired===null)await pool.query("DELETE FROM bitrix_task_activity WHERE task_id=$1 AND kind='comment' AND external_id=$2",[task,link.external_id]);
}
