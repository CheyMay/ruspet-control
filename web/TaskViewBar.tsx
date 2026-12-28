import {useEffect,useRef,type ReactNode} from 'react';
import {X} from 'lucide-react';

export function ToolHeading({title}:{title:string}){
 return <div className="task-tool-heading">
  <strong>{title}</strong>
  <button className="icon-button" type="button" aria-label={'Закрыть · '+title} onClick={event=>{
   const panel=event.currentTarget.closest('details');
   if(panel){panel.open=false;panel.querySelector('summary')?.focus();}
  }}><X size={16}/></button>
 </div>;
}

// Only one task toolbar popover can be open at a time. Preserve its controls and draft between openings.
export function TaskViewBar({children}:{children:ReactNode}){
 const ref=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  const bar=ref.current!;
  const opened=()=>bar.querySelectorAll<HTMLDetailsElement>('details.work-filters[open]');
  function away(e:PointerEvent){
   const target=e.target;
   if(!(target instanceof Element)||target.closest('.search-filter-menu,.help-hint-popup'))return;
   for(const panel of opened())if(!panel.contains(target))panel.open=false;
  }
  function toggle(e:Event){
   const current=e.target;
   if(current instanceof HTMLDetailsElement&&current.open&&current.classList.contains('work-filters')){
    for(const panel of opened())if(panel!==current)panel.open=false;
   }
  }
  function close(e:KeyboardEvent){
   if(e.key!=='Escape'||e.defaultPrevented||bar.querySelector('.search-filter[data-open]'))return;
   for(const panel of opened()){
    e.preventDefault();e.stopPropagation();
    panel.open=false;panel.querySelector('summary')?.focus();
   }
  }
  bar.addEventListener('toggle',toggle,true);
  document.addEventListener('pointerdown',away,true);
  document.addEventListener('keydown',close);
  return()=>{
   bar.removeEventListener('toggle',toggle,true);
   document.removeEventListener('pointerdown',away,true);
   document.removeEventListener('keydown',close);
  };
 },[]);
 return <div ref={ref} className="task-view-bar">{children}</div>;
}
