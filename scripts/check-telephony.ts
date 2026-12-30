// Read-only access check. Never print headers, response contents, phones or recording URLs.
import {endpoints,readTelephony} from '../server/telephony.js';
import {businessDay} from '../shared/queues.js';
const day=businessDay(new Date());
for(const path of endpoints){
 const query:Record<string,string>={};
 if(path==='moizvonki/calls'||path.startsWith('telephony/report'))Object.assign(query,{date_from:day,date_to:day,limit:'1'});
 try{
  const result=await readTelephony(path,query);
  if(!result||typeof result!=='object')throw Error();
  console.log(path,'OK');
 }catch(e){
  console.log(path,e instanceof Error&&/^HTTP [0-9]{3}$/.test(e.message)?e.message:'Ошибка подключения или формата ответа');
  process.exitCode=1;
 }
 await new Promise(resolve=>setTimeout(resolve,1050));
}
