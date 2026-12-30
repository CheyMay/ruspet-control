import {TableNavigation} from './TableNavigation.js';
import {Children,cloneElement,createContext,isValidElement,useContext,type ReactNode} from 'react';
import {RotateCcw} from 'lucide-react';
import {orderedItems} from './OrderedItems.js';
import {reorder} from './LayoutTools.js';
import {useRememberedFilter} from './remembered-filter.js';
import {TaskColumnHeader} from './TaskColumnHeader.js';

export const LayoutUser=createContext<string|undefined>(undefined);

export function readWidths(raw:string,min=90,max=640):Record<string,number>{
 try{
  return Object.fromEntries(Object.entries(JSON.parse(raw) as Record<string,number>)
   .filter(([,n])=>Number.isInteger(n)&&n>=min&&n<=max));
 }catch{return {};}
}

// These tables have a single header row. The same permutation applies to every row, including row headers.
export function DataTable({name,labels,defaults=[],children}:{name:string;labels:string[];defaults?:number[];children:ReactNode}){
 const user=useContext(LayoutUser);
 const [order,setOrder]=useRememberedFilter(user,'table.'+name+'.order','',true);
 const [raw,setRaw]=useRememberedFilter(user,'table.'+name+'.width','{}',true);
 const widths=readWidths(raw);
 const ids=labels.map(label=>encodeURIComponent(label));
 const columns=orderedItems(ids,order);
 const sizes=columns.map(id=>{
  const i=ids.indexOf(id);
  return widths[id]??defaults[i]??Math.max(116,Math.min(190,labels[i].length*7+40));
 });
 const update=(id:string,width?:number)=>setRaw(JSON.stringify({...widths,[id]:width}));
 const rows=Children.map(children,row=>{
  if(!isValidElement<{children:ReactNode}>(row)||row.type!=='tr')return row;
  const cells=Children.toArray(row.props.children);
  if(cells.length!==ids.length)return row;
  return cloneElement(row,{},columns.map(id=>cells[ids.indexOf(id)]));
 });
 return <><TableNavigation/><table className="layout-table data-table" style={{width:sizes.reduce((a,b)=>a+b,0)}}>
  {(order||raw!=='{}')&&<caption><button type="button" className="text-button" onClick={()=>{setOrder('');setRaw('{}');}}>
   <RotateCcw size={13}/> Сбросить столбцы</button></caption>}
  <thead><tr>{columns.map((id,i)=><TaskColumnHeader key={id} id={id} items={columns} width={sizes[i]}
   label={labels[ids.indexOf(id)]} move={(from,to)=>setOrder(reorder(columns,columns,from,to).join(','))}
   save={width=>update(id,width)} reset={()=>update(id)}>{labels[ids.indexOf(id)]}</TaskColumnHeader>)}</tr></thead>
  <tbody>{rows}</tbody>
 </table></>;
}
