import {Check,ChevronDown,Minus,X} from 'lucide-react';
import {useEffect,useId,useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react';
import type {User} from '../shared/types.js';
import {departmentMembers,departmentPaths,type BitrixWorkDepartment} from '../shared/bitrix-staff.js';

type Option={value:string;label:string;hint?:string;members?:string[]};
type FilterOptions={
 label:string; caption?:string; required?:boolean;
 options:Option[]; empty?:Option; placeholder?:string; disabled?:boolean;
};
type FilterSelection={value:string;values?:never;onChange:(value:string)=>void}|
 {values:string[];value?:never;onChange:(values:string[])=>void};
type SearchFilterProps=FilterOptions&FilterSelection;

const normalize=(text:string)=>text.normalize('NFKC').toLocaleLowerCase('ru-RU').replace(/ё/g,'е');

export function matchesFilter(text:string,query:string){
 const words=normalize(query).trim().split(/\s+/).filter(Boolean);
 const candidate=normalize(text);
 return words.every(word=>candidate.includes(word));
}

export function SearchFilter(props:SearchFilterProps){
 const {label,caption,options,empty,placeholder='Начните вводить',disabled=false}=props;
 const id=useId();
 const input=useRef<HTMLInputElement>(null),list=useRef<HTMLUListElement>(null),activeOption=useRef<HTMLLIElement>(null);
 const control=useRef<HTMLDivElement>(null),menu=useRef<HTMLDivElement>(null);
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[highlight,setHighlight]=useState(-1);
 const expanded=open&&!disabled;
 const [onlyPicked,setOnlyPicked]=useState(false);
 const multi=props.values!==undefined;
 const selectedOnly=onlyPicked&&multi&&!!props.values?.length;
 const choices=empty?[empty,...options]:options;
 const selected=new Set(props.values??(props.value===empty?.value?[]:[props.value]));
 const picked=options.filter(option=>selected.has(option.value));
 const summary=selected.size>1?'Выбрано: '+selected.size:picked[0]?.label??(selected.size&&!selected.has('')?'Вне списка':'');
 useLayoutEffect(()=>{
  input.current?.setCustomValidity(props.required&&!picked.length?'Выберите вариант из списка.':'');
 },[props.required,picked.length]);
 const isSelected=(option:Option)=>option.value===empty?.value?!selected.size:option.members?option.members.every(member=>selected.has(member)):selected.has(option.value);
 const matches=expanded?(selectedOnly?picked:choices).filter(option=>!query||matchesFilter(option.label+' '+(option.hint??''),query)):[];
 const active=matches.length?Math.min(highlight,matches.length-1):-1;

 useLayoutEffect(()=>{
  const popup=menu.current,anchor=control.current;
  if(!expanded||!popup?.showPopover||!anchor)return;
  popup.showPopover();
  function place(){
   if(!popup||!anchor)return;
   const rect=anchor.getBoundingClientRect(),viewport=window.visualViewport;
   const left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0;
   const width=viewport?.width??window.innerWidth,height=viewport?.height??window.innerHeight;
   if(rect.bottom<top||rect.top>top+height){setOpen(false);return;}
   const popupWidth=Math.min(Math.max(rect.width,285),width-16);
   const below=top+height-rect.bottom-12,above=rect.top-top-12;
   const tools=popup.querySelector<HTMLElement>('.search-filter-tools')?.offsetHeight??0;
   const contentHeight=tools+Math.min(244,list.current?.scrollHeight||popup.scrollHeight);
   const down=below>=contentHeight||below>=above;
   popup.style.setProperty('--search-filter-list-height',Math.max(32,Math.min(242,(down?below:above)-tools-2))+'px');
   popup.style.width=popupWidth+'px';
   popup.style.left=Math.max(left+8,Math.min(rect.left,left+width-popupWidth-8))+'px';
   popup.style.top=Math.max(top+8,Math.min(down?rect.bottom+5:rect.top-popup.offsetHeight-5,top+height-popup.offsetHeight-8))+'px';
  }
  place();
  const observer=new ResizeObserver(place);
  observer.observe(anchor);
  observer.observe(popup);
  window.addEventListener('scroll',place,true);
  window.addEventListener('resize',place);
  window.visualViewport?.addEventListener('resize',place);
  window.visualViewport?.addEventListener('scroll',place);
  return()=>{
   observer.disconnect();
   if(popup.isConnected)popup.hidePopover();
   window.removeEventListener('scroll',place,true);
   window.removeEventListener('resize',place);
   window.visualViewport?.removeEventListener('resize',place);
   window.visualViewport?.removeEventListener('scroll',place);
  };
 },[expanded,matches.length]);

 useEffect(()=>{
  const area=list.current,row=activeOption.current;
  if(!expanded||!area||!row)return;
  if(row.offsetTop<area.scrollTop)area.scrollTop=row.offsetTop;
  else if(row.offsetTop+row.offsetHeight>area.scrollTop+area.clientHeight)area.scrollTop=row.offsetTop+row.offsetHeight-area.clientHeight;
 },[active,expanded,query]);

 function reveal(){
  if(disabled||expanded)return;
  setQuery('');setOnlyPicked(false);setHighlight(choices.findIndex(isSelected));setOpen(true);
 }
 function close(){setOnlyPicked(false);setOpen(false);setQuery('');setHighlight(-1);}
 function pick(option:Option){
  if(props.values!==undefined){
   if(query)input.current?.select();
   if(option.value===empty?.value){props.onChange([]);setQuery('');setOnlyPicked(false);setHighlight(-1);return;}
   if(option.members){
    const members=new Set(option.members);
    props.onChange(isSelected(option)?props.values.filter(value=>!members.has(value)):[...new Set([...props.values,...members])]);
    return;
   }
   props.onChange(selected.has(option.value)?props.values.filter(value=>value!==option.value):[...props.values,option.value]);
   return;
  }
  close();
  if(option.value!==props.value)props.onChange(option.value);
 }
 function onKey(event:KeyboardEvent<HTMLInputElement>){
  if(event.nativeEvent.isComposing)return;
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){
   event.preventDefault();
   if(!expanded){reveal();return;}
   const offset=event.key==='ArrowDown'?1:-1;
   const next=active<0&&offset<0?matches.length-1:active+offset;
   setHighlight(Math.max(0,Math.min(matches.length-1,next)));
  }else if(event.key==='Enter'){
   event.preventDefault();
   if(!expanded){reveal();return;}
   const option=matches[active>=0?active:0];
   if(option)pick(option);
  }else if(event.key==='Escape'&&expanded){
   event.preventDefault();event.stopPropagation();close();
  }else if(!expanded&&event.key.length===1&&!event.ctrlKey&&!event.altKey&&!event.metaKey){
   event.preventDefault();setOpen(true);setQuery(event.key);setHighlight(0);
  }else if(!expanded&&empty&&(event.key==='Backspace'||event.key==='Delete')){
   event.preventDefault();pick(empty);
  }
 }

 return <div className="search-filter" data-open={expanded||undefined} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))close();}}>
  {caption&&<label className="search-filter-caption" htmlFor={id}>{caption}</label>}
  <div className="search-filter-control" ref={control}>
   <input ref={input} id={id} type="text" role="combobox" aria-label={label} aria-expanded={expanded}
    aria-controls={expanded?id+'-list':undefined} aria-activedescendant={expanded&&active>=0?id+'-option-'+active:undefined}
    aria-autocomplete="list" aria-required={props.required||undefined} autoComplete="off" spellCheck={false} disabled={disabled}
    value={expanded?query:summary} placeholder={expanded?placeholder:empty?.label??placeholder}
    title={!expanded&&picked.length?picked.map(option=>option.label).join(', '):undefined} onFocus={reveal} onClick={reveal} onKeyDown={onKey}
    onChange={event=>{
     event.stopPropagation();
     setOpen(true);setQuery(event.target.value);setHighlight(0);
    }}/>
   {empty&&selected.size>0&&<button type="button" tabIndex={-1} className="search-filter-button" disabled={disabled}
    aria-label={'Сбросить фильтр «'+label+'»'} onMouseDown={event=>event.preventDefault()} onClick={()=>pick(empty)}><X size={14}/></button>}
   <button type="button" tabIndex={-1} className="search-filter-button" disabled={disabled}
    aria-label={'Открыть варианты «'+label+'»'} onMouseDown={event=>event.preventDefault()}
    onClick={()=>{if(expanded){close();return;}input.current?.focus({preventScroll:true});reveal();}}><ChevronDown size={16}/></button>
  </div>
  {expanded&&<div className="search-filter-menu" ref={menu} popover="manual">
   {multi&&<div className="search-filter-tools" onMouseDown={e=>e.preventDefault()}>
    <button type="button" disabled={!selected.size} aria-pressed={selectedOnly}
     onClick={()=>{setOnlyPicked(!selectedOnly);setQuery('');setHighlight(-1);list.current?.scrollTo(0,0);}}>
     {selectedOnly?'Все варианты':'Выбранные · '+selected.size}</button>
    {selected.size>0&&<button type="button" onClick={()=>{props.onChange([]);setOnlyPicked(false);setQuery('');setHighlight(-1);}}>Снять все</button>}
    <button type="button" onClick={close}>Готово</button>
   </div>}
   <ul id={id+'-list'} ref={list} role="listbox" aria-label={label} aria-multiselectable={props.values!==undefined||undefined}>
    {matches.map((option,index)=><li ref={active===index?activeOption:undefined} key={option.value} id={id+'-option-'+index}
     role="option" aria-selected={isSelected(option)} className={`${active===index?'highlighted':''}${props.values!==undefined&&option.value!==empty?.value?' search-filter-multi-option':''}`}
     onMouseDown={event=>event.preventDefault()} onClick={()=>pick(option)}>
     {props.values!==undefined&&option.value!==empty?.value&&<span aria-hidden="true" className="search-filter-check">{isSelected(option)?<Check size={12}/>:option.members?.some(m=>selected.has(m))?<Minus size={12}/>:null}</span>}
     <span>{option.label}{option.hint&&<small>{option.hint}</small>}</span>
    </li>)}
   </ul>
   {!matches.length&&<p className="search-filter-empty" role="status">Ничего не найдено</p>}
  </div>}
 </div>;
}

