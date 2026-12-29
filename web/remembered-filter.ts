import {storePreference} from './workspace-sync.js';
import {useEffect,useMemo,useState} from 'react';

export function readFilterSelection(value:string):string[]{
 if(!value||value==='all')return [];
 if(!value.startsWith('['))return [value];
 try{
  const entries:unknown=JSON.parse(value);
  return Array.isArray(entries)?[...new Set(entries.filter((id):id is string=>typeof id==='string'&&!!id))]:[];
 }catch{return [];}
}

export function writeFilterSelection(values:string[]){
 return values.length>1?JSON.stringify(values):values[0]??'all';
}

export function useRememberedFilter(userId:string|undefined,field:string,initial:string,persistent=false) {
 const storage=persistent?localStorage:sessionStorage;
 const key=userId?'ruspet.filters.'+userId+'.'+field:null;
 const stored=useMemo(()=>{
  try{return key?storage.getItem(key)??initial:initial;}catch{return initial;}
 },[key,initial,storage]);
 const [change,setChange]=useState<{key:string|null;value:string}|null>(null);
 useEffect(()=>{
  if(!persistent||!key)return;
  const update=(e:StorageEvent)=>{if(e.key===key)setChange({key,value:e.newValue??initial});};
  window.addEventListener('storage',update);return()=>window.removeEventListener('storage',update);
 },[persistent,key,initial]);
 function setValue(value:string){
  setChange({key,value});
  try{if(key){if(persistent)storePreference(key,value);else storage.setItem(key,value);}}catch{/* The filter still works in this view. */}
 }
 return [change?.key===key?change.value:stored,setValue] as const;
}
