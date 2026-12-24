import {meetingMaxParts} from '../shared/meetings.js';

export type MeetingDraft={id:string;ownerId:string;title:string;createdAt:string;participants?:string[];taskId?:string};
type AudioChunk={id:string;part:number;sequence:number;mime:string;audio:Blob};

let opening:Promise<IDBDatabase>|undefined;
function database(){
 return opening??=new Promise<IDBDatabase>((resolve,reject)=>{
  const request=indexedDB.open('ruspet-meeting-drafts',1);
  request.onupgradeneeded=()=>{
   request.result.createObjectStore('drafts',{keyPath:'id'}).createIndex('owner','ownerId');
   request.result.createObjectStore('audio',{keyPath:['id','part','sequence']});
  };
  request.onsuccess=()=>{
   const db=request.result;
   db.onversionchange=()=>{db.close();opening=undefined;};
   db.onclose=()=>{opening=undefined;};
   resolve(db);
  };
  request.onerror=()=>reject(request.error);
 }).catch(error=>{opening=undefined;throw error;});
}

async function transaction<T>(stores:string[],mode:IDBTransactionMode,run:(tx:IDBTransaction)=>IDBRequest<T>|void){
 const db=await database();
 return new Promise<T>((resolve,reject)=>{
  const tx=db.transaction(stores,mode);
  tx.onabort=()=>reject(tx.error??new Error('Не удалось сохранить запись в браузере.'));
  tx.onerror=()=>reject(tx.error??new Error('Не удалось открыть хранилище записи.'));
  const request=run(tx);
  tx.oncomplete=()=>resolve(request?.result as T);
 });
}

const draftAudio=(id:string)=>IDBKeyRange.bound([id,0,0],[id,meetingMaxParts,0]);

export function saveMeetingDraft(draft:MeetingDraft){
 return transaction(['drafts'],'readwrite',tx=>tx.objectStore('drafts').add(draft));
}
export async function listMeetingDrafts(ownerId:string){
 const drafts=await transaction<MeetingDraft[]>(['drafts'],'readonly',tx=>tx.objectStore('drafts').index('owner').getAll(ownerId));
 return drafts.sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}
export function saveMeetingChunk(chunk:AudioChunk){
 return transaction(['audio'],'readwrite',tx=>tx.objectStore('audio').put(chunk));
}
export async function countMeetingParts(id:string){
 const cursor=await transaction<IDBCursor|null>(['audio'],'readonly',tx=>
  tx.objectStore('audio').openKeyCursor(draftAudio(id),'prev'));
 return cursor?Number((cursor.key as IDBValidKey[])[1])+1:0;
}
export async function readMeetingPart(id:string,part:number){
 const chunks=await transaction<AudioChunk[]>(['audio'],'readonly',tx=>tx.objectStore('audio').getAll(
  IDBKeyRange.bound([id,part,0],[id,part,Number.MAX_SAFE_INTEGER])));
 return chunks.length?new Blob(chunks.map(chunk=>chunk.audio),{type:chunks[0].mime}):null;
}
export function removeMeetingDraft(id:string){
 return transaction(['drafts','audio'],'readwrite',tx=>{
  tx.objectStore('drafts').delete(id);
  tx.objectStore('audio').delete(draftAudio(id));
 });
}

export function lockMeetingDraft(id:string):Promise<()=>void>{
 if(!navigator.locks)return Promise.resolve(()=>{});
 return new Promise((resolve,reject)=>{
  void navigator.locks.request('ruspet:meeting:'+id,{ifAvailable:true},lock=>{
   if(!lock)throw new Error('Запись уже открыта в другой вкладке.');
   return new Promise<void>(release=>resolve(release));
  }).catch(reject);
 });
}
