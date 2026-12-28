import {test} from 'node:test';
import assert from 'node:assert/strict';
import {taskCommand} from '../server/task-command.js';
import {parseVoiceIntent} from '../server/voice-intent.js';
import {bitrixLocalCode} from '../server/bitrix-local-code.js';

test('context commands distinguish the personal day and the deadline and refuse other targets',()=>{
 const now=new Date('2026-12-28T07:00:00Z');
 const command=(text:string)=>taskCommand(text,'18:00',now);
 assert.deepEqual(command('Запланируй выбранные задачи на завтра'),{type:'plan',date:'2026-12-29'});
 assert.deepEqual(command('Перенеси план на завтра'),{type:'plan',date:'2026-12-29'});
 assert.deepEqual(command('Перенеси крайний срок на пятницу в 16 часов, причина: встреча'),{type:'deadline',date:'2027-01-01T16:00',reason:'встреча'});
 assert.deepEqual(command('Закрой задачи результат: всё готово'),{type:'complete',reason:'всё готово'});
 assert.deepEqual(command('Комментарий: поставка согласована'),{type:'comment',reason:'поставка согласована'});
 assert.throws(()=>command('Закрой задачу 5500'));
 assert.throws(()=>command('Перенеси срок на потом'));
 assert.throws(()=>command('Запланируй на завтра в 15:00'));
 assert.equal(parseVoiceIntent('Запланируй задачу 2345 на завтра',now)?.values.plannedDay,'2026-12-29');
 assert.equal(parseVoiceIntent('Запланируй на завтра',now,'1234')?.id,'1234');
});

test('incoming classification preserves existing codes and uses recurrence and acceptance flags',()=>{
 assert.equal(bitrixLocalCode('РВБ* Поставка',false,false),'РВБ*');
 assert.equal(bitrixLocalCode('ЗМ# Поставка',false,true),'ЗМ#');
 assert.equal(bitrixLocalCode('Заявка #8 от клиента',false,true),'РПМ*');
 assert.equal(bitrixLocalCode('Поставка',false,true,{replicate:'Y'}),'ППМ*');
 assert.equal(bitrixLocalCode('Поставка',false,false),'РЗМ*');
 assert.equal(bitrixLocalCode('Поставка',true,null),'РЗМ*');
 assert.equal(bitrixLocalCode('Поставка',false,true,{},'ППМ*'),'ППМ*');
});
