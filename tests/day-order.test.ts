import test from 'node:test';
import assert from 'node:assert/strict';
import {dayOrder} from '../shared/day-order.js';
import type {Task} from '../shared/types.js';

test('daily suggestions respect MSK midnight, appointments, priorities and future plans',()=>{
 const now=new Date('2026-12-27T21:15Z');
 const task=(id:string,fields:Partial<Task>={})=>({id,...fields}) as Task;
 const tasks=[task('later'),task('missed'),task('planned'),task('open'),
  task('late',{deadline:'2026-12-27T20:00Z'}),task('critical',{critical:true,deadline:'2026-12-28T15:00Z'}),
  task('normal',{deadline:'2026-12-28T12:00Z'}),task('fixed',{fixed_start:'2026-12-27T21:30Z'})];
 const order=dayOrder(tasks,{later:'2026-12-29',planned:'2026-12-28',missed:'2026-12-27',critical:'2026-12-29'},now);
 assert.deepEqual(order.queue.map(x=>x.task.id),['late','critical','normal','missed','planned','open']);
 assert.equal(order.next?.id,'fixed');
 assert.equal(order.until,15);
 const clash=dayOrder([task('fixed',{fixed_start:'2026-12-27T21:30Z',fixed_end:'2026-12-27T22:30Z'}),
  task('due',{deadline:'2026-12-27T22:00Z'})],{},now);
 assert.equal(clash.conflict?.task.id,'due');
 assert.equal(order.fixed,1);
 assert.equal(order.planned,1);
 assert.equal(order.extra,4);
});
