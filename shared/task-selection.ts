import type {Task} from './types.js';
/** Business selection, independent of deadline and completion. Do not infer checklist completion. */
export function exclusionReason(task:Pick<Task,'title'>&{id?:string}):'checklist'|'unfinished_analysis'|null{
 // Locally created tasks (including partner imports) must stay accessible after a rename.
 if(task.id?.startsWith('L-'))return null;
 const title=(task.title||'').normalize('NFKC').toLocaleLowerCase('ru-RU').replace(/[‐‑‒–—−]/g,'-').replace(/\s+/g,' ');
 const routine=title.trim().replace(/^[а-я]{2,3}[*#]\s*/u,'');
 if(/^(?:свериться с |проверить )?(?:(?:утренн|дневн|вечерн|ежедневн)[а-я]+ )?чек[ -]*лист[а-я]*(?:\s|$)/u.test(routine))return 'checklist';
 if(/^(?:займись )?анализ(?:а|ом|у|е)?\s+не\s*выполненн[а-я]*\s+задач[а-я]*(?=$|[^а-я])/.test(routine))return 'unfinished_analysis';
 return null;
}
