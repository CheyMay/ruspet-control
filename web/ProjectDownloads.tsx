import {useEffect,useState} from 'react';
import {Download} from 'lucide-react';
import type {ProjectDocument} from '../shared/project-documents.js';
import {api} from './api.js';

export function ProjectDownloads(){
 const [items,setItems]=useState<ProjectDocument[]|null>(null);
 const [error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 useEffect(()=>{
  let current=true;
  void api<ProjectDocument[]>('/owner/project-documents').then(next=>{
   if(current){setItems(next);setError('');}
  }).catch((failure:Error)=>{if(current)setError(failure.message);});
  return()=>{current=false;};
 },[attempt]);
 return <section className="panel guide-card training-downloads" aria-labelledby="project-downloads-title">
  <h2 id="project-downloads-title">Документы проекта</h2>
  {error?<><p className="alert error" role="alert">{error}</p><button className="button secondary" type="button" onClick={()=>{setError('');setAttempt(n=>n+1);}}>Повторить</button></>:
   items===null?<p role="status">Загружаем список…</p>:
   items.length===0?<p>Файлы ещё не добавлены.</p>:
   <ul>{items.map(item=><li key={item.id}>
    <div><strong>{item.title}</strong><p>{item.detail}</p></div>
    <a className="button secondary" href={'/api/owner/project-documents/'+encodeURIComponent(item.id)}
     aria-label={'Скачать файл «'+item.title+'»'}><Download size={16}/> {item.format}</a>
   </li>)}</ul>}
 </section>;
}
