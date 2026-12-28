import {ToolHeading} from './TaskViewBar.js';
import {useState} from 'react';
import {useRememberedFilter} from './remembered-filter.js';
import type {ReportView} from '../shared/report-parameters.js';

export type TaskFilterPreset={
 view:ReportView|'personal';filter:string;search:string;owner:string;creator:string;client:string;branch:string;
 price:string;statuses:string;group:string;from:string;to:string;sort:string;
};
type Preset={name:string;filters:TaskFilterPreset};
const matchName=(name:string)=>name.trim().toLocaleLowerCase('ru-RU');

export function TaskFilterPresets({userId,current,apply}:{userId:string;current:TaskFilterPreset;apply:(value:TaskFilterPreset)=>void}){
 const [stored,store]=useRememberedFilter(userId,'task-filter-presets','[]',true);
 const [name,setName]=useState('');
 const [selected,setSelected]=useState('');
 const fields=Object.keys(current) as (keyof TaskFilterPreset)[];
 let presets:Preset[]=[];
 try{
  const parsed=JSON.parse(stored);
  if(Array.isArray(parsed))presets=parsed.filter(item=>item&&typeof item.name==='string'&&
   item.filters&&fields.every(key=>typeof item.filters[key]==='string')&&
   ['personal','mine','created','team','sales','company'].includes(item.filters.view));
 }catch{/* Saved filters can be reset from this menu. */}
 const active=presets.find(preset=>preset.name===selected);
 return <details className="work-filters">
  <summary className="button secondary">Мои фильтры</summary>
  <div className="panel work-filter-panel">
   <ToolHeading title="Мои фильтры"/>
   {presets.length>0&&<>
    <label>Сохранённый фильтр<select value={selected} onChange={event=>setSelected(event.target.value)}>
     <option value="">Выберите</option>{presets.map(preset=><option key={preset.name}>{preset.name}</option>)}
    </select></label>
    <div className="calendar-actions">
     <button type="button" className="button secondary" disabled={!active} onClick={event=>{
      if(!active)return;
      apply(active.filters);event.currentTarget.closest('details')?.removeAttribute('open');
     }}>Применить</button>
     <button type="button" className="text-button" disabled={!active} onClick={()=>{
      store(JSON.stringify(presets.filter(preset=>preset!==active)));setSelected('');
     }}>Удалить</button>
    </div>
   </>}
   <form onSubmit={event=>{
    event.preventDefault();
    const label=name.trim();
    if(!label)return;
    store(JSON.stringify([...presets.filter(preset=>matchName(preset.name)!==matchName(label)),{name:label,filters:current}]));
    setSelected(label);setName('');
   }}>
    <label>Имя для текущих фильтров<input value={name} onChange={event=>setName(event.target.value)} maxLength={70} required/></label>
    <button className="button primary" disabled={!name.trim()}>{presets.some(preset=>matchName(preset.name)===matchName(name))?
     'Обновить фильтр':'Сохранить текущие'}</button>
   </form>
  </div>
 </details>;
}
