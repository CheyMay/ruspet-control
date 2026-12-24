import type {Task} from './types.js';

export type TaskGrouping='none'|'parent'|'epic';
export type TaskListRow={task:Task;depth:number;group?:{id:string;name:string;parentId?:string}};

export function groupedTaskRows(tasks:Task[],available:ReadonlyMap<string,Task>,mode:TaskGrouping,
 epicFor:(id:string)=>{id:string;name:string}|undefined):TaskListRow[]{
 if(mode==='none')return tasks.map(task=>({task,depth:0}));
 if(mode==='epic'){
  const groups=new Map<string,TaskListRow[]>();
  const ungrouped:TaskListRow[]=[];
  for(const task of tasks){
   const group=epicFor(task.id);
   if(!group){ungrouped.push({task,depth:0});continue;}
   if(!groups.has(group.id))groups.set(group.id,[]);
   groups.get(group.id)!.push({task,depth:0,group});
  }
  if(ungrouped.length&&groups.size){
   for(const row of ungrouped)row.group={id:'no-epic',name:'Без эпика'};
  }
  return [...groups.values()].flat().concat(ungrouped);
 }
 const visible=new Set(tasks.map(task=>task.id));
 const groups=new Map<string,{name:string;parentId:string;roots:TaskListRow[];children:Map<string,TaskListRow[]>}>();
 const ungrouped:TaskListRow[]=[];
 const parents=new Set([...available.values()].flatMap(task=>task.parent_id?[task.parent_id]:[]));
 for(const task of tasks){
  if(!task.parent_id&&!parents.has(task.id)){ungrouped.push({task,depth:0});continue;}
  const ancestors:string[]=[];
  const seen=new Set([task.id]);
  let id=task.parent_id;
  while(id&&!seen.has(id)){
   seen.add(id);ancestors.push(id);
   id=available.get(id)?.parent_id;
  }
  if(id){ungrouped.push({task,depth:0});continue;}
  const root=ancestors.at(-1)??task.id;
  if(!groups.has(root))groups.set(root,{name:available.get(root)?.title??'Родительская задача',parentId:root,roots:[],children:new Map()});
  const group=groups.get(root)!;
  const row:TaskListRow={task,depth:ancestors.length,group:{id:root,name:group.name,parentId:root}};
  const parent=ancestors.find(id=>visible.has(id));
  if(!parent){group.roots.push(row);continue;}
  if(!group.children.has(parent))group.children.set(parent,[]);
  group.children.get(parent)!.push(row);
 }
 const result:TaskListRow[]=[];
 for(const {roots,children} of groups.values()){
  const stack=roots.slice().reverse();
  while(stack.length){
   const row=stack.pop()!;
   result.push(row);
   const linked=children.get(row.task.id)??[];
   for(let index=linked.length-1;index>=0;index--)stack.push(linked[index]);
  }
 }
 if(ungrouped.length&&result.length){
  for(const row of ungrouped)row.group={id:'no-parent',name:'Без родительской задачи'};
 }
 return result.concat(ungrouped);
}
