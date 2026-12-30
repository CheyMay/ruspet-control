import {useContext,useMemo} from 'react';
import {PresetOwner} from './TaskFilterPresets.js';

const prefix='ruspet.local-draft.v1:';
const week=7*86400000;
function load(key:string){
 try{
  const value=localStorage.getItem(prefix+key);
  if(!value)return;
  const entry=JSON.parse(value);
  if(entry?.expires>Date.now()&&entry.value&&typeof entry.value==='object')return entry.value;
  localStorage.removeItem(prefix+key);
 }catch{}
}
export function purgeExpiredDrafts(){
 try{
  for(let i=localStorage.length-1;i>=0;i--){
   const key=localStorage.key(i);
   if(key?.startsWith(prefix))load(key.slice(prefix.length));
  }
 }catch{}
}
export function readDraft<T extends object>(key:string):Partial<T>{
 if(!key)return {};
 try{
  const session=sessionStorage.getItem(key);
  if(session)return JSON.parse(session)??{};
 }catch{}
 return load(key)??{};
}
export function storeDraft(key:string,value?:object){
 if(!key)return;
 try{
  if(value)localStorage.setItem(prefix+key,JSON.stringify({value,expires:Date.now()+week}));
  else localStorage.removeItem(prefix+key);
  sessionStorage.removeItem(key);
  return;
 }catch{}
 try{
  if(value)sessionStorage.setItem(key,JSON.stringify(value));
  else sessionStorage.removeItem(key);
 }catch{}
}

// Only explicitly selected text/date controls. Never restore files, recipients or approval choices.
export function useFormDraft(kind:string,id:string,fields:string){
 const owner=useContext(PresetOwner);
 const key=owner?JSON.stringify([owner,kind,id]):'';
 return useMemo(()=>{
  const values=readDraft<Record<string,string>>(key);
  return {values,restored:Object.keys(values).length>0,clear:()=>storeDraft(key),
   changed:(form:HTMLFormElement)=>{
    const data=new FormData(form);
    const entries=fields.split(' ').map(field=>[field,data.get(field)]).filter(([,v])=>typeof v==='string'&&v);
    storeDraft(key,entries.length?Object.fromEntries(entries):undefined);
   }};
 },[key,fields]);
}
