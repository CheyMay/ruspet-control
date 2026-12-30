import {useEffect,useRef} from 'react';
import {costumeArt} from './pet-costumes.js';
import type {PetSkin} from '../shared/pet-skins.js';
import type {PetMotion} from './pet-work.js';

const ink='#152835',cream='#fff0c8',peach='#edb985',white='#ffffed',coral='#f46457';
const gold='#ffc655',yellow='#fff094',brown='#874839',blue='#4c6a9c',steel='#9dbdca';

type Portrait={skin:PetSkin;motion?:PetMotion;fill?:number;winter?:boolean};
function paint(ctx:CanvasRenderingContext2D,{skin,motion='still',fill=0,winter=false}:Portrait,phase:number,seconds=0){
 const {costume:suit,body:teal,shade:deep,shine:glass}=skin;
 const sprout=skin.id==='sprout';
 const nuka=skin.id==='nuka',cherry='#e63237',cherryShade='#8b172b',ice='#89faff';
 const box=(x:number,y:number,w:number,h:number,color:string)=>{
  ctx.fillStyle=color;
  ctx.fillRect(Math.round(x),Math.round(y),w,h);
 };
 const panel=(x:number,y:number,w:number,h:number,color:string,edge=ink)=>{
  box(x+2,y,w-4,h,edge);box(x,y+2,w,h-4,edge);box(x+1,y+1,w-2,h-2,edge);
  box(x+2,y+2,w-4,h-4,color);box(x+3,y+1,w-6,1,color);
 };
 const dot=(x:number,y:number,c:string)=>{box(x-1,y,3,1,c);box(x,y-1,1,3,c);};
 const moving=phase>0&&phase<1;
 const blast=motion==='pop',heat=motion==='boil'||blast,joy=motion==='celebrate';
 const t=moving?phase*1.6:seconds*.48,pulse=moving?Math.sin(phase*Math.PI):0;
 const fly=blast?pulse:0;
 const wobble=heat?Math.round(pulse*Math.sin(t*21)):0;
 const handsUp=blast||joy||motion==='pile'||motion==='stretch';
 const breath=Math.round(1.5*Math.cos(seconds*2.35)-1.5);
 const bob=joy?-Math.abs(Math.round(6*Math.sin(t*4))):breath+Math.round(pulse*(motion==='nod'||motion==='sigh'?2:-2));
 ctx.clearRect(0,0,72,90);
 ctx.save();
 ctx.translate(36,86);
 const frame=(color:string,shade:string,light:string)=>{
  box(-17,-34,34,27,ink);box(-15,-37,30,33,ink);box(-13,-39,26,37,ink);
  box(-10,-42,20,40,ink);box(-8,-46,16,5,ink);box(-16,-28,32,24,ink);
  box(-14,-7,28,6,ink);box(-12,-5,24,5,ink);
  box(-15,-33,30,25,shade);box(-13,-36,26,31,shade);box(-11,-38,22,34,shade);
  box(-9,-40,18,36,shade);box(-6,-45,12,8,shade);box(-13,-8,26,5,shade);
  box(-14,-32,25,23,color);box(-12,-35,22,30,color);box(-10,-37,18,32,color);
  box(-7,-40,13,35,color);box(-5,-44,8,6,light);
  box(-8,-39,4,3,light);box(-11,-36,4,2,light);box(-13,-34,3,8,light);
  box(-12,-11,2,5,light);box(-12,-5,20,1,light);
 };
 const mitten=(x:number,y:number)=>{
  panel(x-3,y-3,8,8,cream);box(x-1,y-2,3,2,white);
 };
 const art=skin.series?costumeArt(skin,{box,panel,dot},motion,phase,breath):null;
 const cap=(x:number,y:number)=>{
  if(art){art.hat(x,y);return;}
  if(skin.id==='petrovich'){
   panel(x-11,y-10,22,12,'#dc9c40');box(x-8,y-10,16,2,'#ffe899');
   for(let i=-8;i<=8;i+=4)box(x+i,y-8,2,4,'#ffda68');
   box(x-10,y-4,20,4,'#a13e30');
   panel(x-20,y-1,40,6,'#efbb50');box(x-17,y,34,1,cream);
   for(let i=-16;i<=16;i+=4)box(x+i,y+2,2,2,'#bd722a');
   box(x+8,y-6,2,4,deep);box(x+10,y-8,4,3,teal);
  }else if(suit==='santa'||winter){
   panel(x-10,y-7,20,10,coral);
   box(x-6,y-11,13,6,ink);box(x-5,y-10,11,6,coral);
   box(x+3,y-9,9,4,coral);panel(x+8,y-8,7,7,white);
   panel(x-12,y-2,24,6,white);box(x-9,y+1,18,1,steel);
  }else if(nuka){
   panel(x-12,y-7,24,10,cherryShade);
   box(x-10,y-5,20,5,cherry);box(x-8,y-6,16,1,cream);box(x-8,y-5,4,1,white);
   for(let dx=-9;dx<=9;dx+=3)box(x+dx,y-2,1,4,ink);
   box(x-10,y-3,20,1,'#ff8360');box(x-7,y+2,14,1,glass);
  }else if(suit==='gold'){
   panel(x-11,y-6,22,10,gold);
   for(const dx of [-9,0,9]){
    box(x+dx-2,y-11,5,8,ink);box(x+dx-1,y-10,3,7,yellow);
    dot(x+dx,y-11,coral);
   }
   box(x-2,y-3,5,4,coral);
  }else if(suit==='master'){
   panel(x-11,y-8,22,11,gold);box(x-7,y-10,14,4,ink);box(x-6,y-9,11,5,gold);
   box(x-2,y-10,5,11,brown);box(x-1,y-10,3,10,yellow);box(x+7,y-5,2,6,'#e28b38');
   panel(x-14,y-2,28,6,gold);box(x-11,y,20,1,yellow);
  }else if(suit==='captain'){
   panel(x-15,y-4,30,8,ink);panel(x-12,y-8,24,11,'#344368');
   box(x-9,y-11,18,4,ink);box(x-6,y-13,12,4,ink);box(x-7,y-9,14,5,'#344368');
   box(x-12,y-2,24,2,gold);box(x-3,y-9,7,5,cream);box(x-2,y-5,5,2,cream);
   box(x-2,y-7,1,2,ink);box(x+2,y-7,1,2,ink);
  }else if(suit==='ninja'){
   panel(x-11,y-7,22,10,ink);box(x-9,y-4,18,4,coral);box(x-3,y-5,6,6,steel);box(x-1,y-4,2,4,ink);
   box(x+9,y-2,6,4,coral);box(x+12,y-5,6,3,coral);box(x+17,y-8,3,4,coral);
  }else if(suit==='space'){
   panel(x-10,y-7,20,11,white);box(x-5,y-5,10,3,blue);
   box(x+6,y-12,2,7,ink);box(x+5,y-14,4,4,coral);
  }else{
   panel(x-10,y-7,20,11,deep);box(x-8,y-5,16,6,teal);box(x-7,y-6,13,2,glass);
   for(let p=-6;p<7;p+=3)box(x+p,y-4,1,5,deep);
   box(x-9,y+2,18,1,glass);
  }
 };
 ctx.save();
 if(motion==='chill'){
  for(let i=0;i<20;i++){
   box(-30+i,-36+i*2,4,4,ink);box(-29+i,-36+i*2,2,2,gold);
   box(-24+i*2,-1-i,3,3,steel);
  }
  box(-25,-8,51,4,ink);box(-24,-8,49,2,coral);
 }
 const lean=motion==='peek'?Math.round(pulse*8):motion==='look'||motion==='wave'||motion==='wink'?Math.round(pulse*3):0;
 ctx.translate(wobble+lean,bob);
 art?.back();
 if(sprout){
  // The ribbed cap is the planter. The trunk bends independently of its base.
  ctx.save();ctx.translate(-wobble-lean,-bob);
  panel(-14,-16,28,17,'#20767b');
  box(-11,-13,19,11,'#3ab5a5');
  for(let i=-9;i<11;i+=4)box(i,-10,2,7,i>6?'#185664':'#218b8a');
  panel(-17,-18,34,8,'#54dfbc');box(-13,-16,19,2,'#acffdb');
  box(-4,-9,8,6,cream);box(-2,-8,4,4,'#308779');
  ctx.restore();
  for(const side of [-1,1]){
   const wave=motion==='wave'&&side===1;
   const lift=wave?-33+Math.round(Math.sin(phase*Math.PI*6)*4):handsUp?-34:-21;
   for(const [w,color] of [[7,ink],[3,deep]] as const){
    for(let i=0;i<=14;i++){
     const x=side*(5+i),y=-21+(lift+21)*i/14+Math.sin(i*.22)*3;
     box(x-(w-1)/2,y-(w-1)/2,w,w,color);
    }
   }
   panel(side*20-4,lift-4,9,9,teal);
   box(side*20-2,lift-2,3,2,glass);
   box(side*20-1,lift-6,3,4,deep);
   box(side*20+side*2-1,lift-8,4,3,'#9bda49');
  }
  panel(-8,-34,16,19-bob,deep);box(-5,-28,8,11-bob,teal);
  box(-4,-23,2,5-bob,glass);box(1,-26,2,6,deep);
  ctx.translate(0,-14);
  panel(-17,-36,34,22,deep);
  for(const [x,y,w] of [[-16,-39,8],[-10,-36,9],[-4,-43,10],[4,-38,8],[9,-41,7]]){
   box(x,y,w,-29-y,ink);box(x+1,y+2,w-2,-30-y,teal);
   box(x+1,y+2,w-2,2,glass);box(x+2,y+5,1,3,deep);
  }
  box(-15,-32,29,14,teal);box(-12,-19,23,3,teal);
  box(-14,-30,2,6,glass);box(11,-28,2,5,deep);box(6,-35,1,5,deep);
  box(-13,-23,4,2,coral);box(9,-23,4,2,coral);
 }else{
 if(suit==='space'){
  for(const side of [-1,1]){
   panel(side*17-4,-28,9,24,steel);
   box(side*17-2,-23,5,11,blue);
   if(moving){box(side*17-2,-4,4,7+Math.round(pulse*2),gold);box(side*17-1,-3,2,5,white);}
  }
 }
 if(suit==='ninja'){
  for(let i=0;i<13;i++)box(9+i,-30-i,3,3,i<6?steel:ink);
  for(let i=0;i<14;i++)box(-12-i,-18+Math.sin(t*4+i/3)*2,2,4,coral);
 }
 for(const side of [-1,1]){
  const y=motion==='wave'&&side===1?-31+Math.round(Math.sin(phase*Math.PI*6)*5):handsUp?-29+Math.round(Math.sin(t*8)*2*side):-16+Math.round(pulse*side)-breath;
  box(side*17-2,Math.min(y,-21),6,Math.abs(y+21)+4,ink);box(side*18-1,Math.min(y,-20),3,Math.abs(y+20)+2,deep);
  if(skin.id==='petrovich'&&side===-1){
   const lift=handsUp?6:0;
   box(-26,-33-lift,4,32,ink);box(-25,-33-lift,2,30,'#bf743a');
   for(const x of [-30,-25,-20]){
    box(x,-45-lift,3,13,ink);box(x+1,-44-lift,1,12,'#d7e5ed');
   }
   panel(-30,-34-lift,13,5,'#abc3d4');
   box(-25,y-1,8,4,ink);mitten(-23,y);
  }else mitten(side*20,y);
  panel(side*8-5,-5,11,7,suit==='space'?white:deep);
 }
 frame(teal,deep,glass);
 const liquid=Math.round(fill*32);
 box(-10,-5-liquid,20,liquid,deep);
 box(-10,-6-liquid,20,1,glass);
 if(skin.id==='beer'){
  box(-10,-37,20,5,cream);
  box(-5,-41,10,5,white);
  box(-9,-39,8,4,white);
 }
 if(art){
  art.uniform();
 }else if(skin.id==='petrovich'){
  panel(-13,-12,26,10,'#335781');
  for(const x of [-10,6]){
   box(x,-17,5,11,ink);box(x+1,-16,3,9,'#569bd0');box(x+1,-11,3,3,'#ffcf53');
  }
  box(-4,-9,8,4,'#517daf');box(-4,-9,8,1,cream);
 }else if(suit==='master'){
  panel(-14,-17,28,14,'#335582');box(-11,-17,4,10,blue);box(7,-17,4,10,blue);
  box(-10,-14,2,2,yellow);box(8,-14,2,2,yellow);box(-4,-12,8,6,ink);box(-3,-11,6,4,blue);
  if(!handsUp){box(20,-23,3,14,ink);box(21,-22,1,11,steel);box(18,-25,7,4,ink);box(19,-26,2,4,steel);box(23,-26,2,4,steel);}
 }else if(suit==='captain'){
  box(-14,-15,28,10,ink);box(-12,-15,24,4,coral);box(-4,-12,8,6,gold);box(-2,-11,4,4,ink);
 }else if(suit==='ninja'){
  box(-14,-17,28,11,ink);box(-15,-18,30,4,coral);box(4,-14,3,8,brown);box(5,-11,2,3,gold);
 }else if(suit==='space'){
  panel(-15,-18,30,15,white);panel(-8,-15,16,10,steel);box(-5,-12,5,3,blue);box(2,-12,3,3,coral);
  panel(-20,-40,40,26,white);panel(-18,-38,36,22,blue);box(-14,-36,20,2,glass);
 }else{
  box(-14,-14,28,2,deep);box(-14,-10,28,2,deep);box(-11,-13,4,1,glass);box(-10,-9,3,1,glass);
  if(suit==='santa'){
   box(-16,-17,32,5,coral);box(6,-15,6,13,coral);box(6,-5,6,3,white);
   for(let x=-12;x<14;x+=8)box(x,-17,2,5,cream);
  }else if(nuka){
   for(const side of [-1,1]){
    for(let i=0;i<5;i++)box(side>0?13:-(15+i),-13+i*2,2+i,2,ink);
    for(let i=0;i<4;i++)box(side>0?14:-(15+i),-11+i*2,1+i,2,cherry);
    for(let i=0;i<3;i++)box(side*(4+i*3)-1,-39+i*2,2,4,glass);
    box(side*9-1,-9,2,5,glass);
   }
   box(-14,-15,28,8,cherryShade);box(-12,-15,24,7,cherry);
   for(const dx of [-11,6]){box(dx,-13,6,1,cream);box(dx+1,-11,4,1,cream);}
   // A miniature atomic badge in the label. The electron stays clear of the face.
   for(const tilt of [-1,1])for(let i=-3;i<=3;i++)box(i,tilt*i-11,2,1,cream);
   box(-1,-12,3,3,ice);box(0,-11,1,1,white);
  }else if(skin.id==='cola'){
   box(-14,-16,28,10,coral);
   for(let x=-12;x<10;x+=3)box(x,-11-Math.sin(x/4)*2,4,2,white);
  }else if(skin.id==='berry'){
   box(-5,-15,6,6,'#ef5989');box(0,-12,6,6,'#be2259');box(-1,-16,4,3,'#77c873');
  }else if(skin.id==='tarhun'){
   box(-1,-12,2,7,'#b9ed73');
   box(-6,-14,4,3,'#b9ed73');box(-5,-12,4,3,'#83d858');
   box(2,-13,4,3,'#d7f996');box(1,-11,4,3,'#a8e565');
  }else if(skin.id==='lemon'||skin.id==='orange'){
   panel(-6,-15,12,10,skin.body,cream);
   box(-1,-13,2,6,cream);box(-4,-11,8,2,cream);
  }else if(skin.id==='beer'){
   box(-4,-15,9,8,gold);box(-4,-15,9,3,white);box(4,-13,4,4,cream);
  }else if(suit==='gold'){
   dot(-6,-11,cream);dot(6,-10,cream);
  }
 }
 panel(-17,-33,34,18,heat?'#ffe7bc':cream);
 box(-14,-31,28,1,white);box(-14,-18,28,1,peach);
 box(-13,-23,4,2,'#ef917b');box(9,-23,4,2,'#ef917b');
 }
 art?.face();
 const blink=motion==='sleep'||(moving?phase>.37&&phase<.46:seconds%3.8>3.6);
 const glance=seconds%8;
 for(const side of [-1,1]){
  const x=side*7+(moving?0:glance>2&&glance<3?-2:glance>5&&glance<6?2:0);
  if(joy||moving&&motion==='look'&&!blink){
   box(x-2,-26,5,2,ink);box(x-3,-25,2,2,ink);box(x+2,-25,2,2,ink);
  }else if(suit==='captain'&&side===-1){
   panel(-12,-29,10,8,ink);box(-14,-30,6,2,ink);box(-4,-28,11,1,ink);
  }else if(motion==='wink'?side===1&&phase>.2&&phase<.66:blink){
   box(x-2,-24,5,1,ink);
  }else{
   box(x-2,-28,4,6,ink);box(x-1,-28,2,2,white);
   if(heat){box(x+side*2-2,-30,5,1,ink);box(x-side*2-1,-31,4,1,ink);}
  }
 }
 if(heat){panel(-4,-24,8,8,ink);box(-2,-20,4,2,coral);}
 else if(motion==='pile'||motion==='clock'||motion==='sigh')box(-3,-21,6,2,ink);
 else{box(-2,-21,4,2,ink);box(-3,-22,1,2,ink);box(2,-22,1,2,ink);}
 if(suit==='ninja'){box(-14,-21,28,4,ink);box(-10,-21,10,1,blue);}

 if(motion==='chill'){
  box(-14,-31,28,2,ink);
  for(const x of [-12,2]){
   panel(x,-32,11,8,'#24314b');box(x+2,-30,4,1,ice);
  }
  box(19,-22+breath,11,13,ink);box(20,-21+breath,9,10,gold);
  box(25,-28+breath,2,10,white);box(26,-28+breath,5,2,white);
  if(moving)dot(23,-34-Math.round(6*pulse),gold);
 }
 if(moving&&motion==='caps'){
  for(let i=0;i<3;i++){
   const arc=phase*2+i/3,step=arc%1;
   const x=(step-.5)*48*(Math.floor(arc)%2?-1:1),y=-10-56*Math.sin(step*Math.PI);
   panel(x-5,y,11,7,[gold,ice,coral][i]);
   box(x-3,y+1,6,1,white);
  }
 }
 if(moving&&motion==='bubbles'){
  for(let i=0;i<6;i++){
   const rise=(phase*1.6-i*.12);
   if(rise<0||rise>1)continue;
   const x=(i%2?-1:1)*(23+Math.sin(rise*6+i)*4),y=-9-64*rise;
   if(rise>.85){dot(x,y,white);continue;}
   const r=i%3+2;
   box(x-r+1,y-r,r*2-1,1,ice);box(x-r+1,y+r,r*2-1,1,ice);
   box(x-r,y-r+1,1,r*2-1,ice);box(x+r,y-r+1,1,r*2-1,ice);box(x-1,y-r+1,2,1,white);
  }
 }
 if(motion==='coffee'){
  const y=-15-Math.round(8*pulse);
  panel(23,y+1,9,8,cream);panel(13,y,14,12,white);box(15,y+2,10,2,'#9b5836');
  for(const i of [0,1])box(17+4*i+Math.round(Math.sin(t*6+i)),y-6-i*3,2,4,cream);
 }
 if(motion==='desk'){
  box(-30,-9,60,5,ink);box(-30,-9,60,2,gold);
  for(let i=0;i<5;i++){
   const x=-29+i%2*2,y=-12-i*4-(i===4?Math.round(pulse*8):0);
   box(x,y,18,3,white);box(x+2,y,7,1,steel);
  }
  panel(12,-23,18,14,steel);box(15,-20,12,7,'#40556b');box(17,-18,6,2,ice);
 }
 if(motion==='polish'&&moving){
  const x=Math.round(Math.cos(t*5)*17),y=-22-Math.round(pulse*14);
  panel(x-6,y-4,14,10,ice);box(x-3,y-2,7,2,white);
  dot(x-10,y-4,white);dot(x+9,y-7,gold);
 }
 if(motion==='clock'){
  panel(15,-26,16,16,cream);
  const angle=Math.floor(seconds)*Math.PI/6;
  for(let i=0;i<6;i++)box(22+i*Math.sin(angle),-18-i*Math.cos(angle),2,2,ink);
  box(22,-18,4,1,ink);box(19,-28,9,2,coral);
  box(-15,-31,2,4,deep);box(-16,-28,4,3,'#63d6ef');
 }
 if(heat){
  for(let i=0;i<6;i++){
   const f=(seconds*.85+i*.37)%1;
   const x=(i%2?1:-1)*(10+f*7);
   const y=-43-f*(blast?(sprout?21:32):17);
   box(x,y,4,3,white);box(x-1,y+2,5,2,'#bcdde1');
  }
 }
 if(moving&&(motion==='look'||motion==='stretch'||joy)){
  for(let i=0;i<3;i++){
   const progress=phase*1.6-i*.27;
   if(progress<=0||progress>=1)continue;
   const x=(i%2?1:-1)*Math.round(15+Math.sin(progress*Math.PI)*5);
   const y=Math.round(-39-27*progress);
   box(x-1,y-2,3,5,glass);box(x-2,y-1,5,3,glass);
   box(x-1,y-1,3,3,teal);box(x-1,y-1,2,1,white);
  }
 }
 if(sprout){
  const sway=Math.round(2*Math.sin(t*5)),y=-43-Math.round(10*fly);
  box(sway-1,y-6,4,8,'#337b49');
  for(const side of [-1,1]){
   const x=sway+(side<0?-11:2),top=y-(side<0?10:13);
   panel(x,top,11,8,'#61b449');box(x+2,top+2,6,2,'#c0f464');
   box(sway+side*3-1,top+6,3,4,'#378852');
  }
  if(joy||motion==='wave'){dot(sway+1,y-8,white);box(sway,y-9,3,3,gold);}
 }else cap(Math.round(fly*6),Math.round(-46-fly*22));
 art?.action();
 if(nuka&&moving&&!blast&&motion!=='sleep'){
  const angle=phase*Math.PI*2;
  const x=22*Math.cos(angle),y=-51+8*Math.sin(angle);
  for(let i=1;i<=3;i++)box(22*Math.cos(angle-i*.21),-51+8*Math.sin(angle-i*.21),2,2,i===1?ice:'#2c9da7');
  dot(x,y,ice);box(x,y,1,1,white);
 }
 if(suit==='santa'&&moving){
  for(let i=0;i<7;i++)dot(12*(i%2?1:-1)+Math.sin(i*12)*16,-65+(i*19+phase*52)%60,white);
 }
 if(!art&&joy||suit==='gold'&&moving){
  for(let i=0;i<5;i++)dot((i%2?1:-1)*(20+i*3),-42+Math.sin(t*5+i)*9,i%2?white:gold);
 }
 if(motion==='paper'||motion==='pile'){
  const sheets=motion==='pile'?4:1;
  for(let i=0;i<sheets;i++){
   const x=(i%2?1:-1)*(20+i),y=Math.round(-25+i*5+Math.sin(t*4+i)*4);
   panel(x-7,y,14,14,cream);box(x-5,y+2,10,3,coral);
   box(x-4,y+7,8,2,steel);box(x-4,y+10,5,1,steel);
  }
 }
 if(motion==='stamp'||motion==='mail'){
  const y=-26+Math.round(pulse*6)-breath;
  panel(12,y,21,17,white);
  if(motion==='stamp'){
   for(let i=0;i<5;i++)box(15+i,y+7+i,3,3,deep);
   for(let i=0;i<9;i++)box(19+i,y+11-i,3,3,deep);
  }else{
   for(let i=0;i<9;i++){
    box(14+i,y+3+i,2,2,coral);box(29-i,y+3+i,2,2,coral);
   }
  }
 }
 if(motion==='sleep'){
  for(let i=0;i<2;i++){
   const x=18+7*i,y=-35-10*i-Math.round(3*pulse);
   box(x,y,7,2,white);box(x,y+6,7,2,white);
   for(let j=1;j<=5;j++)box(x+6-j,y+j,2,2,white);
  }
 }
 ctx.restore();
 ctx.restore();
}

