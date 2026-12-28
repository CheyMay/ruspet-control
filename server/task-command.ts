import {parseVoiceIntent} from './voice-intent.js';
import {parseMoscowInput} from './bot-voice-actions.js';
import {assert} from './domain.js';
import {moscowClock} from '../shared/personal-calendar.js';

// Parsing never selects a task. The user supplies the selection in the workspace.
export function taskCommand(text:string,defaultTime:string,now=new Date()){
 const cleaned=text.trim()
  .replace(/^(перенеси|перенести|сдвинь)\s+(?:новый\s+)?крайний срок/iu,'$1 срок')
  .replace(/^(добавь комментарий|комментарий|запланируй|перепланируй|заверши|закрой|сдай|перенеси(?: срок| план)?)\s+(?:(?:в|к|для|по)\s+)?(?:(?:все|всех|этой|эту|эти|выбранные|выбранным|выбранных|отмеченные)\s+)*задач(?:ам|ах|и|у|е)?(?=[\s,.:]|$)/iu,'$1')
  .replace(/^(перенеси|перенести|сдвинь)\s+крайний срок/iu,'$1 срок')
  .replace(/^(закрой|сдай|заверши)[\s,.:—–-]+результат[\s:—–-]+/iu,'$1 ');
 const draft=parseVoiceIntent(cleaned,now,'selection');
 assert(draft?.id==='selection'&&!draft.lookup,400,'Назовите действие без номера. Оно будет применено только к отмеченным задачам.');
 const {kind,values}=draft;
 if(kind==='edit_personal_plan'){
  assert(values.plannedDay,400,'Для плана назовите день без времени. Например, «Запланируй на завтра».');
  return {type:'plan',date:values.plannedDay} as const;
 }
 if(kind==='deadline'){
  const date=values.deadline||values.dueDay;
  assert(date,400,'Уточните новый крайний срок. Например, «Перенеси срок на пятницу в 16 часов».');
  return {type:'deadline',date:moscowClock(parseMoscowInput(date,now,{defaultTime})),reason:values.reason||''} as const;
 }
 assert(kind==='submit'||kind==='comment',400,'Можно запланировать день, перенести срок, добавить комментарий или сдать результат.');
 assert(kind!=='comment'||values.comment?.trim(),400,'Продиктуйте текст после слова «комментарий».');
 return {type:kind==='submit'?'complete':'comment',reason:values.comment??''} as const;
}
