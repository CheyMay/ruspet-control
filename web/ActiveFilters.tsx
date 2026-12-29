import {X} from 'lucide-react';
import {useState} from 'react';
import {readFilterSelection,writeFilterSelection} from './remembered-filter.js';

type Chip={label:string;clear:()=>void};
export const one=(label:string,value:string|null,clear:()=>void):Chip[]=>value?[{label:label+' · '+value,clear}]:[];
export const many=(label:string,raw:string,set:(next:string)=>void,describe:(id:string)=>string=id=>id,empty='all')=>{
 const ids=readFilterSelection(raw);
 return ids.map(id=>({label:label+' · '+describe(id),clear:()=>set(ids.length===1?empty:writeFilterSelection(ids.filter(x=>x!==id)))}));
};
export const shortDate=(iso:string)=>iso.split('-').reverse().join('.');
export function ActiveFilters({items,changed}:{items:Chip[];changed?:()=>void}){
 const [expanded,setExpanded]=useState(false);
 if(!items.length)return null;
 return <div className="criteria-row" role="group" aria-label="Применённые фильтры">
  {items.slice(0,expanded?items.length:5).map(({label,clear},i)=>
   <button type="button" className="criterion" key={i+label} title={'Убрать фильтр «'+label+'»'} aria-label={'Убрать '+label}
    onClick={()=>{clear();changed?.();}}><span>{label}</span><X size={14}/></button>)}
  {items.length>5&&<button type="button" className="text-button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
   {expanded?'Свернуть':'Ещё '+(items.length-5)}</button>}
 </div>;
}
