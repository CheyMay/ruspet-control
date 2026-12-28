import type {ReactNode} from 'react';
import {MoveGrip,ResizeGrip,type Placement} from './LayoutTools.js';

export function TaskColumnHeader<T extends string>({width,sort,save,reset,children,...placement}:Placement<T>&{
 width:number;sort?:'ascending'|'descending';save:(width:number)=>void;reset:()=>void;children:ReactNode;
}){
 return <th scope="col" data-place={placement.id} style={{width}} aria-sort={sort}>
  <MoveGrip {...placement}>{children}</MoveGrip>
  <ResizeGrip label={placement.label} min={90} max={640} value={width} save={save} reset={reset}/>
 </th>;
}
