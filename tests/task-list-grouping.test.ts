import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import type {Task} from '../shared/types.js';
import {groupedTaskRows} from '../shared/task-list-grouping.js';

const task=(id:string,parent_id?:string)=>({id,parent_id,title:id} as Task);
const root=task('root'),child=task('child','root'),grandchild=task('grandchild','child'),outside=task('outside');
const index=new Map([root,child,grandchild,outside].map(task=>[task.id,task]));

test('parent grouping orders visible ancestors first and does not add filtered tasks',()=>{
 const group=(visible:Task[])=>groupedTaskRows(visible,index,'parent',()=>undefined);
 assert.deepEqual(group([outside,grandchild,child,root]).map(({task,depth})=>[task.id,depth]),
  [['root',0],['child',1],['grandchild',2],['outside',0]]);
 assert.deepEqual(group([grandchild]).map(({task,group})=>[task.id,group?.name]),[['grandchild','root']]);
});

test('epic grouping keeps every task once and keeps current order within each epic',()=>{
 const rows=groupedTaskRows([child,outside,root],index,'epic',id=>id==='outside'?undefined:{id:'epic',name:'Тема'});
 assert.deepEqual(rows.map(({task,group})=>[task.id,group?.name]),[['child','Тема'],['root','Тема'],['outside','Без эпика']]);
});
