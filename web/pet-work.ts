import type {OwnerPetProgress} from '../shared/owner-pet.js';
import type {WorkQueue} from '../shared/work-queue.js';

export function petWork(queue:WorkQueue,unplannedIds:string[]=[]){
  const missing=new Set(unplannedIds);
  const own=[...queue.next,...queue.overdue,...queue.today,...queue.planned];
  const unplanned=own.filter(row=>missing.has(row.task.id)&&!row.pendingApproval&&row.task.status==='active'&&!row.task.fixed_start);
  const approvals=queue.next.filter(row=>row.action?.mine&&(
    row.action.kind==='decision'||row.action.kind==='review'||row.action.kind==='clarification'
  ));
  const assignments=own.filter(row=>row.needsAcceptance);
  const waiting=queue.waiting.filter(row=>row.pendingApproval||row.task.status==='review');
  return {unplanned,approvals,assignments,waiting};
}

export type PetMotion='still'|'wave'|'wink'|'sleep'|'look'|'paper'|'pile'|'clock'|'boil'|'pop'|'stamp'|'mail'|'celebrate'|'nod'|'stretch'|'sigh';
export function workMotion(late:number,unplanned:number,decisions:number):PetMotion{
  if(late>=5)return 'pop';
  if(late>=3)return 'boil';
  if(late)return 'clock';
  if(decisions)return 'stamp';
  if(unplanned>=5)return 'pile';
  return unplanned?'paper':'look';
}

export type PetStats=NonNullable<OwnerPetProgress['workStats']>;
export type PetCostume='plain'|'master'|'captain'|'ninja'|'space'|'gold'|'santa';
export type PetSkin={
  id:string; name:string; body:string; shade:string; shine:string;
  costume:PetCostume; metric:keyof PetStats; goal:number;
};

export const petSkins:PetSkin[]=[
  {id:'water',name:'Классика',body:'#49c9bc',shade:'#226578',shine:'#b2f3df',costume:'plain',metric:'delivered',goal:0},
  {id:'sprout',name:'ПЭТросток',body:'#d5924e',shade:'#7b4635',shine:'#ffce82',costume:'plain',metric:'delivered',goal:0},
  {id:'tarhun',name:'Тархун',body:'#4cb864',shade:'#156141',shine:'#beef82',costume:'plain',metric:'delivered',goal:1},
  {id:'lemon',name:'Лимонад',body:'#ffd94c',shade:'#b4621d',shine:'#fff6ac',costume:'plain',metric:'delivered',goal:3},
  {id:'cola',name:'Кола',body:'#884533',shade:'#481f29',shine:'#da8761',costume:'plain',metric:'onTime',goal:5},
  {id:'nuka',name:'Нюка-кола',body:'#743035',shade:'#361d2c',shine:'#ffae68',costume:'plain',metric:'onTime',goal:1},
  {id:'orange',name:'Фанта',body:'#ff912b',shade:'#bb481a',shine:'#ffdf77',costume:'plain',metric:'delivered',goal:10},
  {id:'berry',name:'Морс',body:'#de5969',shade:'#72264d',shine:'#ffadb3',costume:'plain',metric:'reviewed',goal:3},
  {id:'beer',name:'Пивко',body:'#eca32b',shade:'#8d4719',shine:'#ffe587',costume:'plain',metric:'onTime',goal:15},
  {id:'santa',name:'ПЭТя Мороз',body:'#70cbe6',shade:'#346489',shine:'#e0faff',costume:'santa',metric:'holiday',goal:1},
  {id:'master',name:'Мастер цеха',body:'#49c9bc',shade:'#226578',shine:'#b2f3df',costume:'master',metric:'delivered',goal:15},
  {id:'captain',name:'Капитан',body:'#55abda',shade:'#31436c',shine:'#c9faff',costume:'captain',metric:'reviewed',goal:10},
  {id:'ninja',name:'Ниндзя',body:'#7b76b9',shade:'#3c3564',shine:'#c5b7f4',costume:'ninja',metric:'onTime',goal:20},
  {id:'space',name:'ПЭТронавт',body:'#b2ddeb',shade:'#495d91',shine:'#eeffff',costume:'space',metric:'delivered',goal:50},
  {id:'gold',name:'Золотой',body:'#ffca54',shade:'#b36a21',shine:'#fff9ad',costume:'gold',metric:'onTime',goal:100},
];

export const countFor=(skin:PetSkin,stats?:PetStats)=>stats?.[skin.metric]??0;
export const availableSkin=(skin:PetSkin,stats?:PetStats)=>countFor(skin,stats)>=skin.goal;
export const skinRule={
  delivered:'Сдать или завершить задачи от коллег',
  onTime:'Сдать или завершить задачи от коллег в срок',
  reviewed:'Принять или вернуть результаты по своим поручениям',
  holiday:'Сдать или завершить задачу от коллеги с 20 декабря по 10 января',
};
