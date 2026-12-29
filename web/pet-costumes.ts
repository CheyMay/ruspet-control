import type {PetSkin} from '../shared/pet-skins.js';
import type {PetMotion} from './pet-work.js';

type Rect=(x:number,y:number,w:number,h:number,color:string,edge?:string)=>void;
type Tools={box:Rect;panel:Rect;dot:(x:number,y:number,c:string)=>void};
const ink='#152835',snow='#fffef1',ice='#aafffa',gold='#ffc545',lemon='#fff199',
 red='#e94551',pink='#ff65bb',steel='#a5c5ce',mint='#43f0ba',violet='#976aff';

export function costumeArt({costume:s,body,shade,shine}:PetSkin,{box,panel,dot}:Tools,motion:PetMotion,phase:number,breath:number){
 // All effects use the existing sprite clock, including quiet mode and the wardrobe preview.
 const p=motion==='sleep'?0:phase;
 const lift=Math.sin(p*Math.PI),beat=Math.abs(Math.sin(p*Math.PI*3));
 const free=!['desk','pile','paper','coffee','polish'].includes(motion);
 const sides=[-1,1];
 function heart(x:number,y:number,c:string){
  box(x-4,y-2,3,2,c);box(x+1,y-2,3,2,c);box(x-5,y,10,3,c);
  box(x-3,y+3,6,2,c);box(x-1,y+5,2,2,c);box(x-3,y,2,1,snow);
 }
 function moon(x:number,y:number,c:string){
  box(x-4,y-3,3,6,gold);box(x-2,y-5,5,10,gold);box(x+3,y+1,2,3,gold);
  box(x,y-5,4,6,c);box(x+1,y,2,2,c);
 }
 function star(x:number,y:number,c:string){
  box(x-1,y-5,2,10,c);box(x-5,y-1,10,2,c);box(x-3,y-3,6,6,c);dot(x,y,snow);
 }
 function hat(x:number,y:number){
  // Leave clearance above the tallest hats when a deadline blows the cap off.
  y=Math.max(y,s==='mage'?-54:s==='chef'?-59:-61);
  switch(s){
   case 'knight':
    for(let i=0;i<6;i++)box(x+i*3-2,y-14+Math.round(i*i*.36),6,9,ink);
    for(let i=0;i<6;i++)box(x+i*3,y-12+Math.round(i*i*.36),3,6,red);
    panel(x-14,y-7,28,12,steel);box(x-10,y-5,20,2,snow);
    box(x-11,y-1,22,4,shade);box(x-2,y-7,4,11,gold);break;
   case 'ghost':
    panel(x-12,y-8,24,17,body);box(x-9,y-7,14,2,snow);
    for(let i=0;i<3;i++){box(x-8+i*7,y+6,3,5,ink);box(x-7+i*7,y+5,2,4,body);}
    panel(x-7,y-14,14,7,gold);box(x-4,y-12,8,2,shade);break;
   case 'shark':
    for(let i=0;i<6;i++)box(x-4-i,y-17+i*3,5+3*i,5,ink);
    for(let i=0;i<6;i++)box(x-2-i,y-15+i*3,2+3*i,4,body);
    box(x-1,y-7,2,5,shine);panel(x-12,y,24,6,body);break;
   case 'chef':
    panel(x-12,y-11,24,16,snow);
    for(const i of [-1,1,0])panel(x+10*i-8,y-(i?14:19),16,14,snow);
    box(x-10,y-9,20,10,snow);box(x-12,y-7,24,4,snow);
    for(const i of [-7,-2,4,8])box(x+i,y-7,2,7,steel);
    box(x-10,y,20,2,'#d7e9ef');break;
   case 'medic':
    panel(x-13,y-8,26,12,snow);box(x-11,y,22,3,mint);
    panel(x-7,y-12,14,14,'#5a91b5');panel(x-5,y-11,10,10,ice);
    box(x-3,y-9,4,2,snow);box(x,y-6,2,2,ink);break;
   case 'barista':
    panel(x-12,y-9,24,14,'#277663');panel(x-15,y-3,29,7,'#184943');
    box(x-11,y-6,5,2,mint);box(x-2,y-8,6,6,'#87422a');box(x,y-7,2,4,gold);
    box(x-13,y-1,25,1,'#58bd7a');break;
   case 'dj':
    panel(x-14,y-7,28,12,shade);box(x-11,y-5,22,2,pink);
    for(let i=0;i<5;i++){
     const h=3+Math.round((i%3)*2+lift*(4+4*Math.sin(i+p*16)));
     box(x-9+i*4,y-1-h,3,h,ink);box(x-9+i*4,y-2-h,3,h,i%2?pink:mint);
    }break;
   case 'web':
    panel(x-11,y-8,22,12,shade);
    for(const side of sides){
     box(x+side*7-2,y-11,4,8,ink);panel(x+side*9-4,y-14,8,8,pink);
     box(x+side*9-1,y-12,2,2,snow);
    }
    box(x-8,y-3,16,3,body);box(x-2,y-6,4,6,ice);break;
   case 'trick':
    panel(x-12,y-7,24,12,shade);box(x-10,y-5,20,4,body);box(x-9,y,18,3,gold);
    for(let i=0;i<4;i++)box(x-4+3*i,y-6-3*i,4,5,ink);
    for(let i=0;i<4;i++)box(x-3+3*i,y-6-3*i,2,4,gold);
    box(x+6,y-16,6,3,lemon);break;
   case 'bat':
    for(const side of sides)for(let i=0;i<6;i++){
     const u=x+side*(14-i)-2-i;
     box(u,y-15+i*3,5+i*2,5,ink);box(u+2,y-12+i*3,1+i*2,3,i>2?shade:violet);
    }
    panel(x-11,y-7,22,12,shade);moon(x,y-2,shade);break;
   case 'dragon':
    for(const side of sides)for(let i=0;i<4;i++){
     const a=x+side*(14-i*2);
     box(a-3,y-13+i*3,7,6,ink);box(a-1,y-12+i*3,3,5,gold);
    }
    panel(x-10,y-6,20,11,body);
    for(let i=0;i<4;i++)box(x-3-i,y-17+i*4,5+i*2,5,ink);
    for(let i=0;i<4;i++)box(x-2-i,y-15+i*4,3+i*2,4,i<2?red:gold);break;
   case 'mage':
    for(let i=0;i<6;i++)box(x+4-i*3,y-22+i*4,9+i*3,6,ink);
    for(let i=0;i<6;i++)box(x+5-i*3,y-20+i*4,5+i*3,5,body);
    box(x-9,y-6,18,6,'#94386f');panel(x-19,y-2,38,7,shade);box(x-16,y,32,1,violet);
    star(x,y-5,gold);dot(x+11,y-21,lemon);break;
  }
 }
 function back(){
  if(s==='dj'){
   panel(-21,-43,42,21,ink);panel(-18,-40,36,21,pink);box(-16,-37,32,16,shade);
  }
  for(const side of sides){
   if(s==='bat'||s==='dragon'){
    // Scalloped edges stay behind the hands even in a raised pose.
    const span=13+Math.round(5*lift),rise=8+Math.round(lift*12);
    for(let i=0;i<span;i++){
     const x=side*(15+i),y=-22-Math.round(i*rise/span);
     const h=15-Math.round(i*.32)-Math.round(4*Math.sin(i%6*Math.PI/6));
     box(x,y,2,h,ink);
     if(i<span-2){box(x,y+2,1,h-4,s==='bat'?shade:'#ef7436');box(x,y+2,1,2,s==='bat'?violet:gold);}
    }
   }
   if(s==='shark'){
    for(let j=0;j<6;j++){
     const x=side*(15+2*j),y=-23+j+Math.round(beat*j);
     box(x-1,y,2,13-2*j,ink);box(x-1,y+2,2,Math.max(1,9-2*j),body);
    }
   }
   if(s==='ghost')for(let j=0;j<5;j++){
    const x=side*(12+j*2);
    box(x-3,-25+j*4,7,10,shade);box(x-2,-25+j*4,5,9,shine);
   }
   if(s==='web'){
    for(let i=0;i<3;i++){
     const top=-45+i*16+Math.round(lift*Math.sin(i*3+p*8)*3);
     const joint=side*(23+i%2*4);
     for(let j=0;j<=10;j++){
      const x=side*12+(joint-side*12)*j/10,y=-31+i*7+(top+31-i*7)*j/10;
      box(x-1,y-1,4,4,ink);box(x,y,2,2,body);
     }
     box(joint-1,top,4,9,ink);box(joint,top,2,7,ice);panel(joint-3,top-3,7,7,pink);
    }
   }
   if(s==='trick')for(let i=0;i<13;i++){
    box(side*(11+i)-2,-28-i,6,6,ink);box(side*(11+i)-1,-27-i,4,4,gold);
    if(i===12)panel(side*24-4,-44,9,8,pink);
   }
  }
 }

 function uniform(){
  const coat=s==='chef'||s==='medic'?snow:s==='barista'?'#146055':shade;
  panel(-15,-17,30,15,coat);
  if(s==='knight'){
   for(let j=0;j<3;j++){box(-12+j*2,-14+j*3,24-j*4,2,steel);box(-11+j*2,-14+j*3,10,1,shine);}
   box(-3,-14,6,8,gold);box(-1,-12,2,4,red);
  }else if(s==='ghost'){
   box(-14,-16,28,8,body);box(-14,-11,28,3,shine);
   for(let i=0;i<4;i++)box(-14+i*7,-10,5,6+(i%2)*2,shine);
   heart(0,-14,violet);
  }else if(s==='shark'){
   box(-13,-14,26,10,snow);
   for(const side of sides)for(let i=0;i<4;i++)box(side*(10-i*2)-2,-15+i*2,5,4,shade);
   box(-2,-10,4,6,red);box(-3,-12,6,4,red);
  }else if(s==='chef'){
   for(const x of [-6,4]){box(x,-10,2,2,ink);box(x,-7,2,2,ink);}
   box(-14,-16,28,4,red);box(-3,-13,6,3,red);
  }else if(s==='medic'){
   box(-9,-16,3,7,ink);box(5,-16,3,7,ink);box(-6,-10,12,2,shade);panel(-4,-10,8,7,steel);
   box(8,-8,3,2,pink);
  }else if(s==='barista'){
   for(const x of [-10,7]){box(x,-15,3,8,'#bb6a39');box(x,-11,3,2,gold);}
   panel(-5,-13,10,9,'#a45231',lemon);box(-1,-11,2,5,lemon);
  }else if(s==='dj'){
   for(let i=0;i<6;i++)box(i*4-11,-11,3,6,i%2?pink:mint);
   box(-12,-15,24,3,ink);
  }else if(s==='web'){
   for(const side of sides)for(let i=0;i<3;i++)box(side*6-2,-14+i*4,5,2,ice);
   panel(-4,-15,8,12,pink);box(-1,-11,2,5,snow);
  }else if(s==='trick'){
   box(-14,-10,28,4,ink);panel(-5,-13,10,10,gold);box(-2,-10,4,4,red);
   for(const side of sides)box(side*10-2,-14,5,8,body);
  }else if(s==='bat'){
   box(-13,-15,26,4,violet);moon(0,-10,shade);
  }else if(s==='mage'){
   box(-14,-15,28,4,violet);star(0,-11,gold);
  }else{
   for(let i=0;i<3;i++)box(-8+i,-14+i*4,16-2*i,3,i===1?lemon:gold);
  }
 }
 function face(){
  if(s==='web'||s==='trick'||s==='bat'){
   box(-15,-31,30,10,shade);
   for(const side of sides){
    const x=side*8;
    panel(x-7,-32,14,12,s==='bat'?'#dcd0ff':s==='web'?ice:lemon,s==='trick'?body:ink);
    box(x-6,-30,12,8,s==='bat'?'#dcd0ff':s==='web'?ice:lemon);
    if(s==='web')for(let i=0;i<2;i++)box(side*(3+i*6)-1,-37,3,3,pink);
   }
   if(s==='trick')box(-15,-34,11,3,gold);
  }
  if(s==='knight'){
   panel(-19,-38,38,10,steel);box(-16,-32,32,2,shade);
   for(let i=0;i<5;i++)box(-11+5*i,-36,3,4,ink);
  }
  if(s==='shark'){
   box(-15,-32,30,3,shade);
   for(const x of [-12,-6,0,6,12]){box(x-2,-31,4,3,snow);box(x-1,-29,2,3,snow);}
  }
  if(s==='dj')for(const side of sides){
   panel(side*18-4,-35,9,16,shade);box(side*18-2,-32,5,10,pink);box(side*18-1,-31,3,5,mint);
  }
  if(s==='dragon')for(const side of sides){
   box(side*12-1,-34,4,3,shine);box(side*5-1,-20,3,4,snow);
  }
 }
 function action(){
  if(s==='knight'&&free){
   const y=-18-Math.round(13*lift);
   for(let i=0;i<21;i++){
    const x=-22-Math.round(i*(.36-.4*lift));
    box(x-3,y-i,7,1,ink);box(x-1,y-i,3,1,steel);box(x-2,y-i,2,1,snow);
    if(i===20){box(x-2,y-i-2,5,2,ink);box(x-1,y-i-3,3,2,snow);}
   }
   panel(-30,y,16,6,gold);box(-24,y+5,4,7,'#854422');box(-25,y+11,6,3,gold);
   panel(15,-26,14,18,shade);box(17,-24,10,12,red);star(22,-18,gold);
   if(p)dot(-27+6*lift,y-6-lift*16,lemon);
  }
  if(s==='ghost'&&p)for(const side of sides){
   const x=side*(20+6*lift),y=-24-30*lift+side*3;
   panel(x-6,y-6,13,14,shine,shade);
   for(const j of [-3,2])box(x+j,y-2,2,4,ink);
   for(let j=-4;j<=4;j+=4)box(x+j,y+4,2,4+Math.round(beat*2),shine);
  }
  if(s==='shark'&&p)for(let j=0;j<5;j++){
   const k=(p*1.4+j*.26)%1,x=(j%2?1:-1)*(20+6*Math.sin(k*3)),y=-20-46*k;
   panel(x-4,y-4,9,9,shade,ice);box(x-1,y-3,3,2,snow);
  }
  if(s==='chef'&&free){
   const y=-18-breath-Math.round(3*beat);
   box(-27,y+2,10,3,ink);panel(-33,y-3,15,8,'#59647e');box(-32,y-3,13,2,steel);
   const top=y-8-28*lift,h=1+Math.round(4*Math.abs(Math.cos(p*2*Math.PI)));
   panel(-32,top,14,h+3,'#c96d28');box(-30,top+1,10,h,lemon);box(-29,top+1,8,1,snow);
  }
  if(s==='medic'&&free){
   panel(-34,-24,14,15,snow);box(-30,-27,6,4,ink);box(-32,-19,10,6,shade);box(-29,-18,4,4,mint);
   if(p){const y=-34-16*lift;heart(-25,y,red);if(beat>.65)dot(-31,y-5,ice);}
  }
  if(s==='barista'&&free){
   const y=-22-6*lift;
   panel(-32,y,13,16,snow);box(-33,y,15,4,ink);box(-30,y+6,10,6,'#216251');box(-26,y+7,3,4,gold);
   if(lift>.18)heart(-25,y-3-13*lift,snow);
  }
  if(s==='dj'&&p)for(const side of sides){
   const y=-37-19*lift+side*4,x=side*(25+Math.round(beat*4));
   box(x,y,2,9,ice);box(x,y,5,3,pink);panel(x-4,y+6,7,6,mint);
  }
  if(s==='web'&&p){
   const x=-19-8*lift,y=-56+Math.round(17*lift);
   box(x,-65,1,65+y,snow);box(x-6,y+1,13,2,pink);box(x-6,y+5,13,2,pink);
   panel(x-4,y-1,9,11,shade);box(x-2,y+2,2,2,snow);box(x+1,y+2,2,2,snow);
  }
  if(s==='trick'&&p){
   for(const side of sides){
    const angle=Math.PI*(side>0?p:p**1.5);
    const x=side*25*Math.cos(angle),y=-19-(side>0?51:45)*Math.sin(angle);
    panel(x-6,y-3,12,7,side>0?gold:pink);box(x-4,y-1,6,1,snow);
   }
  }
  if(s==='bat'&&p){
   const x=20+lift*6,y=-39-21*lift;
   panel(x-6,y-6,13,13,shade);moon(x,y,shade);
  }
  if(s==='dragon'&&free&&lift>.12){
   const flare=Math.round(22*lift);
   for(let i=0;i<flare;i++){
    const y=-21-Math.floor(i*i/35)+Math.sin(i*.45+p*18)*1.5;
    const h=Math.round(1+5*Math.sin(i/flare*Math.PI));
    box(3+i,y-h,2,h*2,red);box(3+i,y-h+1,2,h+1,gold);box(3+i,y,1,2,lemon);
   }
   dot(7+flare,-26-flare/1.5,gold);
  }
  if(s==='mage'&&free){
   for(let j=0;j<20;j++){box(-22-j*.34,-14-j,4,5,ink);box(-21-j*.34,-14-j,2,4,gold);}
   star(-28,-35,lemon);
   if(p)for(let i=0;i<5;i++){
    const a=3.45+i*.58;
    const x=28*Math.cos(a),y=-37+35*lift*Math.sin(a);
    if(lift>.6)star(x,y,i%2?gold:ice);else dot(x,y,i%2?gold:ice);
   }
  }
 }
 return {hat,back,uniform,face,action};
}
