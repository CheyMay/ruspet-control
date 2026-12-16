import {taskCode} from './queues.js';
import type {Task} from './types.js';

export function approvalLetter(task:Pick<Task,'title'>){
 return taskCode(task.title).code.match(/^[РЕП]?([ВПЗ])[БМ]?[*#]$/u)?.[1] as 'В'|'П'|'З'|undefined;
}

export function taskApprovalPolicy(task:Pick<Task,'title'|'important'|'approval_watch_required'>){
 const letter=approvalLetter(task);
 return {letter,sales:letter==='В'||task.important===true||task.approval_watch_required===true};
}

export const requiresDeadlineReason=(task:Pick<Task,'title'>)=>approvalLetter(task)!=='З';
export const salesApprovalLabel='Руководитель продаж';
