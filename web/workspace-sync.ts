import {createContext,useCallback,useEffect,useRef,useState} from 'react';
import {api,ApiError} from './api.js';
import {preferenceKey,type Preference,type WorkspacePreferences} from '../shared/workspace-preferences.js';

const endpoint='/workspace-preferences';
const changeEvent='ruspet-preference';
export function storePreference(key:string,value:string){
 localStorage.setItem(key,value);
 window.dispatchEvent(new CustomEvent(changeEvent,{detail:{key,value}}));
}
type Publication={name:string;scope:string;audience:string;filters:Record<string,string|boolean>};
const empty={account:'',audiences:[],shared:[],settings:[]} as WorkspacePreferences;
export const WorkspaceSettings=createContext({
 ...empty,warning:'',publish:async(_input:Publication)=>{},unpublish:async(_id:string)=>{}
});

// Import browser-only lists once. Preserve distinct presets even when names collide.
export function mergePresets(remote:string,local:string){
 try{
  const a=JSON.parse(remote),b=JSON.parse(local);
  if(!Array.isArray(a)||!Array.isArray(b))return remote;
  for(const item of b){
   if(!item?.name||!item.filters)continue;
   if(a.some(x=>x.name===item.name&&JSON.stringify(x.filters)===JSON.stringify(item.filters)))continue;
   let name=item.name,i=2;
   while(a.some(x=>x.name===name))name=item.name.slice(0,59)+' ('+(i++)+')';
   a.push({...item,name});
  }
  return JSON.stringify(a);
 }catch{return remote;}
}

