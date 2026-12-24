import type {User} from './types.js';

export function onlyOwnCompanies(actor:Pick<User,'role'|'position'>){
 return actor.role==='employee'&&/(?:^|[^\p{L}])менеджер(?:$|[^\p{L}])/iu.test(actor.position);
}