// Only the desktop companion idles. Menu portraits and swatches stay still.
export function PetAvatar({skin,fill,winter,motion='still',burst,motionKey,quiet,animate}:Portrait&{
 burst?:PetMotion;motionKey?:string;quiet?:boolean;animate?:boolean;
}){
 const ref=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
  const ctx=ref.current?.getContext('2d');
  if(!ctx)return;
  const still=()=>paint(ctx,{skin,motion,fill,winter},0);
  if(quiet||(!animate&&!burst)){still();return;}
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const start=performance.now();
  let timer=0;
  const step=()=>{
   window.clearTimeout(timer);
   if(document.hidden||reduced.matches){still();return;}
   const seconds=(performance.now()-start)/1000;
   const event=seconds<1.6?burst:undefined;
   if(!event&&!animate){still();return;}
   const cycle=seconds%7;
   const phase=event?seconds/1.6:cycle<1.6?cycle/1.6:0;
   paint(ctx,{skin,motion:event??motion,fill,winter},phase,seconds);
   timer=window.setTimeout(step,phase?75:120);
  };
  step();
  reduced.addEventListener('change',step);
  document.addEventListener('visibilitychange',step);
  return()=>{
   window.clearTimeout(timer);
   reduced.removeEventListener('change',step);
   document.removeEventListener('visibilitychange',step);
  };
 },[skin,motion,burst,fill,winter,motionKey,quiet,animate]);
 return <canvas className="pet-avatar" ref={ref} width={72} height={90} aria-hidden="true"/>;
}
