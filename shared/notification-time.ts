import {businessDay} from './queues.js';

const dayMs=86_400_000;
const moscowMidnight=(date:Date)=>+new Date(businessDay(date)+'T00:00:00+03:00');
const moscowWeekday=(date:Date)=>new Date(businessDay(date)).getUTCDay();
const releaseHour=9;

export function isMoscowWeekend(date:Date){
 const day=moscowWeekday(date);
 return day===0||day===6;
}

export function weekendNoticeRelease(value:string){
 const date=new Date(value),day=moscowWeekday(date);
 return day===6||day===0?new Date(moscowMidnight(date)+(day===6?2:1)*dayMs+releaseHour*3_600_000).toISOString():null;
}

export function weekendNoticeWindow(now:Date){
 if(moscowWeekday(now)!==1)return null;
 const end=moscowMidnight(now);
 if(+now<end+releaseHour*3_600_000)return null;
 return {day:businessDay(now),start:new Date(end-2*dayMs).toISOString(),end:new Date(end).toISOString()};
}

export const weekendNoticeSql=(date:string)=>`extract(isodow FROM ${date} AT TIME ZONE 'Europe/Moscow') IN (6,7)`;
export const releasedNoticeSql=(date:string,now:string)=>`(NOT (${weekendNoticeSql(date)}) OR
 date_trunc('week',${date} AT TIME ZONE 'Europe/Moscow')+interval '7 days ${releaseHour} hours'<=${now} AT TIME ZONE 'Europe/Moscow')`;
