import assert from 'node:assert/strict';
import {test} from 'node:test';
import {parseVoiceIntent} from '../server/voice-intent.js';

const now=new Date('2026-12-02T11:00:00+03:00');

test('natural task commands keep recipients and deadlines out of the title',()=>{
 const commands=[
  ['Поставь мне задачу сверить договор до пятницы в 16 часов','сверить договор','себе','04.12.2026 16:00'],
  ['Поставь задачу на завтра себе сверить остатки','сверить остатки','себе','03.12.2026'],
  ['Создай для меня задачу «Договор на завтра»','Договор на завтра','себе',undefined],
  ['Создай задачу Ивану Петрову проверить документы к пятому декабря','проверить документы','Ивану Петрову','05.12.2026'],
  ['Поставь Лизе новую задачу отправить расчёт через два дня','отправить расчёт','Лизе','04.12.2026'],
  ['Поставь задачу сверить акт завтра себе','сверить акт','себе','03.12.2026'],
  ['Создай задачу себе сверить смету без срока','сверить смету','себе','без срока'],
  ['Поставь себе задачу сверить смету на следующей неделе','сверить смету','себе','на следующей неделе'],
  ['Заведи на меня задачу сверить отчёт до 15:30','сверить отчёт','себе','02.12.2026 15:30'],
  ['Поставь задачу себе поднять продажи до 15','поднять продажи до 15','себе',undefined],
 ] as const;
 for(const [text,title,assignee,deadline] of commands){
  const parsed=parseVoiceIntent(text,now);
  assert(parsed,text);
  assert.equal(parsed?.kind,'create_task',text);
  assert.deepEqual([parsed.values.title,parsed.values.assignee,parsed.values.deadline],[title,assignee,deadline],text);
 }
});
