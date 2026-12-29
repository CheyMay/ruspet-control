import type {OwnerPetProgress} from './owner-pet.js';

export type PetStats=NonNullable<OwnerPetProgress['workStats']>;
export type PetRecipient={id:string;name:string;position:string;branch_id:string};
export type PetAccess={granted:string[];stats:PetStats};
export type PetCostume='plain'|'master'|'captain'|'ninja'|'space'|'gold'|'santa'|'chef'|'medic'|'barista'|'dj'|'web'|'trick'|'bat'|'dragon'|'mage'|'knight'|'ghost'|'shark';
export type PetSkin={
  id:string; name:string; body:string; shade:string; shine:string;
  series?:'Профессии'|'Герои'; trick?:string; costume:PetCostume; metric:keyof PetStats; goal:number;
};

export const petSkins:PetSkin[]=[
  {id:'water',name:'Классика',body:'#49c9bc',shade:'#226578',shine:'#b2f3df',costume:'plain',metric:'delivered',goal:0},
  {id:'petrovich',name:'ПЭТрович',body:'#84bd65',shade:'#32634a',shine:'#d9ef95',costume:'plain',metric:'delivered',goal:0},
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
  {id:'chef',name:'ПЭТ-шеф',body:'#f29a4f',shade:'#994735',shine:'#fff39e',costume:'chef',metric:'delivered',goal:0,
   series:'Профессии',trick:'Подкидывает блин на сковородке'},
  {id:'medic',name:'ПЭТдок',body:'#61ded4',shade:'#197b86',shine:'#cefff0',costume:'medic',metric:'delivered',goal:2,
   series:'Профессии',trick:'Проверяет пульс'},
  {id:'barista',name:'ПЭТ-латте',body:'#cd844c',shade:'#613342',shine:'#ffdb92',costume:'barista',metric:'onTime',goal:4,
   series:'Профессии',trick:'Рисует сердечко паром'},
  {id:'dj',name:'DJ ПЭТ',body:'#8763eb',shade:'#3d287f',shine:'#f2acff',costume:'dj',metric:'reviewed',goal:5,
   series:'Профессии',trick:'Качает бит в наушниках'},
  {id:'web',name:'ПЭТ-паук',body:'#15b9c9',shade:'#164262',shine:'#9effee',costume:'web',metric:'onTime',goal:8,
   series:'Герои',trick:'Спускает паучка на нитке'},
  {id:'trick',name:'ПЭТпул',body:'#e03866',shade:'#771d53',shine:'#ffab78',costume:'trick',metric:'delivered',goal:20,
   series:'Герои',trick:'Жонглирует крышками'},
  {id:'bat',name:'ПЭТмэн',body:'#554ca1',shade:'#272053',shine:'#ac9bff',costume:'bat',metric:'onTime',goal:25,
   series:'Герои',trick:'Расправляет крылья'},
  {id:'dragon',name:'ДракоПЭТ',body:'#63c966',shade:'#225242',shine:'#dbf58b',costume:'dragon',metric:'delivered',goal:35,
   series:'Герои',trick:'Выдыхает огонь'},
  {id:'mage',name:'ЧароПЭТ',body:'#5955cf',shade:'#29245f',shine:'#c4bfff',costume:'mage',metric:'onTime',goal:40,
   series:'Герои',trick:'Зажигает созвездие'},
  {id:'knight',name:'Сэр ПЭТ',body:'#84b4c7',shade:'#40537d',shine:'#e0ffff',costume:'knight',metric:'reviewed',goal:8,
   series:'Герои',trick:'Салютует мечом'},
  {id:'ghost',name:'ПЭТ-призрак',body:'#bfd9ff',shade:'#6264ac',shine:'#f3ffff',costume:'ghost',metric:'delivered',goal:7,
   series:'Герои',trick:'Вызывает двух привидений'},
  {id:'shark',name:'Акула продаж',body:'#32b5e3',shade:'#2c5082',shine:'#bbfbff',costume:'shark',metric:'onTime',goal:12,
   series:'Герои',trick:'Пускает кольца из пузырьков'},
  {id:'gold',name:'Золотой',body:'#ffca54',shade:'#b36a21',shine:'#fff9ad',costume:'gold',metric:'onTime',goal:100},
];

export const countFor=(skin:PetSkin,stats?:PetStats)=>stats?.[skin.metric]??0;
export const availableSkin=(skin:PetSkin,stats?:PetStats)=>countFor(skin,stats)>=skin.goal;
export const canWearSkin=(skin:PetSkin,stats:PetStats|undefined,holiday:boolean,granted:string[]=[])=>
  availableSkin(skin,stats)||granted.includes(skin.id)||(holiday&&skin.id==='santa');
export const skinRule={
  delivered:'Сдать или завершить задачи от коллег',
  onTime:'Сдать или завершить задачи от коллег в срок',
  reviewed:'Принять или вернуть результаты по своим поручениям',
  holiday:'Сдать или завершить задачу от коллеги с 20 декабря по 10 января',
};
