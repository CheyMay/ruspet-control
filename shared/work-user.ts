import type {User} from './types.js';

export const accountUserId=(user:User)=>user.root_access&&user.owner_account_id||user.id;

export const isWorkingUser=(user:User,id:string|null|undefined)=>id===user.id||id===accountUserId(user);
