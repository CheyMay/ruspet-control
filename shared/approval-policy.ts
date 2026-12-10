import {taskCode} from './queues.js';
import type {Task} from './types.js';

export function approvalLetter(task:Pick<Task,'title'>){
 return taskCode(task.title).code.match(/^[РЕ]?([ВПЗ])[БМ]?[*#]$/u)?.[1] as 'В'|'П'|'З'|undefined;
}

export function taskApprovalPolicy(task:Pick<Task,'title'|'important'>){
 const letter=approvalLetter(task);
 return {letter,sales:letter==='В'||task.important===true};
}

export const salesApprovalLabel='Руководитель продаж';