export function useWorkspaceSync(account:string,profile:string){
 const [snapshot,setSnapshot]=useState(empty),[warning,setWarning]=useState('');
 const refresh=useRef(async()=>{});
 useEffect(()=>{
  if(!account||!profile)return;
  const prefix='ruspet.filters.',pet='ruspet-pet-style:'+profile;
  const marker='ruspet.sync.'+account+'.';
  const revisions=new Map<string,number>(),dirty=new Map<string,string>(),base=new Map<string,string>();
  let disposed=false,running=false,again=false,loaded=false,last=0;
  let timer:number|undefined;
  const keyOf=(field:string)=>field==='pet-style'?pet:prefix+
   (field.endsWith('-filter-presets')||field==='department-pins'||field==='appearance'?account:profile)+'.'+field;
  window.ruspetAppearance?.bindAccount?.(keyOf('appearance'));
  function fieldOf(key:string){
   if(key===pet)return 'pet-style';
   for(const id of [account,profile]){
    const start=prefix+id+'.';
    if(key.startsWith(start)){
     const field=key.slice(start.length);
     if(preferenceKey.test(field)&&key===keyOf(field))return field;
    }
   }
   return '';
  }
  function mark(field:string,value:string){
   dirty.set(field,value);
   localStorage.setItem(marker+field,'pending:'+(revisions.get(field)??0));
  }
  function apply(row:Preference){
   const key=keyOf(row.field);
   revisions.set(row.field,row.revision);
   localStorage.setItem(marker+row.field,String(row.revision));
   if(localStorage.getItem(key)===row.value)return;
   localStorage.setItem(key,row.value);
   window.dispatchEvent(new StorageEvent('storage',{key,newValue:row.value,storageArea:localStorage}));
  }
  async function pull(){
   const fresh=await api<WorkspacePreferences>(endpoint,'GET',undefined,{timeout:10000});
   if(disposed)return;
   if(fresh.account!==account)throw new Error('Сменился аккаунт');
   setSnapshot(old=>old.account===account&&JSON.stringify([old.audiences,old.shared])===JSON.stringify([fresh.audiences,fresh.shared])?old:fresh);
   for(const row of fresh.settings){
    const field=row.field;
    if(!preferenceKey.test(field)||dirty.has(field))continue;
    base.set(field,row.value);
    const meta=localStorage.getItem(marker+field),local=localStorage.getItem(keyOf(field));
    if(!loaded&&local!==null&&local!==row.value){
     if(meta==='pending:'+row.revision){
      revisions.set(field,row.revision);mark(field,local);continue;
     }
     if((!meta||meta.startsWith('pending:'))&&field.endsWith('-filter-presets')){
      const value=mergePresets(row.value,local);
      if(value!==row.value){apply({...row,value});mark(field,value);continue;}
     }
    }
    apply(row);
   }
   if(!loaded){
    for(const key of Object.keys(localStorage)){
     const field=fieldOf(key);
     if(field&&!revisions.has(field)&&!dirty.has(field))mark(field,localStorage.getItem(key)!);
    }
   }
   loaded=true;last=Date.now();
  }
  async function sync(read=true){
   if(disposed)return;
   if(running){again=true;return;}
   running=true;
   let note='';
   try{
    if(read||!loaded)await pull();
    for(const [field,value] of [...dirty]){
     if(disposed||!loaded)return;
     try{
      const row=await api<Preference>(endpoint,'PUT',{account,field,value,revision:revisions.get(field)??0},{timeout:10000});
      if(disposed)return;
      revisions.set(field,row.revision);base.set(field,row.value);
      if(dirty.get(field)===value){
       dirty.delete(field);localStorage.setItem(marker+field,String(row.revision));
      }else localStorage.setItem(marker+field,'pending:'+row.revision);
     }catch(e){
      if(e instanceof ApiError&&e.status===409){
       const previous=base.get(field)??'[]',pending=dirty.get(field)??value;
       dirty.delete(field);await pull();
       if(field.endsWith('-filter-presets')&&!dirty.has(field)&&!disposed){
        // Replay only new names. Never resurrect filters deleted on the other device.
        const known=new Set(JSON.parse(previous).map((p:{name:string})=>p.name));
        const additions=JSON.parse(pending).filter((p:{name:string})=>!known.has(p.name));
        const remote=base.get(field)??'[]';
        const merged=mergePresets(remote,JSON.stringify(additions));
        if(merged!==remote){
         apply({field,value:merged,revision:revisions.get(field)!});mark(field,merged);again=true;continue;
        }
       }
       note='На другом устройстве настройка изменилась раньше. Загружена актуальная версия.';
      }else if(e instanceof ApiError&&[400,413,422].includes(e.status??0)){
       note='Часть настроек удалось сохранить только в этом браузере.';
      }else throw e;
     }
    }
   }catch{note='Синхронизация настроек временно недоступна. Изменения сохранены в браузере.';}
   finally{
    running=false;
    if(!disposed){setWarning(note);if(again){again=false;void sync();}}
   }
  }
  const changed=(e:Event)=>{
   const {key,value}=(e as CustomEvent).detail,field=fieldOf(key);
   if(!field)return;
   mark(field,value);
   window.clearTimeout(timer);timer=window.setTimeout(()=>void sync(false),180);
  };
  const visible=()=>{
   if(document.hidden&&dirty.size)void sync(false);
   if(!document.hidden&&Date.now()-last>2500)void sync();
  };
  refresh.current=sync;
  window.addEventListener(changeEvent,changed);
  window.addEventListener('focus',visible);window.addEventListener('online',visible);
  document.addEventListener('visibilitychange',visible);
  const poll=window.setInterval(visible,60000);
  void sync();
  return()=>{
   disposed=true;
   window.ruspetAppearance?.bindAccount?.('');
   window.clearInterval(poll);window.clearTimeout(timer);
   window.removeEventListener(changeEvent,changed);
   window.removeEventListener('focus',visible);window.removeEventListener('online',visible);
   document.removeEventListener('visibilitychange',visible);
  };
 },[account,profile]);
 const publish=useCallback(async(input:Publication)=>{
  await api(endpoint+'/shared','POST',{...input,account});await refresh.current();
 },[account]);
 const unpublish=useCallback(async(id:string)=>{
  await api(endpoint+'/shared/'+encodeURIComponent(id),'DELETE');await refresh.current();
 },[]);
 return {...(snapshot.account===account?snapshot:empty),warning,publish,unpublish};
}
