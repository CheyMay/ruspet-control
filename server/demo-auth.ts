import type {Request} from 'express';

const localHost=/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
const localPeers=new Set(['127.0.0.1','::1','::ffff:127.0.0.1']);
const forwardingHeaders=['Forwarded','X-Forwarded-For','X-Forwarded-Host','X-Forwarded-Proto'];

export function demoAuthAllowed(req:Request){
 if(process.env.DEMO_AUTH!=='true'||process.env.NODE_ENV==='production'||process.env.TRUST_LOOPBACK_PROXY==='true')return false;
 const origin=process.env.PUBLIC_ORIGIN;
 if(origin){
  try{
   const url=new URL(origin);
   if(!['http:','https:'].includes(url.protocol)||!localHost.test(url.host))return false;
  }catch{return false;}
 }
 return localPeers.has(req.socket.remoteAddress??'')&&localHost.test(req.get('Host')??'')&&
  forwardingHeaders.every(header=>req.get(header)===undefined);
}
