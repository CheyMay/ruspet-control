import {formattedTaskCode,taskCode} from '../shared/queues.js';

// Keep the remote title and the sync baseline verbatim. The classification is local.
export function bitrixLocalCode(title:string,self:boolean,control:boolean|null|undefined,raw:Record<string,unknown>={},previous=''){
 const explicit=taskCode(title);
 if(explicit.valid&&(!explicit.legacy||/^[\p{L}\d]{2,12}#$/u.test(explicit.code)))return explicit.code;
 const replicate=raw.REPLICATE??raw.replicate;
 const repeat=replicate==null?/^П[ЗПВ][БМ]\*$/.test(previous):['Y','TRUE','1'].includes(String(replicate).toUpperCase());
 return formattedTaskCode(repeat?'repeat':'once',self||control===false?'З':'П','М');
}
