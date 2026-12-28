import {useRef,useState} from 'react';
import {useRememberedFilter} from './remembered-filter.js';
import {matchesFilter} from './SearchFilter.js';
import type {AnalyticsGroup} from '../shared/team-analytics.js';

type SavedGroup={name:string;ids:string[]};
const normalize=(value:string)=>value.toLocaleLowerCase('ru').replaceAll('ё','е').trim();
function readGroups(value:string):SavedGroup[]{
 try{
  const groups:unknown=JSON.parse(value);
  return Array.isArray(groups)?groups.filter(group=>typeof group?.name==='string'&&Array.isArray(group.ids)&&group.ids.every((id:unknown)=>typeof id==='string')):[];
 }catch{return [];}
}

export function AnalyticsPeople({userId,directory,selected,change,open}:{userId:string;directory:AnalyticsGroup[][];
 selected:string[];change:(ids:string[])=>void;open:(path:string[])=>void;}){
 const [query,setQuery]=useState('');
 const [name,setName]=useState('');
 const [editing,setEditing]=useState('');
 const editor=useRef<HTMLDetailsElement>(null);
 const [memberSearch,setMemberSearch]=useState('');
 const [draft,setDraft]=useState<string[]>([]);
 const [saved,save]=useRememberedFilter(userId,'analytics-saved-people','[]',true);
 const groups=readGroups(saved);
 const employees=[...new Map(directory.flatMap(path=>path.at(-1)?.key.startsWith('person:')?[path.at(-1)!]:[])
  .map(person=>[person.key.slice(7),person])).entries()].sort((a,b)=>a[1].label.localeCompare(b[1].label,'ru'));
 const names=new Map(employees.map(([id,person])=>[id,person.label]));
 const units=new Map<string,Set<string>>();
 for(const path of directory){
  const person=path.at(-1);
  if(!person?.key.startsWith('person:'))continue;
  const id=person.key.slice(7),list=units.get(id)??new Set<string>();
  for(const item of path.slice(0,-1))list.add(item.label);
  units.set(id,list);
 }
 const department=(id:string)=>[...units.get(id)??[]].join(' · ');
 const members=employees.filter(([id,person])=>matchesFilter([person.label,person.caption,department(id)].join(' '),memberSearch));
 const duplicate=groups.some(g=>g.name!==editing&&normalize(g.name)===normalize(name));
 const needle=normalize(query);
 const matches=needle?directory.filter(path=>{
  const entry=path.at(-1)!;
  return normalize(entry.label+' '+(entry.caption??'')).includes(needle);
 }).sort((a,b)=>a.length-b.length||a.at(-1)!.label.localeCompare(b.at(-1)!.label,'ru')):[];
 return <section className="panel bi-section bi-people">
  <div className="bi-people-controls">
   <label>Поиск в аналитике<input type="search" value={query} placeholder="Сотрудник или подразделение"
    onChange={event=>setQuery(event.target.value)}/></label>
   <details className="bi-employee-groups" ref={editor} onToggle={event=>{
    if(!event.currentTarget.open){setEditing('');setName('');setDraft([]);setMemberSearch('');}
   }}>
    <summary className="button secondary">{editing?'Изменить группу':'Сохранить группу'}</summary>
    <form className="bi-group-editor" onSubmit={event=>{
     event.preventDefault();
     const label=name.trim();
     if(!label||!draft.length||duplicate)return;
     const outside=groups.find(g=>g.name===editing)?.ids.filter(id=>!names.has(id))??[];
     save(JSON.stringify([...groups.filter(group=>group.name!==editing),{name:label,ids:[...draft,...outside]}]));
     change(draft);
     event.currentTarget.closest('details')?.removeAttribute('open');
    }}>
     <label>Название группы<input value={name} onChange={event=>setName(event.target.value)} required maxLength={70}/></label>
     {duplicate&&<small role="alert">Группа с таким названием уже есть.</small>}
     <label>Поиск по сотрудникам и подразделениям<input type="search" value={memberSearch} placeholder="Имя, должность или отдел"
      onKeyDown={event=>{if(event.key==='Enter')event.preventDefault();}} onChange={event=>setMemberSearch(event.target.value)}/></label>
     <div className="bi-group-members">
      {members.map(([id,person])=><label key={id}><input type="checkbox" checked={draft.includes(id)}
       disabled={draft.length>=100&&!draft.includes(id)} onChange={event=>setDraft(event.target.checked?[...draft,id]:draft.filter(item=>item!==id))}/>
       <span>{person.label} <small className="muted">{department(id)}</small></span></label>)}
     </div>
     {!members.length&&<p className="muted">Сотрудники не найдены.</p>}
     <button className="button primary" disabled={duplicate||!draft.length||!name.trim()}>Сохранить и показать</button>
    </form>
   </details>
  </div>
  {needle&&(matches.length?<ul className="bi-directory">{matches.map(path=><li key={JSON.stringify(path.map(part=>part.key))}>
   <button type="button" className="text-button" onClick={()=>{open(path.map(part=>part.key));setQuery('');}}>{path.at(-1)!.label}</button>
   {path.length>1&&<small>{path.slice(0,-1).map(part=>part.label).join(' › ')}</small>}
  </li>)}</ul>:<p className="muted">Ничего не найдено</p>)}
  {(groups.length>0||selected.length>0)&&<div className="bi-saved-groups">
   <button type="button" className="button secondary" aria-pressed={!selected.length} onClick={()=>change([])}>Все сотрудники</button>
   {groups.map(group=>{
    const available=group.ids.filter(id=>names.has(id));
    const active=available.length>0&&available.length===selected.length&&available.every(id=>selected.includes(id));
    return <details key={group.name}>
     <summary className={active?'button primary':'button secondary'}>{group.name} · {available.length}</summary>
     <p>{available.map(id=>names.get(id)).join(', ')||'Нет сотрудников в текущей области доступа'}</p>
     <div className="calendar-actions">
      <button type="button" className="text-button" disabled={!available.length} onClick={event=>{
       change(available);event.currentTarget.closest('details')?.removeAttribute('open');
      }}>Показать группу</button>
      <button type="button" className="text-button" onClick={event=>{
       event.currentTarget.closest('details')?.removeAttribute('open');
       setEditing(group.name);setName(group.name);setDraft(available);setMemberSearch('');
       if(editor.current){editor.current.open=true;editor.current.querySelector('input')?.focus();}
      }}>Изменить группу</button>
      <button type="button" className="text-button" onClick={()=>{
       if(active)change([]);
       save(JSON.stringify(groups.filter(item=>item!==group)));
      }}>Удалить группу</button>
     </div>
    </details>;
   })}
  </div>}
 </section>;
}
