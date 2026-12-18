import {useEffect,useRef,useState} from 'react';
import type {taskReconciliationStatus} from '../server/bitrix-fields.js';
import {api} from './api.js';

type Status=Awaited<ReturnType<typeof taskReconciliationStatus>>;

export function useBitrixReconciliation(){
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const [checkedAt,setCheckedAt]=useState<string|null>(null);
 const request=useRef<AbortController|null>(null);
 useEffect(()=>{
  setBusy(false);setMessage('');
  return ()=>request.current?.abort();
 },[]);

 async function reconcile(id:string,label=''){
  if(request.current&&!request.current.signal.aborted)return;
  const controller=new AbortController();
  request.current=controller;
  const say=(text:string)=>{if(!controller.signal.aborted)setMessage(label?label+' · '+text:text);};
  const path='/tasks/'+encodeURIComponent(id)+'/integration/refresh';
  setBusy(true);setCheckedAt(null);
  say('Запрашиваем сверку…');
  try{
   await api(path,'POST',undefined,{timeout:8000});
   say('Сверка в очереди. Ждём результата…');
   for(let attempt=0;attempt<15;attempt++){
    if(controller.signal.aborted)return;
    await new Promise(resolve=>setTimeout(resolve,3000));
    if(controller.signal.aborted)return;
    const status=await api<Status>(path,'GET',undefined,{timeout:6000});
    if(controller.signal.aborted)return;
    if(status.state==='done'){
     setCheckedAt(status.checkedAt);
     say(status.error?'Сверка завершилась с расхождением. '+status.error:'Сверка завершена.');
     return;
    }
    if(['failed','blocked','ignored'].includes(status.state??'')){
     setCheckedAt(status.checkedAt);
     say('Сверка не завершилась. '+(status.error??'Подробности в очереди входящего обмена.'));
     return;
    }
   }
   say('Сверка ещё в очереди. Статус можно проверить в мониторинге.');
  }catch(error){say((error as Error).message);}
  finally{
   if(request.current===controller)request.current=null;
   if(!controller.signal.aborted)setBusy(false);
  }
 }

 return {reconcile,busy,message,checkedAt};
}
