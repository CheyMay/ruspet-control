const moscowOffset=3*60*60*1000;

function afterMonths(now:Date,months:number){
 const inMoscow=new Date(+now+moscowOffset);
 const day=inMoscow.getUTCDate();
 inMoscow.setUTCDate(1);
 inMoscow.setUTCMonth(inMoscow.getUTCMonth()+months);
 const monthEnd=new Date(Date.UTC(inMoscow.getUTCFullYear(),inMoscow.getUTCMonth()+1,0)).getUTCDate();
 inMoscow.setUTCDate(Math.min(day,monthEnd));
 return +inMoscow-moscowOffset;
}

export function deadlinePolicy(deadline:string|null|undefined,now=new Date()):'normal'|'explanation'|'excessive'{
 if(!deadline)return 'normal';
 const time=Date.parse(deadline);
 if(time>afterMonths(now,6))return 'excessive';
 return time>afterMonths(now,3)?'explanation':'normal';
}

export function delegatedDeadlineLimit(base:string){
 return new Date(afterMonths(new Date(base),1)).toISOString();
}

export function needsDelegationDeadlineReason(base:string,deadline:string){
 return Date.parse(deadline)-Date.parse(base)>5*86_400_000;
}
