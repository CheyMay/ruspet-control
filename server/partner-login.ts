import express from 'express';
import {randomBytes} from 'node:crypto';
import {z} from 'zod';
import {AppError,assert} from './domain.js';
import {AuthAttempts} from './auth-attempts.js';
import {clearBrowserLogin,readCookie,sessionCookieOptions} from './telegram-login.js';
import {grantSession,panel,redeem,ssoConfigured,ssoSettings} from './partner-sso.js';

const nonce=()=>randomBytes(32).toString('hex');
const cookie={httpOnly:true,secure:true,sameSite:'lax' as const,path:'/sso',maxAge:120000};
const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const page=(content:string)=>`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Вход в РУСПЭТ</title><style>body{font:16px/1.5 system-ui;color:#18342d;background:#f4f7f6;margin:0}main{max-width:380px;margin:12vh auto;background:white;padding:28px;border-radius:16px}button,a{font:inherit;color:#225845}button{background:#225845;color:white;border:0;border-radius:8px;padding:12px 18px;cursor:pointer;margin:8px 0 16px}</style>
<main><strong>РУСПЭТ</strong>${content}<a href="/">Вернуться в РУСПЭТ</a></main></html>`;

export function partnerLogin(){
 const router=express.Router(),attempts=new AuthAttempts();
 const pending=new Map<string,{expires:number;proof:string;grant:Awaited<ReturnType<typeof redeem>>['grant']}>();
 router.use(async(_req,res,next)=>{
  res.set({'Referrer-Policy':'no-referrer','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});
  assert(ssoConfigured(),404,'Вход через согласования не подключён.');
  const {source}=await ssoSettings();
  assert(!source.setup&&!source.taskDirectory,503,'Вход будет доступен после сверки сотрудников.');
  next();
 });
 router.get('/start',async(_req,res)=>{
  const {origin}=await ssoSettings(),state=nonce();
  res.cookie('ruspet_sso_state',state,cookie);
  res.redirect(303,panel+'/sso/login?'+new URLSearchParams({redirect_uri:origin+'/sso/callback',state}));
 });
 async function finish(req:express.Request,res:express.Response,grant:Awaited<ReturnType<typeof redeem>>['grant']){
  await clearBrowserLogin(req,res);
  const token=await grantSession(grant);
  res.cookie('ruspet_session',token,{...sessionCookieOptions(),maxAge:72*3600000});
  res.redirect(303,'/');
 }
 router.get('/callback',async(req,res)=>{
  const attempt=attempts.enter([{key:req.ip??'unknown',attempts:30}]);
  assert('finish' in attempt,429,'Слишком много попыток. Повторите вход через минуту.');
  let failed=true;
  try{
   const expected=readCookie(req,'ruspet_sso_state');
   const {code,state}=z.object({code:z.string().min(1).max(2048),state:z.string().min(1).max(128).optional()}).parse(req.query);
   if(state!==undefined)assert(expected&&state===expected,403,'Ссылка для входа устарела. Начните вход заново.');
   res.clearCookie('ruspet_sso_state',{path:'/sso'});
   const {name,grant}=await redeem(code);
   failed=false;
   if(state)return await finish(req,res,grant);
   // Direct links from the other sidebar have no state. Confirm the mapped identity in the same browser.
   const id=nonce(),proof=nonce();
   for(const [key,item] of pending)if(item.expires<=Date.now())pending.delete(key);
   assert(pending.size<256,429,'Повторите вход через минуту.');
   pending.set(id,{proof,grant,expires:Date.now()+120000});
   setTimeout(()=>pending.delete(id),120000).unref();
   res.cookie('ruspet_sso_pending',id,cookie);
   res.send(page(`<h2>Войти в систему?</h2><p>${escape(name)}</p><form method="post" action="/sso/confirm"><input type="hidden" name="proof" value="${proof}"><button>Продолжить</button></form>`));
  }finally{attempt.finish(failed);}
 });
 router.post('/confirm',express.urlencoded({extended:false,limit:'1kb'}),async(req,res)=>{
  const id=readCookie(req,'ruspet_sso_pending')??'',row=pending.get(id);
  assert(row&&row.expires>Date.now()&&row.proof===req.body?.proof,403,'Ссылка для входа устарела. Начните вход заново.');
  pending.delete(id);res.clearCookie('ruspet_sso_pending',{path:'/sso'});
  await finish(req,res,row.grant);
 });
 router.use((err:unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{
  const message=err instanceof AppError?err.message:'Не удалось войти. Откройте новую ссылку в системе согласований.';
  res.status(err instanceof AppError?err.status:400).send(page('<p>'+escape(message)+'</p>'));
 });
 return router;
}
