import {createHash} from 'node:crypto';
import {assert} from './domain.js';
import {bitrixId} from './bitrix-sync.js';
import type {BitrixRequest} from './bitrix-rest.js';
import {okbPool} from './okb.js';

type Phone={number:string;person:string};
type Remote={id:string;name:string;phones:Phone[]};
type Local={id:string;name:string;contact:string;bitrix_portal:string|null;bitrix_id:string|null;bitrix_deleted_at:string|null;version:number};
type LocalPhone={company_id:string;phone:string;archived_at:string|null};
type Change={id:string;version:number;external:string;primary:string;extra:Phone[]};
const title=(s:string)=>s.normalize('NFC').trim().replace(/\s+/gu,' ').toLowerCase();
function phone(s:string){
 const raw=s.trim();
 if(!/^\+?[0-9 .()-]+$/.test(raw))return '';
 const n=raw.replace(/\D/g,'');
 if(/^[78]\d{10}$/.test(n)&&!raw.startsWith('+'))return '7'+n.slice(1);
 if(/^[3489]\d{9}$/.test(n)&&!raw.startsWith('+'))return '7'+n;
 if(raw.startsWith('+')&&/^[1-9]\d{7,14}$/.test(n)&&(n[0]!=='7'||n.length===11))return n;
 return '';
}
type Row=Record<string,unknown>;
async function pages(request:BitrixRequest,companies:boolean,accept:(row:Row,id:string)=>void){
 const method=companies?'crm.company.list':'crm.contact.list';
 const select=companies?['ID','TITLE','HAS_PHONE','PHONE']:['ID','COMPANY_ID','LAST_NAME','NAME','HAS_PHONE','PHONE'];
 let cursor='0',total:number|undefined,count=0;
 for(let page=0;page<2000;page++){
  const rows=await request<Row[]>(method,{order:{ID:'ASC'},filter:{'>ID':cursor},select,start:page===0?0:-1},meta=>{
   if(page===0&&meta.total!=null)total=Number(meta.total);
  });
  assert(Array.isArray(rows)&&rows.length<=50,502,'Ожидалась страница CRM до 50 записей.');
  for(const row of rows){
   const id=bitrixId(row.ID);
   assert(id&&BigInt(id)>BigInt(cursor),502,'Страница CRM содержит повтор или неверный ID.');
   cursor=id;
   accept(row,id);
   count++;
  }
  if(rows.length<50){
   assert(total===undefined||count===total,409,'Количество строк CRM изменилось. Нужна повторная сверка.');
   return count;
  }
 }
 throw Error('CRM page limit');
}

// Both lists must finish before any update. Never combine partial pages with a later run.
export async function readCrmDirectory(request:BitrixRequest){
 const companies=new Map<string,Remote>();
 let invalid=0,unlinked=0;
 function collect(row:Row,company:Remote,person:string){
  assert(row.PHONE==null||Array.isArray(row.PHONE),502,'У поля PHONE неожиданный формат.');
  const fields:unknown[]=row.PHONE??[];
  assert(row.HAS_PHONE!=='Y'||fields.length,502,'Битрикс сообщает о телефоне, но не вернул PHONE. Проверьте права.');
  for(const item of fields){
   const value=(item as {VALUE?:unknown})?.VALUE;
   const number=typeof value==='string'?phone(value):'';
   if(number)company.phones.push({number,person});
   else invalid++;
  }
 }
 await pages(request,true,(row,id)=>{
  assert(typeof row.TITLE==='string'&&title(row.TITLE),502,'Пустое название в CRM.');
  const company={id,name:row.TITLE,phones:[]};
  collect(row,company,'');companies.set(id,company);
 });
 assert(companies.size,409,'Битрикс не вернул ни одной компании. Проверьте права на чтение.');
 const contacts=await pages(request,false,row=>{
  const company=companies.get(bitrixId(row.COMPANY_ID)??'');
  if(!company){unlinked++;return;}
  const name=[row.LAST_NAME,row.NAME].filter(v=>typeof v==='string'&&v.trim()).join(' ').trim().slice(0,180);
  collect(row,company,name);
 });
 return {companies:[...companies.values()],contacts,unlinked,invalid};
}

