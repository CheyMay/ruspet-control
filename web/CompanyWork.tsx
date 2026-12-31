import {CompanyDeals} from './CompanyDeals.js';
import type {ClientDealRef} from '../shared/client-deals.js';
import {useEffect,useState,type FormEvent} from 'react';
import {CompanyPeople} from './Crm.js';
import {ClientNotes} from './ClientNotes.js';
import {ClientDialogues} from './ClientDialogues.js';
import {api} from './api.js';
import {moscowTimestamp} from './SystemHealth.js';
import type {User} from '../shared/types.js';

type Contact={id:string;author_id:string;note:string;occurred_at:string};
export function CompanyWork({id,initialDealId,user,users,openTask,createTask,onContact,canWork=true}:{id:string;initialDealId?:string|null;user:User;users:User[];openTask:(id:string)=>void;createTask:(deal?:ClientDealRef)=>void;onContact:()=>void;canWork?:boolean}){
 const [contacts,setContacts]=useState<Contact[]|null>(null);
 const [error,setError]=useState(''),[note,setNote]=useState(''),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
 useEffect(()=>{
  if(!canWork)return;
  let active=true;
  const path='/okb/companies/'+id;
  void api<Contact[]>(path+'/contacts').then(log=>{
   if(active){setContacts(log);setError('');}
  }).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;};
 },[id,reload,canWork]);
 const person=(id:string|null)=>users.find(u=>u.id===id)?.name||(id?'Сотрудник':'Система');
 async function save(event:FormEvent<HTMLFormElement>){
  event.preventDefault();setBusy(true);setError('');
  try{await api('/okb/companies/'+id+'/contacts','POST',{note});setNote('');setReload(n=>n+1);onContact();}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <section className="okb-related">
  <CompanyDeals id={id} initialDealId={initialDealId} person={person} openTask={openTask} createTask={createTask}/>
  {canWork&&<><ClientDialogues key={id} id={id} user={user} users={users} openTask={openTask}/>
  {error&&<p role="alert" className="alert error">{error}</p>}
  <ClientNotes key={id} id={id}/>
  <CompanyPeople id={id}/>
  <details className="automation-log okb-contact-history"><summary>История контактов{contacts?' · '+contacts.length:''}</summary>
   <form className="work-design-form" onSubmit={save}><label>Что обсудили<textarea value={note} onChange={e=>setNote(e.target.value)} required minLength={3} maxLength={2000}/></label>
    <button className="button secondary" disabled={busy}>Зафиксировать контакт</button></form>
   {contacts?.length===0&&<p>Контакты ещё не отмечали.</p>}
   {contacts?.map(contact=><div className="automation-run" key={contact.id}><div><strong>{person(contact.author_id)} · {moscowTimestamp(contact.occurred_at)}</strong><p>{contact.note}</p></div></div>)}
  </details></>}
 </section>;
}
