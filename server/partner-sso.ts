import {createCipheriv,createDecipheriv,createHash,createHmac,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {z} from 'zod';
import {pool} from './db.js';
import {assert,AppError} from './domain.js';
import {partnerConfig} from './partner-tasks.js';

const endpoint='https://api.ruspet-preforma.ru/api/integrations/v1';
export const panel='https://panel.ruspet-preforma.ru';
const keys=z.strictObject({
 publicKey:z.string().min(1),privateKey:z.string().min(1),
 token:z.string().regex(/^[!-~]{32,256}$/),
 notifyFrom:z.iso.datetime({offset:true}).optional(),
 deviceId:z.string().regex(/^[a-zA-Z0-9._-]{1,80}$/).default('task-partner')
});
export const ssoConfigured=()=>!!(process.env.TASK_PARTNER_CONFIG_FILE&&process.env.TASK_PARTNER_SSO_CONFIG_FILE&&process.env.PUBLIC_ORIGIN?.startsWith('https://'));
export async function ssoSettings(){
 assert(ssoConfigured(),404,'Вход через согласования не подключён.');
 try{
  const origin=new URL(process.env.PUBLIC_ORIGIN!).origin;
  const source=partnerConfig.parse(JSON.parse(await readFile(process.env.TASK_PARTNER_CONFIG_FILE!,'utf8')));
  const auth=keys.parse(JSON.parse(await readFile(process.env.TASK_PARTNER_SSO_CONFIG_FILE!,'utf8')));
  return {source,auth,origin};
 }catch{throw new AppError(503,'Проверьте настройки входа через согласования.');}
}
type Settings=Awaited<ReturnType<typeof ssoSettings>>;
const partnerUser=z.object({id:z.number().int().positive(),is_fired:z.boolean(),is_blocked:z.boolean(),has_portal_access:z.boolean()});
const permitted=(user:z.output<typeof partnerUser>)=>!user.is_fired&&!user.is_blocked&&user.has_portal_access;
const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
const denied='У сотрудника нет доступа. Проверьте привязку учётной записи.';
export async function partnerRequest({auth}:Settings,path:'/sso/token'|'/sso/handoff'|'/auth/logout'|'/auth/introspect'|'/users'|'/tasks/changed',body?:object):Promise<unknown>{
 const stamp=String(Math.floor(Date.now()/1000));
 const signature=createHmac('sha256',auth.privateKey).update(auth.publicKey+':'+stamp).digest('hex');
 try{
  const result=await fetch(endpoint+path,{method:body?'POST':'GET',headers:{
   ApiKey:signature,'X-Timestamp':stamp,'x-device-id':auth.deviceId,Authorization:'Bearer '+auth.token,'Content-Type':'application/json'
  },body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(6000)});
  if(path==='/users'&&(result.status===401||result.status===403))
   throw new AppError(502,'Система согласований отклонила доступ к сотрудникам (HTTP '+result.status+'). Проверьте ключи интеграции.');
  if(!result.ok)throw new AppError(result.status===401||result.status===403||result.status===400?401:503,'Система согласований не приняла запрос.');
  if(path==='/auth/logout'||path==='/tasks/changed'){await result.body?.cancel();return;}
  return await result.json();
 }catch(e){if(e instanceof AppError)throw e;throw new AppError(503,'Нет ответа системы согласований.');}
}
export function mappedId(settings:Settings,local:string){
 const key=Object.keys(settings.source.users).find(id=>settings.source.users[id]===local);
 return key&&/^[1-9]\d*$/.test(key)&&Number.isSafeInteger(Number(key))?Number(key):null;
}
export async function directoryCheck(){
 const settings=await ssoSettings();
 const result=z.object({users:z.array(partnerUser)}).safeParse(await partnerRequest(settings,'/users'));
 assert(result.success,502,'Проверьте формат справочника согласований.');
 const active=result.data.users.filter(permitted);
 const localIds=active.map(user=>settings.source.users[user.id]).filter(Boolean);
 const records=await pool.query('SELECT id FROM ruspet_active_staff WHERE id=ANY($1::text[]) AND id IN (SELECT id FROM users WHERE NOT root_access)',[localIds]);
 return {active:active.length,matched:records.rows.length,unmapped:active.length-records.rows.length};
}
export async function handoff(local:string){
 const settings=await ssoSettings(),user_id=mappedId(settings,local);
 assert(user_id,403,denied);
 const result=z.object({code:z.string().min(1).max(2048),url:z.url()}).safeParse(await partnerRequest(settings,'/sso/handoff',{user_id}));
 assert(result.success,502,'Не получена ссылка на согласования.');
 const url=new URL(result.data.url);
 assert(url.origin===panel&&url.pathname==='/sso/enter'&&url.searchParams.get('code')===result.data.code,502,'Некорректная ссылка на согласования.');
 return panel+'/sso/enter?'+new URLSearchParams({code:result.data.code});
}

// Only the browser keeps the random session secret. Neither the database nor the browser gets the other's half.
type Grant={token:string;external:number;source:string;local:string};
function seal(secret:string,grant:Grant){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(secret,'hex'),iv);
 const payload=Buffer.concat([cipher.update(JSON.stringify(grant),'utf8'),cipher.final()]);
 return Buffer.concat([iv,cipher.getAuthTag(),payload]);
}
function unseal(secret:string,sealed:Buffer):Grant{
 const decipher=createDecipheriv('aes-256-gcm',Buffer.from(secret,'hex'),sealed.subarray(0,12));
 decipher.setAuthTag(sealed.subarray(12,28));
 return JSON.parse(Buffer.concat([decipher.update(sealed.subarray(28)),decipher.final()]).toString('utf8'));
}
export async function redeem(code:string){
 const settings=await ssoSettings();
 const result=z.object({token:z.string().min(1).max(8192),user:partnerUser}).safeParse(await partnerRequest(settings,'/sso/token',{code}));
 assert(result.success&&permitted(result.data.user),403,denied);
 const external=result.data.user.id,local=settings.source.users[external];
 assert(local,403,denied);
 const user=await pool.query('SELECT u.name FROM users u JOIN ruspet_active_staff s USING(id) WHERE u.id=$1 AND NOT u.root_access',[local]);
 assert(user.rowCount,403,denied);
 return {name:user.rows[0].name as string,grant:{token:result.data.token,local,external,source:settings.source.id}};
}
export async function grantSession(grant:Grant){
 const {source}=await ssoSettings();
 assert(grant.source===source.id&&source.users[grant.external]===grant.local,403,denied);
 const token=randomBytes(32).toString('hex');
 const created=await pool.query(`INSERT INTO sessions(token_hash,user_id,expires_at,auth_method,partner_session,partner_checked_at)
  SELECT $1,u.id,now()+interval '72 hours','partner',$3,now() FROM users u JOIN ruspet_active_staff s USING(id)
  WHERE u.id=$2 AND NOT u.root_access
   AND (NOT EXISTS(SELECT 1 FROM login_accounts WHERE user_id=u.id) OR EXISTS(SELECT 1 FROM login_accounts WHERE user_id=u.id AND enabled))
   AND NOT EXISTS(SELECT 1 FROM staff_directory WHERE user_id=u.id AND NOT enabled)`,[digest(token),grant.local,seal(token,grant)]);
 assert(created.rowCount,403,denied);
 return token;
}
const checks=new Map<string,Promise<boolean>>();
async function verify(secret:string,sealed:Buffer,local:string,checkedAt:Date){
 const grant=unseal(secret,sealed);
 if(!ssoConfigured())return false;
 const settings=await ssoSettings();
 if(grant.local!==local||grant.source!==settings.source.id||settings.source.users[grant.external]!==local)return false;
 if(checkedAt&&Date.now()-new Date(checkedAt).getTime()<30000)return true;
 const check=z.discriminatedUnion('active',[z.object({active:z.literal(false)}),z.object({active:z.literal(true),user:partnerUser})])
  .safeParse(await partnerRequest(settings,'/auth/introspect',{token:grant.token}));
 assert(check.success,503,'Не удалось проверить сессию согласований.');
 if(!check.data.active||!permitted(check.data.user)||check.data.user.id!==grant.external)return false;
 const updated=await pool.query('UPDATE sessions SET partner_checked_at=now() WHERE token_hash=$1 AND expires_at>now()',[digest(secret)]);
 return !!updated.rowCount;
}
export async function checkPartnerSession(secret:string,sealed:Buffer,local:string,checkedAt:Date){
 const hash=digest(secret),active=checks.get(hash);
 if(active)return active;
 const checking=verify(secret,sealed,local,checkedAt).then(async allowed=>{
  if(!allowed)await pool.query('DELETE FROM sessions WHERE token_hash=$1',[hash]);
  return allowed;
 }).finally(()=>checks.delete(hash));
 checks.set(hash,checking);
 return checking;
}
export async function endPartnerSession(secret:string,sealed:Buffer){
 const settings=await ssoSettings(),grant=unseal(secret,sealed);
 if(grant.source===settings.source.id)await partnerRequest(settings,'/auth/logout',{token:grant.token});
}