function index(){
 const map=new Map<string,Set<string>>();
 return {
  add(key:string,id:string){
   if(key)map.set(key,(map.get(key)??new Set()).add(id));
  },
  unique(key:string,id:string){const s=map.get(key);return s?.size===1&&s.has(id);},
  has(key:string){return map.has(key);}
 };
}
export function planOkbLinks(portal:string,local:Local[],contacts:LocalPhone[],remote:Remote[]){
 const localNames=index(),taken=index(),externalNames=index(),owners=index(),registered=index();
 const byTitle=new Map<string,Remote>(),byId=new Map<string,Remote>();
 for(const c of local){
  localNames.add(title(c.name),c.id);
  if(c.bitrix_id&&c.bitrix_portal===portal)taken.add(c.bitrix_id,c.id);
  registered.add(phone(c.contact),c.id);
 }
 for(const p of contacts)registered.add(phone(p.phone),p.company_id);
 for(const c of remote){
  const key=title(c.name);
  externalNames.add(key,c.id);byTitle.set(key,c);byId.set(c.id,c);
  for(const p of c.phones)owners.add(p.number,c.id);
 }
 const changes:Change[]=[];
 const stats={cards:0,linked:0,matched:0,missing:0,ambiguous:0,conflict:0,withoutPhones:0,sharedNumbers:0,existingNumbers:0,
  primary:0,additional:0};
 for(const c of local){
  if(c.bitrix_deleted_at)continue;
  stats.cards++;
  const key=title(c.name);
  const target=c.bitrix_id?byId.get(c.bitrix_id):byTitle.get(key);
  if(!target){stats.missing++;continue;}
  if(!c.bitrix_id&&(!localNames.unique(key,c.id)||!externalNames.unique(key,target.id))){stats.ambiguous++;continue;}
  if((c.bitrix_portal&&c.bitrix_portal!==portal)||(c.bitrix_id&&c.bitrix_portal!==portal)||
   (taken.has(target.id)&&!taken.unique(target.id,c.id))){stats.conflict++;continue;}
  const unique=new Map<string,Phone>();
  for(const p of target.phones)if(!unique.has(p.number)||p.person)unique.set(p.number,p);
  if(!c.bitrix_id&&[...unique.keys()].some(n=>registered.has(n)&&!registered.unique(n,c.id)&&owners.unique(n,target.id))){
   stats.conflict++;continue;
  }
  stats.matched++;
  if(!c.bitrix_id)stats.linked++;
  if(!unique.size)stats.withoutPhones++;
  let primary='';
  const extra:Phone[]=[];
  for(const p of unique.values()){
   if(!owners.unique(p.number,target.id)){stats.sharedNumbers++;continue;}
   if(registered.has(p.number)){stats.existingNumbers++;continue;}
   if(!primary&&!c.contact.trim()){primary='+'+p.number;stats.primary++;}
   else{extra.push({number:'+'+p.number,person:p.person||'Дополнительный телефон'});stats.additional++;}
  }
  if(!c.bitrix_id||primary||extra.length)changes.push({id:c.id,version:c.version,external:target.id,primary,extra});
 }
 const sha256=createHash('sha256').update(JSON.stringify([portal,stats,changes])).digest('hex');
 return {changes,stats,sha256};
}

export async function reconcileOkb(portal:string,remote:Remote[],approved?:string){
 const db=await okbPool().connect();
 try{
  await db.query(approved?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  if(approved){
   await db.query("SET LOCAL lock_timeout='2s'");
   await db.query('SELECT pg_advisory_xact_lock(431031)');
   await db.query('LOCK TABLE companies,company_people IN SHARE ROW EXCLUSIVE MODE');
  }
  const companies=await db.query<Local>(`SELECT id,name,contact,bitrix_portal,bitrix_id::text,bitrix_deleted_at,version
   FROM companies ORDER BY id`);
  const contacts=await db.query<LocalPhone>('SELECT company_id,phone,archived_at FROM company_people');
  const {changes,stats,sha256}=planOkbLinks(portal,companies.rows,contacts.rows,remote);
  if(approved){
   assert(approved===sha256,409,'Результат сверки изменился. Запись отменена.');
   if(changes.length){
    const changed=await db.query(`UPDATE companies c SET bitrix_portal=$1,bitrix_id=v.external::bigint,
     bitrix_synced_at=now(),contact=CASE WHEN btrim(c.contact)='' AND v.main<>'' THEN v.main ELSE c.contact END,
     version=c.version+1,updated_at=now()
     FROM jsonb_to_recordset($2::jsonb) v(id uuid,version int,external text,main text)
     WHERE c.id=v.id AND c.version=v.version AND c.bitrix_deleted_at IS NULL
      AND (c.bitrix_portal IS NULL OR c.bitrix_portal=$1) AND (c.bitrix_id IS NULL OR c.bitrix_id=v.external::bigint)`,
     [portal,JSON.stringify(changes.map(r=>({id:r.id,version:r.version,external:r.external,main:r.primary})))]);
    assert(changed.rowCount===changes.length,409,'Не все карточки удалось проверить. Изменения отменены.');
    const extra=changes.flatMap(r=>r.extra.map(p=>({company:r.id,name:p.person,phone:p.number})));
    if(extra.length){
     const result=await db.query(`INSERT INTO company_people(company_id,name,phone,notes)
      SELECT v.company,v.name,v.phone,'Дополнительный номер из Битрикс24'
      FROM jsonb_to_recordset($1::jsonb) v(company uuid,name text,phone text)`,[JSON.stringify(extra)]);
     assert(result.rowCount===extra.length,409,'Не все номера добавлены. Изменения отменены.');
    }
   }
  }
  await db.query(approved?'COMMIT':'ROLLBACK');
  return {dryRun:!approved,sha256,...stats,changed:changes.length};
 }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
