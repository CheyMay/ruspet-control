import type {Task} from '../shared/types.js';

const createdDate=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',year:'numeric'});

export function TaskMeta({task,showClient=true}:{task:Pick<Task,'created_at'|'client_names'|'client_refs'>;showClient?:boolean}){
 const created=new Date(task.created_at);
 const clients=[...new Set([...(task.client_names??[]),...(task.client_refs??[]).map(client=>client.name)])];
 return <span className="task-meta">
  <span className="task-meta-facts">
  {Number.isFinite(created.getTime())&&<span>Создана <time dateTime={task.created_at}>{createdDate.format(created)}</time></span>}
  </span>
  {showClient&&clients.length>0&&<small className="task-meta-client-line">Клиент · {clients.join(', ')}</small>}
 </span>;
}
