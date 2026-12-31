import {parseArgs} from 'node:util';
import {AppError,assert} from '../server/domain.js';
import {pool} from '../server/db.js';
import {closeOkb} from '../server/okb.js';
import {bitrixClient,BitrixError} from '../server/bitrix-rest.js';
import {readCrmDirectory,reconcileOkb} from '../server/okb-link.js';

try{
 const {values}=parseArgs({options:{apply:{type:'boolean'},sha256:{type:'string'}}});
 assert(values.apply?values.sha256&&/^[a-f0-9]{64}$/.test(values.sha256):!values.sha256,400,'Для записи нужны --apply и --sha256 из предварительной сверки.');
 const portal=process.env.BITRIX_PORTAL;
 assert(portal&&process.env.BITRIX_TRANSPORT==='balancer',400,'Для сверки необходимы портал и балансировщик.');
 assert((await pool.query('SELECT portal FROM bitrix_rest_gate WHERE id=1')).rows[0]?.portal===portal,409,'Проверка портала не пройдена.');
 process.env.BITRIX_WRITE_ENABLED='false';
 const {companies,...report}=await readCrmDirectory(await bitrixClient());
 const result=await reconcileOkb(portal,companies,values.sha256);
 console.log(JSON.stringify({crmCompanies:companies.length,...report,...result}));
}catch(error){
 console.error(error instanceof AppError?error.message:error instanceof BitrixError&&error.code==='insufficient_scope'?
  'Входящему вебхуку нужен доступ CRM (crm) и чтение компаний и контактов.':
  'Сверка ОКБ прервана. Проверьте подключение, доступ к CRM и ответ Битрикс24.');
 process.exitCode=1;
}finally{await pool.end();await closeOkb();}
