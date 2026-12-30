import {useLayoutEffect,useRef,useState} from 'react';
import {ChevronLeft,ChevronRight} from 'lucide-react';

// Native scroll is still available. Mirror it at the top so a long list needs no vertical detour.
export function TableNavigation({tasks=false}:{tasks?:boolean}){
 const bar=useRef<HTMLDivElement>(null);
 const viewport=useRef<HTMLElement|null>(null);
 const [range,setRange]=useState({position:0,max:0});
 useLayoutEffect(()=>{
  const area=tasks?bar.current?.closest('.task-panel')?.querySelector<HTMLElement>('.task-table-scroll'):bar.current?.parentElement;
  const table=area?.querySelector('table');
  if(!area||!table)return;
  viewport.current=area;
  function refresh(){
   if(!area)return;
   const max=Math.max(0,area.scrollWidth-area.clientWidth);
   const position=Math.max(0,Math.min(max,Math.round(area.scrollLeft)));
   setRange(old=>old.max===max&&old.position===position?old:{position,max});
  }
  refresh();
  const resize=new ResizeObserver(refresh);
  resize.observe(area);resize.observe(table);
  area.addEventListener('scroll',refresh,{passive:true});
  return ()=>{resize.disconnect();area.removeEventListener('scroll',refresh);viewport.current=null;};
 },[tasks]);
 function move(direction:number){
  const area=viewport.current;
  if(area)area.scrollLeft+=direction*Math.max(80,Math.floor(area.clientWidth*.68));
 }
 const {max,position}=range;
 return <div ref={bar} className="column-navigation" hidden={max<2} role="group" aria-label="Прокрутка таблицы">
  <button type="button" className="icon-button" disabled={position<1} aria-label="Столбцы левее" onClick={()=>move(-1)}><ChevronLeft size={16}/></button>
  <input type="range" min={0} max={max} value={position} aria-label="Прокрутить столбцы"
   aria-valuetext={Math.round(100*position/(max||1))+'%'} onChange={event=>{const position=event.currentTarget.valueAsNumber;
    if(viewport.current)viewport.current.scrollLeft=position;
    setRange({...range,position});}}/>
  <button type="button" className="icon-button" disabled={position>=max-1} aria-label="Столбцы правее" onClick={()=>move(1)}><ChevronRight size={16}/></button>
 </div>;
}
