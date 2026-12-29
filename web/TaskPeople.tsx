import type {Task,User} from '../shared/types.js';

export function TaskPeople({task,users,onOwner,onCreator}:{onOwner?:()=>void;onCreator?:()=>void;task:Pick<Task,'assignee_id'|'creator_id'>;users:User[]}){
 const name=(id:string)=>users.find(person=>person.id===id)?.name??id;
 return <div className="task-people">
  <span><span className="muted">Исполнитель</span> {onOwner?<button type="button" className="filter-value" title="Показать задачи этого исполнителя" onClick={onOwner}>{name(task.assignee_id)}</button>:name(task.assignee_id)}</span>
  <span><span className="muted">Постановщик</span> {onCreator?<button type="button" className="filter-value" title="Показать задачи этого постановщика" onClick={onCreator}>{name(task.creator_id)}</button>:name(task.creator_id)}</span>
 </div>;
}
