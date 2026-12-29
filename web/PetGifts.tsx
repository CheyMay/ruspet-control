import {useEffect,useState} from 'react';
import {Check,Gift} from 'lucide-react';
import {api} from './api.js';
import {PetAvatar} from './PetAvatar.js';
import {SearchFilter} from './SearchFilter.js';
import {petHoliday} from '../shared/owner-pet.js';
import {businessDay} from '../shared/queues.js';
import {availableSkin,petSkins,type PetAccess,type PetRecipient} from '../shared/pet-skins.js';
import './pet-gifts.css';

const route='/owner/pet-skins';
const choices=petSkins.filter(s=>s.goal>0);

export default function PetGifts(){
 const [people,setPeople]=useState<PetRecipient[]>(),[selected,select]=useState('');
 const [access,setAccess]=useState<PetAccess>(),[draft,setDraft]=useState<string[]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const [retry,reload]=useState(0);
 const person=people?.find(p=>p.id===selected);
 const dirty=!!access&&(access.granted.length!==draft.length||draft.some(id=>!access.granted.includes(id)));
 const path=route+'/'+encodeURIComponent(selected);

 useEffect(()=>{
  let live=true;
  if(!people)api<PetRecipient[]>(route).then(list=>{if(live)setPeople(list);})
   .catch(e=>{if(live)setError(e.message);});
  else if(selected)api<PetAccess>(path).then(value=>{
   if(live){setAccess(value);setDraft(value.granted);}
  }).catch(e=>{if(live)setError(e.message);});
  return ()=>{live=false;};
 },[people,selected,path,retry]);

 function reset(id:string){
  setError('');setMessage('');setAccess(undefined);setDraft([]);select(id);
 }
 async function save(){
  if(!access||!person||!dirty||busy)return;
  setBusy(true);setError('');setMessage('');
  try{
   const updated=await api<PetAccess>(path,'PUT',{previous:access.granted,granted:draft});
   setAccess(updated);setDraft(updated.granted);setMessage('Скины сохранены · '+person.name);
  }catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 }

 return <section className="panel pet-gifts">
  <h2>Скины ПЭТи</h2>
  <p>Откройте скины без заданий. Сотрудник сам выберет, что надеть. Если убрать подарок, заработанный скин останется.</p>
  <SearchFilter label="Сотрудник" caption="Сотрудник" placeholder="Имя, фамилия или отделение"
   disabled={busy||!people?.length} value={selected} onChange={(id:string)=>{
    if(id===selected||dirty&&!window.confirm('Перейти к другому сотруднику без сохранения изменений?'))return;
    reset(id);
   }} options={(people??[]).map(p=>({value:p.id,label:p.name,hint:[p.branch_id,p.position].filter(Boolean).join(' · ')}))}/>
  {error&&<div role="alert" className="alert error">{error} <button type="button" className="button secondary" onClick={()=>{reset(selected);reload(n=>n+1);}}>Обновить список</button></div>}
  {!error&&(!people||selected&&!access)&&<p role="status">Загружаем…</p>}
  {!people?.length&&people&&<p>Нет доступных сотрудников.</p>}
  {person&&access&&<>
   <div className="pet-gift-row">
    <div><strong>Подарков · {draft.length}</strong><p>{[person.branch_id,person.position].filter(Boolean).join(' · ')}</p></div>
    <button className="button secondary" type="button" disabled={busy||choices.every(s=>availableSkin(s,access.stats)||draft.includes(s.id))}
     onClick={()=>{setMessage('');setDraft(choices.filter(s=>draft.includes(s.id)||!availableSkin(s,access.stats)).map(s=>s.id));}}>Выбрать все скины</button>
   </div>
   <div className="pet-gift-grid">
    {choices.map(s=>{
     const active=draft.includes(s.id),earned=availableSkin(s,access.stats),saved=access.granted.includes(s.id);
     const seasonal=s.id==='santa'&&petHoliday(businessDay(new Date()));
     const label=active?(saved?'Подарен':'Выбран'):saved?'Убрать подарок':earned?'Заработан':seasonal?'На примерке':'Закрыт';
     return <button key={s.id} type="button" aria-pressed={active} disabled={busy||earned&&!saved}
      onClick={()=>{setMessage('');setDraft(active?draft.filter(id=>id!==s.id):[...draft,s.id]);}}>
      <PetAvatar skin={s}/><strong>{s.name}</strong>
      <span>{active?<Gift size={13}/>:earned?<Check size={13}/>:null}{label}</span>
     </button>;
    })}
   </div>
   <div className="pet-gift-row">
    <button className="button primary" type="button" disabled={!dirty||busy} onClick={save}>{busy?'Сохраняем…':'Сохранить скины'}</button>
    {dirty&&<button className="button secondary" type="button" disabled={busy} onClick={()=>{setDraft(access.granted);setError('');}}>Отменить изменения</button>}
    {message&&<span role="status">{message}</span>}
   </div>
  </>}
 </section>;
}
