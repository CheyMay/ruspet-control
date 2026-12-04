import {pool} from './db.js';
import type {User} from '../shared/types.js';

export async function workingUser(user:User):Promise<User>{
 if(!user.root_access||!user.owner_work_profile_id||user.owner_account_id)return user;
 const {rows:[profile]}=await pool.query<Pick<User,'id'|'name'|'branch_id'|'position'>>(`SELECT id,name,branch_id,position
  FROM users WHERE id=$1 AND NOT root_access`,[user.owner_work_profile_id]);
 return profile?{...user,...profile,owner_account_id:user.id}:user;
}
