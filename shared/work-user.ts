import type {Task,User} from './types.js';

export const accountUserId=(user:User)=>user.root_access&&user.owner_account_id||user.id;

export const isWorkingUser=(user:User,id:string|null|undefined)=>id===user.id||id===accountUserId(user);

export const isOpenTask=(task:Task)=>task.status==='active'||task.status==='review';

// Keep closed history for explicit filters, but count only the default “Все мои” list.
export function personalTaskList(user:User,visible:Task[]){
 const tasks=visible.filter(t=>isWorkingUser(user,t.assignee_id)||isWorkingUser(user,t.creator_id));
 const openCount=tasks.reduce((count,t)=>count+Number(isOpenTask(t)),0);
 return {tasks,openCount};
}