// Keep native FormData and form resets when replacing a single-person select.
export function FormEmployee({people,name,label,initial='',disabled=false,required=false,empty='Выберите сотрудника',caption=true}:{
 people:EmployeeFilterProps['people'];name:string;label:string;initial?:string;disabled?:boolean;required?:boolean;empty?:string;caption?:boolean;
}){
 const field=useRef<HTMLInputElement>(null);
 const [id,setId]=useState(initial);
 useEffect(()=>{
  const form=field.current?.form,reset=()=>setId(initial);
  form?.addEventListener('reset',reset);
  return()=>form?.removeEventListener('reset',reset);
 },[initial]);
 return <>
  <input type="hidden" name={name} ref={field} disabled={disabled} value={people.some(u=>u.id===id)?id:''}/>
  <EmployeeFilter label={label} caption={caption?label:undefined} value={id} onChange={setId} people={people}
   required={required} disabled={disabled} empty={{value:'',label:empty}}/>
 </>;
}

type EmployeeFilterProps=Omit<FilterOptions,'options'>&FilterSelection&{
 people:Pick<User,'id'|'name'|'branch_id'|'position'|'bitrix_departments'>[];
 departments?:boolean;departmentTree?:BitrixWorkDepartment[];
};

export function EmployeeFilter({people,departments=false,departmentTree,...props}:EmployeeFilterProps){
 const uniquePeople=[...new Map(people.map(person=>[person.id,person])).values()];
 const paths=departmentPaths(departmentTree??uniquePeople.flatMap(person=>person.bitrix_departments??[]));
 const groups=departments&&props.values!==undefined?[...departmentMembers(uniquePeople,paths)].map(([id,members])=>{
  const path=paths.get(id)!;
  return {value:'bitrix:'+id,label:path.at(-1)!.name!,hint:[...path.slice(0,-1).map(node=>node.name),members.size+' чел.'].join(' · '),
   members:[...members]};
 }).sort((a,b)=>a.label.localeCompare(b.label,'ru')||a.hint.localeCompare(b.hint,'ru')):[];
 const employees=uniquePeople.map(person=>{
  const membership=[...new Set((person.bitrix_departments??[]).flatMap(department=>{
   const path=paths.get(department.id);
   return path?[path.map(node=>node.name).join(' › ')]:[];
  }))];
  return {value:person.id,label:person.name,hint:[person.position,...(membership.length?membership:[person.branch_id])].filter(Boolean).join(' · ')};
 });
 return <SearchFilter placeholder="Имя или подразделение" {...props} options={[...groups,...employees]}/>;
}
