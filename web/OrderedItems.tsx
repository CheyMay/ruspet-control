import {ArrowDown,ArrowUp} from 'lucide-react';

export function orderedItems<T extends string>(all:readonly T[],saved:string){
 const valid=new Set<string>(all);
 return [...new Set([...saved.split(',').filter((id):id is T=>valid.has(id)),...all])];
}

export function OrderedItems<T extends string>({items,labels,move,visible,toggle}:{
 items:T[];labels:Record<T,string>;move:(order:T[])=>void;visible?:ReadonlySet<T>;toggle?:(id:T)=>void;
}){
 const reorder=(index:number,offset:number)=>{
  const next=items.slice();
  [next[index],next[index+offset]]=[next[index+offset],next[index]];
  move(next);
 };
 return <ul className="display-order">{items.map((id,index)=><li key={id}>
  {toggle?<label><input type="checkbox" checked={visible?.has(id)} onChange={()=>toggle(id)}/> {labels[id]}</label>:<span>{labels[id]}</span>}
  <button type="button" className="icon-button" disabled={!index} aria-label={'Выше · '+labels[id]} onClick={()=>reorder(index,-1)}><ArrowUp size={15}/></button>
  <button type="button" className="icon-button" disabled={index===items.length-1} aria-label={'Ниже · '+labels[id]} onClick={()=>reorder(index,1)}><ArrowDown size={15}/></button>
 </li>)}</ul>;
}
