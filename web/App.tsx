import {purgeExpiredDrafts,useFormDraft} from './local-drafts.js';
import {DayOrder} from './HomeLayout.js';
import {approvalReminderMinutes,defaultDeadlineTime,defaultLowBudgetApprovalLimit} from '../shared/task-defaults.js';
import {orderedItems} from './OrderedItems.js';
import {reorder} from './LayoutTools.js';
import {LayoutUser} from './DataTable.js';
import {HelpHint} from './HelpHint.js';
import {groupedTaskRows,type TaskGrouping} from '../shared/task-list-grouping.js';
import {TeamPlanFact} from './DailyPlanFact.js';
import type {TaskChecklistItem} from '../shared/types.js';
import {assignmentPlanLabel,planningQueueLabels,type PlanningQueues} from '../shared/personal-calendar.js';
import {QuickTaskReview} from './QuickTaskReview.js';
import {TaskColumnHeader} from './TaskColumnHeader.js';
import {TaskViewBar,ToolHeading} from './TaskViewBar.js';
import {ActiveFilters,one,many,shortDate} from './ActiveFilters.js';
import {WorkspaceSettings,useWorkspaceSync} from './workspace-sync.js';
import {FilterPresets,PresetOwner} from './TaskFilterPresets.js';
import {quickReviewItems,reviewIsDeferred,reviewIsDue,type QuickReviewItem} from '../shared/quick-review.js';
import {quickWorkActions} from '../shared/work-actions.js';
import {AdditionalReviewerPicker,FixedTaskTime,ReviewerReplacement,TaskLifecycle,TaskReviewers,lifecycleActions,lifecycleLabels,type LifecycleAction} from './TaskExecutionSettings.js';
import {TaskCreatorViews,TaskCreatorViewSettings} from './TaskCreatorViews.js';
import {TaskId,TaskNumbers,TaskReferences} from './TaskId.js';
import {branchApprovalLead} from '../shared/branches.js';
import {approvalResult,submissionState,taskCardPage,TaskBranchReview,TaskCardDisclosure,TaskCardFields,TaskDecisionSummary,TaskEditPanel,TaskSubmissionRecord} from './TaskCardSections.js';
import {roleLabels as roles} from './employee-roles.js';
import {DelegationInbox,OrgWorkspace} from './OrgWorkspace.js';
import {TaskDelegation} from './TaskDelegation.js';
import {TaskChecklist} from './TaskChecklist.js';
import {TaskIntegration} from './TaskIntegration.js';
import {normalizeTaskNumber,taskNumber,taskNumberAliases} from '../shared/task-number.js';
import {taskCode,taskRequiresResult} from '../shared/queues.js';
import {requiresDeadlineReason} from '../shared/approval-policy.js';
import {ProductCatalog} from './Crm.js';
import {ClientNotes} from './ClientNotes.js';
import {pushSectionStep} from './section-history.js';
import {CommandPanel,type WorkspaceCommand} from './CommandPanel.js';
import type {SearchHit} from '../shared/workspace-search.js';
import {TaskGroupPicker,type TaskGroupsData} from './TaskGroups.js';
import type {ClientDealRef} from '../shared/client-deals.js';
import type {ProcessDraft} from './WorkDesign.js';
import {BitrixActivity} from './BitrixActivity.js';
import {TaskDiscussion,TaskResults} from './TaskDiscussion.js';
import {BitrixTaskData} from './BitrixTaskDetails.js';
import {EmployeeFilter,SearchFilter} from './SearchFilter.js';
import {AccessDirectory,SystemHealth,moscowTimestamp} from './SystemHealth.js';
import {AccountSettings} from './AccountSettings.js';
import {readFilterSelection,useRememberedFilter,writeFilterSelection} from './remembered-filter.js';
import {Journal} from './Journal.js';
import {DirectorWeeklyTasks} from './DirectorApprovals.js';
import {ApprovalWorkspace} from './ApprovalWorkspace.js';
import {ApprovalHierarchySettings} from './ApprovalHierarchySettings.js';
import {UndoAction} from './UndoAction.js';
import {StaffUndo} from './StaffUndo.js';
import {ManagementPreference,Performance} from './Management.js';
import {formatPrice,priceBand,priceLabels,taskPrice} from '../shared/pricing.js';
import {branchCovers,unassignedBranch} from '../shared/branches.js';
import {ReminderInbox} from './ReminderInbox.js';
import {ManagerHome} from './ManagerHome.js';
import {TaskRoleSwitch} from './TaskRoleSwitch.js';
import {isTeamScope,teamScopeLabels} from '../shared/team-scopes.js';
import {MobileWorkspace} from './MobileWorkspace.js';
import {MeetingList,MeetingsButton,type MeetingRequest} from './Meetings.js';
import {TaskBatchActions} from './TaskBatchActions.js';
import {accountUserId,isWorkingUser,isOpenTask,personalTaskList} from '../shared/work-user.js';
import {OwnerPet} from './OwnerPet.js';
import {PersonalCalendar,PersonalTaskPlan} from './PersonalCalendar.js';
import {PlanningQueue} from './PlanningQueue.js';
import {ImportantNotices,NotificationCenter,NotificationSettings} from './NotificationCenter.js';
import {syncDeviceNotifications} from './DeviceNotifications.js';
import {playNotificationSound,unlockNotificationSound} from './NotificationSound.js';
import {isMoscowWeekend,weekendNoticeRelease} from '../shared/notification-time.js';
import {SettingsSections} from './SettingsSections.js';
import {canOpenFullWorkspacePage as canOpenWorkspacePage,type WorkspacePage as Page} from '../shared/workspace-access.js';
import {TaskReminders} from './TaskReminders.js';
import {QualityWorkspace} from './QualityWorkspace.js';
import {WrittenRules} from './WrittenRules.js';
import {WorkspaceGuide,WorkspaceTour} from './WorkspaceGuide.js';
import type {TourStep} from './WorkspaceTraining.js';
import {WorkspaceTitle} from './WorkspaceTitle.js';
import type {WorkspaceLabelKey,WorkspaceLabels} from '../shared/workspace-labels.js';
import type {AnalyticsSelection} from '../shared/team-analytics.js';
import {taskBoard} from '../shared/task-board.js';
import {taskMotion,DeskRail,DeskSplit,DeskButtons,DeskTools,TaskDots,TaskShelf,type ShelfHandle} from './TaskDesk.js';
import {TaskKanban,TaskViewSwitch} from './TaskKanban.js';
import {Login} from './Login.js';
import {ThemeToggle} from './ThemeToggle.js';
import {AccountMenu} from './AccountMenu.js';
import {CapMark,WorkspaceLoading} from './CapMark.js';
import {ActionWorkspace} from './ActionWorkspace.js';
import {BotConversation} from './BotConversation.js';
import {TelegramSettings} from './TelegramSettings.js';
import {workCount,workLabels,workQueue,workQueueTitle,type WorkBucket} from '../shared/work-queue.js';
import { Activity, Component, Fragment, lazy, Suspense, useEffect, useLayoutEffect, useState, useRef, useSyncExternalStore, type ReactNode, type FormEvent } from 'react';
import { LayoutDashboard, ListTodo, GitPullRequest, ShieldCheck, ChartNoAxesCombined, BarChart3, Users, History, Settings2, Search, ArrowUpRight, ArrowRight, ChevronRight, Check, Clock3, X, Bell, Download, RefreshCw, Filter, MessageSquare, ChevronDown, PanelLeftClose, CheckCheck, AlertCircle, Send, CalendarDays, Link, Copy, Pencil, Bookmark, BookOpen, Layers } from 'lucide-react';
import { businessDay, taskQueue, elapsedToday, plannedToday } from '../shared/queues.js';
import {compareWorkPlan,hasCompanyOverview,type ReportView} from '../shared/report-parameters.js';
import {summarize} from '../shared/analytics.js';
import {TeamTasks} from './TeamTasks.js';
import { Dashboard } from './Dashboard.js';
import {Appearance} from './Appearance.js';
import {canEditTaskPrice} from '../shared/task-edit.js';
import {approvalChangeLines} from '../shared/approval-changes.js';
import {TableNavigation} from './TableNavigation.js';
import {useTaskDialogs} from './useTaskDialogs.js';
import { CompleteTaskDialog,ResultFileLinks,TaskEditor,TaskPriceEditor } from './TaskWorkflow.js';
import {TaskPeople} from './TaskPeople.js';
import {TaskMeta} from './TaskMeta.js';
import {activeTaskApproval,approvalTurn,bitrixAllowsDirectCompletion,canAcceptCurrentResult,canReview,canComplete,requiresTaskReview,canSetApprovedDeadline,canForwardDeadlineToBranch,completionBlockedByAcceptance,taskNextAction} from '../shared/actions.js';
import { History as TaskHistory } from './History.js';
import {api,ApiError,loadWorkspace,viewAs,workspaceDetailVersion} from './api.js';
import type { Bootstrap, Task, User, TaskDetail, Rules, Approval, DeadlineTransfer, Event, DeadlineRoutePreview } from '../shared/types.js';
type TaskView=ReportView|'personal';
const defaultTaskView:TaskView='personal';
const PilotMonitoring=lazy(()=>import('./PilotMonitoring.js').then(module=>({default:module.PilotMonitoring})));
const BitrixExchangeStatus=lazy(()=>import('./BitrixExchangeStatus.js').then(module=>({default:module.BitrixExchangeStatus})));
const StaffOnboarding=lazy(()=>import('./StaffOnboarding.js').then(module=>({default:module.StaffOnboarding})));
const BitrixArchiveStatus=lazy(()=>import('./BitrixArchiveStatus.js').then(module=>({default:module.BitrixArchiveStatus})));
const PilotReadiness=lazy(()=>import('./PilotReadiness.js').then(module=>({default:module.PilotReadiness})));
const OwnerPanel=lazy(()=>import('./OwnerPanel.js').then(module=>({default:module.OwnerPanel})));
const PetGifts=lazy(()=>import('./PetGifts.js'));
const TrainingDownloads=lazy(()=>import('./TrainingDownloads.js').then(module=>({default:module.TrainingDownloads})));
const ProjectDownloads=lazy(()=>import('./ProjectDownloads.js').then(module=>({default:module.ProjectDownloads})));
const Operations=lazy(()=>import('./Operations.js').then(module=>({default:module.Operations})));
const TeamAnalytics=lazy(()=>import('./TeamAnalytics.js').then(module=>({default:module.TeamAnalytics})));
const Reports=lazy(()=>import('./Reports.js').then(module=>({default:module.Reports})));
const Okb=lazy(()=>import('./WorkDesign.js').then(module=>({default:module.Okb})));
const WorkDesign=lazy(()=>import('./WorkDesign.js').then(module=>({default:module.WorkDesign})));
const TaskSpreadsheet=lazy(()=>import('./TaskSpreadsheet.js').then(module=>({default:module.TaskSpreadsheet})));
const canUseOkb=(user:User)=>canOpenWorkspacePage(user,'okb');
const canManageCatalog=(user:User)=>['admin','director','sales_head'].includes(user.role);
const retryableTaskWrite=(method:string,path:string)=>method==='PATCH'&&/^\/tasks\/[^/]+\/price$/.test(path)||method==='POST'&&(path==='/tasks'||/^\/tasks\/[^/]+\/(copy|comments|review|approvals|checklist(?:\/batch)?)$/.test(path)||/^\/approvals\/[^/]+\/(decision|clarification)$/.test(path))
 ||method==='PUT'&&/^\/tasks\/[^/]+$/.test(path);
class WorkspaceSection extends Component<{label:string;children:ReactNode},{failed:boolean}>{
 state={failed:false};
 static getDerivedStateFromError(){return {failed:true};}
 render(){
  return this.state.failed?<div className="alert error" role="alert"><span>Раздел не загрузился. Проверьте связь и обновите страницу.</span>
   <button className="button secondary" onClick={()=>location.reload()}>Обновить страницу</button></div>:
   <Suspense fallback={<p className="panel section-loading" role="status">{this.props.label}</p>}>{this.props.children}</Suspense>;
 }
}
const nav=[{id:'overview',label:'Главная',icon:LayoutDashboard},{id:'actions',label:workQueueTitle,icon:Bell},{id:'tasks',label:'Задачи',icon:ListTodo},{id:'calendar',label:'Мой календарь',icon:CalendarDays},{id:'meetings',label:'Совещания',icon:MessageSquare},{id:'approvals',label:'Согласования',icon:GitPullRequest},{id:'bot',label:'Рабочий бот',icon:MessageSquare},{id:'analytics',label:'Аналитика',icon:ChartNoAxesCombined},{id:'checks',label:'Проверки задач',icon:ShieldCheck},{id:'reports',label:'Отчёты',icon:BarChart3},{id:'people',label:'Работа сотрудников',icon:Users},{id:'journal',label:'История действий',icon:History},{id:'delegations',label:'Мои поручения',icon:ListTodo},{id:'org',label:'Оргструктура',icon:Users},{id:'processes',label:'Бизнес-процессы',icon:GitPullRequest},{id:'okb',label:'Клиенты',icon:Users},{id:'catalog',label:'Каталог',icon:ListTodo},{id:'monitoring',label:'Мониторинг',icon:ShieldCheck},{id:'settings',label:'Настройки',icon:Settings2}] as const;
const viewingEmployee=viewAs!==null;
const phone=window.matchMedia('(max-width: 760px)');
function watchPhone(change:()=>void){phone.addEventListener('change',change);return()=>phone.removeEventListener('change',change);}
const previewSections=new Set<Page>(['overview','actions','tasks','approvals','checks','reports','people','journal','delegations','notifications','guide']);
const date=(v:string|null,full=false)=>v?new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'short',...(full?{hour:'2-digit',minute:'2-digit'}:{})}):'Без срока';
const day=(v:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(v));
function TaskDescription({text,compact=false}:{text:string;compact?:boolean}){
 const [expanded,setExpanded]=useState(false);
 const preview=text.split('\n',compact?3:6).join('\n').slice(0,compact?150:480);
 const long=preview.length<text.length;
 return <section className={compact?'quick-description':'task-card-description'}>
  <h3>Описание</h3><p className={compact?'quick-review-text':'description'}>{long&&!expanded?preview.trimEnd()+'…':text}</p>
  {long&&<button type="button" className="text-button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
   {expanded?'Свернуть описание':'Показать полностью'}
  </button>}
 </section>;
}
const taskColumnLabels={people:'Исполнитель и постановщик',price:'Цена',deadline:'Крайний срок',state:'Состояние',
 transfers:'Переносы',plan:'Планируемый день работы',client:'Клиент',acceptance:'Приёмка задачи',result:'Результат',latestResult:'Последний результат',reviewers:'Доп. согласующие'} as const;
type TaskColumn=keyof typeof taskColumnLabels;
const taskColumns=Object.keys(taskColumnLabels) as TaskColumn[];
const initialTaskColumns='people,client,price,deadline,state,transfers,latestResult';
const sortColumnLabels={title:'Задача',...taskColumnLabels} as const;
type SortColumn=keyof typeof sortColumnLabels;
const defaultTaskWidths:Record<SortColumn,number>={title:275,people:205,price:140,deadline:145,state:154,
 transfers:102,client:152,plan:150,acceptance:145,result:130,latestResult:213,reviewers:160};
function readTaskWidths(value:string):Partial<Record<SortColumn,number>>{
 const widths:Partial<Record<SortColumn,number>>={};
 try{
  const saved=JSON.parse(value);
  for(const column of Object.keys(sortColumnLabels) as SortColumn[]){
   const width=saved?.[column];
   if(Number.isInteger(width)&&width>=90&&width<=640)widths[column]=width;
  }
 }catch{}
 return widths;
}
const stateLabels:Record<string,string>={unaccepted:'Новое назначение',canceled:'Отменено',pending:'На согласовании',approved:'Согласовано',rejected:'Отказано',stale:'Требует нового запроса',active:'В работе',review:'Ждёт приёмки',completed:'Завершена',waiting:'Ждём ответа',answered:'Ответ получен',escalated:'Эскалация',resolved:'Устранено'};
const managed=(u:User)=>u.role!=='employee';
const allowedRequest=(u:User,t:Task)=>u.id===t.assignee_id||u.id===t.creator_id||managed(u)&&(u.role!=='branch_manager'||(u.company_branch_access||branchCovers(u.branch_id,t.branch_id)));

function Badge({state,children}: {state:string;children?:ReactNode}) {return <span className={`badge ${state}`}><i/>{children||stateLabels[state]||state}</span>;}
function Tabs({items,value,onChange}: {items:{id:string;label:string;count?:number}[];value:string;onChange:(id:string)=>void}) {return <div className="tabs" role="tablist">{items.map(item=><button role="tab" aria-selected={value===item.id} key={item.id} className={value===item.id?'selected':''} onClick={()=>onChange(item.id)}>{item.label}{item.count!==undefined&&<span>{item.count}</span>}</button>)}</div>;}
function Timeline({events,users}: {events:Event[];users:User[]}){return <div className="timeline">{events.map(e=><div className="timeline-row" key={e.id}><span className={`event-dot ${e.kind.includes('reject')?'red':''}`}/><div><strong><TaskReferences text={e.message}/></strong><p>{users.find(u=>u.id===e.actor_id)?.name||'Система'} · {date(e.created_at,true)}</p>{typeof e.data.comment==='string'&&e.data.comment&&<blockquote>{e.data.comment}</blockquote>}{e.kind==='deadline_changed'&&<p className="change-line">{date((e.data.before as Task)?.deadline,true)} <ArrowRight size={13}/> {date((e.data.after as Task)?.deadline,true)}</p>}</div></div>)}</div>;}
export function App(){
 const compact=useSyncExternalStore(watchPhone,()=>phone.matches);
 const [users,setUsers]=useState<User[]>([]),[data,setData]=useState<Bootstrap|null>(null),[requestedPage,setPage]=useState<Page>('overview'),[error,setError]=useState(''),[toast,setToast]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
 const [bulkReview,setBulkReview]=useState(false),[bulkReviewIds,setBulkReviewIds]=useState<string[]>([]);
 const [bulkReviewBusy,setBulkReviewBusy]=useState(false),[bulkReviewSummary,setBulkReviewSummary]=useState<string[]>([]);
 const [filter,setFilter]=useRememberedFilter(data?.user.id,'App.filter','all'),[search,setSearch]=useState(''),[branch,setBranch]=useRememberedFilter(data?.user.id,'App.branch','all'),[owner,setOwner]=useRememberedFilter(data?.user.id,'App.owner','all'),[creator,setCreator]=useRememberedFilter(data?.user.id,'App.creator','all'),[client,setClient]=useRememberedFilter(data?.user.id,'App.client','all'),[workDay,setWorkDay]=useState<string|null>(null),[priceFilter,setPriceFilter]=useRememberedFilter(data?.user.id,'App.priceFilter','all'),[linkedIds,setLinkedIds]=useState<string[]|null>(null),[reportOpen,setReportOpen]=useState<string|null>(null),[reportPdf,setReportPdf]=useState(false),[sort,setSort]=useRememberedFilter(data?.user.id,'App.sort','deadline'),[fromDate,setFromDate]=useRememberedFilter(data?.user.id,'App.fromDate',''),[toDate,setToDate]=useRememberedFilter(data?.user.id,'App.toDate',''),[tablePage,setTablePage]=useState(0);
 const [settingsTarget,setSettingsTarget]=useState<string|undefined>(()=>new URLSearchParams(location.search).get('section')??undefined);
 const [workspaceLabels,setWorkspaceLabels]=useState<WorkspaceLabels>({}),[editingLabels,setEditingLabels]=useState(false);
 const [analysisMissing,setAnalysisMissing]=useState(0),[analysisLoading,setAnalysisLoading]=useState(false);
 const [columnOrder,setColumnOrder]=useRememberedFilter(data?.user.id,'task-columns-order','',true);
 const [shownColumns,setShownColumns]=useRememberedFilter(data?.user.id,'task-columns-visible',initialTaskColumns,true);
 const [savedTaskWidths,setTaskWidths]=useRememberedFilter(data?.user.id,'task-columns-widths','{}',true);
 const taskWidths=readTaskWidths(savedTaskWidths);
 const [taskGrouping,setTaskGrouping]=useRememberedFilter(data?.user.id,'task-list-grouping','none',true);
 const grouping:TaskGrouping=taskGrouping==='parent'||taskGrouping==='epic'?taskGrouping:'none';
 const [,headerColumn,headerDirection]=sort.split(':');
 const headerSort=sort.startsWith('column:')&&Object.hasOwn(sortColumnLabels,headerColumn)&&
  (headerDirection==='asc'||headerDirection==='desc')?{column:headerColumn as SortColumn,direction:headerDirection}:null;
 const columnVisibility=new Set(shownColumns.split(','));
 const savedOrder=columnOrder.split(',').includes('title')?columnOrder:'title,'+columnOrder;
 const orderedColumns=orderedItems<SortColumn>(['title',...taskColumns],savedOrder);
 const displayedColumns=orderedColumns.filter(id=>id==='title'||columnVisibility.has(id));
 const columnWidth=(id:SortColumn)=>taskWidths[id]??defaultTaskWidths[id];
 function saveColumnWidth(id:SortColumn,width?:number){
  setTaskWidths(JSON.stringify({...taskWidths,[id]:width}));
 }
 const [deskPrice,setDeskPrice]=useState<Task>();
 const [cardView,setCardView]=useRememberedFilter(data?.user.id,'App.cardView','window',true);
 const shelf=useRef<ShelfHandle>(null),restoredScroll=useRef<number|null>(null);
 const [concentrating,concentrate]=useState(false);
 const [taskPresentation,setTaskPresentation]=useRememberedFilter(data?.user.id,'App.taskPresentation','list',true);
 const [showBoardFilters,setShowBoardFilters]=useState(false);
 const [showTools,setShowTools]=useState(false);
 const additionalFilters=[branch,owner,creator,client,priceFilter,fromDate,toDate].filter(value=>value&&value!=='all').length;
 const [tour,setTour]=useState<{steps:TourStep[];index:number;taskId?:string}|null>(null);
 const preferenceOwner=data&&!viewingEmployee&&!tour?accountUserId(data.user):'';
 useEffect(()=>{purgeExpiredDrafts();},[]);
 const synced=useWorkspaceSync(preferenceOwner,data?.user.id??'');
 const [noticeTab,setNoticeTab]=useState('feed');
 const [overviewReminders,setOverviewReminders]=useState(false);
 const [showTaskMetrics,setShowTaskMetrics]=useState(false);
 const [workEntry,setWorkEntry]=useState<{bucket:'all'|WorkBucket;visit:number}>({bucket:'all',visit:0});
 const [taskView,setTaskView]=useState<TaskView>(defaultTaskView),[reportView,setReportView]=useState<ReportView|null>(null);
 const page=data&&!canOpenWorkspacePage(data.user,requestedPage,data.analyticsAccess)&&!(requestedPage==='reports'&&reportOpen)?'overview':requestedPage;
 const [selected,setSelected]=useState<string|null>(null),[detail,setDetail]=useState<TaskDetail|null>(null),[drawerTab,setDrawerTab]=useState('info'),[requestType,setRequestType]=useState<'deadline'|'completion'|null>(null),[mobileMenu,setMobileMenu]=useState(false);
 const [detailError,setDetailError]=useState('');
 const [demo,setDemo]=useState(true),[processDraft,setProcessDraft]=useState<ProcessDraft|null>(null);
 const [groups,setGroups]=useState<TaskGroupsData>({groups:[],items:{},companyGroups:[],companyItems:{}}),[groupFilter,setGroupFilter]=useState('');
 const [commandOpen,setCommandOpen]=useState(false);
 const [discussionFocus,setDiscussionFocus]=useState<string>();
 const [editor,setEditor]=useState<{task:Task|null;copyOf?:Task;companyId?:string;deal?:ClientDealRef;parent?:Task;step?:TaskChecklistItem;quote?:{id:string;text:string}}|null>(null);
 const [reviewerDialog,setReviewerDialog]=useState(false);
 const [meetingRequest,setMeetingRequest]=useState<MeetingRequest|null>(null);
 const [meetingRevision,setMeetingRevision]=useState(0);
 const [taskBatchOpen,setTaskBatchOpen]=useState(false),[taskBatchIds,setTaskBatchIds]=useState<string[]>([]);
 const [taskSpreadsheet,setTaskSpreadsheet]=useState(false);
 const [lifecycleAction,setLifecycleAction]=useState<LifecycleAction|null>(null);
 const [transferRole,setTransferRole]=useState<'assignee'|'creator'|'request-assignee'|null>(null);
 const [planDialog,setPlanDialog]=useState<string|null>(null);
 const [delegationStep,setDelegationStep]=useState<TaskChecklistItem|null>(null);
 const [completingTask,setCompletingTask]=useState<Task|null>(null);
 const [completionMode,setCompletionMode]=useState<'complete'|'submit'|'accept'|'record'>('complete');
 const [completionApproval,setCompletionApproval]=useState<Approval|null>(null);
 function beginCompletion(task:Task,mode?:'complete'|'submit'|'accept'|'record',approval?:Approval){
  if(!data)return;
  setError('');setCompletionMode(mode??(canComplete(data.user,task,data.approvalScope)?'complete':'submit'));
  setCompletionApproval(approval??null);setCompletingTask(task);
 }
 function finishFromList(task:Task){
  if(!data)return;
  const approval=data.approvals.find(item=>activeTaskApproval(task,item));
  if(!canComplete(data.user,task,data.approvalScope)||taskRequiresResult(task)||approval){
   beginCompletion(task);
   return;
  }
  void act('/tasks/'+encodeURIComponent(task.id)+'/review',{action:'complete',comment:'',expectedVersion:task.version},'POST','Задача завершена');
 }
 const [boardMove,setBoardMove]=useState<{id:string;deadline?:string;plannedDay?:string}|null>(null);
 const [okbCompany,setOkbCompany]=useState<string|null>(null),[okbDeal,setOkbDeal]=useState<string|null>(null);
 function setClientRoute(company:string|null,deal:string|null=null){setOkbCompany(company);setOkbDeal(deal);}
 const refreshGeneration=useRef(0),detailGeneration=useRef(0),detailRequest=useRef(0),toastTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const taskOpener=useRef<HTMLElement|null>(null),drawerClose=useRef<HTMLButtonElement>(null);
 const taskCardBody=useRef<HTMLDivElement>(null);
 const snapshot=useRef<Awaited<ReturnType<typeof loadWorkspace>>|undefined>(undefined);
 const detailSnapshot=useRef<{id:string;version?:string}|undefined>(undefined);
 const pendingWrites=useRef(new Map<string,string>());
 const writeRunning=useRef(false);
 const [connectionIssue,setConnectionIssue]=useState<'unavailable'|'expired'|null>(null);
 const lastNoticeCheck=useRef<{userId:string;at:string}|null>(null);
 const showToast=(message:string)=>{setToast(message);if(toastTimer.current)clearTimeout(toastTimer.current);toastTimer.current=setTimeout(()=>setToast(''),5000);};
 async function refresh(polling=false){
  const generation=++refreshGeneration.current;
  const previous=snapshot.current;
  try{
   const next=await loadWorkspace(previous,polling);
   if(generation===refreshGeneration.current){
    if(snapshot.current&&(snapshot.current.data.user.id!==next.data.user.id||accountUserId(snapshot.current.data.user)!==accountUserId(next.data.user))){closeTask();setEditor(null);pendingWrites.current.clear();}
    snapshot.current=next;
    if(next.data!==previous?.data)setData(next.data);
    setConnectionIssue(null);
   }
   return next;
  }catch(error){
   if(generation===refreshGeneration.current)setConnectionIssue(error instanceof ApiError&&error.status===401?'expired':'unavailable');
   throw error;
  }
 }
 async function refreshDetail(id:string){
  const generation=detailGeneration.current,request=++detailRequest.current;
  const version=workspaceDetailVersion(snapshot.current?.stamp);
  const next=await api<TaskDetail>('/tasks/'+encodeURIComponent(id),'GET',undefined,{timeout:10000});
  if(generation===detailGeneration.current&&request===detailRequest.current){
   detailSnapshot.current={id:next.task.id,version};
   setDetail(next);setSelected(next.task.id);setDetailError('');
  }
 }
 async function openTask(id:string,tab='info',track=true,discussionKey?:string){
  const number=normalizeTaskNumber(id);
  const task=data?.tasks.find(t=>t.bitrix_id===number)??data?.tasks.find(t=>taskNumberAliases(t).includes(number));
  if(task)id=task.id;
  if(!selected&&document.activeElement instanceof HTMLElement)taskOpener.current=document.activeElement;
  const generation=++detailGeneration.current;
  const saved=shelf.current?.peek(id);
  if(saved&&tab==='info'){tab=saved.tab;restoredScroll.current=saved.scroll;}
  else restoredScroll.current=null;
  setSelected(id);setDrawerTab(tab);setDelegationStep(null);setDiscussionFocus(discussionKey);setDetail(saved?.detail??null);setDetailError('');setError('');
  if(track&&id!==selected){
   const url=new URL(location.href);
   const target=new URLSearchParams({task:task?taskNumber(task):id});
   if(tab!=='info')target.set('tab',tab);
   if(discussionKey)target.set('message',discussionKey);
   url.hash=target.toString();
   const previous=history.state;
   if(selected&&cardView==='side'&&previous?.drawer)history.replaceState(previous,'',url);
   else history.pushState({...previous,ruspet:true,depth:(previous?.depth??0)+1,drawer:true},'',url);
   setCanGoBack(true);
  }
  try{await refreshDetail(id);}catch(e){if(generation===detailGeneration.current)setDetailError((e as Error).message);}
 }
 function clearTask(){concentrate(false);detailGeneration.current++;setDelegationStep(null);setSelected(null);setDetail(null);setRequestType(null);}
 function closeTask(track=true){
  if(track&&selected&&history.state?.drawer){history.back();return;}
  clearTask();
  if(!track)return;
  const url=new URL(location.href);url.hash='';url.searchParams.delete('task');history.replaceState(history.state,'',url);
 }
 useLayoutEffect(()=>{
  if(selected)drawerClose.current?.focus({preventScroll:true});
  else{
   if(taskOpener.current?.isConnected)taskOpener.current.focus({preventScroll:true});
   taskOpener.current=null;
  }
 },[selected]);
 function revealTaskSection(section:string){
  const body=taskCardBody.current;
  if(!body)return;
  body.scrollTop=0;
  if(section===taskCardPage(section))return;
  const targetSection=section==='delegate'?'links':section;
  const target=[...body.querySelectorAll<HTMLElement>('[data-task-section]')].find(item=>item.dataset.taskSection===targetSection);
  if(!target)return;
  if(target instanceof HTMLDetailsElement)target.open=true;
  body.scrollTop=target.getBoundingClientRect().top-body.getBoundingClientRect().top-12;
  const focus=section==='result-review'?target.querySelector<HTMLElement>('textarea'):
   target instanceof HTMLDetailsElement?target.querySelector<HTMLElement>('summary'):target;
  (focus??target).focus({preventScroll:true});
 }
 function showTaskSection(section:string){
  if(section==='plan'&&selected){setPlanDialog(selected);return;}
  if(drawerTab===section)revealTaskSection(section);
  else setDrawerTab(section);
 }
 useLayoutEffect(()=>{
  if(restoredScroll.current!==null&&taskCardBody.current){taskCardBody.current.scrollTop=restoredScroll.current;restoredScroll.current=null;return;}
  if(drawerTab==='plan'&&detail?.personalPlan&&detail.task.status==='active')setPlanDialog(detail.task.id);
  else revealTaskSection(drawerTab);
 },[drawerTab,detail?.task.id]);
 useEffect(()=>{setPlanDialog(null);setTransferRole(null);setReviewerDialog(false);setLifecycleAction(null);},[selected]);

 async function login(id:string){refreshGeneration.current++;setBusy(true);setError('');try{await api('/demo/login','POST',{userId:id});closeTask(false);setEditor(null);setTablePage(0);setSearch('');setLinkedIds(null);setWorkDay(null);setProcessDraft(null);setClientRoute(null);pendingWrites.current.clear();snapshot.current=undefined;await refresh();showToast('Пользователь переключён. Права доступа применены.');}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function logout(){
  setBusy(true);
  try{
   await api('/auth/logout','POST',{},{timeout:10000});
   refreshGeneration.current++;snapshot.current=undefined;pendingWrites.current.clear();
   setSearch('');setLinkedIds(null);setWorkDay(null);closeTask(false);setEditor(null);setProcessDraft(null);setClientRoute(null);
   setPage('overview');setError('');setConnectionIssue(null);setData(null);
  }catch(error){setError((error as Error).message);}
  finally{setBusy(false);}
 }
 async function act(path:string,body?:unknown,method='POST',message='Изменения сохранены',onSaved?:(id:string)=>void){
  if(viewingEmployee||writeRunning.current)return false;
  const request=retryableTaskWrite(method,path)?JSON.stringify([data?.user.id,method,path,body]):null;
  const key=request?(pendingWrites.current.get(request)??crypto.randomUUID()):undefined;
  if(request&&key)pendingWrites.current.set(request,key);
  const generation=detailGeneration.current;
  writeRunning.current=true;setBusy(true);setError('');
  try{
   const result=await api<{id?:string;state?:string;count?:number}>(path,method,body,key?{key,timeout:15000}:undefined);
   if(request)pendingWrites.current.delete(request);
   if(result?.id&&onSaved&&generation===detailGeneration.current){
    onSaved(result.id);
    void refresh().catch(()=>{});
   }else{
    const animate=page==='tasks'?taskMotion():undefined;
    await refresh().catch(()=>{});
    animate?.();
    if(selected&&generation===detailGeneration.current)await refreshDetail(selected).catch(e=>setError(e.message));
   }
   showToast(result?.state==='stale'?'Задача изменилась. Создайте новый запрос.':typeof result?.count==='number'?`Обработано уведомлений: ${result.count}`:message);
   return true;
  }catch(e){
   const unconfirmed=e instanceof ApiError&&(e.unconfirmed||e.status===401);
   if(unconfirmed)setConnectionIssue(e instanceof ApiError&&e.status===401?'expired':'unavailable');
   if(request&&!unconfirmed)pendingWrites.current.delete(request);
   if(e instanceof ApiError&&e.status===409){
    if(completingTask){
     const latest=await api<TaskDetail>('/tasks/'+encodeURIComponent(completingTask.id)).catch(()=>null);
     if(latest)setCompletingTask(latest.task);
    }
    if(selected&&generation===detailGeneration.current)await refreshDetail(selected).catch(()=>{});
    else await refresh().catch(()=>{});
   }
   setError(unconfirmed&&request?'Сохранение не подтверждено. Когда связь восстановится, повторите отправку в этой вкладке с теми же данными.':
    e instanceof ApiError&&e.unconfirmed?'Результат действия неизвестен. Проверьте задачу или историю перед повтором.':(e as Error).message);
   return false;
  }finally{writeRunning.current=false;setBusy(false);}
 }
 useEffect(()=>{
  let live=true;
  async function start(){
   try{
    const mode=viewingEmployee?{demo:false}:await api<{demo:boolean}>('/auth/mode','GET',undefined,{timeout:10000});
    if(!live)return;
    setDemo(mode.demo);
    if(mode.demo){const list=await api<User[]>('/demo/users','GET',undefined,{timeout:10000});if(!live)return;setUsers(list);}
    let next;
    try{next=await loadWorkspace();}
    catch(error){
     if(!live)return;
     if(!(error instanceof ApiError)||error.status!==401||viewingEmployee)throw error;
     if(!mode.demo)return;
     await api('/demo/login','POST',{userId:'director'},{timeout:10000});
     next=await loadWorkspace();
    }
    if(!live)return;
    snapshot.current=next;setData(next.data);
   }catch(error){if(live)setError((error as Error).message);}
   finally{if(live)setLoading(false);}
  }
  void start();
  return()=>{live=false;};
 },[]);
 useEffect(()=>{
  if(!data?.user.id)return;
  let last=0;
  const activity=()=>{
   if(document.visibilityState!=='visible'||!navigator.onLine||Date.now()-last<60000)return;
   last=Date.now();
   void fetch('/api/auth/activity',{method:'POST',credentials:'same-origin'}).then(res=>{if(!res.ok)last=0;}).catch(()=>{last=0;});
  };
  activity();
  const events=['pointerdown','keydown','wheel'] as const;
  for(const name of events)window.addEventListener(name,activity,{passive:true});
  return()=>{for(const name of events)window.removeEventListener(name,activity);};
 },[data?.user.id]);
 useEffect(()=>{setTablePage(0);},[filter,search,owner,branch,sort,priceFilter,fromDate,toDate]);
 useEffect(()=>{if(editor)setError('');},[editor]);
 useEffect(()=>{
  if(!data||!('serviceWorker' in navigator))return;
  if(!viewingEmployee)void syncDeviceNotifications(data.user.id).catch(()=>{});
  const received=(event:MessageEvent)=>{if(event.data?.type==='ruspet-task-notice')void refresh().catch(()=>{});};
  navigator.serviceWorker.addEventListener('message',received);
  return()=>navigator.serviceWorker.removeEventListener('message',received);
 },[data?.user.id]);
 useEffect(()=>{
  if(!data?.user.id||viewingEmployee)return;
  const unlock=()=>{void unlockNotificationSound();};
  const updatePush=()=>{void refresh().catch(()=>{});};
  window.addEventListener('click',unlock);
  window.addEventListener('keydown',unlock);
  window.addEventListener('ruspet-push-enabled',updatePush);
  return()=>{
   window.removeEventListener('click',unlock);
   window.removeEventListener('keydown',unlock);
   window.removeEventListener('ruspet-push-enabled',updatePush);
  };
 },[data?.user.id]);
 useEffect(()=>{
  if(!data||viewingEmployee)return;
  const previous=lastNoticeCheck.current;
  const noticeTime=snapshot.current?.notificationAt??data.serverTime;
  lastNoticeCheck.current={userId:data.user.id,at:noticeTime};
  if(isMoscowWeekend(new Date(noticeTime)))return;
  const notices=data.notifications.filter(notice=>!notice.read_at&&
   (weekendNoticeRelease(notice.created_at)??notice.created_at)>(previous?.at??noticeTime));
  if(previous?.userId===data.user.id&&notices.length){
   showToast(notices.every(notice=>weekendNoticeRelease(notice.created_at))?'Новые уведомления за выходные':
    notices.some(notice=>!notice.push_invitation)?'Новые рабочие уведомления':'Разрешите push в разделе «Уведомления»');
   if(notices.some(notice=>!notice.push_invitation))void playNotificationSound(data.user.id);
  }
 },[data]);
 useTaskDialogs(!!(selected||editor||requestType||boardMove||completingTask||reviewerDialog||planDialog||lifecycleAction));
 useEffect(()=>{const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!e.defaultPrevented&&!busy&&!tour&&!commandOpen&&!document.querySelector('.desk-price[open]')){if(lifecycleAction){setLifecycleAction(null);setError('');}else if(boardMove){setBoardMove(null);setError('');}else if(completingTask)setCompletingTask(null);else if(editor)setEditor(null);else if(requestType)setRequestType(null);else if(planDialog)setPlanDialog(null);else if(reviewerDialog)setReviewerDialog(false);else if(concentrating)concentrate(false);else if(selected)closeTask();}};window.addEventListener('keydown',escape);return()=>window.removeEventListener('keydown',escape);},[requestType,editor,completingTask,boardMove,busy,tour,commandOpen,selected,lifecycleAction,concentrating,planDialog,reviewerDialog]);
 useEffect(()=>{
  if(!data||tour)return;
  const toggle=(event:KeyboardEvent)=>{
   if((event.ctrlKey||event.metaKey)&&(event.code==='KeyK'||event.key.toLowerCase()==='k')&&!event.repeat){event.preventDefault();setCommandOpen(open=>!open);}
  };
  window.addEventListener('keydown',toggle);
  return()=>window.removeEventListener('keydown',toggle);
 },[data?.user.id,tour]);
 function openSettings(target:string){
  if(page==='settings'){
   if(target)window.dispatchEvent(new CustomEvent('ruspet-settings-select',{detail:target}));
   return;
  }
  go('settings');setSettingsTarget(target||undefined);
 }
 const [canGoBack,setCanGoBack]=useState(()=>Boolean(history.state?.ruspet&&history.state.depth));
 function go(next:Page,taskFilter?:string,view?:TaskView,workBucket:'all'|WorkBucket='all',track=true,params?:Record<string,string>){if(next==='actions'&&!data?.user.root_access)next='overview';if((viewingEmployee&&!previewSections.has(next))||(data&&!canOpenWorkspacePage(data.user,next,data.analyticsAccess)))return;
 const nextTaskView=view??(next===page&&taskFilter!==undefined?taskView:defaultTaskView);
 const closingReview=new URLSearchParams(location.search).has('quick')&&params?.quick!=='1';
 if(track&&(next!==page||closingReview||params?.quick==='1'))window.scrollTo({top:0,behavior:'instant'});
 if(track&&(params||next!==page||next==='tasks'&&(taskFilter!==undefined||view!==undefined||nextTaskView!==taskView)||
  next==='actions'&&workBucket!=='all'||closingReview)){
  const url=new URL(location.pathname,location.origin);url.searchParams.set('view',next);
  if(next==='tasks')url.searchParams.set('scope',nextTaskView);
  if(taskFilter&&next==='tasks')url.searchParams.set('filter',taskFilter);
  if(next==='actions'&&workBucket!=='all')url.searchParams.set('queue',workBucket);
  if(params)for(const [key,value] of Object.entries(params))url.searchParams.set(key,value);
  if(new URL(location.href).searchParams.has('full'))url.searchParams.set('full','1');
  if(url.href!==location.href){history.pushState({ruspet:true,depth:(history.state?.depth??0)+1},'',url);setCanGoBack(true);}
  routeFromUrl.current=url.search;
  if(closingReview)setQuickPlanningRetry(n=>n+1);
  if(selected)clearTask();
 }if(next!=='okb')setClientRoute(null);if(next!=='processes')setProcessDraft(null);setTablePage(0);setPage(next);setMobileMenu(false);setShowTaskMetrics(false);if(next==='settings')setSettingsTarget(undefined);if(next==='notifications')setNoticeTab('feed');if(next==='actions')setWorkEntry(previous=>({bucket:workBucket,visit:previous.visit+1}));if(next==='tasks'){setTaskView(nextTaskView);setTaskStatuses('');setBulkReviewIds([]);if(!taskFilter){setGroupFilter('');setOwner('all');setCreator('all');setClient('all');setFilter('all');setSearch('');setFromDate('');setToDate('');setBranch('all');setPriceFilter('all');setLinkedIds(null);setWorkDay(null);}}if(next==='reports'){setReportOpen(null);setReportPdf(false);setReportView(view==='personal'?null:view??null);}if(next!=='tasks'){setLinkedIds(null);setWorkDay(null);}if(taskFilter){setGroupFilter('');setCreator('all');setClient('all');setSearch('');setFromDate('');setToDate('');setWorkDay(null);setLinkedIds(null);setPriceFilter('all');setFilter(taskFilter);setOwner('all');setBranch('all');}}
 function openClient(id:string,dealId?:string){
  go('okb',undefined,undefined,'all',true,{client:id,...(dealId?{deal:dealId}:{})});
  setClientRoute(id,dealId);
 }
 const userIndex=new Map(data?.users.map(u=>[u.id,u]));
 const userById=(id:string)=>userIndex.get(id);
 useEffect(()=>{
  if(!data)return;
  let polling=false;
  const refreshVisible=()=>{
   if(document.visibilityState!=='visible'||polling||writeRunning.current||!navigator.onLine)return;
   polling=true;
   const generation=detailGeneration.current;
   void refresh(true).then(async next=>{
    const version=workspaceDetailVersion(next.stamp);
    if(selected&&generation===detailGeneration.current&&!writeRunning.current&&
     (!version||detailSnapshot.current?.id!==selected||detailSnapshot.current.version!==version))await refreshDetail(selected);
   }).catch(()=>{}).finally(()=>{polling=false;});
  };
  const offline=()=>setConnectionIssue('unavailable');
  const visible=()=>{const stamp=snapshot.current?.checkedAt??snapshot.current?.data.serverTime;if(!stamp||Date.now()-Date.parse(stamp)>30_000)refreshVisible();};
  window.addEventListener('online',refreshVisible);
  window.addEventListener('offline',offline);
  document.addEventListener('visibilitychange',visible);
  if(!navigator.onLine)offline();
  const timer=setInterval(refreshVisible,30_000);
  return()=>{
   clearInterval(timer);
   window.removeEventListener('online',refreshVisible);
   window.removeEventListener('offline',offline);
   document.removeEventListener('visibilitychange',visible);
  };
 },[data?.user.id,selected]);
 useEffect(()=>{
  if(!data?.user.id)return;
  let active=true;
  void api<WorkspaceLabels>('/workspace/labels').then(labels=>{if(active)setWorkspaceLabels(labels);}).catch(()=>{});
  return()=>{active=false;};
 },[data?.user.id]);
 useEffect(()=>{if(data&&!data.rules.showPlanning&&filter==='planned_today')setFilter('all');},[data?.rules.showPlanning,filter]);
 const routeFromUrl=useRef(location.search);
 const linkHandler=useRef<(sameSection?:boolean)=>void>(()=>{});
 linkHandler.current=(sameSection=false)=>{if(!data)return;
 const q=new URLSearchParams(location.search);
 const next=q.get('view');routeFromUrl.current=location.search;
 setAnalysisMissing(0);setAnalysisLoading(false);
 const drawer=new URLSearchParams(location.hash.slice(1));
 const taskId=drawer.get('task')??q.get('task');
 clearTask();setEditor(null);setCompletingTask(null);setBoardMove(null);setDeskPrice(undefined);setMobileMenu(false);
 if(taskId)void openTask(taskId,drawer.get('tab')??q.get('taskTab')??'info',false,drawer.get('message')??q.get('message')??undefined);
 if(sameSection)return;
 if(!next){setPage('overview');return;}
 if(next==='owner-work-log'&&data.user.root_access&&!viewingEmployee){setSettingsTarget('owner-work-log');setPage('settings');return;}
 if(next==='project-documents'&&data.user.root_access&&!viewingEmployee){setSettingsTarget('project-documents');setPage('settings');return;}
 if(next==='actions'&&!data.user.root_access){
  const bucket=q.get('queue');
  if(bucket==='overdue'||bucket==='today'){go('tasks',bucket,'mine', 'all',false);return;}
  if(bucket==='planned'){setPage('calendar');return;}
  setPage('overview');return;
 }if(nav.some(item=>item.id===next)&&!canOpenWorkspacePage(data.user,next as Page,data.analyticsAccess)){setPage('overview');return;}if(q.get('view')==='guide'){setPage('guide');return;}if(q.get('view')==='okb'){setPage('okb');setClientRoute(q.get('client'),q.get('deal'));return;}if(q.get('view')==='training'&&data.user.root_access){setSettingsTarget('training');setPage('settings');return;}if(q.get('view')==='registrations'&&data.user.role==='admin'){setSettingsTarget('registrations');setPage('settings');return;}if(q.get('view')==='approvals'&&canOpenWorkspacePage(data.user,'approvals')){setPage('approvals');return;}if(q.get('view')==='notifications'){setPage('notifications');return;}if(q.get('view')==='actions'){const bucket=q.get('queue')||'';setWorkEntry({bucket:Object.hasOwn(workLabels,bucket)?bucket as WorkBucket:'all',visit:0});setPage('actions');return;}if(q.get('view')==='analytics'&&data.analyticsAccess&&!viewingEmployee){setPage('analytics');return;}if(q.get('view')==='calendar'&&!viewingEmployee){setPage('calendar');return;}if(q.get('view')==='reports'){if(!q.get('report')&&!canOpenWorkspacePage(data.user,'reports'))return;setPage('reports');setReportOpen(q.get('report'));setReportPdf(q.get('format')==='pdf');return;}if(q.get('view')!=='tasks'){setPage(nav.find(item=>item.id===next)?.id??'overview');return;}setPage('tasks');if(q.get('compose')==='1'&&!viewingEmployee){const url=new URL(location.href);url.searchParams.delete('compose');history.replaceState(history.state,'',url);routeFromUrl.current=url.search;setEditor({task:null});}
 const scope=q.get('scope'),ownerParam=q.get('owner');
 if(scope==='personal'||scope==='mine'||scope==='created'||isTeamScope(scope)||scope==='company')setTaskView(scope);
 else if(ownerParam===data.user.id)setTaskView('mine');
 else if((ownerParam||q.has('report'))&&hasCompanyOverview(data.user))setTaskView('company');
 else if(ownerParam&&managed(data.user))setTaskView('team');
 else setTaskView(defaultTaskView);
 const analyticsMetric=q.get('analytics-metric');
 if(analyticsMetric&&data.analyticsAccess){
  setTablePage(0);setSearch('');setGroupFilter('');setBranch('all');setOwner('all');setFromDate('');setToDate('');
  setPriceFilter('all');setWorkDay(null);setFilter('all');setLinkedIds([]);setAnalysisLoading(true);
  const expected=location.search,params=new URLSearchParams({metric:analyticsMetric,period:q.get('analytics-period')??'day'});
  for(const group of (q.get('analytics-group')??'').split('|').filter(Boolean))params.append('group',group);
  for(const person of readFilterSelection(q.get('analytics-people')??''))params.append('employee',person);
  for(const name of ['person','stage']){const value=q.get('analytics-'+name);if(value)params.set(name,value);}
  void api<AnalyticsSelection>('/analytics/drilldown?'+params).then(result=>{
   if(location.search===expected){setLinkedIds(result.ids);setAnalysisMissing(result.total-result.ids.length);}
  }).catch(error=>{if(location.search===expected)setError(error.message);})
    .finally(()=>{if(location.search===expected)setAnalysisLoading(false);});
  return;
 }
 setTablePage(0);setSearch('');setBranch('all');setFromDate('');setToDate('');setLinkedIds(null);
 setFilter(q.get('filter')||'all');setOwner(q.get('owner')||(history.state?.depth?owner:'all'));setWorkDay(q.get('day'));
 if(['deadline','title','transfers','price_desc','work_priority','urgency'].includes(q.get('sort')||''))setSort(q.get('sort')!);
 setPriceFilter(q.get('price')||'all');
 const person=q.get('person');
 if(person)setLinkedIds(data.tasks.filter(task=>(task.status==='active'||task.status==='review')&&
  (task.assignee_id===person||task.creator_id===person)).map(task=>task.id));
 const reportId=q.get('report');
 if(!reportId)return;
 setLinkedIds([]);
 const expected=location.search;
 void api<import('../shared/types.js').Report>('/reports/'+encodeURIComponent(reportId)).then(r=>{
  if(routeFromUrl.current!==expected||location.search!==expected)return;
  const subset=q.get('subset'),s=r.summary,at=new Date(s?.to||r.created_at);
  const byOutcome:Record<string,string[]|undefined>={
   submitted:s?.activity.submittedIds,transferred:s?.outcomes?.transferIds,requested_transfer:s?.outcomes?.requestedTransferIds,
   explained:s?.outcomes?.explanationIds,approval_decision:s?.approvalQueue?.decisionIds,
   approval_clarification:s?.approvalQueue?.clarificationIds,creator_open:s?.creatorProgress?.openIds,
   creator_moved:s?.creatorProgress?.movedIds,creator_idle:s?.creatorProgress?.idleOverdueIds,
   creator_decision:s?.creatorProgress?.myDecisionIds,creator_on_time:s?.creatorProgress?.closedOnTimeIds,
   creator_late:s?.creatorProgress?.closedLateIds,expected:s?.front.expectedIds,front_closed:s?.front.closedIds,
   processed:s?.activity.processedIds,closed:s?.activity.closedIds,remaining:s?.front.remainingIds,
   tomorrow:s?.tomorrow.ids,late:s?.lateIds,
  };
  const ids=subset&&Object.hasOwn(byOutcome,subset)?byOutcome[subset]??[]:r.rows.filter(task=>{
   if(subset==='elapsed_today')return elapsedToday(task,at);
   if(subset==='due_later_today')return taskQueue(task,at)==='today'&&!elapsedToday(task,at);
   return !subset||subset==='all'||taskQueue(task,at)===subset;
  }).map(task=>task.id);
  setLinkedIds(ids);setFilter('all');
 }).catch(error=>{if(routeFromUrl.current===expected&&location.search===expected)setError(error.message);});
 };
 useEffect(()=>{
  if(!data)return;
  if(!history.state?.ruspet)history.replaceState({ruspet:true,depth:0},'',location.href);
  const follow=()=>{
   if(location.search!==routeFromUrl.current&&[location.search,routeFromUrl.current].some(value=>new URLSearchParams(value).has('quick')))
    setQuickPlanningRetry(n=>n+1);
   setCanGoBack(Boolean(history.state?.ruspet&&history.state.depth));linkHandler.current(location.search===routeFromUrl.current);
  };
  linkHandler.current();
  const advanced=()=>{routeFromUrl.current=location.search;setCanGoBack(true);};
  window.addEventListener('popstate',follow);
  window.addEventListener('ruspet:section-step',advanced);
  return()=>{window.removeEventListener('popstate',follow);window.removeEventListener('ruspet:section-step',advanced);};
 },[data?.user.id]);
 const now=data?new Date(data.serverTime):new Date();
 const onApproval=(t:Task)=>taskIndex.get(t.id)===t?pendingTasks.has(t.id):!!data?.approvals.some(a=>activeTaskApproval(t,a));
 const overdue=(t:Task)=>!onApproval(t)&&(taskQueue(t,now)==='overdue'||elapsedToday(t,now));
 async function refreshGroups(){
  const next=await api<TaskGroupsData>('/task-groups');setGroups(next);
 }
 useEffect(()=>{
  if(!data||viewingEmployee){setGroups({groups:[],items:{},companyGroups:[],companyItems:{}});return;}
  let active=true;
  void api<TaskGroupsData>('/task-groups').then(next=>{if(active)setGroups(next);}).catch(()=>{});
  return()=>{active=false;};
 },[data?.user.id,page,viewingEmployee]);
 const taskState=(t:Task)=>onApproval(t)?'pending':overdue(t)?'overdue':t.status==='active'&&(t.assignment_pending||detail?.task.id===t.id&&detail.assignmentReceipt?.state==='pending')?'unaccepted':t.status;
 const [taskStatuses,setTaskStatuses]=useRememberedFilter(data?.user.id,'task-statuses','');
 const statusSelection=readFilterSelection(taskStatuses);
 const matchesStatus=(task:Task)=>!statusSelection.length||statusSelection.includes(task.status);
 const returned=(task:Task)=>task.status==='active'&&(clarifications.has(task.id)||lastSubmissions.get(task.id)==='returned');
 const filterTasks=(items:Task[],f=filter,explicitStatus=!!statusSelection.length)=>items.filter(t=>{
  if(f.startsWith('day:'))return t.status==='active'&&!onApproval(t)&&!!t.deadline&&businessDay(t.deadline)===f.slice(4);
  const deadline=taskQueue(t,now);
  switch(f){
   case 'all':return explicitStatus||!!linkedIds||isOpenTask(t);
   case 'inactive-staff':return t.inactive_actor===true;
   case 'unaccepted':return t.assignment_pending===true;
   case 'risk':return t.customer_risk===true&&(t.status==='active'||t.status==='review');
   case 'planned_today':return !onApproval(t)&&(data?.workDays?.[t.id]===businessDay(now)||plannedToday(t,now));
   case 'active':return isOpenTask(t);
   case 'overdue':return overdue(t);
   case 'my_due':return t.assignee_id===data?.user.id&&!onApproval(t)&&['today','overdue'].includes(deadline);
   case 'today':return !onApproval(t)&&deadline==='today'&&!elapsedToday(t,now);
   case 'upcoming':case 'no_deadline':return !onApproval(t)&&deadline===f;
   case 'completed':case 'canceled':return t.status===f;
   case 'review':return t.status==='review'&&!onApproval(t);
   case 'returned':return returned(t);
   case 'waiting':return !onApproval(t)&&data?.controls.some(c=>c.task_id===t.id&&['waiting','escalated'].includes(c.state));
   case 'pending':return onApproval(t);
   default:return false;
  }
 });
 function tableOrder(tasks:Task[]) {
  return groupedTaskRows(tasks,taskIndex,grouping,id=>{
   const ids=[groups.items[id],groups.companyItems[id]].filter((id):id is string=>!!id);
   const match=ids.find(id=>selectedGroups.has(id))??ids[0];
   if(!match)return undefined;
   const name=epicNames.get(match);
   return name?{id:match,name}:undefined;
  });
 }
 function renderTaskTable(tasks:Task[]) {
  const grouped=tableOrder(tasks);
  const rows=grouped.slice(tablePage*50,tablePage*50+50).map(row=>row.task);
  const eligible=rows.filter(task=>{
   const approval=data!.approvals.find(item=>activeTaskApproval(task,item));
   return canAcceptCurrentResult(data!.user,task,approval);
  });
  const selectedReview=eligible.filter(row=>bulkReviewIds.includes(row.id));

  const picked=tasks.filter(task=>taskBatchIds.includes(task.id));
  const batchAllowed=(task:Task)=>!task.workspace_read_only&&(task.status==='active'||task.status==='review');
  return tasks.length?<><div className="task-list-summary">
   <span role="status">{tasks.length>50?(tablePage*50+1)+'–'+(tablePage*50+rows.length)+' из '+tasks.length:'Найдено '+tasks.length}</span>
   <TableNavigation tasks/>
   {!viewingEmployee&&!tour&&!bulkReview&&!taskBatchOpen&&rows.some(batchAllowed)&&
   <button type="button" className="button secondary" onClick={()=>{setTaskBatchIds([]);setTaskBatchOpen(true);}}>Массовые действия</button>}</div>
  {taskBatchOpen&&!viewingEmployee&&!tour&&<TaskBatchActions tasks={picked} deadlineTime={defaultDeadlineTime(data!.rules)}
   close={()=>{setTaskBatchOpen(false);setTaskBatchIds([]);}} applied={async failed=>{setTaskBatchIds(failed);await refresh();}}/>}
  {!taskBatchOpen&&!viewingEmployee&&!tour&&eligible.length>0&&<div className="calendar-actions bulk-review">
   <button className="button secondary" type="button" disabled={bulkReviewBusy} onClick={()=>{setBulkReview(!bulkReview);setBulkReviewIds([]);setBulkReviewSummary([]);}}>{bulkReview?'Отменить выбор':'Массовая приёмка'}</button>
   {bulkReview&&<button className="button primary" type="button" disabled={bulkReviewBusy||selectedReview.length===0||selectedReview.length>30} onClick={async()=>{
    setBulkReviewBusy(true);setBulkReviewSummary([]);
    try {
     const {results}=await api<{results:Array<{id:string;state?:string;error?:string}>}>('/tasks/bulk-accept-results','POST',selectedReview.map(({id,version})=>({id,version})));
     const completed=results.filter(item=>item.state==='completed').length;
     const pending=results.filter(item=>item.state==='review').length;
     setBulkReviewSummary(['Завершено '+completed+' из '+results.length,...(pending?['Продолжат согласование · '+pending]:[]),
      ...results.filter(item=>item.error).map(item=>(eligible.find(task=>task.id===item.id)?.title??item.id)+' · '+item.error)]);
     setBulkReviewIds(results.filter(item=>item.error).map(item=>item.id));
     await refresh();
    }catch(error){setBulkReviewSummary([(error as Error).message]);}
    finally{setBulkReviewBusy(false);}
   }}>Принять результаты · {selectedReview.length}</button>}
   {selectedReview.length>30&&<p className="calendar-warning">Выберите до 30 задач за раз.</p>}
  </div>}
  {bulkReviewSummary.length>0&&<ul aria-live="polite">{bulkReviewSummary.map((line,index)=><li key={index}>{line}</li>)}</ul>}
  <div className="table-scroll task-table-scroll"><table className="task-list-table layout-table"
   style={{width:displayedColumns.reduce((sum,id)=>sum+columnWidth(id),170)}}>
   <thead><tr>{displayedColumns.map(id=><TaskColumnHeader key={id} id={id} items={displayedColumns}
    move={(from,to)=>setColumnOrder(reorder(orderedColumns,displayedColumns,from,to).join(','))}
    label={sortColumnLabels[id]} width={columnWidth(id)} save={width=>saveColumnWidth(id,width)} reset={()=>saveColumnWidth(id)}
    sort={headerSort?.column===id?(headerSort.direction==='asc'?'ascending':'descending'):undefined}>
    <button type="button" className="task-column-sort" onClick={()=>{
     setSort('column:'+id+':'+(headerSort?.column===id&&headerSort.direction==='asc'?'desc':'asc'));
     setTablePage(0);
    }}>{sortColumnLabels[id]}{headerSort?.column===id&&<span aria-hidden="true">{headerSort.direction==='asc'?'↑':'↓'}</span>}</button>
   </TaskColumnHeader>)}<th className="task-actions-heading">Действия</th></tr></thead>
   <tbody>{grouped.slice(tablePage*50,tablePage*50+50).map(({task:t,group,depth},rowIndex)=>{
    const approval=data!.approvals.find(a=>activeTaskApproval(t,a));
    const next=taskNextAction(t,approval,data!.approvalScope);
    const pendingAcceptance=t.assignment_pending||data!.pendingAssignmentIds?.includes(t.id);
    const blockedByAcceptance=completionBlockedByAcceptance(t,pendingAcceptance,now);
    const showHeading=group&&group.parentId!==t.id&&
     (rowIndex===0||grouped[tablePage*50+rowIndex-1]?.group?.id!==group.id);
    return <Fragment key={t.id}>
    {showHeading&&<tr className="task-list-group"><th colSpan={displayedColumns.length+1}>{group.name}</th></tr>}
    <tr data-quick-id={t.id} data-current={selected===t.id||undefined} data-urgency={t.status==='active'&&!approval?(overdue(t)?'late':taskQueue(t,now)==='today'?'today':undefined):undefined} className={group?.parentId===t.id?'task-list-parent':undefined}>
    {displayedColumns.map(id=>id==='title'?<td key={id} className="task-name-cell">{taskBatchOpen&&!viewingEmployee&&!tour&&batchAllowed(t)&&<input type="checkbox" aria-label={'Выбрать '+t.title}
      checked={taskBatchIds.includes(t.id)} onChange={event=>setTaskBatchIds(ids=>event.target.checked?[...ids,t.id]:ids.filter(id=>id!==t.id))}/>}
     {bulkReview&&!viewingEmployee&&!tour&&eligible.some(item=>item.id===t.id)&&<input type="checkbox" aria-label={'Выбрать '+t.title}
      checked={bulkReviewIds.includes(t.id)} disabled={bulkReviewBusy} onChange={e=>setBulkReviewIds(e.target.checked?[...bulkReviewIds,t.id]:bulkReviewIds.filter(id=>id!==t.id))}/>} <div className="task-list-heading" style={depth?{marginInlineStart:Math.min(depth,5)*14}:undefined}><span className="task-id"><TaskDots task={t}/><TaskId number={taskNumber(t)}/>{t.code&&taskCode(t.title).code!==t.code&&<span> {t.code}</span>}</span><button type="button" className="task-link" onClick={()=>void openTask(t.id)}><strong>{t.title}</strong></button><TaskMeta task={t} showClient={!columnVisibility.has('client')}/>{(t.priority==='high'||t.critical)&&<div className="task-flags">{t.priority==='high'&&<small>Высокий приоритет</small>}{t.critical&&<small className="red-text">Критичная</small>}</div>}</div></td>
    :<td key={id} data-task-field={id} data-field-label={sortColumnLabels[id]}
     data-empty={(id==='latestResult'&&!data!.latestResults?.[t.id]||id==='client'&&!taskClients(t).length||id==='transfers'&&!t.transfer_count)||undefined} className={id==='deadline'&&overdue(t)?'late-date':id==='transfers'?'mono':undefined}>
     {id==='people'&&<TaskPeople task={t} users={data!.users}
      onOwner={currentScope==='mine'&&!linkedIds?undefined:()=>changeFilter(()=>setOwner(t.assignee_id))}
      onCreator={()=>changeFilter(()=>setCreator(t.creator_id))}/>}
     {id==='price'&&<><button type="button" className="filter-value" title={'Фильтр по цене · '+priceLabels[priceBand(t)]} onClick={()=>changeFilter(()=>setPriceFilter(priceBand(t)))}>
       <strong>{formatPrice(t)}</strong>{taskPrice(t)!==null&&<small>{priceLabels[priceBand(t)]}</small>}</button></>}
     {id==='deadline'&&<>{t.deadline?<button type="button" className="filter-value" title="Показать задачи с таким же крайним сроком по дню"
       onClick={()=>changeFilter(()=>{const day=businessDay(t.deadline!);setFromDate(day);setToDate(day);})}>{date(t.deadline,true)}</button>:date(null,true)}{!approval&&elapsedToday(t,now)&&<small className="red-text">Время истекло сегодня</small>}</>}
     {id==='state'&&<><Badge state={taskState(t)}>{taskState(t)==='overdue'?'Просрочена':undefined}</Badge>{(approval||t.status==='review')&&next?.userId&&<small>{next.label} · {userById(next.userId)?.name??next.userId}</small>}</>}
     {id==='transfers'&&(t.transfer_count||'—')}
     {id==='plan'&&(data!.workDays?.[t.id]?.split('-').reverse().join('.')||'—')}
     {id==='client'&&(taskClients(t).length?taskClients(t).map(c=><button type="button" className="filter-value" key={c.id}
      title="Показать задачи клиента" onClick={()=>changeFilter(()=>setClient(c.id))}>{c.name}</button>):'—')}
     {id==='latestResult'&&<small style={{whiteSpace:'pre-line',overflowWrap:'anywhere'}} title={data!.latestResults?.[t.id]}>{data!.latestResults?.[t.id]?.slice(0,160)||'—'}</small>}{id==='acceptance'&&(requiresTaskReview(t)?'Обязательна':'По правилам задачи')}
     {id==='result'&&(taskRequiresResult(t)?'Обязателен':'По желанию')}
     {id==='reviewers'&&([...new Set([...(t.deadline_reviewers??[]),...(t.completion_reviewers??[])])].map(id=>userById(id)?.name??id).join(', ')||'—')}
    </td>)}
    <td><div className="task-row-actions">
     {!viewingEmployee&&!t.workspace_read_only&&isWorkingUser(data!.user,t.assignee_id)&&t.assignment_pending&&!approval&&blockedByAcceptance&&
      <button type="button" className="button secondary" onClick={()=>void openTask(t.id,'plan')}>{assignmentPlanLabel(t,now)}</button>}
     {!viewingEmployee&&canAcceptCurrentResult(data!.user,t,approval)&&
      <button type="button" className="button primary" disabled={busy} onClick={()=>void act(`/tasks/${t.id}/review`,{action:'accept',comment:'',expectedVersion:t.version},'POST','Результат принят, задача завершена.')}>Принять задачу</button>}
     {!viewingEmployee&&!t.workspace_read_only&&canComplete(data!.user,t,data!.approvalScope)&&approval?.type!=='completion'&&!blockedByAcceptance&&
      <button type="button" className="button secondary" disabled={busy} onClick={()=>finishFromList(t)}>Завершить</button>}
     {!viewingEmployee&&!t.workspace_read_only&&t.status==='active'&&approval?.type!=='completion'&&
      allowedRequest(data!.user,t)&&
      !bitrixAllowsDirectCompletion(t)&&!canComplete(data!.user,t,data!.approvalScope)&&!blockedByAcceptance&&
      <button type="button" className="button secondary" disabled={busy} onClick={()=>beginCompletion(t,'submit')}>Передать на приёмку</button>}
    </div></td>
   </tr></Fragment>;})}</tbody>
  </table></div></>:<div className="empty" role="status">
   {filteredList||linkedIds?<><Search size={25}/><h3>Задач по этим условиям нет</h3>
    <button className="text-button" type="button" onClick={resetTaskSearch}>{linkedIds?'Сбросить выборку':'Сбросить фильтры'}</button></>:
    <><CheckCheck size={25}/><h3>Открытых задач нет</h3><p>Завершённые и отменённые можно найти в фильтре «Статус».</p></>}
  </div>;
 }
 const routeParams=new URLSearchParams(location.search);
 const planParam=routeParams.get('plan');
 const planBucket=planParam&&Object.hasOwn(planningQueueLabels,planParam)?planParam as keyof PlanningQueues:undefined;
 const quickPlanningUser=!viewingEmployee&&!/^\/mobile\/?$/.test(location.pathname)&&['overview','actions','calendar'].includes(page)?data?.user.id:undefined;
 const [quickPlanning,setQuickPlanning]=useState<{user:string;queues?:PlanningQueues;error?:string}>();
 const [quickPlanningRetry,setQuickPlanningRetry]=useState(0);
 useEffect(()=>{
  if(!quickPlanningUser){setQuickPlanning(undefined);return;}
  let active=true;
  void api<PlanningQueues>('/personal-calendar/queues','GET',undefined,{timeout:8000})
   .then(queues=>{if(active)setQuickPlanning({user:quickPlanningUser,queues});})
   .catch(e=>{if(active)setQuickPlanning(previous=>({user:quickPlanningUser,queues:previous?.user===quickPlanningUser?previous.queues:undefined,error:e.message}));});
  return()=>{active=false;};
 },[quickPlanningUser,data?.serverTime,quickPlanningRetry]);
 if(loading)return <WorkspaceLoading/>;
 if(!data&&viewingEmployee)return <div className="boot"><h2>Просмотр недоступен</h2><p role="alert">{error}</p><a className="button secondary" href="/">Перейти в панель</a></div>;
 if(!data&&!demo&&!error)return <Login mobile={compact} onLogin={value=>{snapshot.current=undefined;pendingWrites.current.clear();setConnectionIssue(null);setData(value);}}/>;
 if(!data)return <div className="boot"><h2>Не удалось открыть систему</h2><p>{error}</p><button onClick={()=>location.reload()}>Попробовать снова</button></div>;
 const connectionNotice=connectionIssue&&<div className="alert error connection-notice" role="status">
  <span>{connectionIssue==='expired'?'Сессия завершилась. Войдите снова в другой вкладке, чтобы сохранить открытые формы.':
   `Не удалось обновить данные. Последняя синхронизация в ${new Date(data.serverTime).toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'})} МСК.`}</span>
  {connectionIssue==='expired'?<a className="button secondary" href="/" target="_blank" rel="noopener">Войти</a>:
   <button className="button secondary" disabled={busy} onClick={()=>void refresh().catch(()=>{})}>Повторить</button>}
 </div>;
 const mobilePath=location.pathname==='/mobile'||location.pathname==='/mobile/';
 const mobileView=!viewingEmployee&&!tour&&mobilePath;
 const commandTasks=data.tasks;
 const commandPageAllowed=(area:Page)=>(!viewingEmployee||previewSections.has(area))&&(data.user.root_access||area!=='actions'||mobileView)&&canOpenWorkspacePage(data.user,area,data.analyticsAccess);
 function openCommandPage(area:Page,params?:Record<string,string>){
  if(!commandPageAllowed(area))return;
  if(mobileView){
   const url=new URL('/',location.origin);
   url.searchParams.set('view',area);url.searchParams.set('full','1');
   if(params)for(const [key,value] of Object.entries(params))url.searchParams.set(key,value);
   location.assign(url.href);return;
  }
  go(area,undefined,undefined,'all',true,params);
 }
 function openSearchHit(hit:SearchHit){
  if(hit.kind==='task'||hit.kind==='comment'){
   const tab=hit.kind==='comment'?'discussion':'info',id=hit.taskId??hit.id;
   const focus=hit.kind==='comment'?hit.id:undefined;
   if(mobileView)openCommandPage('tasks',{task:id,taskTab:tab,...(focus?{message:focus}:{})});
   else void openTask(id,tab,true,focus);
   return;
  }
  if(hit.kind==='company'){openCommandPage('okb',{client:hit.id});setClientRoute(hit.id);}
  if(hit.kind==='report'){openCommandPage('reports',{report:hit.id});setReportOpen(hit.id);}
  if(hit.kind==='person'){
   openCommandPage('tasks',{person:hit.id});
   setLinkedIds(commandTasks.filter(task=>(task.status==='active'||task.status==='review')&&(task.assignee_id===hit.id||task.creator_id===hit.id)).map(task=>task.id));
  }
 }
 const commands:WorkspaceCommand[]=[
  ...(!viewingEmployee?[{id:'create-task',label:'Создать задачу',keywords:'новая поставить назначить поручение',
   run:()=>{if(mobileView)openCommandPage('tasks',{compose:'1'});else {setError('');setEditor({task:null});}}}]:[]),
  ...(!viewingEmployee&&(mobileView||commandPageAllowed('bot'))?[{id:'text-to-action',label:'Подготовить действие из текста',
   keywords:'вставить поручение команда разобрать',run:()=>mobileView?location.assign('/mobile?compact=1&draft=text'):openCommandPage('bot',{draft:'text'})}]:[]),
  ...[{id:'notifications',label:'Уведомления'},...nav].filter(item=>commandPageAllowed(item.id as Page))
   .map(item=>({id:'page:'+item.id,label:item.label,keywords:'перейти открыть раздел',run:()=>openCommandPage(item.id as Page)}))
 ];
 const commandPanel=commandOpen&&!tour&&<CommandPanel key={'commands:'+data.user.id} userId={data.user.id} commands={commands}
  branches={[...new Set(data.tasks.map(task=>task.branch_id).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'))}
  people={data.users} close={()=>setCommandOpen(false)} open={openSearchHit}/>;
 const privatePet=!viewingEmployee&&!tour&&connectionIssue!=='expired'?data.pet:undefined;
 const accountMenu=<AccountMenu key={data.user.id} user={data.user} pet={privatePet} mobile={mobileView}
  busy={busy} preview={viewingEmployee} logout={demo||viewingEmployee?undefined:()=>void logout()}
  settings={section=>{
   if(!mobileView){openSettings(section);return;}
   location.assign(section==='account'?'/mobile?compact=1&view=account':'/?'+new URLSearchParams({view:'settings',full:'1',section}));
  }}
  demo={demo?<label>Демонстрационная роль<select id="persona" value={data.user.id} disabled={busy}
   onChange={event=>void login(event.target.value)}>{users.map(u=><option key={u.id} value={u.id}>{u.name} · {roles[u.role]}</option>)}</select></label>:null}/>;
 const taskIndex=new Map(data.tasks.map(task=>[task.id,task]));
 const pending=data.approvals.filter(a=>{const task=taskIndex.get(a.task_id);return !!task&&activeTaskApproval(task,a);});
 const pendingTasks=new Set(pending.map(a=>a.task_id));
 const clarifications=new Set(pending.filter(a=>a.clarification_requested_at&&!a.clarification_answered_at).map(a=>a.task_id));
 const lastSubmissions=new Map<string,string>();
 for(const s of data.submissions)if(s.state!=='recorded'&&!lastSubmissions.has(s.task_id))lastSubmissions.set(s.task_id,s.state);
 const boardMoveTask=boardMove&&(taskIndex.get(boardMove.id)??(detail?.task.id===boardMove.id?detail.task:undefined));
 const canMoveBoardTask=(task:Task)=>!viewingEmployee&&!task.workspace_read_only&&!busy&&task.status==='active'&&!pendingTasks.has(task.id)&&allowedRequest(data.user,task);
 function moveBoardTask(task:Task,deadline?:string){
  if(canMoveBoardTask(task)){setError('');setBoardMove({id:task.id,deadline});}
 }
 const seeCalendarTask=(id:string,tab='info')=>{
  if(mobileView)openCommandPage('tasks',{task:id,taskTab:tab});
  else void openTask(id,tab);
 };
 const calendarPanel=<PersonalCalendar open={id=>seeCalendarTask(id)} refreshKey={data.serverTime} showFact={!!data.user.root_access} deadlineTime={defaultDeadlineTime(data.rules)}
    changed={refresh} deadlineRequest={(id,plannedDay)=>{
     if(pending.some(item=>item.task_id===id)){seeCalendarTask(id,'approvals');return;}
     if(taskIndex.has(id)){setError('');setBoardMove({id,plannedDay,deadline:plannedDay+'T'+defaultDeadlineTime(data.rules)});}
    }} actions={id=>{
     const task=taskIndex.get(id);
     return task&&task.status==='active'&&!task.workspace_read_only&&pending.find(a=>a.task_id===task.id)?.type!=='completion'?<>
      {!completionBlockedByAcceptance(task,task.assignment_pending,now)&&(canComplete(data.user,task,data.approvalScope)||allowedRequest(data.user,task))&&
       <button type="button" className="button secondary" disabled={busy} onClick={()=>finishFromList(task)}>{canComplete(data.user,task,data.approvalScope)?'Завершить':'На приёмку'}</button>}
      {canMoveBoardTask(task)&&!task.fixed_start&&<button type="button" className="button secondary" onClick={()=>moveBoardTask(task)}>Перенести крайний срок</button>}
     </>:null;
    }}/>;
 const deadlineDialog=boardMoveTask&&<RequestModal key={boardMoveTask.id} type="deadline" task={boardMoveTask} initialDeadline={boardMove?.deadline} plannedDay={boardMove?.plannedDay} deadlineTime={defaultDeadlineTime(data.rules)} min={data.rules.responseMinLength} busy={busy}
   error={error} close={()=>{setBoardMove(null);setError('');}} submit={async body=>{
    if(await act(`/tasks/${encodeURIComponent(boardMoveTask.id)}/approvals`,body,'POST','Запрос на перенос обработан')){setBoardMove(null);return true;}return false;
   }}/>;
 const finishDialog=completingTask&&<CompleteTaskDialog key={completingTask.id+':'+completionMode} action={completionMode} result={completingTask.id===detail?.task.id?detail.submissions.find(item=>item.state==='review')?.result:undefined} task={completingTask} users={data.users} busy={busy} error={error}
   resultFiles={completingTask.id===detail?.task.id?detail.submissions.find(item=>item.state==='review')?.files:undefined}
   withdrawsDeadline={completionMode!=='record'&&(detail?.task.id===completingTask.id?detail.approvals:data.approvals)
    .some(approval=>approval.type==='deadline'&&activeTaskApproval(completingTask,approval))}
   close={()=>setCompletingTask(null)} save={(comment,fileIds,additionalReviewerIds,reuseResultId)=>completionMode==='accept'&&completionApproval?
    act('/approvals/'+completionApproval.id+'/decision',{decision:'approve',comment,expectedStep:completionApproval.current_step,expectedRevision:completionApproval.action_revision},'POST','Результат принят'):
    act('/tasks/'+encodeURIComponent(completingTask.id)+'/review',{action:completionMode,comment,fileIds,additionalReviewerIds,reuseResultId,expectedVersion:completingTask.version},'POST',completionMode==='record'?'Результат добавлен':completionMode==='submit'||additionalReviewerIds.length?'Задача передана на приёмку':completionMode==='accept'?'Задача принята':'Задача завершена')}/>;
 const statusToast=toast&&<div className="toast" role="status"><CheckCheck size={18}/>{toast}</div>;
 if(mobileView){
  return <TaskNumbers tasks={data.tasks}><PresetOwner.Provider value={preferenceOwner}><MobileWorkspace accountMenu={accountMenu} key={'mobile:'+accountUserId(data.user)} user={data.user} refresh={refresh} calendarPanel={calendarPanel} analytics={data.analyticsAccess} items={data.notifications} unread={data.notifications.some(item=>!item.read_at)} connectionNotice={connectionNotice} onSearch={()=>setCommandOpen(true)}/>
   {error&&!boardMove&&!completingTask&&<div className="alert error mobile-action-error" role="alert">
    <span>{error}</span><button type="button" className="icon-button" aria-label="Скрыть ошибку" onClick={()=>setError('')}><X size={16}/></button>
   </div>}
   {privatePet&&<OwnerPet key={'pet:'+data.user.id} userId={data.user.id} progress={privatePet} notices={data.notifications} work={workQueue(data)} mobile obstructed={!!(commandOpen||boardMove||completingTask)}
    openTask={(id,tab)=>openCommandPage('tasks',{task:id,taskTab:tab??'info'})}
    openPage={area=>area==='overdue'?openCommandPage('tasks',{filter:'overdue',scope:'mine'}):area==='plan'?openCommandPage('calendar',{plan:'today'}):openCommandPage(area)}/>}
   {deadlineDialog}{finishDialog}{statusToast}
   {commandPanel}</PresetOwner.Provider></TaskNumbers>;
 }
 const company=hasCompanyOverview(data.user),trainingStep=tour?.steps[tour.index];
 const creatorTaskViews=viewingEmployee||trainingStep?[]:data.creatorTaskViews??[];
 const canSeeTeamTasks=managed(data.user)||!!data.salesTeams;
 const canOpenTeamTasks=canSeeTeamTasks||creatorTaskViews.length>0;
 const requestedScope=trainingStep?.page==='tasks'?trainingStep.scope??taskView:taskView;
 const currentScope=(requestedScope==='company'&&!company||requestedScope==='sales'&&!data.salesTeams||requestedScope==='team'&&!canOpenTeamTasks)?defaultTaskView:requestedScope;
 const showPersonalAssignments=currentScope==='mine'||currentScope==='personal';
 const onlyCreatorTasks=currentScope==='team'&&!canSeeTeamTasks&&!linkedIds;
 const showKanban=taskPresentation==='board'&&!trainingStep&&!onlyCreatorTasks;
 const members=new Set(data.teamIds);
 const selectedGroups=new Set(readFilterSelection(groupFilter));
 const epicNames=new Map([...groups.groups,...groups.companyGroups].map(group=>[group.id,group.name]));
 const personal=personalTaskList(data.user,data.tasks);
 const scopeCache=new Map<string,Task[]>();
 function tasksIn(scope:TaskView){
  const cached=scopeCache.get(scope);
  if(cached)return cached;
  const team=data!.salesTeams&&isTeamScope(scope)?new Set(data!.salesTeams[scope]):null;
  const items=scope==='mine'?personal.tasks.filter(t=>isWorkingUser(data!.user,t.assignee_id)):
   scope==='created'?personal.tasks.filter(t=>isWorkingUser(data!.user,t.creator_id)):
   scope==='personal'?personal.tasks:
   team?data!.tasks.filter(t=>team.has(t.id)):scope==='team'?data!.tasks.filter(t=>members.has(t.assignee_id)):data!.tasks;
  scopeCache.set(scope,items);return items;
 }
 const sourceIds=linkedIds?new Set(linkedIds):null;
 const scopedTasks=sourceIds?data.tasks.filter(t=>sourceIds.has(t.id)):tasksIn(currentScope);
 const ownerSelection=readFilterSelection(owner),selectedOwners=new Set(ownerSelection);
 const selectedCreators=new Set(readFilterSelection(creator)),selectedClients=new Set(readFilterSelection(client));
 const scopedCreators=new Set(scopedTasks.map(task=>task.creator_id));
 const taskClients=(task:Task)=>[...(task.client_refs??[]),...(task.client_names??[])
  .filter(name=>!task.client_refs?.some(ref=>ref.name===name)).map(name=>({id:'name:'+name,name}))];
 const clientOptions=[...new Map(scopedTasks.flatMap(taskClients).map(ref=>[ref.id,{value:ref.id,label:ref.name}])).values()]
  .sort((a,b)=>a.label.localeCompare(b.label,'ru'));
 const scopedOwners=new Set(scopedTasks.map(task=>task.assignee_id));
 const teamDirectory=isTeamScope(currentScope)&&(trainingStep?.scope==='team'||!showKanban&&grouping==='none'&&!linkedIds&&!selectedOwners.size&&
  filter==='all'&&!groupFilter&&!workDay&&!taskStatuses&&!search.trim()&&!fromDate&&!toDate&&(!data.user.root_access||branch==='all')&&priceFilter==='all'&&!selectedCreators.size&&!selectedClients.size);
 const filteredList=!!(filter!=='all'||search||additionalFilters||taskStatuses||groupFilter||workDay);
 function resetTaskSearch(){
  go('tasks','all',currentScope);
  setSort('deadline');setBulkReviewIds([]);setTaskBatchIds([]);setShowBoardFilters(false);
 }
 const criteria={view:currentScope,filter,search,owner,creator,client,branch,price:priceFilter,statuses:taskStatuses,group:groupFilter,
  from:fromDate,to:toDate,sort,day:workDay??''};
 const searchText=new Map<string,string>();
 function matching(items:Task[],p:typeof criteria){
  const [epics,prices,branches,creators,clients,owners]=[p.group,p.price,p.branch,p.creator,p.client,p.owner].map(v=>new Set(readFilterSelection(v)));
  const needle=normalizeTaskNumber(p.search.trim()).toLowerCase();
  return items.filter(t=>{
   if(epics.size&&!epics.has(groups.items[t.id])&&!epics.has(groups.companyItems[t.id]))return false;
   if(prices.size&&!prices.has(priceBand(t))||data!.user.root_access&&branches.size&&!branches.has(t.branch_id))return false;
   if(creators.size&&!creators.has(t.creator_id)||clients.size&&!taskClients(t).some(ref=>clients.has(ref.id)))return false;
   if((p.view!=='mine'||linkedIds)&&owners.size&&!owners.has(t.assignee_id))return false;
   if(p.from||p.to){
    if(!t.deadline)return false;
    const day=businessDay(t.deadline);
    if(p.from&&day<p.from||p.to&&day>p.to)return false;
   }
   if(!needle)return true;
   if(!searchText.has(t.id))searchText.set(t.id,[t.title,...taskNumberAliases(t),userById(t.assignee_id)?.name,
    userById(t.creator_id)?.name,...taskClients(t).map(c=>c.name)].join(' ').toLowerCase());
   return searchText.get(t.id)!.includes(needle);
  });
 }
 const matchingTasks=matching(scopedTasks,criteria);
 function countTasks(p:typeof criteria){
  const statuses=readFilterSelection(p.statuses);
  const items=matching(tasksIn(p.view),p);
  return filterTasks(statuses.length?items.filter(t=>statuses.includes(t.status)):items,p.filter,!!statuses.length).length;
 }
 function changeFilter(apply?:()=>void){
  apply?.();setTablePage(0);setBulkReviewIds([]);setTaskBatchIds([]);
 }
 const unaccepted=data.tasks.filter(task=>isWorkingUser(data.user,task.assignee_id)&&task.assignment_pending&&!onApproval(task)).sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
 const columnValue=(task:Task,column:SortColumn):string|number|null=>{
  switch(column){
   case 'title':return task.title;
   case 'people':return [userById(task.assignee_id)?.name,userById(task.creator_id)?.name].filter(Boolean).join(' ');
   case 'client':return taskClients(task).map(item=>item.name).join(', ')||null;
   case 'price':return taskPrice(task);
   case 'deadline':return task.deadline;
   case 'state':return stateLabels[taskState(task)]??task.status;
   case 'transfers':return task.transfer_count;
   case 'plan':return data.workDays?.[task.id]??null;
   case 'acceptance':return Number(requiresTaskReview(task));
   case 'result':return Number(taskRequiresResult(task));
   case 'latestResult':return data.latestResults?.[task.id]??null;
   case 'reviewers':return [...(task.deadline_reviewers??[]),...(task.completion_reviewers??[])]
    .map(id=>userById(id)?.name??id).join(', ')||null;
  }
 };
 const byStatus=matchingTasks.filter(matchesStatus);
 const visible=filterTasks(byStatus).sort((a,b)=>{
  if(headerSort){
   const first=columnValue(a,headerSort.column),second=columnValue(b,headerSort.column);
   if(first===null||second===null)return Number(first===null)-Number(second===null);
   const order=typeof first==='number'&&typeof second==='number'?first-second:String(first).localeCompare(String(second),'ru',{numeric:true});
   return headerSort.direction==='desc'?-order:order;
  }
  const byAssignment=showPersonalAssignments?Number(b.assignee_id===data.user.id&&!!b.assignment_pending)-Number(a.assignee_id===data.user.id&&!!a.assignment_pending):0;
  if(byAssignment)return byAssignment;
  if(sort==='price_desc')return (taskPrice(b)??-1)-(taskPrice(a)??-1);
  if(sort==='work_priority')return compareWorkPlan(a,b,workDay||businessDay(now));
  if(sort==='title')return a.title.localeCompare(b.title,'ru');
  if(sort==='transfers')return b.transfer_count-a.transfer_count;
  const byDeadline=(a.deadline||'9999').localeCompare(b.deadline||'9999');
  return sort==='urgency'?Number(!!b.critical)-Number(!!a.critical)||Number(b.priority==='high')-Number(a.priority==='high')||byDeadline:byDeadline;
 });
 const myWork=workQueue(data),myActionCount=workCount(myWork);
 const showingQuickReview=!!quickPlanningUser&&routeParams.get('quick')==='1';
 const planning=quickPlanning?.user===data.user.id?quickPlanning:undefined;
 const reviewBucket=showingQuickReview?planBucket:undefined;
 const reviewItems=!viewingEmployee&&(page==='overview'||page==='actions'||showingQuickReview)?
  quickReviewItems(data,myWork,planning?.queues,reviewBucket):[];
 const mainReviewItems=planning?.queues?reviewItems.filter(item=>item.kind!=='dueToday'&&!reviewIsDeferred(item,data.quickReviewUntil,businessDay(data.serverTime))):[];
 const reviewDueCount=mainReviewItems.filter(item=>reviewIsDue(item,data.quickReviewUntil,businessDay(data.serverTime))).length;
 const calendarDay=page==='calendar'?routeParams.get('date'):null;
 const showQuickReview=(bucket?:keyof PlanningQueues)=>{
  const link=bucket?{quick:'1',plan:bucket,...(calendarDay?{date:calendarDay}:{})}:{quick:'1'};
  setError('');setQuickPlanningRetry(n=>n+1);
  go(bucket?page:data.user.root_access?'actions':'overview',undefined,undefined,'all',true,link);
 };
 const closeQuickReview=()=>{
  setError('');
  go(page,undefined,undefined,workEntry.bucket,true,{...(reviewBucket?{plan:reviewBucket}:{}),...(calendarDay?{date:calendarDay}:{})});
 };
 const renderQuickReview=(item:QuickReviewItem,taskDetail:TaskDetail,done:()=>void,lock:(value:boolean)=>void)=><QuickReviewCard
  key={item.key} item={item} detail={taskDetail} data={data} busy={busy} error={error} act={act} done={done} lock={lock}/>;
 const myApprovals=pending.filter(a=>isWorkingUser(data.user,approvalTurn(a).userId)&&(!taskIndex.get(a.task_id)?.workspace_read_only||taskIndex.get(a.task_id)?.approval_access));
 const inactiveTasks=data.tasks.filter(task=>task.inactive_actor);
 const unreadCalendarReminders=data.notifications.filter(item=>!item.read_at&&item.management_notice?.kind==='calendar-reminder').length;
 const scopedMetrics=summarize(matchingTasks,now,pendingTasks);
 const taskTabs=[{id:'all',label:'Все задачи'},{id:'today',label:'Срок сегодня'},{id:'overdue',label:'Просрочено'},
  {id:'pending',label:'На согласовании'},{id:'returned',label:'Возвращены'},{id:'review',label:'Ждёт приёмки'}]
  .map(tab=>({...tab,count:filterTasks(byStatus,tab.id).length}));
 const cardReadOnly=viewingEmployee||!!detail?.task.workspace_read_only;
 const cardLifecycle=detail&&!cardReadOnly?lifecycleActions(detail,data.user):[];
 const cardApproval=detail?.approvals.find(a=>activeTaskApproval(detail.task,a));
 const cardBlockedByAcceptance=!!detail&&completionBlockedByAcceptance(detail.task,detail.personalPlan?.needsAcceptance,now);
 const cardCanComplete=!!detail&&!cardReadOnly&&cardApproval?.type!=='completion'&&!cardBlockedByAcceptance&&canComplete(data.user,detail.task,detail.approvalScope);
 const cardCanSubmit=!!detail&&!cardReadOnly&&!cardCanComplete&&!cardBlockedByAcceptance&&!bitrixAllowsDirectCompletion(detail.task)&&
  cardApproval?.type!=='completion'&&detail.task.status==='active'&&allowedRequest(data.user,detail.task);
 const cardApprovalTurn=cardApproval?approvalTurn(cardApproval):null;
 const cardCanDecide=!!cardApprovalTurn&&!viewingEmployee&&(!cardReadOnly||detail?.task.approval_access)&&isWorkingUser(data.user,cardApprovalTurn.userId)&&
  (cardApprovalTurn.clarification||!cardApproval?.task_change?.routeIssue);
 const cardCanReview=!!detail&&!cardReadOnly&&!cardApproval&&detail.task.status==='review'&&canReview(data.user,detail.task,detail.approvalScope);
 const currentReviewer=detail?.task.completion_reviewer_id??detail?.task.creator_id;
 const currentReviewerName=currentReviewer&&(userById(currentReviewer)?.name??detail?.participants?.find(person=>person.id===currentReviewer)?.name);
 const cardCanTransfer=!!detail&&!cardReadOnly&&detail.task.status==='active'&&
  (isWorkingUser(data.user,detail.task.creator_id)||['admin','director','sales_head','branch_manager'].includes(data.user.role));
 const cardCanRecord=!!detail&&!cardReadOnly&&detail.task.status==='active'&&allowedRequest(data.user,detail.task);
 const cardCanMove=!!detail&&!cardReadOnly&&!cardApproval&&!detail.task.fixed_start&&(detail.task.status==='active'||detail.task.status==='review')&&allowedRequest(data.user,detail.task);
 const cardCommentCount=detail?detail.comments.length+detail.bitrixCommentCount:0;
 const cardPage=taskCardPage(drawerTab);
 const participantName=(id:string)=>userById(id)?.name??detail?.participants?.find(person=>person.id===id)?.name;
 const approvalPerson=cardApprovalTurn?.userId&&participantName(cardApprovalTurn.userId);
 const followingStep=cardApproval?.route[cardApproval.current_step+(cardApprovalTurn?.clarification?0:1)];
 const followingPerson=followingStep&&(participantName(followingStep.userId)??followingStep.label);
 const nextTaskAction=detail?taskNextAction(detail.task,cardApproval,detail.approvalScope):null;
 const cardDecisionSection=detail?.editAccess.canDecide&&!cardApproval?'edit-approval':'decisions';
 const cardHasPlan=!!detail&&!cardReadOnly&&!!detail.personalPlan&&detail.task.status==='active';
 const cardReviewerIds=detail?[...new Set([...(detail.reviewerSettings?.deadline??detail.task.deadline_reviewers??[]),...(detail.reviewerSettings?.completion??detail.task.completion_reviewers??[]),...(cardApproval?.additional_reviewers??[])])]:[];
 const cardChecklist=detail?.checklist&&(detail.checklist.items.length>0||detail.checklist.editable)?detail.checklist:null;
 const cardChecklistProgress=cardChecklist?.items.length?cardChecklist.items.filter(item=>item.done).length+' из '+cardChecklist.items.length:null;
 const resultFromApproval=detail?approvalResult(detail):undefined;
 const latestSubmission=resultFromApproval?undefined:detail?.submissions.find(item=>item.state!=='recorded');
 const recordedResults=detail?.submissions.filter(item=>item.state==='recorded')??[];
 const resultFiles=detail?.submissions.flatMap(item=>item.files??[])??[];
 const resultCount=(detail?.submissions.length??0)||(resultFromApproval?1:0)||(detail?.bitrixResultCount??0);
 const fileCount=resultFiles.length+(detail?.bitrixFileCount??0);
 const showPortalFiles=!!detail?.bitrixLinked&&!detail.task.workspace_read_only&&detail.bitrixFileCount!==0;
 const earlierSubmissions=detail?.submissions.filter(item=>item!==latestSubmission&&item.state!=='recorded')??[];
 const earlierApprovals=detail?.approvals.filter(approval=>approval.id!==cardApproval?.id)??[];
 const lastApproval=detail?.approvals[0];
 const portalDecision=lastApproval&&!cardApproval?detail?.events.find(item=>item.data.source==='bitrix'&&
  item.data.approvalId===lastApproval.id&&['approval_canceled','task_completed','review_returned'].includes(item.kind)):undefined;
 const canSetFixedTime=!!detail&&!cardReadOnly&&detail.task.status==='active'&&
  (data.user.role==='admin'||isWorkingUser(data.user,detail.task.creator_id));
 const cardDecisionAction=cardPage==='decisions'?undefined:cardCanDecide?{
  label:cardApprovalTurn?.clarification?'Ответить на уточнение':cardApproval?.type==='deadline'?'Рассмотреть перенос':cardApproval?.cancel_task?'Рассмотреть отмену':'Рассмотреть приёмку',
  run:()=>showTaskSection('approvals')
 }:!cardReadOnly&&detail?.editAccess.canDecide?{label:'Рассмотреть правку',run:()=>showTaskSection('edit-approval')}:undefined;
 let cardAction:{label:string;run:()=>void}|undefined;
 if(detail&&!cardReadOnly){
  if(cardCanReview){
   if(cardPage!=='decisions')cardAction={label:'Принять задачу',run:()=>beginCompletion(detail.task,'accept')};
  }else if(!cardApproval&&cardBlockedByAcceptance&&cardHasPlan)cardAction={label:assignmentPlanLabel(detail.task,now),run:()=>{setError('');setPlanDialog(detail.task.id);}};
  else if(cardCanComplete)cardAction={label:'Завершить задачу',run:()=>beginCompletion(detail.task,'complete')};
  else if(cardCanSubmit)cardAction={label:latestSubmission?.state==='returned'||resultFromApproval?.state==='returned'?'Сдать доработку':'Передать на приёмку',run:()=>beginCompletion(detail.task,'submit')};
 }
 const cardPlanAction=cardHasPlan&&!cardBlockedByAcceptance&&!cardApproval&&!detail?.task.fixed_start&&detail?{
  label:detail.personalPlan?.plannedDay?'Перенести план':'Запланировать',
  run:()=>{setError('');setPlanDialog(detail.task.id);}
 }:undefined;
 const cardDeadlineAction=cardCanMove?{
  label:'Перенести крайний срок',run:()=>{setError('');setRequestType('deadline');}
 }:undefined;
 const creatorAction=detail&&!viewingEmployee&&detail.creatorHandoffPending?{
  label:'Принять роль постановщика',
  run:()=>void act('/tasks/'+encodeURIComponent(detail.task.id)+'/accept-creator-role',{},'POST','Роль постановщика принята')
 }:undefined;
 const cardPrimary=cardDecisionAction??creatorAction??
  (!cardBlockedByAcceptance&&cardPlanAction&&!detail?.workDay&&(!detail?.task.deadline||Date.parse(detail.task.deadline)>+now)?cardPlanAction:undefined)??
  cardAction??cardPlanAction??cardDeadlineAction;
 const secondaryCardActions=detail?[
  cardAction,cardCanReview&&cardAction?{label:'Вернуть с замечаниями',run:()=>showTaskSection('result-review')}:undefined,
  cardDeadlineAction,cardPlanAction,creatorAction,
  !cardReadOnly&&detail.canDelegate&&!detail.delegationClarification?{label:'Делегировать',run:()=>showTaskSection('delegate')}:undefined,
  cardCanRecord?{label:'Добавить результат',run:()=>beginCompletion(detail.task,'record')}:undefined,
 ].filter((action):action is {label:string;run:()=>void}=>!!action&&action!==cardPrimary&&action.label!==cardPrimary?.label):[];
 const title=page==='guide'?'Гайд':page==='notifications'?'Уведомления':nav.find(n=>n.id===page)?.label;
 const canEditLabels=!!data.user.root_access&&!viewingEmployee;
 const labelText=(key:WorkspaceLabelKey,fallback:string)=>workspaceLabels[key]??fallback;
 const renderTitle=(key:WorkspaceLabelKey,fallback:string)=><WorkspaceTitle key={key} value={labelText(key,fallback)}
  save={canEditLabels&&editingLabels?async label=>{
   await api('/workspace/labels','PUT',{key,label});
   setWorkspaceLabels(old=>({...old,[key]:label}));
  }:undefined}/>;
 const titleEditButton=canEditLabels?<button type="button" className="button secondary" aria-pressed={editingLabels}
  onClick={()=>setEditingLabels(!editingLabels)}><Pencil size={15}/>{editingLabels?'Готово':'Названия'}</button>:null;
 const user=data.user;
 const guideEnabled=(area:Page)=>(data.user.root_access||area!=='actions')&&(!viewingEmployee||previewSections.has(area))&&canOpenWorkspacePage(user,area,data.analyticsAccess);
 function showTourStep(step:TourStep,taskId?:string){
  if(selected&&!step.card)closeTask(false);
  if(step.page==='tasks')setPage('tasks');
  else if(page!==step.page)go(step.page,undefined,undefined,'all',false);
  if(step.card&&taskId){
   if(selected===taskId)setDrawerTab(step.card);
   else void openTask(taskId,step.card,false);
  }
 }
 function startTour(steps:TourStep[]){
  const taskId=data?.tasks.find(task=>task.assignee_id===user.id&&task.status==='active')?.id;
  setTour({steps,index:0,taskId});showTourStep(steps[0],taskId);
 }
 function openGuide(){go('guide');}
 const side=cardView==='side'&&page==='tasks'&&!mobileView&&!tour;
 const order=side&&selected?(showKanban?taskBoard(visible,now,pendingTasks).flatMap(l=>l.tasks):tableOrder(visible).map(r=>r.task)):[];
 const currentIndex=order.findIndex(t=>t.id===selected);
 const stepTo=(id:string)=>{
  if(id===selected||busy)return;
  const index=order.findIndex(t=>t.id===id);
  if(!showKanban&&index>=0)setTablePage(Math.floor(index/50));
  void openTask(id);
 };
 const deskBlocked=!!(taskSpreadsheet&&page==='tasks'||editor||busy||boardMove||requestType||completingTask||commandOpen||planDialog||lifecycleAction||reviewerDialog||transferRole||deskPrice||tour);
 const panelOpen=!!selected&&side&&!concentrating;
 function taskMenu(task:Task,field?:string){
  const approval=data!.approvals.find(a=>activeTaskApproval(task,a));
  const writable=!viewingEmployee&&!task.workspace_read_only&&task.status==='active';
  const canFinish=canComplete(data!.user,task,data!.approvalScope);
  const review=canAcceptCurrentResult(data!.user,task,approval);
  const blocked=completionBlockedByAcceptance(task,task.assignment_pending||data!.pendingAssignmentIds?.includes(task.id),now);
  const actions=[
   {label:'Открыть задачу',run:()=>void openTask(task.id)},
   ...(writable&&isWorkingUser(data!.user,task.assignee_id)&&!task.fixed_start&&!approval?
    [{label:blocked?'Ознакомиться и запланировать':'Запланировать',run:()=>void openTask(task.id,'plan')}]:[]),
   ...(canMoveBoardTask(task)&&!task.fixed_start?[{label:'Перенести крайний срок',run:()=>moveBoardTask(task)}]:[]),
   ...(!viewingEmployee&&review?[{label:'Проверить результат',run:()=>void openTask(task.id,'result-review')}]:[]),
   ...(writable&&!blocked&&approval?.type!=='completion'&&(canFinish||allowedRequest(data!.user,task)&&!bitrixAllowsDirectCompletion(task))?
    [{label:canFinish?'Завершить задачу':'Передать на приёмку',run:()=>beginCompletion(task)}]:[]),
   ...(!viewingEmployee&&!task.workspace_read_only&&canEditTaskPrice(data!.user,task)?
    [{label:'Изменить цену',run:()=>{setError('');setDeskPrice(task);}}]:[]),
   ...(writable&&managed(data!.user)&&isWorkingUser(data!.user,task.assignee_id)?
    [{label:'Делегировать',run:()=>void openTask(task.id,'delegate')}]:[]),
   ...(writable&&(canEditTaskPrice(data!.user,task)||isWorkingUser(data!.user,task.assignee_id))?
    [{label:canEditTaskPrice(data!.user,task)?'Изменить поля':'Правка с разрешения',run:async()=>{
     try{
      const latest=await api<TaskDetail>('/tasks/'+encodeURIComponent(task.id));
      if(latest.editAccess.canEdit){setError('');setEditor({task:latest.task});}
      else if(latest.editAccess.canRequest||latest.editAccess.request)void openTask(task.id,'edit-approval');
      else showToast('Сейчас редактирование недоступно');
     }catch{setError('Не удалось проверить право на редактирование.');}
    }}]:[]),
   {label:'Обсуждение',run:()=>void openTask(task.id,'discussion')},
   ...(currentScope==='mine'&&!linkedIds?[]:[{label:'Задачи исполнителя',run:()=>{if(panelOpen)closeTask();changeFilter(()=>setOwner(task.assignee_id));}}]),
   {label:'Задачи постановщика',run:()=>{if(panelOpen)closeTask();changeFilter(()=>setCreator(task.creator_id));}},
   {label:'Скопировать ссылку',run:()=>{
    const url=new URL('/',location.origin);url.searchParams.set('view','tasks');url.searchParams.set('task',taskNumber(task));
    void navigator.clipboard.writeText(url.href).then(()=>showToast('Ссылка скопирована')).catch(()=>setError('Не удалось скопировать ссылку.'));
   }}
  ];
  const top=field==='deadline'?['Перенести крайний срок']:field==='people'?['Задачи исполнителя','Задачи постановщика','Делегировать']:field==='price'?['Изменить цену']:[];
  return actions.sort((a,b)=>Number(top.includes(b.label))-Number(top.includes(a.label)));
 }
 const planningBlock=['overview','calendar','actions'].includes(page)&&!viewingEmployee&&!showingQuickReview&&<PlanningQueue key={data.user.id+':'+page}
   queues={planning?.queues} loadError={planning?.error} retry={()=>setQuickPlanningRetry(n=>n+1)}
   compact={page==='overview'} initial={planBucket} review={showQuickReview}
   open={id=>void openTask(id)} changed={()=>void refresh()} deadline={(id,plannedDay)=>{
    if(pending.some(item=>item.task_id===id)){void openTask(id,'approvals');return;}
    setError('');setBoardMove({id,plannedDay,deadline:plannedDay+'T'+defaultDeadlineTime(data.rules)});
    if(!taskIndex.has(id))void openTask(id,'info');
   }}/>;
 return <TaskNumbers tasks={data.tasks} current={detail?.task}><LayoutUser.Provider value={data.user.id}><WorkspaceSettings.Provider value={synced}><PresetOwner.Provider value={preferenceOwner}><div className="app" data-side-task={panelOpen||undefined}>
  <aside className={mobileMenu?'sidebar mobile-open':'sidebar'}><a className="brand" href="#" onClick={e=>{e.preventDefault();go('overview');}}><CapMark/><span>РУСПЭТ<small>Контроль и согласование</small></span></a>{data.managerPreview&&<p className="nav-label">Учебный стенд</p>}<nav>{nav.filter(n=>(data.user.root_access||n.id!=='actions')&&(!viewingEmployee||previewSections.has(n.id))&&canOpenWorkspacePage(data.user,n.id,data.analyticsAccess)).map(({id,label,icon:Icon},i)=><button key={id} className={`${page===id?'active':''} ${i===6?'nav-divider':''}`} onClick={()=>go(id)}><Icon size={18}/><span>{labelText(id,label)}</span>{id==='actions'&&myActionCount>0&&<b title="Задачи, где ход за вами">{myActionCount}</b>}{id==='approvals'&&myApprovals.length>0&&<b>{myApprovals.length}</b>}{id==='tasks'&&personal.openCount>0&&<b title="Все мои открытые задачи без фильтров · я исполнитель или постановщик">{personal.openCount}</b>}{id==='calendar'&&unreadCalendarReminders>0&&<b title="Новые личные напоминания">{unreadCalendarReminders}</b>}</button>)}{!viewingEmployee&&data.user.root_access&&<a className="owner-planner-link" href="/time"><CalendarDays size={18}/> Личный планер</a>}{!viewingEmployee&&<a className="owner-planner-link" href="/mobile?compact=1"><MessageSquare size={18}/> Мобильная версия</a>}<button type="button" className={page==='guide'?'active':''} onClick={openGuide} aria-current={page==='guide'?'page':undefined}><BookOpen size={18}/><span>Гайд</span></button></nav></aside>
  <div className={'workspace-main'+(page==='tasks'&&showKanban?' kanban-workspace':'')}><header className="topbar"><div className="breadcrumb"><button className="icon-button mobile-toggle" aria-label="Меню" onClick={()=>setMobileMenu(!mobileMenu)}><PanelLeftClose size={19}/></button>{canGoBack&&<button type="button" className="text-button workspace-back" onClick={()=>history.back()}>‹ Назад</button>}<span>Рабочее пространство</span><ChevronRight size={14}/><strong>{title}</strong></div><div className="topbar-right"><button type="button" className="button secondary command-trigger" aria-label="Команды и поиск" onClick={()=>setCommandOpen(true)}><Search size={16}/><span className="command-trigger-label">Поиск</span><kbd>Ctrl K</kbd></button>{!viewingEmployee&&<MeetingsButton key={accountUserId(data.user)} ownerId={accountUserId(data.user)} request={meetingRequest} onChange={()=>setMeetingRevision(revision=>revision+1)}/>}<ThemeToggle/>{demo&&<span className="demo-label">ДЕМО</span>}<button className="icon-button notification-button" aria-label="Уведомления" onClick={()=>go('notifications')}><Bell size={19}/>{data.notifications.some(item=>!item.read_at)&&<i/>}</button>{accountMenu}</div></header>
  <main>{viewingEmployee&&<div className="source-banner view-as-banner"><div><strong>Просмотр от имени {data.user.name}</strong><p>Данные и задачи доступны по роли сотрудника. Режим только для чтения.</p></div><a className="button secondary" href="/">В админскую панель</a></div>}{page!=='analytics'&&page!=='guide'&&<div className="page-heading" data-section={showingQuickReview?'quick':page}><div>{page==='overview'&&<div className="eyebrow">{new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'long',year:'numeric',weekday:'long'}).format(now)}</div>}<h1>{showingQuickReview?(reviewBucket?planningQueueLabels[reviewBucket]:'Быстрый разбор'):renderTitle(page,title??'РУСПЭТ')}</h1>{page!=='overview'&&page!=='tasks'&&!showingQuickReview&&<p>{({org:'Руководители команд и временные замещения.',delegations:'Выданные поручения, сроки и приёмка.',processes:'Условия создания задач и расписания повторений.',okb:'Компании, контакты и состояние работы с ними.',catalog:'Артикулы и характеристики продукции.',actions:'Просрочки, оставшиеся сроки на сегодня и задачи, где нужен следующий шаг.',bot:'Личные чаты и действия по задачам.',overview:'',approvals:'Запросы на перенос крайнего срока и закрытие задач.',checks:'Нарушения по задачам и ответы сотрудников.',reports:'Сохранённые снимки состояния. Часовой пояс — Москва.',people:'Нагрузка и состояние задач в вашей области доступа.',journal:'История действий, ответов и решений без перезаписи.',settings:'Личные настройки и доступные вам функции РУСПЭТ.',notifications:'Уведомления по задачам, проверкам и решениям.',meetings:'Ваши записи и совещания, которыми с вами поделились.'} as Record<Page,string>)[page]}</p>}</div><div className="heading-actions">{!showingQuickReview&&titleEditButton}
   {!viewingEmployee&&!showingQuickReview&&(page==='overview'||page==='actions')&&<button type="button" className="button primary" disabled={busy}
    onClick={()=>showQuickReview()}><Layers size={17}/>Разобрать быстро{mainReviewItems.length>0&&' · '+mainReviewItems.length}{reviewDueCount>0&&<strong className="quick-review-due">Пора вернуться · {reviewDueCount}</strong>}</button>}{page!=='bot'&&<button className="button secondary square" aria-label="Обновить данные" disabled={busy} onClick={()=>{setBusy(true);refresh().then(()=>showToast('Данные обновлены')).catch(e=>setError(e.message)).finally(()=>setBusy(false));}}><RefreshCw size={16}/></button>}{page==='bot'&&<button className="button secondary" onClick={()=>openSettings('notices')}>Уведомления и Telegram</button>}{!viewingEmployee&&page==='tasks'&&<button className="button primary" disabled={busy} onClick={()=>setEditor({task:null})}>Создать задачу</button>}{!viewingEmployee&&managed(data.user)&&page==='checks'&&<button className="button primary" disabled={busy} onClick={()=>void act('/checks/run',undefined,'POST','Проверка завершена. Нарушения и запросы обновлены.')} ><ShieldCheck size={17}/> Проверить задачи</button>}</div></div>}
  {connectionNotice}
  {page==='meetings'&&!viewingEmployee&&<MeetingList people={data.users} refresh={meetingRevision} open={setMeetingRequest}/>}
  {page==='guide'&&<WorkspaceGuide user={user} enabled={guideEnabled} launch={startTour} preview={viewingEmployee} salesOverview={data.analyticsAccess==='sales'}
   open={area=>go(area)}/>}
  {error&&<div className="alert error" role="alert"><AlertCircle size={18}/><span>{error}</span><button className="icon-button" aria-label="Скрыть ошибку" onClick={()=>setError('')}><X size={16}/></button></div>}
  {!viewingEmployee&&!showingQuickReview&&!selected&&page!=='analytics'&&page!=='guide'&&<UndoAction refreshKey={data.user.id+data.serverTime} busy={busy} act={act}/>}
  {showingQuickReview&&quickPlanning?.error&&<div className="alert error" role="alert">
   <span>Очередь планирования не загрузилась. {quickPlanning.error}</span>
   <button className="button secondary" onClick={()=>setQuickPlanningRetry(n=>n+1)}>Повторить</button>
  </div>}
  {showingQuickReview&&!quickPlanning&&<p role="status">Загружаем очереди разбора…</p>}
  {showingQuickReview&&quickPlanning?.user===data.user.id&&<QuickTaskReview until={data.quickReviewUntil} key={'quick-review:'+data.user.id+':'+(reviewBucket??'all')} dedicated={!!reviewBucket} storageKey={'work:'+data.user.id} items={reviewItems} refreshKey={data.serverTime} busy={busy}
   bulk={{actor:data.user,approvals:data.approvals,refresh:()=>void refresh().catch(()=>{})}}
   render={renderQuickReview} clearError={()=>setError('')} close={closeQuickReview}/>}
  {page==='actions'&&data.user.root_access&&!showingQuickReview&&<ActionWorkspace key={data.user.id+':'+workEntry.visit} data={data} initial={workEntry.bucket} queue={myWork} open={openTask}
   complete={viewingEmployee?undefined:task=>beginCompletion(task)} deadline={viewingEmployee?undefined:task=>{setError('');setBoardMove({id:task.id});}}
   accept={viewingEmployee?undefined:(task,approval)=>beginCompletion(task,'accept',approval)}
   approve={viewingEmployee?undefined:(_task,approval,forward)=>{void act('/approvals/'+approval.id+'/decision',{
    decision:'approve',comment:'',expectedStep:approval.current_step,expectedRevision:approval.action_revision,...(forward?{forwardToBranch:true}:{})
   },'POST',forward?'Перенос передан руководителю филиала':'Перенос согласован');}} busy={busy}/>}
  {page==='bot'&&<BotConversation key={'bot:'+accountUserId(data.user)} textDraft={new URLSearchParams(location.search).get('draft')==='text'} refresh={refresh}/>}
  {privatePet&&<OwnerPet key={'pet:'+data.user.id} userId={data.user.id} progress={privatePet} notices={data.notifications} work={myWork}
   obstructed={!!(selected||editor||completingTask||boardMove||commandOpen)} openTask={openTask}
   openPage={area=>area==='overdue'?(data.user.root_access?go('actions',undefined,undefined,'overdue'):go('tasks','overdue','mine')):
    area==='plan'?go('calendar',undefined,undefined,'all',true,{plan:'today'}):go(area)}/>}
  {page==='overview'&&!viewingEmployee&&!showingQuickReview&&<ImportantNotices items={data.notifications} open={openTask}/>}
  {['calendar','actions'].includes(page)&&planningBlock}
  {page==='overview'&&!showingQuickReview&&<ManagerHome data={data} queue={myWork} userId={preferenceOwner} planning={planningBlock}
   reminders={!viewingEmployee&&<details className="panel report-more" open={overviewReminders}
   onToggle={event=>setOverviewReminders(event.currentTarget.open)}>
   <summary>Мои напоминания</summary>
   {overviewReminders&&<ReminderInbox compact userId={data.user.id} open={openTask} onChange={refresh}/>}
  </details>}
   day={!viewingEmployee&&<DayOrder data={data} now={now} pending={pendingTasks} open={openTask}/>} open={openTask} actions={bucket=>{
    if(data.user.root_access){go('actions',undefined,undefined,bucket);return;}
    if(bucket==='next'||bucket==='planned'){go('calendar',undefined,undefined,'all',true,{plan:'today'});return;}
    if(bucket==='overdue'||bucket==='today'){go('tasks',bucket,'mine');return;}
    showQuickReview();
   }} legacy={!!data.user.root_access} personal={()=>go('tasks','all','personal')} tasks={filter=>go('tasks',filter,'mine')} placed={()=>go('tasks','all','created')}
   complete={viewingEmployee?undefined:task=>{beginCompletion(task);}} busy={busy}
   team={canOpenTeamTasks?()=>go('tasks','all','team'):undefined}
   sales={data.salesTeams?()=>go('tasks','all','sales'):undefined} calendar={viewingEmployee?undefined:()=>go('calendar')}/>}


  {!viewingEmployee&&page==='calendar'&&<Activity mode={showingQuickReview?'hidden':'visible'}>
   {data.user.root_access&&<section className="panel calendar-owner-link"><div className="panel-heading"><h2>Учёт времени</h2><a className="button secondary" href="/time">Открыть личный планер</a></div></section>}
   {calendarPanel}
  </Activity>}
  {page==='analytics'&&!viewingEmployee&&data.analyticsAccess&&<WorkspaceSection label="Загружаем аналитику…"><TeamAnalytics key={data.user.id} userId={accountUserId(data.user)} splitTeams={!!data.salesTeams} renderTitle={renderTitle} editButton={titleEditButton}
   onTasks={params=>{go('tasks','all',defaultTaskView,'all',true,params);linkHandler.current();}}/></WorkspaceSection>}


  {page==='tasks'&&!viewingEmployee&&data.user.role==='admin'&&inactiveTasks.length>0&&filter!=='inactive-staff'&&<div className="source-banner"><div><strong>Нужно переназначить задачи · {inactiveTasks.length}</strong><p>Исполнитель или постановщик отмечен неактивным в справочнике.</p></div><button type="button" className="button secondary" onClick={()=>go('tasks','inactive-staff','company')}>Открыть задачи</button></div>}
  {page==='tasks'&&<>
   {showPersonalAssignments&&!linkedIds&&!viewingEmployee&&!tour&&unaccepted.length>0&&<section className="panel assignment-queue" aria-label="Новые задачи">
    <div className="panel-heading"><h2>Новые задачи · {unaccepted.length}</h2>
     {filter!=='unaccepted'&&<button type="button" className="button secondary" onClick={()=>go('tasks','unaccepted','mine')}>Показать все</button>}
    </div>
    {filter!=='unaccepted'&&<ul>{unaccepted.slice(0,3).map(task=><li key={task.id}>
     <div><TaskId number={taskNumber(task)}/> · <button type="button" className="text-button assignment-title" onClick={()=>void openTask(task.id)}>{task.title}</button>
      {task.description&&<p className="muted assignment-description">{task.description.trim().slice(0,160)}{task.description.trim().length>160?'…':''}</p>}</div>
     <button type="button" className="button primary" onClick={()=>void openTask(task.id,completionBlockedByAcceptance(task,true,now)?'plan':'info')}>
      {assignmentPlanLabel(task,now)}</button>
    </li>)}</ul>}
   </section>}
   <TaskViewBar><div className="task-scope-switches" aria-label="Область задач">
   <TaskRoleSwitch value={!linkedIds&&(currentScope==='mine'||currentScope==='created')?currentScope:undefined} change={scope=>go('tasks','all',scope)}
    all={{selected:!linkedIds&&currentScope==='personal',onClick:()=>go('tasks','all','personal')}}/>
   {canOpenTeamTasks&&<button className={'button '+(!linkedIds&&currentScope==='team'?'primary':'secondary')} onClick={()=>go('tasks','all','team')}>{data.salesTeams?teamScopeLabels.team:'Задачи команды'}</button>}
   {data.salesTeams&&<button className={'button '+(!linkedIds&&currentScope==='sales'?'primary':'secondary')} onClick={()=>go('tasks','all','sales')}>{teamScopeLabels.sales}</button>}
   {company&&<button className={'button '+(!linkedIds&&currentScope==='company'?'primary':'secondary')} onClick={()=>go('tasks','all','company')}>Вся компания</button>}
  </div>{!onlyCreatorTasks&&!viewingEmployee&&<details className="work-filters"><summary className="button secondary">Эпики</summary><div className="panel work-filter-panel">
   <ToolHeading title="Эпики"/>
   <TaskGroupPicker value="" creationOnly onChange={async()=>{await refreshGroups();}}/>
   {data.user.role==='admin'&&<TaskGroupPicker value="" company creationOnly onChange={async()=>{await refreshGroups();}}/>}
  </div></details>}{!onlyCreatorTasks&&<div className="task-view-options"><TaskViewSwitch board={showKanban} change={setTaskPresentation}/><button type="button" className="button secondary desk-side-toggle" aria-pressed={side} title="Переключить открытие карточек. Удерживайте пробел над задачей для просмотра." onClick={()=>setCardView(side?'window':'side')}>{side?'Карточка справа':'Карточка в окне'}</button>
  <button type="button" className="button secondary task-tools-switch" aria-controls="task-tools" title="Столбцы, группировка, импорт и экспорт" aria-expanded={showTools} onClick={()=>setShowTools(!showTools)}>
    {!showTools&&grouping!=='none'&&!showKanban?(grouping==='parent'?'По задачам':'По эпикам'):'Ещё'} <ChevronDown size={14}/></button></div>}
  <div id="task-tools" className="task-display-tools" hidden={!showTools&&!onlyCreatorTasks}>
  {!viewingEmployee&&!tour&&<button type="button" className="button secondary"
   onClick={()=>setTaskSpreadsheet(true)}>Импорт и экспорт</button>}
  {!onlyCreatorTasks&&!showKanban&&<label className="task-grouping">
   <span className="visually-hidden">Группировка списка задач</span>
   <select value={grouping} onChange={event=>{setTaskGrouping(event.target.value);setTablePage(0);setBulkReviewIds([]);}}>
    <option value="none">Без группировки</option>
    <option value="parent">По родительским задачам</option>
    <option value="epic">По эпикам</option>
   </select>
  </label>}
  {!onlyCreatorTasks&&!showKanban&&<details className="work-filters"><summary className="button secondary">Столбцы</summary>
   <div className="panel work-filter-panel column-picker">
    <ToolHeading title="Видимые столбцы"/>
    <p className="table-columns-hint">Потяните заголовок для перестановки или правый край для изменения ширины.</p>
    <p className="list-columns-hint">Выберите поля под названием задачи. Пустые результаты, клиенты и переносы скрыты. Сортировка доступна в фильтрах.</p>
    {orderedColumns.map(id=>id!=='title'&&<label key={id}>
     <input type="checkbox" checked={columnVisibility.has(id)} onChange={()=>{
      if(columnVisibility.has(id))columnVisibility.delete(id);else columnVisibility.add(id);
      setShownColumns([...columnVisibility].join(',')||'-');
     }}/>{taskColumnLabels[id]}
    </label>)}
    <button type="button" className="text-button" onClick={()=>{setColumnOrder('');setShownColumns(initialTaskColumns);setTaskWidths('{}');}}>Вернуть исходный вид</button>
   </div></details>}
   {!onlyCreatorTasks&&<HelpHint text={showKanban?'Перетаскивайте колонки за заголовок. За правый край меняется ширина. Если перетащить саму задачу, откроется выбор нового срока.':'Потяните за заголовок, чтобы переставить столбец. Короткий щелчок сортирует задачи. Тяните за правый край для изменения ширины, дважды нажмите на него для сброса.'}/>}
   </div></TaskViewBar>
   {currentScope==='team'&&!linkedIds&&creatorTaskViews.length>0&&<TaskCreatorViews key={data.user.id} views={creatorTaskViews} open={openTask} openFirst={onlyCreatorTasks}/>}
   {!onlyCreatorTasks&&<>{company&&currentScope==='company'&&!linkedIds&&<details className="report-more" open={showTaskMetrics} onToggle={e=>setShowTaskMetrics(e.currentTarget.open)}>
   <summary>Сводка по ценам и срокам</summary>
   {showTaskMetrics&&<><Dashboard key={data.user.id} data={data} now={now} go={(f,id,price)=>{go('tasks',f,'company');setOwner(id||'all');if(price)setPriceFilter(price);}}/>
    {data.source&&<details className="report-more"><summary>Источник и свежесть данных</summary><p>{data.source.file_name} · {data.source.sheet_name} · {data.source.row_count} задач</p>
     {data.selection&&<p>В рабочей выборке: {data.selection.included}. Исключено: {data.selection.checklist} с чек-листами и {data.selection.unfinishedAnalysis} на анализ невыполненных задач.</p>}
     <dl className="freshness"><div><dt>Импорт в систему</dt><dd>{moscowTimestamp(data.source.imported_at)}</dd></div><div><dt>Последнее изменение задач</dt><dd>{moscowTimestamp(data.lastTaskChange)}</dd></div><div><dt>Расчёт показателей</dt><dd>{moscowTimestamp(data.serverTime)}</dd></div></dl>
    </details>}</>}
  </details>}
  {!linkedIds&&<FilterPresets scope="task" always={currentScope!==defaultTaskView}
   current={criteria} count={countTasks}
   active={filteredList||sort!=='deadline'}
   valid={p=>['personal','mine','created'].includes(p.view)||p.view==='team'&&canOpenTeamTasks||p.view==='sales'&&!!data.salesTeams||p.view==='company'&&company}
   reset={resetTaskSearch}
   apply={p=>{
    go('tasks',p.filter,p.view);setBulkReviewIds([]);setTaskBatchIds([]);
    setShowBoardFilters(!!(p.owner!=='all'||p.creator!=='all'||p.client!=='all'||p.price!=='all'||p.branch!=='all'||p.from||p.to));
    setSearch(p.search);setOwner(p.owner);setCreator(p.creator);setClient(p.client);setBranch(data.user.root_access?p.branch:'all');
    setPriceFilter(p.price);setTaskStatuses(p.statuses);setGroupFilter(p.group);setFromDate(p.from);
    setToDate(p.to);setSort(p.sort);setWorkDay(p.day||null);
   }}/>}
  {teamDirectory?<TeamTasks tasks={scopedTasks} users={data.users} now={now} paused={pendingTasks} heading={data.salesTeams&&isTeamScope(currentScope)?teamScopeLabels[currentScope]:undefined}
    onSelect={(id,f)=>{go('tasks',f,currentScope);setOwner(id);}}/>:<>{linkedIds&&<div className="source-banner">{new URLSearchParams(location.search).has('analytics-metric')?
    (analysisLoading?'Загружаем выборку из аналитики…':analysisMissing?'Выборка из аналитики · без доступа к карточке: '+analysisMissing:'Выборка из аналитики'):
    new URLSearchParams(location.search).has('person')?'Задачи сотрудника · '+(userById(new URLSearchParams(location.search).get('person')!)?.name??''):'Выборка из сохранённого отчёта · показано текущее состояние доступных задач.'}<button className="text-button" onClick={()=>go('tasks','all')}>Сбросить выборку</button></div>}<Tabs value={filter} onChange={value=>{pushSectionStep({view:'tasks',scope:currentScope,filter:value==='all'?null:value});setFilter(value);}} items={taskTabs}/>
  <section className="panel task-panel" data-presentation={showKanban?'board':'list'}><div className="filters"><SearchFilter label="Статус" values={statusSelection} onChange={ids=>{setTaskStatuses(ids.length?writeFilterSelection(ids):'');setTablePage(0);}} options={[{value:'active',label:'В работе'},{value:'review',label:'Ждёт приёмки'},{value:'completed',label:'Завершена'},{value:'canceled',label:'Отменена'}]} empty={{value:'all',label:'Все статусы'}}/><label className="search-input"><Search size={17}/><input aria-label="Поиск задач" placeholder="Название, номер, сотрудник или клиент" value={search} onChange={e=>setSearch(e.target.value)}/></label><button type="button" className="button secondary task-filter-toggle" aria-expanded={showBoardFilters} aria-controls="task-filter-options" onClick={()=>setShowBoardFilters(value=>!value)}><Filter size={16}/> Фильтры{additionalFilters+Number(!!groupFilter)>0&&' · '+(additionalFilters+Number(!!groupFilter))}</button><div id="task-filter-options" className="task-filter-options" hidden={!showBoardFilters}>
   {(groups.groups.length>0||groups.companyGroups.length>0)&&!viewingEmployee&&<SearchFilter label="Эпики" values={[...selectedGroups]} onChange={ids=>{setGroupFilter(ids.length?writeFilterSelection(ids):'');setTablePage(0);}}
    empty={{value:'all',label:'Все эпики'}} options={[...groups.groups,...groups.companyGroups].map(group=>({value:group.id,label:group.name}))}/>}{data.user.root_access&&<SearchFilter label="Филиалы" values={readFilterSelection(branch)} onChange={ids=>{setBranch(writeFilterSelection(ids));setTablePage(0);}} empty={{value:'all',label:'Все филиалы'}} placeholder="Название подразделения" options={[...new Set(data.tasks.map(t=>t.branch_id))].sort((a,b)=>a.localeCompare(b,'ru')).map(value=>({value,label:value}))}/>}<EmployeeFilter label="Постановщики" departments departmentTree={data.bitrixDepartments} values={[...selectedCreators]} onChange={ids=>{setCreator(writeFilterSelection(ids));setTablePage(0);}} empty={{value:'all',label:'Все постановщики'}} people={data.users.filter(user=>scopedCreators.has(user.id)||selectedCreators.has(user.id))}/><SearchFilter label="Клиенты" values={[...selectedClients]} onChange={ids=>{setClient(writeFilterSelection(ids));setTablePage(0);}} options={clientOptions} empty={{value:'all',label:'Все клиенты'}}/>{(currentScope!=='mine'||linkedIds)&&<EmployeeFilter label="Исполнители" departments departmentTree={data.bitrixDepartments} values={ownerSelection} onChange={ids=>{setOwner(writeFilterSelection(ids));setTablePage(0);}} empty={{value:'all',label:'Все исполнители'}} people={data.users.filter(u=>selectedOwners.has(u.id)||scopedOwners.has(u.id)||currentScope==='company'||currentScope==='team'&&members.has(u.id))}/>}<label className="date-filter">Крайний срок от<input aria-label="Крайний срок от" type="date" value={fromDate} onChange={e=>{setFromDate(e.target.value);setTablePage(0);}}/></label><label className="date-filter">Крайний срок до<input aria-label="Крайний срок до" type="date" min={fromDate} value={toDate} onChange={e=>{setToDate(e.target.value);setTablePage(0);}}/></label><SearchFilter label="Категории цены" values={readFilterSelection(priceFilter)} onChange={ids=>{setPriceFilter(writeFilterSelection(ids));setTablePage(0);}} empty={{value:'all',label:'Любая цена'}} options={Object.entries(priceLabels).map(([value,label])=>({value,label}))}/><select aria-label="Сортировка" value={sort} onChange={e=>{setSort(e.target.value);setTablePage(0);}}><option value="deadline">По сроку</option><option value="price_desc">По цене: сначала дороже</option><option value="work_priority">Порядок работы: просрочки и цена</option><option value="urgency">По критичности и приоритету</option><option value="title">По названию</option><option value="transfers">По переносам</option>
    <optgroup label="По столбцу">{[...new Set([...displayedColumns,...(headerSort?[headerSort.column]:[])])].map(id=><Fragment key={id}>
     <option value={'column:'+id+':asc'}>{sortColumnLabels[id]} ↑</option><option value={'column:'+id+':desc'}>{sortColumnLabels[id]} ↓</option>
    </Fragment>)}</optgroup></select></div></div>
   <ActiveFilters changed={changeFilter} items={[
    ...one('Выборка',filter==='all'?'':taskTabs.find(t=>t.id===filter)?.label||({active:'Активные',my_due:'Мои сроки на сегодня и просрочки',waiting:'Ждут ответа исполнителя',
     inactive:'Неактивные сотрудники','inactive-staff':'Уволенные сотрудники',planned_today:'Запланированы сегодня',unaccepted:'Не ознакомились',risk:'Риск потери клиента',
     completed:'Завершены',canceled:'Отменены',no_deadline:'Без срока',upcoming:'Предстоящие'} as Record<string,string>)[filter]||
     (filter.startsWith('day:')?'Крайний срок '+shortDate(filter.slice(4)):filter),()=>{pushSectionStep({filter:null});setFilter('all');}),
    ...one('Поиск',search,()=>setSearch('')),
    ...many('Статус',taskStatuses,setTaskStatuses,id=>({active:'В работе',review:'Ждёт приёмки',completed:'Завершена',canceled:'Отменена'} as Record<string,string>)[id]??id,''),
    ...many('Исполнитель',currentScope==='mine'&&!linkedIds?'':owner,setOwner,id=>userById(id)?.name??id),
    ...many('Постановщик',creator,setCreator,id=>userById(id)?.name??id),
    ...many('Клиент',client,setClient,id=>clientOptions.find(c=>c.value===id)?.label??id),
    ...many('Эпик',groupFilter,setGroupFilter,id=>epicNames.get(id)??id,''),
    ...many('Цена',priceFilter,setPriceFilter,id=>id==='unknown'?'Не указана':priceLabels[id as keyof typeof priceLabels]??id),
    ...many('Филиал',data.user.root_access?branch:'',setBranch),
    ...(fromDate&&fromDate===toDate?one('Срок',shortDate(fromDate),()=>{setFromDate('');setToDate('');}):[
      ...one('С',shortDate(fromDate),()=>setFromDate('')),...one('По',shortDate(toDate),()=>setToDate(''))]),
    ...one('План',shortDate(workDay??''),()=>setWorkDay(null))
   ]}/>
   {!showKanban&&<>{renderTaskTable(visible)}{visible.length>50&&<div className="pagination"><button className="button secondary" disabled={tablePage===0} onClick={()=>setTablePage(p=>p-1)}>Назад</button><span>{tablePage+1} / {Math.ceil(visible.length/50)}</span><button className="button secondary" disabled={(tablePage+1)*50>=visible.length} onClick={()=>setTablePage(p=>p+1)}>Далее</button></div>}</>}</section>
   {showKanban&&<TaskKanban tasks={visible} users={data.users} viewerId={data.user.id} now={now} pending={pendingTasks} filtered={filter!=='all'||visible.length!==scopedTasks.length||!!linkedIds}
    open={id=>void openTask(id)} canMove={canMoveBoardTask} move={moveBoardTask}/>}</>}</>}</>}

  {page==='approvals'&&new URLSearchParams(location.search).get('weekly')&&!viewingEmployee?<DirectorWeeklyTasks week={new URLSearchParams(location.search).get('weekly')!} open={id=>void openTask(id)}/>:page==='approvals'&&<ApprovalWorkspace onBulkSaved={()=>void refresh().catch(()=>{})} renderQuick={renderQuickReview} clearQuickError={()=>setError('')} busy={busy} readOnly={viewingEmployee||!!tour} startOnMine={!!tour} data={data} render={a=><ApprovalCard a={a} data={data} busy={busy} act={act} openTask={openTask}/>}/>}
  {page==='checks'&&<QualityWorkspace key={data.user.id} data={data} open={(id,tab)=>void openTask(id,tab)} settings={viewingEmployee?undefined:()=>openSettings('rules')}/>}
  {page==='reports'&&<WorkspaceSection label="Загружаем отчёты…"><Reports key={data.user.id+':'+(trainingStep?.scope??reportView??'default')} initialView={trainingStep?.scope??reportView??undefined} initialReport={reportOpen} downloadPdf={reportPdf} readOnly={viewingEmployee} data={data} refresh={refresh} openAutomation={company&&!viewingEmployee?()=>openSettings('automation'):undefined}/></WorkspaceSection>}
  {page==='people'&&managed(data.user)&&<>
   {!viewingEmployee&&<div className="panel automation-settings">
    <TeamPlanFact people={data.users.filter(person=>person.role==='employee'&&data.tasks.some(task=>task.assignee_id===person.id))}
     open={openTask} refreshKey={data.lastTaskChange}/>
   </div>}
   <Performance data={data} open={openTask} canObserve={company&&!viewingEmployee}/>
  </>}
  {page==='monitoring'&&!viewingEmployee&&<WorkspaceSection label="Загружаем мониторинг…"><PilotMonitoring open={openTask} canManageExchange={data.user.role==='admin'} refreshKey={data.lastTaskChange}/></WorkspaceSection>}
  {page==='journal'&&<Journal data={data} open={openTask}/>}
  {page==='notifications'&&<>
   <Tabs value={noticeTab} onChange={setNoticeTab} items={[{id:'feed',label:'Лента'},{id:'reminders',label:'Напоминания'}]}/>
   {noticeTab==='reminders'?<ReminderInbox readOnly={viewingEmployee} key={data.user.id} userId={data.user.id} open={openTask} onChange={refresh}/>:<NotificationCenter key={data.user.id} userId={data.user.id} items={data.notifications} readOnly={viewingEmployee} open={openTask}
    decisions={{incoming:myApprovals,outgoing:pending.filter(approval=>isWorkingUser(data.user,approval.requester_id)&&!myApprovals.includes(approval)),tasks:data.tasks}} refresh={refresh}/>}
  </>}
  {page==='catalog'&&<ProductCatalog key={data.user.id} manage={canManageCatalog(data.user)}/>}
  {page==='okb'&&canUseOkb(data.user)&&<WorkspaceSection label="Загружаем клиентов…"><Okb key={data.user.id} initialId={okbCompany} initialDealId={okbDeal} users={data.users} user={data.user} openTask={id=>{setClientRoute(null);void openTask(id);}} createTask={(companyId,deal)=>{setClientRoute(null);setEditor({task:null,companyId,deal});}}/></WorkspaceSection>}
  {page==='org'&&['admin','director'].includes(data.user.role)&&<OrgWorkspace currentUser={data.user}/>}
  {page==='delegations'&&managed(data.user)&&<DelegationInbox open={openTask} delegate={id=>void openTask(id,'delegate')} refreshKey={data.lastTaskChange}/>}
  {page==='processes'&&<WorkspaceSection label="Загружаем бизнес-процессы…"><WorkDesign key={data.user.id} user={data.user} users={data.users} draft={processDraft} open={openTask} tasks={data.tasks} approvals={data.approvals} serverTime={data.serverTime}/></WorkspaceSection>}
  {page==='settings'&&<WorkspaceSection label="Загружаем настройки…"><SettingsSections key={data.user.id+':'+(settingsTarget??'')} userId={data.user.id} initial={data.user.role==='admin'?'staff':'notices'} initialSelection={settingsTarget} items={[
   ...(!viewingEmployee?[{id:'account',label:'Вход и пароль',content:<AccountSettings key={accountUserId(data.user)} user={data.user}/>}]:[]),
   ...(data.user.role==='admin'?[{id:'staff',label:'Сотрудники и права',content:<AccessDirectory roles={roles} actor={data.user}/>},
    {id:'registrations',label:'Заявки и подключение',content:<StaffOnboarding roles={roles}/>},
    ...(!viewingEmployee?[{id:'creator-views',label:'Доступ по постановщику',content:<TaskCreatorViewSettings users={data.users} refresh={refresh}/>}]:[])]:[]),
   ...(managed(data.user)?[{id:'rules',label:'Правила и согласования',content:<>{data.user.role==='admin'&&<ApprovalHierarchySettings users={data.users}/>}<Settings key={data.rulesVersion} data={data} busy={busy} act={act}/></>}]:[]),
   {id:'notices',label:'Уведомления',content:<><NotificationSettings userId={data.user.id}/>{company&&<ManagementPreference/>}</>},
   {id:'telegram',label:'Telegram',content:<TelegramSettings key={accountUserId(data.user)} user={data.user} users={data.users}/>},
   {id:'appearance',label:'Оформление',content:<Appearance/>},
   ...(!viewingEmployee&&data.user.root_access?[{id:'owner-controls',label:'Управление системой',content:<OwnerPanel navigate={openSettings} refresh={refresh}/>},
    {id:'pet-gifts',label:'Скины ПЭТи',content:<PetGifts/>},
    {id:'project-documents',label:'Документы проекта',content:<ProjectDownloads/>},
    {id:'training',label:'Материалы для обучения',content:<TrainingDownloads/>},
    {id:'owner-work-log',label:'Хронология работ',content:<section className="panel guide-card">
     <h2>Хронология работ</h2><p>Рабочая таблица РУСПЭТ с датами, примечаниями и отметками о проверке.</p>
     <a href="/api/owner/work-log.xlsx" className="button primary"><Download size={16}/> Скачать Excel</a>
    </section>}]:[]),
   ...(company?[{id:'automation',label:'Расписание отчётов',content:<Operations onChange={refresh} editable={data.user.role==='admin'}/>}]:[]),
   ...(data.user.role==='admin'?[
    {id:'bitrix-exchange',label:'Обмен с Битрикс24',content:<BitrixExchangeStatus open={openTask}/>},
    {id:'system',label:'Система и подключения',content:<><SystemHealth/><PilotReadiness root={!!data.user.root_access}/><BitrixArchiveStatus/></>}
   ]:[])
  ]}/></WorkspaceSection>}
  <footer className="main-footer"><span>РУСПЭТ · Контроль и согласование задач</span></footer></main></div>
  {panelOpen&&<DeskSplit userId={preferenceOwner}/>}
  {deskPrice&&page==='tasks'&&!viewingEmployee&&<dialog className="desk-price" ref={el=>{if(el&&!el.open)el.showModal();}}
   aria-label="Изменить цену" onCancel={e=>{e.preventDefault();if(!busy)setDeskPrice(undefined);}}>
   <strong>#{taskNumber(deskPrice)} · {deskPrice.title}</strong>
   <TaskPriceEditor task={deskPrice} busy={busy} act={act} close={()=>setDeskPrice(undefined)}/>
   {error&&<p role="alert">{error}</p>}
  </dialog>}
  {panelOpen&&selected&&<DeskRail order={order} selected={selected} disabled={deskBlocked} close={()=>closeTask()} change={stepTo}
   name={id=>userById(id)?.name??id} urgency={t=>t.status==='active'&&!onApproval(t)?overdue(t)?'late':taskQueue(t,now)==='today'?'today':undefined:undefined}/>}
  <DeskTools tasks={taskIndex} name={id=>userById(id)?.name??id} result={id=>data.latestResults?.[id]} buttons={taskMenu}
   canSelect={!deskBlocked&&!viewingEmployee} active={page==='tasks'&&!deskBlocked&&(!selected||panelOpen)}
   step={panelOpen&&!deskBlocked&&currentIndex>=0?delta=>{const target=order[currentIndex+delta];if(target)stepTo(target.id);}:undefined}
   compose={text=>{setError('');setEditor({task:null,quote:{text,id:crypto.randomUUID()}});}}/>
  <TaskShelf key={accountUserId(data.user)+':'+data.user.id} ref={shelf} id={selected} detail={detail} tab={drawerTab} busy={deskBlocked}
   open={id=>void openTask(id)} close={()=>closeTask()}>
  {selected&&<div className="drawer-backdrop task-card-backdrop" data-side={panelOpen||undefined} data-concentrate={concentrating||undefined}
   onMouseDown={event=>{if(!panelOpen&&!concentrating&&event.target===event.currentTarget)closeTask();}}>
   <div className="drawer task-card" data-list={page==='tasks'||undefined} role="dialog" aria-modal={!panelOpen} aria-label="Карточка задачи">
    <div className="drawer-top">
     <div className="task-card-identity"><TaskId number={detail?taskNumber(detail.task):selected}/>
      {detail?.task.bitrix_id&&/^[РЕП][ЗПОВ][БМ]\*$/.test(detail.task.code)&&!detail.task.title.startsWith(detail.task.code)&&
       <span title="Буквенный код в РУСПЭТ">{detail.task.code}</span>}
      {detail&&<Badge state={taskState(detail.task)}>{taskState(detail.task)==='overdue'?'Просрочена':undefined}</Badge>}
      {detail?.bitrixTaskUrl&&<a href={detail.bitrixTaskUrl} target="_blank" rel="noopener noreferrer" className="text-button task-open-bitrix">
       Битрикс24 <ArrowUpRight size={14}/></a>}
      {detail?.bitrixExchangeState&&!cardReadOnly&&<button type="button" className="text-button" onClick={()=>showTaskSection('exchange')}>
       {['blocked','uncertain','failed'].includes(detail.bitrixExchangeState)?'Нужна сверка':'В очереди обмена'}
      </button>}
     </div>
     <div className="task-card-toolbar">
      {detail&&!cardReadOnly&&<button type="button" className="button secondary" title="Совещания по задаче" aria-label="Совещания по задаче"
       onClick={()=>showTaskSection('meetings')}><MessageSquare size={16}/><span className="task-card-edit-label">Совещания</span></button>}
      {detail?.editAccess.canEdit&&!cardReadOnly&&<button type="button" className="button secondary" aria-label="Редактировать задачу" disabled={busy}
       onClick={()=>setEditor({task:detail.task})}><Pencil size={16}/><span className="task-card-edit-label">Редактировать</span></button>}
      <details key={selected} className="task-card-more" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false;}} onKeyDown={e=>{
       if(e.key!=='Escape'||!e.currentTarget.open)return;
       e.stopPropagation();e.currentTarget.open=false;e.currentTarget.querySelector('summary')?.focus();
      }}>
       <summary className="button secondary">Ещё <ChevronDown size={14}/></summary>
       <div className="task-card-more-actions" onClick={e=>{
        if(e.target instanceof Element&&e.target.closest('button'))e.currentTarget.parentElement?.removeAttribute('open');
       }}>
        {detail&&!cardReadOnly&&<>
         {canSetFixedTime&&<button type="button" onClick={()=>showTaskSection('fixed-time')}><Clock3 size={15}/>Фиксированное время</button>}
         {detail.task.status==='active'&&<button type="button" onClick={()=>showTaskSection('voice')}><MessageSquare size={15}/>Команда голосом</button>}
         {!detail.editAccess.canEdit&&(detail.editAccess.canRequest||detail.editAccess.request)&&
          <button type="button" onClick={()=>showTaskSection('edit-approval')}><Pencil size={15}/>{detail.editAccess.request?.state==='pending'?'Запрос на правку':'Запросить правку'}</button>}
         {detail.task.creator_id===data.user.id&&<button type="button" onClick={()=>showTaskSection('branch-notice')}><Bell size={15}/>Уведомить рукфила</button>}
         <button type="button" disabled={busy} onClick={()=>setEditor({task:null,copyOf:detail.task})}><Copy size={15}/>Создать копию</button>
         <button type="button" disabled={busy} onClick={()=>setEditor({task:null,parent:detail.task})}>＋ Создать подзадачу</button>
         {detail.task.status==='active'&&isWorkingUser(data.user,detail.task.assignee_id)&&!isWorkingUser(data.user,detail.task.creator_id)&&
          <button type="button" disabled={busy} onClick={()=>{setError('');setTransferRole('request-assignee');}}>
           {detail.assigneeChange?'Изменить запрос на смену исполнителя':'Запросить смену исполнителя'}
          </button>}
         {cardCanTransfer&&!isWorkingUser(data.user,detail.task.creator_id)&&<button type="button" disabled={busy} onClick={()=>{
          if(window.confirm('Стать постановщиком этой задачи?'))void act('/tasks/'+encodeURIComponent(detail.task.id)+'/transfer-role',
           {role:'creator',userId:data.user.id,version:detail.task.version},'POST','Вы стали постановщиком');
         }}>Стать постановщиком</button>}
         {cardCanTransfer&&detail.creatorHandoff?.acceptedAt&&detail.creatorHandoff.previousId&&<button type="button" disabled={busy} onClick={()=>{
          if(window.confirm('Предложить прежнему постановщику вернуть роль?'))void act('/tasks/'+encodeURIComponent(detail.task.id)+'/transfer-role',
           {role:'creator',userId:detail.creatorHandoff?.previousId,version:detail.task.version},'POST','Запрос отправлен предыдущему постановщику');
         }}>Вернуть предыдущему постановщику</button>}
         {cardLifecycle.map(action=><button type="button" key={action} disabled={busy}
          onClick={()=>{setError('');setLifecycleAction(action);}}>{lifecycleLabels[action]}</button>)}
         {detail.approvalWatch?.canChange&&(detail.task.status==='active'||detail.task.status==='review')&&(detail.approvalWatch.byCode?
          <span><Bookmark size={15}/>Контроль по коду В</span>:
          <button type="button" disabled={busy} onClick={()=>void act('/tasks/'+encodeURIComponent(detail.task.id)+'/approval-watch',{enabled:!detail.approvalWatch?.manual},'PUT')}>
           <Bookmark size={15}/>{detail.approvalWatch.manual?'Снять с контроля':'Взять на контроль'}
          </button>)}
        </>}
        <button type="button" onClick={()=>{
         const href=new URL('/',location.origin);
         href.searchParams.set('view','tasks');href.searchParams.set('task',detail?taskNumber(detail.task):selected);
         void navigator.clipboard.writeText(href.href).then(()=>showToast('Ссылка скопирована')).catch(()=>setError('Не удалось скопировать ссылку.'));
        }}><Link size={15}/>Скопировать ссылку</button>
       </div>
      </details>
      <DeskButtons side={side} focus={concentrating} change={()=>{concentrate(false);setCardView(side?'window':'side');}}
       concentrate={()=>concentrate(!concentrating)} minimize={()=>shelf.current?.minimize()} disabled={!detail||deskBlocked}
       prev={currentIndex>0?order[currentIndex-1]?.id:undefined} next={currentIndex>=0?order[currentIndex+1]?.id:undefined} step={stepTo}/>
      <button type="button" ref={drawerClose} className="icon-button" aria-label="Закрыть карточку" onClick={()=>closeTask()}><X size={21}/></button>
     </div>
    </div>
    {detail?<><div className="drawer-heading">
     <h2>{detail.task.title}</h2>
     <div className="task-card-heading-meta">
      {detail.task.branch_id&&<span>{detail.task.branch_id}</span>}
      {detail.task.workspace_read_only&&<span>Просмотр задачи</span>}
      {detail.task.priority==='high'&&<Badge state="pending">Высокий приоритет</Badge>}
      {detail.task.critical&&<Badge state="overdue">Критичная</Badge>}
     </div>
    </div>
    {(cardPrimary||secondaryCardActions.length>0)&&<div className="task-card-actions" role="group" aria-label="Действия по задаче">
     {cardPrimary&&<button type="button" className="button primary" disabled={busy} onClick={cardPrimary.run}>{cardPrimary.label}</button>}
     <div className="task-card-secondary-actions">
      {secondaryCardActions.map(action=><button type="button" className="button secondary" key={action.label} disabled={busy}
       onClick={action.run}>{action.label}</button>)}
     </div>
     {secondaryCardActions.length>0&&<details className="task-card-more task-card-mobile-actions">
      <summary className="button secondary">Действия <ChevronDown size={14}/></summary>
      <div className="task-card-more-actions" onClick={event=>{
       if(event.target instanceof Element&&event.target.closest('button'))event.currentTarget.parentElement?.removeAttribute('open');
      }}>
       {secondaryCardActions.map(action=><button type="button" key={action.label} disabled={busy} onClick={action.run}>{action.label}</button>)}
      </div>
     </details>}
    </div>}
    <nav className="task-card-tabs" aria-label="Разделы карточки">
     {[
      {id:'info',label:'Задача'},
      {id:'decisions',label:'Решения'},
      {id:'discussion',label:'Обсуждение',count:cardCommentCount},
      {id:'history',label:'История'},
      {id:'details',label:'Детали'}
     ].map(tab=><button type="button" key={tab.id} aria-current={cardPage===tab.id||undefined} aria-controls="task-card-panel"
      onClick={()=>showTaskSection(tab.id)}>{tab.label}{!!tab.count&&<span>{tab.count}</span>}</button>)}
    </nav>
    <div id="task-card-panel" className="drawer-body" ref={taskCardBody} key={selected}>
     {error&&<div className="alert error" role="alert">{error}</div>}
     <Activity mode={cardPage==='info'?'visible':'hidden'}><section className="task-card-page" aria-label="Задача">
      {drawerTab==='voice'&&!cardReadOnly&&detail.task.status==='active'&&<TaskBatchActions key={detail.task.id} single tasks={[detail.task]}
       deadlineTime={defaultDeadlineTime(data.rules)} close={()=>showTaskSection('info')} applied={async failed=>{
        if(!failed.length){showTaskSection('info');await refresh();await refreshDetail(detail.task.id);}
       }}/>}
      <dl className="task-card-summary task-card-dates">
       <div><dt>Крайний срок</dt><dd className={overdue(detail.task)?'red-text':''}>{date(detail.task.deadline,true)}{detail.task.deadline?' МСК':''}</dd></div>
       {detail.task.fixed_start?<div><dt>Фиксированное время</dt><dd>{date(detail.task.fixed_start,true)}{detail.task.fixed_end&&' — '+date(detail.task.fixed_end,true)} МСК</dd></div>:
        <div><dt>Планируемый день работы</dt><dd>{detail.workDay?.split('-').reverse().join('.')??'Не выбран'}</dd></div>}
       <div><dt>Цена</dt><dd>{formatPrice(detail.task)}</dd></div>
       <div><dt>Клиент</dt><dd>{taskClients(detail.task).map(({id,name},index)=>
        <span key={id}>{index>0&&', '}{!id.startsWith('name:')&&!cardReadOnly&&canUseOkb(data.user)?
         <button type="button" className="text-button task-client-link" onClick={()=>openClient(id)}>{name}</button>:name}</span>
       ).concat(taskClients(detail.task).length?[]:[<span key="empty">—</span>])}</dd></div>
      </dl>
      {detail.task.status==='active'&&detail.creatorHandoff&&!detail.creatorHandoff.acceptedAt&&<p className="muted">
       Передача роли постановщика · ждёт подтверждения от {detail.creatorHandoff.name}
      </p>}
      {detail.assigneeChange&&!cardReadOnly&&<section className="task-card-block">
       <h3>Запрошена смена исполнителя</h3>
       <p>Предложен сотрудник · {detail.assigneeChange.name}</p><p>{detail.assigneeChange.reason}</p>
       {isWorkingUser(data.user,detail.task.creator_id)&&<div className="calendar-actions">
        {(['approve','reject'] as const).map(decision=><button type="button" key={decision} disabled={busy}
         className={'button '+(decision==='approve'?'primary':'secondary')} onClick={()=>void act('/tasks/'+encodeURIComponent(detail.task.id)+'/assignee-change/decision',
          {decision,revision:detail.assigneeChange?.revision},'POST',decision==='approve'?'Исполнитель изменён':'Запрос отклонён')}>
         {decision==='approve'?'Согласовать смену':'Отклонить'}
        </button>)}
       </div>}
      </section>}
      {(cardApproval||nextTaskAction||detail.editAccess.canDecide)&&<TaskDecisionSummary
       title={cardApproval?(cardApprovalTurn?.clarification?'Ждёт ответа на уточнение':
        cardApproval.type==='deadline'?'Запрошен перенос крайнего срока':cardApproval.cancel_task?'Запрошена отмена задачи':'Задача на приёмке'):
        detail.editAccess.canDecide?'Запрос на редактирование':creatorAction?'Ознакомиться с задачей':
        latestSubmission?.state==='returned'||resultFromApproval?.state==='returned'?'Результат возвращён на доработку':nextTaskAction?.label??''}
       summary={cardApproval?[
        approvalPerson&&('Сейчас '+(cardApprovalTurn?.clarification?'ответ за ':'решение за ')+approvalPerson),
        followingPerson&&'Следующий этап · '+followingPerson,
        cardApproval.proposed_deadline&&'Предложено '+date(cardApproval.proposed_deadline,true)+' МСК',
       ].filter(Boolean).join(' · '):detail.editAccess.canDecide?'Ваше действие':
        creatorAction?participantName(detail.task.creator_id):
        nextTaskAction?.userId&&(isWorkingUser(data.user,nextTaskAction.userId)?'Ваше действие':participantName(nextTaskAction.userId))}
       open={cardApproval||detail.editAccess.canDecide?()=>showTaskSection(cardDecisionSection):
        detail.task.status==='review'?()=>showTaskSection('result'):undefined}/>}
      {detail.task.description.trim()&&<TaskDescription key={detail.task.id} text={detail.task.description}/>}
      <div className="task-card-people">
       <dl className="task-participant-list">
        <div><dt>Исполнитель</dt><dd>{participantName(detail.task.assignee_id)??'—'}
         {cardCanTransfer&&(data.user.role==='admin'||!isWorkingUser(data.user,detail.task.assignee_id)||isWorkingUser(data.user,detail.task.creator_id))&&
          <button type="button" className="icon-button" aria-label="Передать роль исполнителя" onClick={()=>{setError('');setTransferRole('assignee');}}><Pencil size={14}/></button>}</dd></div>
        <div><dt>Постановщик</dt><dd>{participantName(detail.task.creator_id)??'—'}
         {cardCanTransfer&&<button type="button" className="icon-button" aria-label="Передать роль постановщика" onClick={()=>{setError('');setTransferRole('creator');}}><Pencil size={14}/></button>}</dd></div>
       </dl>
       {(detail.bitrixLinked||detail.reviewerSettings||cardReviewerIds.length>0||!!detail.approvalObservers?.length)&&<TaskCardDisclosure section="people" label={<>
        <Users size={16} aria-hidden="true"/><span>Участники и согласующие</span>
       </>}>
        {(detail.reviewerSettings||cardReviewerIds.length>0)&&<dl className="task-participant-list"><div><dt>Дополнительные согласующие</dt>
         <dd>{cardReviewerIds.map(id=>participantName(id)??detail.reviewerSettings?.people.find(person=>person.id===id)?.name??id).join(', ')||'Нет'}</dd>
        </div></dl>}
        {!cardReadOnly&&detail.reviewerSettings?.editable&&<button type="button" className="text-button" onClick={()=>{setError('');setReviewerDialog(true);}}>
         {cardReviewerIds.length?'Изменить согласующих':'Добавить согласующих'}
        </button>}
        {!!detail.approvalObservers?.length&&<p className="muted">Наблюдатели согласования · {detail.approvalObservers.map(person=>person.name).join(', ')}</p>}
        {detail.bitrixLinked&&!detail.task.workspace_read_only&&<BitrixTaskData id={detail.task.id} version={detail.task.version} section="people"/>}
       </TaskCardDisclosure>}
      </div>
      {detail.delegationClarification&&detail.task.status==='active'&&<div className="warning-box" role="status">
       <strong>Ждёт уточнения постановщика для делегирования</strong><p>{detail.delegationClarification.reason}</p>
       {isWorkingUser(data.user,detail.task.creator_id)&&<p>Обновите название или описание. Руководитель получит уведомление.</p>}
      </div>}

      <div className="task-card-tools">
       <button className="task-card-shortcut" type="button" onClick={()=>showTaskSection(cardApproval?.type==='completion'?'approvals':'result')}>
        <Check size={17} aria-hidden="true"/><span>Результаты</span>{resultCount>0&&<small>{resultCount}</small>}<ChevronRight size={16} aria-hidden="true"/>
       </button>
       {(cardChecklist||detail.bitrixLinked)&&<TaskCardDisclosure section="checklist" label={<>
        <ListTodo size={17} aria-hidden="true"/><span>Чек-листы</span>{cardChecklistProgress&&<small>{cardChecklistProgress}</small>}
       </>}>
        {cardChecklist&&<TaskChecklist key={'checklist:'+detail.task.id} taskId={detail.task.id} deadline={detail.task.deadline}
         checklist={cardReadOnly?{...cardChecklist,editable:false}:cardChecklist} busy={busy} act={act} showHeading={false}
         createSubtask={!cardReadOnly&&detail.task.status==='active'?step=>setEditor({task:null,parent:detail.task,step}):undefined}
         delegateStep={!cardReadOnly&&managed(data.user)&&detail.task.status==='active'&&!detail.delegationClarification&&
          (detail.canDelegate??detail.task.assignee_id===data.user.id)?step=>{setDelegationStep(step);showTaskSection('delegate');}:undefined} openTask={openTask}/>}
        {detail.bitrixLinked&&<BitrixTaskData id={detail.task.id} version={detail.task.version} section="checklist"/>}
       </TaskCardDisclosure>}
       {(resultFiles.length>0||showPortalFiles)&&<TaskCardDisclosure section="files" label={<>
        <Download size={17} aria-hidden="true"/><span>Файлы</span>{fileCount>0&&<small>{fileCount}</small>}
       </>}>
        <ResultFileLinks taskId={detail.task.id} files={resultFiles}/>
        {showPortalFiles&&<BitrixTaskData id={detail.task.id} version={detail.task.version} section="files"/>}
       </TaskCardDisclosure>}
       {!cardReadOnly&&<MeetingList key={detail.task.id} task={detail.task} refresh={meetingRevision} open={setMeetingRequest}/>}
      </div>
     </section></Activity>
     <Activity mode={cardPage==='decisions'?'visible':'hidden'}><section className="task-card-page task-card-decisions" aria-label="Решения">
      {cardApproval&&<section className="task-card-block" data-task-section="approvals" tabIndex={-1} aria-label="Текущее согласование">
       <TaskApprovalEntry a={cardApproval} detail={detail} data={data} busy={busy} act={act} openTask={openTask} current
        result={cardApproval.type==='completion'&&!cardApproval.cancel_task?latestSubmission?
         <TaskSubmissionRecord submission={latestSubmission} name={id=>userById(id)?.name} date={date} remarkFirst/>:
         !cardApproval.plan.trim()&&detail.bitrixLinked?<TaskResults key={selected} id={selected} linked hasLocal={false}/>:undefined:undefined}/>
      </section>}
      {portalDecision&&<p className="task-card-portal-decision">{portalDecision.message}<small>{date(portalDecision.created_at,true)} МСК</small></p>}
      {cardApproval?.type!=='completion'&&<section className="task-card-block" data-task-section="result" tabIndex={-1} aria-label="Результат">
       <h3>{detail.task.status==='review'?'Результат на приёмке':'Результат'}</h3>
       {detail.task.status==='review'&&!cardApproval&&!cardCanReview&&<p className="muted">Приёмку ждём от <strong>
        {currentReviewerName||(detail.task.completion_reviewer_id?'назначенного принимающего':'постановщика')}
       </strong></p>}
       {resultFromApproval&&<article className="task-submission">
        <strong>{submissionState[resultFromApproval.state]}</strong>
        <small>{userById(resultFromApproval.author_id)?.name} · {date(resultFromApproval.submitted_at,true)} МСК</small>
        {resultFromApproval.remark&&<blockquote>{resultFromApproval.remark}</blockquote>}
        <p>{resultFromApproval.result}</p>
       </article>}
       {latestSubmission&&<TaskSubmissionRecord submission={latestSubmission} name={id=>userById(id)?.name} date={date} remarkFirst/>}
       {!(detail.bitrixLinked&&(resultFromApproval||latestSubmission))&&
        <TaskResults key={selected} id={selected} linked={detail.bitrixLinked} hasLocal={!!resultFromApproval||!!latestSubmission}/>}
       {detail.task.status==='active'&&!latestSubmission&&!resultFromApproval&&
        (requiresTaskReview(detail.task)||taskRequiresResult(detail.task))&&<p className="muted task-result-requirements">
         {[requiresTaskReview(detail.task)?'Нужна приёмка':'',taskRequiresResult(detail.task)?'Результат обязателен':''].filter(Boolean).join(' · ')}
        </p>}
       {cardCanReview&&<div data-task-section="result-review" tabIndex={-1}>
        <CompleteTaskDialog key={detail.task.id+':'+detail.task.version} inline action="accept" task={detail.task} users={data.users} busy={busy} error=""
         save={comment=>act('/tasks/'+selected+'/review',{action:'accept',comment,expectedVersion:detail.task.version},'POST','Результат принят')}
         returnResult={comment=>act('/tasks/'+selected+'/review',{action:'return',comment,expectedVersion:detail.task.version},'POST','Задача возвращена в работу')}/>
       </div>}
      </section>}
      {recordedResults.length>0&&<div className="task-card-block">
       <h3>Промежуточные результаты</h3>
       {recordedResults.map(result=><TaskSubmissionRecord key={result.id} submission={result} name={id=>userById(id)?.name} date={date}/>)}
      </div>}
      {detail.bitrixLinked&&(cardApproval?.type==='completion'?latestSubmission||cardApproval.plan.trim():latestSubmission||resultFromApproval)&&
       <TaskCardDisclosure label="Результаты из Битрикс24">
        <TaskResults key={selected} id={selected} linked hasLocal/>
       </TaskCardDisclosure>}
      {!cardReadOnly&&(detail.editAccess.request?.state==='pending'?
       <div data-task-section="edit-approval" tabIndex={-1}>
        <TaskEditPanel key={'edit:'+selected} task={detail.task} access={detail.editAccess} users={data.users} busy={busy} act={act}/>
       </div>:(detail.editAccess.request||detail.editAccess.canRequest)&&<TaskCardDisclosure section="edit-approval" label="Разрешение на редактирование">
        <TaskEditPanel key={'edit:'+selected} task={detail.task} access={detail.editAccess} users={data.users} busy={busy} act={act}/>
       </TaskCardDisclosure>)}
     </section></Activity>
     <Activity mode={cardPage==='details'?'visible':'hidden'}><section className="task-card-page task-card-details" aria-label="Детали задачи">
     <TaskCardDisclosure section="links" label="Связи, поручения и напоминания">
     <div className="task-card-links">
     {!cardReadOnly&&detail.clientDeal&&canUseOkb(data.user)&&<div className="task-company-link">
      <span>Сделка</span> <button className="text-button" type="button" onClick={()=>openClient(detail.clientDeal!.companyId,detail.clientDeal!.id)}>{detail.clientDeal.name}</button>
      {detail.clientDeal.archivedAt&&<small> · в архиве</small>}
     </div>}
     {!cardReadOnly&&detail.task.client_refs?.map(client=><ClientNotes key={detail.task.id+client.id} id={client.id} name={client.name} taskId={detail.task.id}/>)}
     {!cardReadOnly&&(data.user.role==='admin'||detail.task.creator_id===data.user.id)&&<TaskGroupPicker company canCreate={data.user.role==='admin'}
      key={'company:'+detail.task.id} value={groups.companyItems[detail.task.id]??''} onChange={async epicId=>{
       await api('/tasks/'+encodeURIComponent(detail.task.id)+'/company-epic','PUT',{epicId:epicId||null});await refreshGroups();
      }}/>}
     {!cardReadOnly&&(detail.task.assignee_id===data.user.id||detail.task.creator_id===data.user.id)&&<TaskGroupPicker
      key={detail.task.id} value={groups.items[detail.task.id]??''} onChange={async groupId=>{
       await api('/tasks/'+encodeURIComponent(detail.task.id)+'/group','PUT',{groupId:groupId||null});await refreshGroups();
      }}/>}
     {detail.task.parent_id&&<span>{taskIndex.has(detail.task.parent_id)?
      <button type="button" className="text-button" onClick={()=>void openTask(detail.task.parent_id!)}>Родительская задача</button>:'Родительская задача'} ·
      <TaskId number={taskIndex.has(detail.task.parent_id)?taskNumber(taskIndex.get(detail.task.parent_id)!):detail.task.parent_id}/></span>}
     {data.tasks.some(item=>item.parent_id===detail.task.id)&&<div className="task-subtask-list">
      <h3>Подзадачи · {data.tasks.filter(item=>item.parent_id===detail.task.id&&item.status==='completed').length} из {data.tasks.filter(item=>item.parent_id===detail.task.id&&item.status!=='canceled').length}</h3>{data.tasks.filter(item=>item.parent_id===detail.task.id).map(item=><span key={item.id}><TaskId number={taskNumber(item)}/> · <button type="button" className="text-button" onClick={()=>void openTask(item.id)}>{item.title}</button></span>)}
     </div>}
     {!detail.task.workspace_read_only&&<>
      <TaskDelegation deadlineTime={defaultDeadlineTime(data.rules)} step={delegationStep} onCloseStep={()=>setDelegationStep(null)} openInitially={drawerTab==='delegate'} readOnly={cardReadOnly} waitingClarification={!!detail.delegationClarification} key={'delegation:'+detail.task.id} task={detail.task} user={data.user} users={data.users} open={openTask}
      onCreated={()=>{void refreshDetail(detail.task.id).catch(e=>setError(e.message));void refresh().catch(()=>{});}}/>
     <TaskCardDisclosure label="Напоминания">
      <TaskReminders readOnly={cardReadOnly} key={detail.task.id+data.user.id} task={detail.task} user={data.user} users={data.users}/>
     </TaskCardDisclosure></>}
     </div>
     </TaskCardDisclosure>
     {data.user.root_access&&(detail.bitrixLinked||detail.bitrixExchangeState)&&!cardReadOnly&&<TaskCardDisclosure section="exchange" label="Обмен с Битрикс24">
      <TaskIntegration key={'exchange:'+detail.task.id} id={detail.task.id} version={detail.task.version}/>
      {detail.bitrixLinked&&<BitrixTaskData key={'bitrix-data:'+detail.task.id} id={detail.task.id} version={detail.task.version} openTask={id=>void openTask(id)}/>}
     </TaskCardDisclosure>}
     {canSetFixedTime&&<FixedTaskTime key={'fixed:'+detail.task.id+':'+detail.task.fixed_revision} task={detail.task} busy={busy} act={act} editable/>}
     <TaskCardDisclosure section="fields" label="Параметры задачи">
       {data.findings.filter(f=>f.task_id===selected).map(f=><p key={f.id}>{f.message}</p>)}
       <TaskCardFields task={detail.task} showPlanning={!!data.rules.showPlanning} date={date} facts={<>
         <div><dt>Создана</dt><dd>{moscowTimestamp(detail.task.created_at)}</dd></div>
         {detail.assignmentReceipt&&<div><dt>Ознакомление</dt><dd>{detail.assignmentReceipt.state==='accepted'?'Исполнитель ознакомился':'Ожидается'}</dd></div>}
       </>}/>
       {!cardReadOnly&&canEditTaskPrice(data.user,detail.task)&&<TaskPriceEditor key={detail.task.id+':'+detail.task.version} task={detail.task} busy={busy} act={act}/>}
       {!cardReadOnly&&['admin','director','sales_head'].includes(data.user.role)&&detail.task.branch_id===unassignedBranch&&
        <TaskBranchReview key={detail.task.id} task={detail.task} users={data.users} busy={busy} act={act}/>}
      </TaskCardDisclosure>
      {!cardReadOnly&&detail.task.creator_id===data.user.id&&<TaskCardDisclosure section="branch-notice" label="Уведомить рукфила">
       <form onSubmit={async e=>{
        e.preventDefault();
        const form=e.currentTarget,note=String(new FormData(form).get('note')??'');
        try {
         const result=await api<{sent:boolean;recipient:string}>('/tasks/'+encodeURIComponent(detail.task.id)+'/notify-branch-lead','POST',{note,expectedVersion:detail.task.version});
         setToast(result.sent?'Уведомление отправлено · '+result.recipient:'Руководитель уже уведомлён · '+result.recipient);
         form.reset();
        }catch(error){setError((error as Error).message);}
       }}><label>Что посмотреть<textarea name="note" rows={2} maxLength={500}/></label>
        <button type="submit" className="button secondary">Отправить руководителю филиала</button>
       </form>
      </TaskCardDisclosure>}
     </section></Activity>
    <Activity mode={cardPage==='history'?'visible':'hidden'}><section className="task-card-page task-card-history" aria-label="История задачи">
     {!!detail.deadlineHistory?.length&&<TaskCardDisclosure label="Переносы крайнего срока">
      <DeadlineHistory items={detail.deadlineHistory} openDiscussion={()=>showTaskSection('discussion')}/>
     </TaskCardDisclosure>}
     {!!earlierSubmissions.length&&<section className="task-record-history" aria-label="Предыдущие сдачи">
      <h4>Предыдущие сдачи <small>{earlierSubmissions.length}</small></h4>
      {earlierSubmissions.map(submission=><TaskCardDisclosure key={submission.id} label={<>
       <span className="task-record-label"><strong>Сдача №{submission.round}</strong><small>{date(submission.submitted_at,true)} МСК</small></span>
       <span className="task-record-state">{submissionState[submission.state]}</span>
      </>}>
       <TaskSubmissionRecord submission={submission} name={id=>userById(id)?.name} date={date}/>
      </TaskCardDisclosure>)}
     </section>}
     {!!earlierApprovals.length&&<section className="task-record-history" aria-label="Прошлые запросы">
      <h4>Прошлые запросы <small>{earlierApprovals.length}</small></h4>
      {earlierApprovals.map(approval=><TaskCardDisclosure key={approval.id} label={<>
       <span className="task-record-label"><strong>{approval.type==='deadline'?'Перенос крайнего срока':'Закрытие задачи'}</strong>
        <small>{date(approval.created_at,true)} МСК{approval.proposed_deadline&&` · Предложено ${date(approval.proposed_deadline,true)}`}</small>
       </span>
       <Badge state={approval.canceled_at?'canceled':approval.state==='pending'?'stale':approval.state}/>
      </>}>
       <TaskApprovalEntry a={approval} detail={detail} data={data} busy={busy} act={act} openTask={openTask}/>
      </TaskCardDisclosure>)}
     </section>}
     {!cardReadOnly&&<UndoAction taskId={selected} refreshKey={data.user.id+data.serverTime} busy={busy} act={act}/>}
   {!cardReadOnly&&data.user.role==='admin'&&data.user.staff_undo_access&&<StaffUndo key={'staff-undo:'+selected} taskId={selected} refreshKey={data.serverTime} busy={busy} error={error} act={act}/>}
   <TaskHistory showPlanning={!!data.rules.showPlanning} events={detail.events} users={data.users}/>{!cardReadOnly&&data.user.role==='admin'&&<BitrixActivity key={'bitrix-history:'+selected} id={selected} kind="history"/>}{demo&&!cardReadOnly&&data.user.role==='admin'&&<div className="demo-action"><p>Проверка сохранения согласования при изменении задачи</p><button className="text-button" disabled={busy} onClick={()=>void act('/tasks/'+selected+'/mock-change',{expectedVersion:detail.task.version})}>Изменить описание в mock-источнике <ArrowUpRight size={14}/></button></div>}
    </section></Activity>
    <Activity mode={cardPage==='discussion'?'visible':'hidden'}><section className="task-card-page task-card-discussion" aria-label="Обсуждение">
     <TaskDiscussion key={selected} id={selected} comments={detail.comments} users={data.users} focus={discussionFocus} actor={data.user} busy={busy}
      change={cardReadOnly?undefined:(comment,body)=>act('/tasks/'+encodeURIComponent(selected)+'/comments/'+comment.id,{body,revision:comment.revision??1},'PATCH',body===null?'Комментарий удалён':'Комментарий изменён')}/>{!cardReadOnly&&!cardApproval&&detail.controls.filter(c=>['waiting','escalated'].includes(c.state)&&(data.user.id===c.assignee_id||data.user.role==='admin')).map(c=><ExplanationForm key={c.id} min={data.rules.responseMinLength} busy={busy} submit={body=>act(`/controls/${c.id}/answer`,body)}/>)}{!cardReadOnly&&<DraftComment key={selected} id={selected} approvals={detail.approvals} busy={busy} submit={(body,approvalId)=>act('/tasks/'+selected+'/comments',{body,approvalId})}/>}
    </section></Activity>
    </div>
    </>:<div className="empty">{detailError?<><p role="alert">{detailError}</p><button className="button secondary" onClick={()=>void openTask(selected,drawerTab)}>Повторить загрузку</button></>:'Загружаем карточку…'}</div>}</div></div>}
  </TaskShelf>
  {requestType&&detail&&<RequestModal key={detail.task.id+requestType} type={requestType} task={detail.task} deadlineTime={defaultDeadlineTime(data.rules)} min={data.rules.responseMinLength} busy={busy} error={error} close={()=>setRequestType(null)} submit={async body=>{if(await act(`/tasks/${detail.task.id}/approvals`,body)){setRequestType(null);showTaskSection('approvals');return true;}return false;}}/>}
  {reviewerDialog&&detail?.reviewerSettings&&<div className="modal-backdrop">
   <section role="dialog" aria-modal="true" aria-label="Согласующие задачи" className="modal task-editor task-action-dialog">
    <div className="panel-heading"><h2>Дополнительные согласующие</h2>
     <button type="button" className="icon-button" aria-label="Закрыть" onClick={()=>setReviewerDialog(false)}><X size={18}/></button>
    </div>
    {error&&<p role="alert" className="alert error">{error}</p>}
    {cardApproval&&<ReviewerReplacement approval={cardApproval} detail={detail} busy={busy} act={act}/>}
    <TaskReviewers key={detail.task.id+':'+detail.reviewerSettings.revision} task={detail.task} settings={detail.reviewerSettings} busy={busy}
     act={async(...args)=>{const saved=await act(...args);if(saved)setReviewerDialog(false);return saved;}}/>
   </section>
  </div>}
  {taskSpreadsheet&&!viewingEmployee&&page==='tasks'&&<WorkspaceSection label="Загружаем импорт задач…">
   <TaskSpreadsheet tasks={visible} users={data.users} user={data.user} latestResults={data.latestResults} workDays={data.workDays}
    close={()=>setTaskSpreadsheet(false)} changed={refresh}/>
  </WorkspaceSection>}
  {lifecycleAction&&detail&&cardLifecycle.includes(lifecycleAction)&&<TaskLifecycle key={detail.task.id+lifecycleAction}
   detail={detail} action={lifecycleAction} busy={busy} error={error} act={act} close={()=>{setLifecycleAction(null);setError('');}}/>}
  {transferRole&&detail&&<RoleTransferDialog key={detail.task.id+transferRole} task={detail.task} role={transferRole}
   busy={busy} error={error} act={act} close={()=>setTransferRole(null)}/>}
  {planDialog&&detail?.task.id===planDialog&&detail.personalPlan&&<div className="modal-backdrop">
   <section role="dialog" aria-modal="true" aria-label="Планирование задачи" className="modal task-editor task-action-dialog">
    <div className="panel-heading"><h2>Планирование</h2><button type="button" className="icon-button" aria-label="Закрыть планирование" onClick={()=>setPlanDialog(null)}><X size={18}/></button></div>
    <PersonalTaskPlan immediate task={detail.task} plan={detail.personalPlan} busy={busy} error={error}
     act={async(...args)=>{const saved=await act(...args);if(saved)setPlanDialog(null);return saved;}}
     deadlineAction={cardApproval?{label:'К согласованию',run:()=>{setPlanDialog(null);showTaskSection('approvals');}}:cardCanMove?{
      label:'Перенести крайний срок',run:plannedDay=>{setError('');setPlanDialog(null);setBoardMove({id:detail.task.id,plannedDay,deadline:plannedDay?plannedDay+'T'+defaultDeadlineTime(data.rules):undefined});}
     }:undefined}/>
   </section>
  </div>}
  {deadlineDialog}
  {commandPanel}
  {editor&&<TaskEditor quote={editor.quote} key={editor.quote?.id||editor.step?.id||editor.task?.id||editor.copyOf?.id||editor.parent?.id||editor.deal?.id||editor.companyId||'new'} step={editor.step}
   task={editor.task} copyOf={editor.copyOf} parent={editor.parent} companyId={editor.companyId} deal={editor.deal} canLink={canUseOkb(data.user)}
   availableTasks={data.tasks} deadlineTime={defaultDeadlineTime(data.rules)} showPlanning={!!data.rules.showPlanning} users={data.users} user={data.user} busy={busy} saveError={error}
   save={async(path,body,method,message)=>{
    const createsTask=method==='POST'&&(path==='/tasks'||!!editor.copyOf);
    const saved=await act(path,body,method,message??(createsTask?'Задача создана':undefined),createsTask?id=>void openTask(id):undefined);
    if(saved)void refreshGroups().catch(()=>{});
    return saved;
   }} close={()=>setEditor(null)} onConditional={canOpenWorkspacePage(data.user,'processes')?draft=>{setProcessDraft(draft);setEditor(null);go('processes');}:undefined}/>}
  {finishDialog}
  {statusToast}
  {tour&&<WorkspaceTour steps={tour.steps} index={tour.index} change={index=>{showTourStep(tour.steps[index],tour.taskId);setTour({...tour,index});}}
   end={()=>{setTour(null);openGuide();window.scrollTo(0,0);}}/>}
 </div></PresetOwner.Provider></WorkspaceSettings.Provider></LayoutUser.Provider></TaskNumbers>;
}
type Act=(path:string,body?:unknown,method?:string,message?:string)=>Promise<boolean>;
function RoleTransferDialog({task,role,busy,error,act,close}:{task:Task;role:'assignee'|'creator'|'request-assignee';busy:boolean;error:string;act:Act;close:()=>void}){
 const [people,setPeople]=useState<User[]>([]);
 const [person,setPerson]=useState('');
 const [failure,setFailure]=useState('');
 const [reason,setReason]=useState('');
 const request=role==='request-assignee';
 useEffect(()=>{
  let active=true;
  void api<User[]>('/task-assignees').then(rows=>{if(active)setPeople(rows);}).catch(e=>{if(active)setFailure(e.message);});
  return()=>{active=false;};
 },[]);
 const title=request?'Запросить смену исполнителя':role==='creator'?'Передать роль постановщика':'Сменить исполнителя';
 return <div className="modal-backdrop"><form className="modal task-editor task-action-dialog" role="dialog" aria-modal="true" aria-label={title} onSubmit={async event=>{
  event.preventDefault();
  if(person&&await act('/tasks/'+encodeURIComponent(task.id)+(request?'/assignee-change':'/transfer-role'),
   {userId:person,version:task.version,...(request?{reason}:{role})},'POST',
   request?'Запрос отправлен постановщику':role==='creator'?'Запрос на передачу роли отправлен':'Исполнитель изменён'))close();
 }}>
  <div className="panel-heading"><h2>{title}</h2><button type="button" className="icon-button" aria-label="Закрыть" onClick={close}><X size={18}/></button></div>
  <EmployeeFilter label="Сотрудник" value={person} onChange={setPerson} people={people.filter(user=>user.id!==(role==='creator'?task.creator_id:task.assignee_id))} empty={{value:'',label:'Выберите сотрудника'}}/>
  {request&&<label>Почему нужно передать задачу<textarea required minLength={5} maxLength={2000} value={reason} onChange={event=>setReason(event.target.value)}/></label>}
  {role==='creator'&&<p className="muted">Роль перейдёт после подтверждения сотрудником.</p>}
  {(error||failure)&&<p role="alert" className="alert error">{error||failure}</p>}
  <button type="submit" className="button primary" disabled={!person||busy||request&&reason.trim().length<5}>{request||role==='creator'?'Отправить запрос':'Передать'}</button>
 </form></div>;
}

function QuickReviewCard({item,detail,data,busy,error,act,done,lock}:{
 item:QuickReviewItem;detail:TaskDetail;data:Bootstrap;busy:boolean;error:string;act:Act;done:()=>void;lock:(value:boolean)=>void;
}){
 const [transferDraft,setTransfer]=useState<{plannedDay?:string}|null>(null);
 const [uploading,setUploading]=useState(false);
 const {task,personalPlan}=detail;
 const pendingApproval=detail.approvals.find(a=>activeTaskApproval(task,a));
 const approval=pendingApproval?.id===item.approvalId?pendingApproval:undefined;
 const submission=detail.submissions.find(item=>item.state!=='recorded')??detail.submissions[0];
 const notes=detail.comments.filter(comment=>!comment.approval_id).slice(-3);
 const actorName=(id:string)=>data.users.find(user=>user.id===id)?.name;
 const clientNames=task.client_names??task.client_refs?.map(client=>client.name);
 const quick=item.row?quickWorkActions({...data,approvals:detail.approvals,approvalScope:detail.approvalScope},
  {...item.row,task,needsAcceptance:!!personalPlan?.needsAcceptance}):null;
 const plannedToday=item.kind==='planned';
 const planning=item.kind==='unplanned'||item.kind==='replan'||plannedToday;
 const deadlineExpired=!!task.deadline&&Date.parse(task.deadline)<=Date.parse(data.serverTime);
 const canPlan=planning&&!pendingApproval&&!!personalPlan&&!personalPlan.needsAcceptance&&!task.workspace_read_only&&task.status==='active'&&!task.fixed_start;
 const mayMove=!pendingApproval&&(quick?.deadline||canPlan&&allowedRequest(data.user,task));
 const mayPlan=canPlan&&(!deadlineExpired||mayMove);
 const transfer=mayMove?transferDraft:null;
 const mayAccept=!!personalPlan?.needsAcceptance&&!pendingApproval&&!task.workspace_read_only&&task.status==='active';
 const resultAction=quick?.accept?'accept':quick?.finish;
 const disabled=busy||uploading;
 const overdue=task.status==='active'&&!!task.deadline&&Date.parse(task.deadline)<=Date.parse(data.serverTime);
 const status=detail.approvalProgress?'pending':overdue?'overdue':personalPlan?.needsAcceptance?'unaccepted':task.status;
 const save:Act=async(path,body,method,message)=>{
  const saved=await act(path,body,method,message);
  if(saved&&(planning||!approval||path.startsWith('/approvals/')))done();
  return saved;
 };
 const review=(action:'complete'|'submit'|'accept'|'record'|'return',comment:string,fileIds:string[]=[],additionalReviewerIds:string[]=[],reuseResultId?:string)=>save(
  '/tasks/'+encodeURIComponent(task.id)+'/review',{action,comment,fileIds,additionalReviewerIds,reuseResultId,expectedVersion:task.version},'POST',
  action==='submit'||additionalReviewerIds.length?'Результат передан на приёмку':action==='complete'?'Задача завершена':action==='accept'?'Результат принят':'Задача возвращена в работу');
 return <>
  <div className="quick-review-content">
   <div className="quick-review-context">
   <div className="quick-review-title">
   <div><TaskId number={taskNumber(task)}/> <Badge state={status}>{status==='overdue'?'Просрочена':undefined}</Badge></div>
   <h2>{task.title}</h2>
   <TaskPeople task={task} users={data.users}/>
   <dl className="quick-review-facts">
    <div><dt>Крайний срок</dt><dd>{date(task.deadline,true)}</dd></div>
    <div><dt>Цена задачи</dt><dd>{formatPrice(task)}</dd></div>
    {task.fixed_start&&<div><dt>Фиксированное время</dt><dd>{date(task.fixed_start,true)}{task.fixed_end&&' — '+date(task.fixed_end,true)}</dd></div>}
    {personalPlan?.plannedDay&&!task.fixed_start&&<div><dt>Планируемый день работы</dt><dd>{personalPlan.plannedDay.split('-').reverse().join('.')}</dd></div>}
    {!!clientNames?.length&&<div><dt>Клиент</dt><dd>{clientNames.join(', ')}</dd></div>}
    <div><dt>Результат</dt><dd>{taskRequiresResult(task)?'Обязателен':'По желанию'}</dd></div>
    {(resultAction||requiresTaskReview(task)||task.status==='review')&&<div><dt>Приёмка задачи</dt>
     <dd>{resultAction==='accept'?'Ждёт вас':resultAction==='complete'?'Не требуется':task.status==='review'?'Ждёт приёмки':'Требуется'}</dd></div>}
   </dl>
   </div>
    {task.description.trim()&&<TaskDescription key={task.id} compact text={task.description}/>}
    {(task.critical||task.priority==='high'||task.important||task.customer_risk)&&<p className="quick-review-flags">
     {[task.critical?'Критичная':null,task.priority==='high'?'Высокий приоритет':null,task.important?'Важная задача':null,
      task.customer_risk?'Риск потери клиента':null].filter(Boolean).join(' · ')}
    </p>}
    {!!task.custom_fields?.length&&<dl className="quick-review-facts">
     {task.custom_fields.map(field=><div key={field.label}><dt>{field.label}</dt><dd>{field.value||'—'}</dd></div>)}
    </dl>}
    {submission&&(approval?.type!=='completion'||submission.result!==approval.plan||!!submission.files?.length)&&
     <TaskSubmissionRecord submission={submission} name={actorName} date={date}/>}
    {detail.bitrixLinked&&(item.kind==='review'||item.kind==='rework')&&
     <TaskResults id={task.id} linked hasLocal={!!submission||!!approval?.plan}/>}
   </div>
   <div className="quick-review-choices">
    {approval&&error&&<p className="alert error" role="alert">{error}</p>}
    {approval?<ApprovalCard a={approval} data={data} busy={disabled} act={save} inDrawer quick taskDetail={detail}/>:
     item.approvalId?<p role="status">Запрос уже обработан.</p>:<>
      {planning&&pendingApproval&&<p className="calendar-warning" role="status">
       {pendingApproval.type==='deadline'?'Запрос на перенос уже на согласовании.':'Закрытие задачи уже на согласовании.'}
       {pendingApproval.type==='deadline'&&pendingApproval.proposed_deadline&&<> Предложенный срок — {date(pendingApproval.proposed_deadline,true)} МСК.</>}
       {deadlineExpired&&' Выбрать планируемый день работы можно после решения.'}
      </p>}
      {(mayAccept||mayPlan)&&personalPlan&&<div hidden={!!transfer}>
       <PersonalTaskPlan immediate={!!mayPlan&&!plannedToday} key={personalPlan.epoch} task={task} plan={personalPlan} busy={disabled} error={error}
        act={save} deadlineAction={mayMove?{label:'Перенести крайний срок',run:plannedDay=>setTransfer({plannedDay})}:undefined}/>
      </div>}
      {resultAction&&(!planning||plannedToday)&&<div hidden={!!transfer&&mayMove}><CompleteTaskDialog key={task.id+resultAction} inline action={resultAction} task={task} users={data.users} busy={disabled}
       error={error} onUploading={value=>{setUploading(value);lock(value);}}
       save={(comment,fileIds,reviewers,reuseResultId)=>review(resultAction,comment,fileIds,reviewers,reuseResultId)} returnResult={resultAction==='accept'?comment=>review('return',comment):undefined}/></div>}
      {mayMove&&(transfer?<RequestModal key={task.id} inline type="deadline" task={task}
       plannedDay={transfer.plannedDay} initialDeadline={transfer.plannedDay?transfer.plannedDay+'T'+defaultDeadlineTime(data.rules):undefined}
       deadlineTime={defaultDeadlineTime(data.rules)} min={data.rules.responseMinLength} busy={disabled} error={error} close={()=>setTransfer(null)}
       submit={body=>save('/tasks/'+encodeURIComponent(task.id)+'/approvals',body,'POST','Запрос на перенос обработан')}/>:
       (!planning||plannedToday)&&<button type="button" className="button secondary" disabled={disabled} onClick={()=>setTransfer({})}>
        <CalendarDays size={17}/>Перенести крайний срок
       </button>)}
     </>}
   </div>
   {(!!detail.checklist?.items.length||notes.length>0)&&<div className="quick-review-extra">
    {!!detail.checklist?.items.length&&<TaskChecklist taskId={task.id} deadline={task.deadline} busy={disabled} act={act}
     checklist={{...detail.checklist,editable:false}}/>}
    {!!notes.length&&<section><h3>Последние комментарии</h3>{notes.map(note=><article className="quick-review-comment" key={note.id}>
     <strong>{actorName(note.author_id)??'Сотрудник'} · {date(note.created_at,true)}</strong><p className="quick-review-text">{note.body}</p>
    </article>)}</section>}
   </div>}
  </div>
 </>;
}
const transferDate=(value:string|null)=>value?new Date(value).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'}):'Без срока';
function DeadlineHistory({items,openDiscussion}:{items:DeadlineTransfer[];openDiscussion?:()=>void}){
 return <aside className="approval-deadline-history" aria-label="История переносов">
  <h3>Прошлые переносы <small>{items.length}</small></h3>
  {!items.length?<p>Записей о переносах пока нет.</p>:<ol aria-label="Изменения крайнего срока" tabIndex={0}>
   {items.map(item=><li key={item.id}>
    <strong>{transferDate(item.from)} <span aria-hidden="true">→</span> {transferDate(item.to)}</strong>
    <small>{transferDate(item.occurredAt)} МСК · {item.author}</small>
    {item.reason&&<p><strong>Причина</strong><br/>{item.reason}</p>}
    {item.comments?.map(note=><div className="approval-transfer-comment" key={note.id}>
     <small>{note.source==='result'?'Из результата работы':'Из комментария'} · {note.author} · {transferDate(note.occurredAt)} МСК</small><p>{note.text}</p>
    </div>)}
    {!item.reason&&!item.comments?.length&&<small>Причина не найдена в обсуждении</small>}
   </li>)}
  </ol>}
  {items.length>0&&openDiscussion&&<button type="button" className="text-button approval-history-discussion" onClick={openDiscussion}>Открыть обсуждение</button>}
 </aside>;
}
function TaskApprovalEntry({a,detail,data,busy,act,openTask,current=false,result}:{
 a:Approval;detail:TaskDetail;data:Bootstrap;busy:boolean;act:Act;current?:boolean;result?:ReactNode;openTask:(id:string,tab?:string)=>Promise<void>;
}){
 return <div className="task-approval-entry">
  <ApprovalCard a={a} data={data} busy={busy} act={act} openTask={openTask} taskDetail={detail} inDrawer inTaskCard quick={current} result={result}/>
  {detail.events.filter(item=>(['task_completed','review_returned','approval_canceled'].includes(item.kind))&&item.data.source==='bitrix'&&item.data.approvalId===a.id).map(item=><div className="decision-record" key={item.id}>
   {item.kind==='task_completed'?<Check size={14}/>:<X size={14}/>}
   <div>{item.message}<small>{date(item.created_at,true)} МСК</small></div>
  </div>)}
  {!data.managerPreview&&<ReviewerReplacement key={a.action_revision} approval={a} detail={detail} busy={busy} act={act}/>}
  {detail.decisions.filter(decision=>decision.approval_id===a.id&&decision.decision!=='clarify').map(decision=><div className="decision-record" key={decision.id}>
   {decision.retracted?<History size={14}/>:decision.decision==='approve'?<Check size={14}/>:decision.decision==='reject'?<X size={14}/>:<Clock3 size={14}/>}
   <div>{data.users.find(user=>user.id===decision.actor_id)?.name} · {({approve:'Согласовал',reject:'Отказал',later:'Вернётся позже'} as Record<string,string>)[decision.decision]}
    <small>{decision.retracted?'Отменено · ':''}{date(decision.created_at,true)}{decision.comment&&` · ${decision.comment}`}</small>
   </div>
  </div>)}
 </div>;
}
const moscowDateInput=(value:string)=>new Date(Date.parse(value)+3*3600000).toISOString().slice(0,16);
function ApprovalCard({a,data,busy,act,openTask,inDrawer=false,inTaskCard=false,quick=false,taskDetail,result}: {
 a:Approval;data:Bootstrap;busy:boolean;act:Act;openTask?:(id:string,tab?:string)=>Promise<void>;inDrawer?:boolean;inTaskCard?:boolean;
 quick?:boolean;taskDetail?:TaskDetail;result?:ReactNode;
}) {
 const [comment,setComment]=useState(''),[thread,setThread]=useState('');
 const [answer,setAnswer]=useState('');
 const task=taskDetail?.task??data.tasks.find(t=>t.id===a.task_id);
 const [deadlineDraft,setDeadlineDraft]=useState<{revision:string;value:string;comment:string}|null>(null);
 const transfers=taskDetail?.deadlineHistory??data.deadlineHistory?.[a.task_id]??[];
 const turn=approvalTurn(a);
 const actor=data.users.find(u=>u.id===a.route[a.current_step]?.userId);
 const nextPerson=data.users.find(u=>u.id===turn.userId)?.name;
 const requester=data.users.find(u=>u.id===a.requester_id)?.name;
 const waiting=turn.clarification;
 const discussion=(taskDetail?.comments??data.approvalComments??[]).filter(c=>c.approval_id===a.id);
 const resultReview=!a.cancel_task&&a.type==='completion'&&task?.status==='review';
 const change=a.task_change;
 const active=!!task&&activeTaskApproval(task,a);
 const shownState=a.canceled_at?'canceled':a.state==='pending'&&!active?'stale':a.state;
 const canDecide=active&&(!task?.workspace_read_only||task.approval_access)&&!change?.routeIssue&&isWorkingUser(data.user,actor?.id)&&!waiting&&(a.type==='completion'||!isWorkingUser(data.user,a.requester_id));
 const canAnswer=active&&!task?.workspace_read_only&&waiting&&isWorkingUser(data.user,a.requester_id);
 const isDeadline=a.type==='deadline';
 const editDeadlineInline=!viewingEmployee&&canDecide&&canSetApprovedDeadline(turn.userId??'',a,task,{
  deadlineApproverId:taskDetail?.deadlineApproverId??data.deadlineApproverId,
  creatorApproverId:(taskDetail?.approvalScope??data.approvalScope)?.creatorApproverId,lowBudgetApprovalLimit:data.rules.lowBudgetApprovalLimit
 });
 const revision=`${a.id}:${a.action_revision}:${a.current_step}`;
 const suggested=a.approved_deadline??a.proposed_deadline;
 const proposed=suggested?moscowDateInput(suggested):'';
 const draft=deadlineDraft?.revision===revision?deadlineDraft:null;
 const finalDate=draft?.value??proposed;
 const changedDeadline=editDeadlineInline&&finalDate!==proposed;
 const finalTime=Date.parse(changedDeadline?finalDate+':00+03:00':suggested??'');
 const alreadySet=!changedDeadline&&!!suggested&&suggested===task?.deadline;
 const deadlineError=!Number.isFinite(finalTime)?'Укажите дату и время.':
  finalTime<=Date.now()&&!alreadySet?'Укажите срок в будущем.':'';

 const canForward=canDecide&&canForwardDeadlineToBranch(turn.userId??'',a,task,data.rules.lowBudgetApprovalLimit);
 const branchLead=canForward&&task?branchApprovalLead(task.branch_id,data.users,taskDetail?.branchApprovalLeads??data.branchApprovalLeads):null;
 const branchAvailable=branchLead&&!isWorkingUser(data.user,branchLead.id)&&branchLead.id!==a.requester_id;
 const approve=(forward=false)=>void act(`/approvals/${a.id}/decision`,{
  decision:'approve',comment:changedDeadline?draft?.comment??'':comment,expectedRevision:a.action_revision,expectedStep:a.current_step,
  ...(forward?{forwardToBranch:true}:{}),
  ...(changedDeadline?{approvedDeadline:new Date(finalTime).toISOString()}:{})
 });
 const forwardButton=canForward?<span className="approval-branch-forward"><button type="button" className="button secondary"
  disabled={busy||!branchAvailable||!!deadlineError} onClick={()=>approve(true)}>Согласовать и передать рукфилу</button>
  <small>{branchAvailable?branchLead.name:'Руководитель филиала не настроен или совпадает с участником запроса'}</small></span>:null;
 const requestContext=<div className={`approval-context ${isDeadline?'single':''}`}>
  {(!inTaskCard||a.reason.trim()&&(isDeadline||a.reason.trim()!=='Результат передан на приёмку'))&&
   <div><span>Причина</span><p>{a.reason}</p></div>}
  {a.type==='deadline'&&a.linked_deadlines&&<p>Совместный перенос · основной срок и сроки связанных подзадач ({a.linked_deadlines.tasks.length}) сдвинутся на тот же интервал.</p>}
  {result??(!isDeadline&&(!inTaskCard||a.plan.trim())&&<div><span>Результат работы</span><p>{a.plan}</p></div>)}
 </div>;
 const routeReasons=active?<ol className="task-record-history" aria-label="Маршрут согласования">{a.route.map((step,index)=>{
  const person=data.users.find(user=>user.id===step.userId);
  const old=step.substituteFor&&data.users.find(user=>user.id===step.substituteFor);
  const why=step.label==='Руководитель продаж'&&taskDetail?.approvalWatch?
   [taskDetail.approvalWatch.byCode?'код «В»':null,taskDetail.approvalWatch.manual?'ручной контроль':null].filter(Boolean).join(', '):
   step.label==='Руководитель филиала'&&a.branch_review_user_id?'передал постановщик':'';

  return <li key={step.userId} aria-current={index===a.current_step?'step':undefined}>
   {index<a.current_step?'Пройден · ':index===a.current_step?'Сейчас · ':'Далее · '}{person?.name||'Согласующий'} · {step.label}{why?' · '+why:''}{old?' вместо '+old.name:''}
  </li>;
 })}</ol>:null;
 const routeStage=<div className="route-stage"><strong>Этап {a.current_step+1} из {a.route.length}: {a.route[a.current_step]?.label}</strong><span>{active?(waiting?`Уточнение ждём от ${nextPerson||'автора запроса'}`:`${a.clarification_answered_at?'Ответ получен · ':''}Решение за ${nextPerson||'согласующим'}`):stateLabels[shownState]}</span></div>;
 return <section className={`panel approval-card ${inDrawer?'in-drawer':''}`}>
  <div className="approval-header">
   <div>{inTaskCard?<h3>{isDeadline?'Перенос крайнего срока':a.cancel_task?'Отмена задачи':'Приёмка задачи'}</h3>:<span className="eyebrow">{isDeadline?'ПЕРЕНОС КРАЙНЕГО СРОКА':a.cancel_task?'ОТМЕНА ЗАДАЧИ':'ПРИЁМКА ЗАДАЧИ'}
    {!inDrawer&&<> · <TaskId number={task?taskNumber(task):a.task_id}/></>}
   </span>}{!inDrawer&&<button className="approval-title" onClick={()=>void openTask?.(a.task_id,'approvals')}>{task?.title}<ArrowUpRight size={16}/></button>}</div>
   {!inTaskCard&&<Badge state={shownState}/>}
  </div>
  {inDrawer?<div className="approval-request-meta">
   {requester&&<span>Запросил <strong>{requester}</strong></span>}
   <time dateTime={a.created_at}>{date(a.created_at,true)} МСК</time>
   {task&&!inTaskCard&&!quick&&<span>Цена задачи <strong>{formatPrice(task)}</strong></span>}
  </div>:<div className="approval-task-meta">
   {task&&<TaskPeople task={task} users={data.users}/>}
   <p>Цена задачи <strong>{task?formatPrice(task):'—'}</strong></p>
  </div>}
  {task&&!inDrawer&&<div className="approval-task-facts"><TaskMeta task={task}/></div>}
  <div className="approval-body"><div className="approval-main">
  {inTaskCard&&active&&<p className="task-card-approval-turn">
   {waiting?'Уточняет':'Рассматривает'} <strong>{nextPerson||(waiting?'автор запроса':'согласующий')}</strong>
   {a.route.length===1&&a.route[0]?.label&&<small>{a.route[0].label}</small>}
   {a.route.length>1&&<small>Этап {a.current_step+1} из {a.route.length}</small>}
   {a.clarification_answered_at&&<small>Ответ на уточнение получен</small>}
  </p>}
  {isDeadline&&<div className="deadline-change">
   {(!inDrawer||active)&&<><div><span>Текущий крайний срок</span><strong>{date(task?.deadline||null,true)}</strong></div><ArrowRight size={20}/></>}
   <div><span>Предложенный крайний срок</span><strong>{date(a.proposed_deadline,true)}</strong></div><small>МСК</small>
  </div>}
  {inDrawer&&requestContext}
  {inTaskCard?(active&&a.route.length>1&&<TaskCardDisclosure label="Маршрут согласования">{routeReasons}</TaskCardDisclosure>):
   routeReasons&&(a.route.length>1||a.route.some(step=>step.substituteFor||step.label==='Руководитель продаж'||step.label==='Руководитель филиала'))&&
   <details className="approval-route-details"><summary>Маршрут согласования</summary>{routeReasons}</details>}
  {inDrawer&&!inTaskCard&&routeStage}
  {editDeadlineInline&&<div className="approval-deadline-editor">
   <label>Итоговый крайний срок · МСК
    <input type="datetime-local" value={finalDate} min={moscowDateInput(new Date().toISOString())}
     aria-invalid={!!deadlineError} disabled={busy} onChange={e=>setDeadlineDraft({revision,value:e.target.value,comment:draft?.comment??''})}/>
   </label>
   {changedDeadline&&<label className="approval-deadline-comment">Почему выбран этот срок? (необязательно)
    <textarea rows={2} maxLength={4000} value={draft?.comment??''} disabled={busy}
     onChange={e=>setDeadlineDraft({revision,value:finalDate,comment:e.target.value})}/>
   </label>}
   <div className="approval-primary-actions">
   <button type="button" className="button primary" disabled={busy||!!deadlineError} onClick={()=>approve()}>
    <Check size={16}/>{changedDeadline?'Согласовать с новым сроком':'Согласовать перенос'}
   </button>{forwardButton}</div>
   {(deadlineError||changedDeadline)&&<div className="approval-deadline-feedback">
    {deadlineError&&<small className="red-text">{deadlineError}</small>}
    {changedDeadline&&proposed&&<button type="button" className="text-button" disabled={busy} onClick={()=>setDeadlineDraft(null)}>Вернуть предложенный</button>}
   </div>}
  </div>}
  {a.approved_deadline&&a.approved_deadline!==a.proposed_deadline&&<p className="inline-note"><Check size={15}/> {a.state==='approved'?'Согласованный крайний срок':'Крайний срок после предыдущего этапа'} <strong>{date(a.approved_deadline,true)} МСК</strong></p>}
  {change&&<aside className="approval-update">
   <strong>{change.source==='bitrix'?'Изменения из Битрикс24':'Изменения в РУСПЭТ'} · {date(change.at,true)} МСК</strong>
   <ul>{approvalChangeLines(change,id=>data.users.find(u=>u.id===id)?.name).map(line=><li key={line}>{line}</li>)}</ul>
   {change.routeChanged&&<p>Маршрут пересчитан. Запрос снова на первом этапе.</p>}
   {change.routeIssue&&a.state==='pending'&&<p>Нужен другой согласующий. Проверьте участников и маршрут задачи.</p>}
  </aside>}
  {!inDrawer&&requestContext}
  {!inDrawer&&routeStage}
  {!inTaskCard&&!routeReasons&&a.route.length>1&&<div className="route">{a.route.map((s,i)=><div key={i} className={i<a.current_step||a.state==='approved'?'done':i===a.current_step?'current':''}><span>{i<a.current_step||a.state==='approved'?<Check size={13}/>:i+1}</span><div><strong>{s.label}</strong><small>{data.users.find(u=>u.id===s.userId)?.name}</small></div>{i<a.route.length-1&&<ChevronRight size={14}/>}</div>)}</div>}

  {a.deferred_until&&a.state==='pending'&&<p className="inline-note"><Clock3 size={14}/> Решение отложено до {date(a.deferred_until,true)} МСК</p>}
  {a.state==='stale'&&!a.canceled_at&&<p className="inline-note red-text">Задача изменилась. Нужен новый запрос с актуальными данными.</p>}
  {(!inTaskCard||discussion.length>0||a.clarification_question||!viewingEmployee&&(!task?.workspace_read_only||task.approval_access))&&
   <details className="approval-discussion" open={a.clarification_question||discussion.some(c=>c.kind==='deadline_override')||quick&&!inTaskCard&&discussion.length>0?true:undefined}>
   <summary>{inTaskCard&&!discussion.length&&!a.clarification_question?'Написать по запросу':'Обсуждение запроса · '+discussion.length}</summary>
   {discussion.map(c=><article className="comment" key={c.id}><div><strong>{data.users.find(u=>u.id===c.author_id)?.name}<small>{date(c.created_at,true)}</small></strong><p>{c.body}</p></div></article>)}
   {a.clarification_question&&!discussion.some(c=>c.kind==='clarification'&&c.body==='Уточнение по согласованию: '+a.clarification_question)&&<p>Уточнение по согласованию: {a.clarification_question}</p>}
   {a.clarification_answer&&!discussion.some(c=>c.kind==='clarification'&&c.body==='Ответ на уточнение: '+a.clarification_answer)&&<p>Ответ на уточнение: {a.clarification_answer}</p>}
   {!viewingEmployee&&(!task?.workspace_read_only||task.approval_access)&&(canAnswer?<div className="decision-form">
    <textarea aria-label="Ответ на уточнение" placeholder="Ответьте на вопрос согласующего…" value={answer} onChange={e=>setAnswer(e.target.value)} maxLength={4000}/>
    <button type="button" className="button primary" disabled={busy||answer.trim().length<5} onClick={async()=>{
     if(await act(`/approvals/${a.id}/clarification`,{answer,expectedRevision:a.action_revision},'POST','Ответ добавлен. Запрос вернулся тому же согласующему.'))setAnswer('');
    }}>Отправить ответ</button>
   </div>:<>
    <label>Сообщение по этому запросу<textarea maxLength={4000} value={thread} onChange={e=>setThread(e.target.value)} placeholder="Комментарий или ссылка на результат…"/></label>
    <button type="button" className="button secondary" disabled={busy||!thread.trim()} onClick={async()=>{
     if(await act(`/tasks/${a.task_id}/comments`,{body:thread,approvalId:a.id}))setThread('');
    }}>Отправить сообщение</button>
   </>)}
  </details>}
  {!viewingEmployee&&canDecide&&<div className="decision-form">
   <input aria-label="Комментарий или вопрос" placeholder="Комментарий обязателен при отказе или уточнении" maxLength={4000} value={comment} onChange={e=>setComment(e.target.value)}/><div>{!editDeadlineInline&&<button className="button primary" disabled={busy} onClick={()=>approve()}><Check size={16}/>{a.current_step<a.route.length-1?"Согласовать и передать":a.cancel_task?"Согласовать отмену":a.type==='completion'?"Принять задачу":"Согласовать"}</button>}{!editDeadlineInline&&forwardButton}<button className="button reject" disabled={busy||comment.trim().length<5} onClick={()=>void act(`/approvals/${a.id}/decision`,{decision:'reject',comment,expectedRevision:a.action_revision,expectedStep:a.current_step})}>{resultReview?"Вернуть с замечаниями":"Отклонить запрос"}</button><button className="button secondary" disabled={busy||comment.trim().length<5} type="button" onClick={async()=>{
    if(await act(`/approvals/${a.id}/decision`,{decision:'clarify',comment,expectedRevision:a.action_revision,expectedStep:a.current_step},'POST','Вопрос добавлен в обсуждение. Ждём ответа.'))setComment('');
   }}>Уточнить</button><button className="text-button" disabled={busy} onClick={()=>void act(`/approvals/${a.id}/decision`,{decision:'later',comment,expectedRevision:a.action_revision,expectedStep:a.current_step,remindMinutes:approvalReminderMinutes(data.rules)})}><Clock3 size={15}/>Напомнить через {approvalReminderMinutes(data.rules)} мин.</button></div></div>}


 </div>{(!inDrawer||quick&&!inTaskCard&&isDeadline&&transfers.length>0)&&<DeadlineHistory items={transfers}
  openDiscussion={openTask?()=>void openTask(a.task_id,'discussion'):undefined}/>}</div>
 </section>;
}
function ExplanationForm({min,busy,submit}: {min:number;busy:boolean;submit:(body:unknown)=>Promise<boolean>}){return <form className="explanation-form" onSubmit={async e=>{e.preventDefault();const f=new FormData(e.currentTarget);await submit({reason:f.get('reason'),progress:f.get('progress'),plan:f.get('plan')});}}><h3>Ответ по результатам проверки</h3><p>Каждое поле — минимум {min} символов. Это проверка полноты, содержание оценивает руководитель.</p>{[{id:'reason',label:'Что помешало выполнить задачу?'},{id:'progress',label:'Что уже сделано?'},{id:'plan',label:'Что будете делать дальше?'}].map(f=><label key={f.id}>{f.label}<textarea name={f.id} required minLength={min} maxLength={4000}/></label>)}<button disabled={busy} className="button primary">Сохранить объяснение</button></form>;}
function DraftComment({id,approvals,busy,submit}:{id:string;approvals:Approval[];busy:boolean;submit:(body:string,approvalId?:string)=>Promise<boolean>}){
 const draft=useFormDraft('comment',id,'body approvalId');
 const valid=approvals.filter(a=>!a.canceled_at);
 const [restored,setRestored]=useState(!!draft.values.body);
 const missing=restored&&draft.values.approvalId&&!valid.some(a=>a.id===draft.values.approvalId);
 return <form className="comment-form" onChange={e=>draft.changed(e.currentTarget)} onSubmit={async e=>{
  e.preventDefault();const form=e.currentTarget,f=new FormData(form);
  if(await submit(String(f.get('body')),String(f.get('approvalId')||'')||undefined)){
   draft.clear();form.reset();(form.elements.namedItem('body') as HTMLTextAreaElement).value='';
   const select=form.elements.namedItem('approvalId') as HTMLSelectElement|null;if(select)select.value='';
   setRestored(false);
  }
 }}>
  {restored&&<small>{missing?'Текст восстановлен. Прежний запрос недоступен, проверьте, к чему относится комментарий.':'Черновик восстановлен'}</small>}
  {!!valid.length&&<label>К чему относится сообщение<select name="approvalId" defaultValue={draft.values.approvalId} disabled={busy}>
   <option value="">К задаче в целом</option>{valid.map(a=><option key={a.id} value={a.id}>{a.type==='deadline'?'Перенос':'Закрытие'} от {date(a.created_at,true)}</option>)}
  </select></label>}
  <label>Комментарий<textarea name="body" required maxLength={4000} defaultValue={draft.values.body} readOnly={busy} placeholder="Добавьте уточнение или результат работы…"/></label>
  <button className="button primary" disabled={busy}><Send size={15}/>Отправить</button>
 </form>;
}
function RequestModal({type,task,initialDeadline,plannedDay,deadlineTime,min,busy,error,close,submit,inline=false}:{
 type:'deadline'|'completion';task:Task;initialDeadline?:string;plannedDay?:string;deadlineTime:string;min:number;busy:boolean;error:string;close:()=>void;
 submit:(body:unknown)=>Promise<boolean>;inline?:boolean;
}){
 const draft=useFormDraft('request-'+type,task.id+':'+task.version,'reason plan deadline deadlineTime');
 const [reviewers,setReviewers]=useState<string[]>([]),[preview,setPreview]=useState<DeadlineRoutePreview|null>(null);
 const [routeError,setRouteError]=useState(''),[revision,refreshRoute]=useState(0);
 const routeKey=JSON.stringify([task.id,task.version,task.reviewer_revision,reviewers,revision]);
 const [loadedRoute,setLoadedRoute]=useState('');
 const routeReady=type!=='deadline'||!!preview&&loadedRoute===routeKey;
 useEffect(()=>{
  if(type!=='deadline')return;
  let current=true;
  setRouteError('');
  const query=reviewers.length?'?'+new URLSearchParams(reviewers.map(id=>['reviewer',id])):'';
  api<DeadlineRoutePreview>('/tasks/'+encodeURIComponent(task.id)+'/deadline-route'+query,'GET',undefined,{timeout:10000})
   .then(value=>{if(current){setPreview(value);setLoadedRoute(routeKey);}})
   .catch(error=>{if(current)setRouteError(error.message);});
  return ()=>{current=false;};
 },[type,task.id,reviewers,routeKey]);
 const form=<form className={inline?'quick-review-form':'modal task-action-dialog'} role={inline?undefined:'dialog'}
  aria-modal={inline?undefined:true} aria-label="Новый запрос" onChange={e=>draft.changed(e.currentTarget)} onSubmit={event=>{
  event.preventDefault();
  if(!routeReady)return;
  const fields=new FormData(event.currentTarget);
  const change=type==='deadline'?{proposedDeadline:new Date(String(fields.get('deadline'))+'T'+String(fields.get('deadlineTime'))+':00+03:00').toISOString()}:{plan:fields.get('plan')};
  const route=type==='deadline'&&preview?{expectedRoute:preview.route.map(step=>step.userId),additionalReviewerIds:reviewers}:{};
  void submit({type,reason:fields.get('reason'),moveLinked:fields.has('moveLinked'),expectedVersion:task.version,...change,...route,...(plannedDay?{plannedDay}:{})}).then(ok=>{if(ok)draft.clear();});
 }}>
  <div className="panel-heading"><h2>{type==='deadline'?'Запросить перенос срока':'Запросить закрытие'}</h2>
   {!inline&&<button type="button" className="icon-button" aria-label="Закрыть запрос" onClick={close} disabled={busy}><X size={20}/></button>}
  </div>
  {!inline&&<p><TaskId number={taskNumber(task)}/> · {task.title}</p>}
  {error&&<div className="alert error" role="alert">{error}</div>}
  {type==='deadline'&&<>
   {!inline&&<p className="muted">Текущий крайний срок: {date(task.deadline,true)}{task.deadline?' МСК':''}</p>}
   {plannedDay&&<p>Запрошенный планируемый день работы · {plannedDay.split('-').reverse().join('.')}</p>}
   {task.parent_id&&task.deadline&&<label className="calendar-actions"><input type="checkbox" name="moveLinked"/>Сдвинуть также основной срок и сроки остальных подзадач</label>}
   <div className="editor-grid deadline-request-fields"><label>Новый крайний срок<input autoFocus name="deadline" type="date" defaultValue={initialDeadline?.slice(0,10)||draft.values.deadline} min={plannedDay} required/></label><label>Время · МСК<input name="deadlineTime" type="time" defaultValue={initialDeadline?.slice(11)||draft.values.deadlineTime||deadlineTime} required/></label></div>
   <section className="deadline-route-preview" aria-label="Маршрут согласования">
    <strong>Маршрут согласования</strong>
    {routeError?<p role="alert">{routeError} <button type="button" className="text-button" onClick={()=>refreshRoute(value=>value+1)}>Обновить</button></p>:
     !routeReady?<p className="muted" role="status">Проверяем маршрут…</p>:
     <><p className="muted">{preview?.reason}</p>{preview?.route.length?<ol>{preview.route.map((step,index)=><li key={index}>{step.name} · {step.label}</li>)}</ol>:
      <p>Крайний срок изменится сразу после отправки.</p>}</>}
    {preview&&<AdditionalReviewerPicker people={preview.candidates} ids={reviewers} change={setReviewers} limit={preview.remaining??8} disabled={busy}/>}
    {error&&<button type="button" className="text-button" disabled={busy} onClick={()=>refreshRoute(value=>value+1)}>Обновить маршрут</button>}
   </section>
  </>}
  {draft.restored&&<small>Текст запроса восстановлен. Перед отправкой проверьте срок и согласующих.</small>}
  <label>{type==='completion'||requiresDeadlineReason(task)?'Причина запроса':'Причина переноса (необязательно)'}<textarea autoFocus={type==='completion'} name="reason" defaultValue={draft.values.reason} required={type==='completion'||requiresDeadlineReason(task)} minLength={type==='completion'||requiresDeadlineReason(task)?min:undefined} maxLength={4000} placeholder="Что изменилось и почему требуется решение…"/></label>
  {type==='completion'?<label>Результат выполненной работы<textarea name="plan" defaultValue={draft.values.plan} required={taskRequiresResult(task)} minLength={taskRequiresResult(task)?min:undefined} maxLength={4000}/></label>:
   <p className="muted">Если требуется согласование, текущий крайний срок сохранится до решения.</p>}
  <div className="drawer-actions"><button type="button" className="button secondary" onClick={close} disabled={busy}>Отмена</button>
   <button disabled={busy||!routeReady} className="button primary">{type==='deadline'&&preview?.route.length===0?'Изменить срок':'Отправить на согласование'}</button>
  </div>
 </form>;
 return inline?form:<div className="modal-backdrop">{form}</div>;
}
function Settings({data,busy,act}: {data:Bootstrap;busy:boolean;act:Act}){
 const [rules,setRules]=useState<Rules>(data.rules);const admin=data.user.role==='admin';const selectors=[{id:'branchManager',name:'Руководитель филиала'},{id:'salesHead',name:'Руководитель продаж'},{id:'director',name:'Директор'},{id:'creator',name:'Постановщик'}];
 return <form className="panel settings-form" onSubmit={e=>{e.preventDefault();void act('/rules',{rules,expectedVersion:data.rulesVersion},'PUT');}}><div className="panel-heading"><div><h2>Правила контроля</h2><p>Изменения сохраняются отдельной версией</p></div><Badge state="active">v{data.rulesVersion}</Badge></div><label className="toggle-row"><span><strong>Показывать планирование</strong><small>Плановые даты, нагрузка и проверки планирования. Данные сохраняются при выключении.</small></span><input type="checkbox" checked={!!rules.showPlanning} disabled={!admin||busy} onChange={e=>setRules({...rules,showPlanning:e.target.checked})}/></label>{([{key:'overdue',title:'Просроченный крайний срок',desc:'Незавершённые задачи, срок которых уже прошёл.'},{key:'missingDeadline',title:'Отсутствие крайнего срока',desc:'Задачи без даты завершения.'},{key:'plannedOverdue',title:'Нарушение планового срока',desc:'Плановый срок прошёл, крайний ещё не наступил.'},{key:'requiredFields',title:'Обязательные признаки задачи',desc:'Важность и риск потери клиента должны быть заполнены.'},{key:'planning',title:'Качество плана и подзадачи',desc:'Полнота дат, длительность до 6 часов и соответствие срокам родителя.'},{key:'code',title:'Буквенный код · правило GAS',desc:'Формат [РЕП][ЗПОВ][БМ]*; старые коды с # разрешены. Личные задачи исключены.'}] as const).filter(r=>rules.showPlanning||!['plannedOverdue','planning'].includes(r.key)).map(r=><label className="toggle-row" key={r.key}><span><strong>{r.title}</strong><small>{r.desc}</small></span><input type="checkbox" checked={rules[r.key]??false} disabled={!admin||busy} onChange={e=>setRules({...rules,[r.key]:e.target.checked})}/></label>)}<WrittenRules value={rules.writtenRules||[]} disabled={!admin||busy} onChange={writtenRules=>setRules({...rules,writtenRules})}/><div className="numeric-settings">{[{id:'responseMinLength',label:'Минимум символов в поле ответа',min:5,max:200},{id:'reminderMinutes',label:'Интервал напоминаний, мин.',min:1,max:1440},{id:'maxReminders',label:'Напоминаний до эскалации',min:0,max:10}].map(n=><label key={n.id}>{n.label}<input type="number" required min={n.min} max={n.max} value={rules[n.id as 'responseMinLength']} disabled={!admin||busy} onChange={e=>setRules({...rules,[n.id]:Number(e.target.value)})}/></label>)}
 <label>Время крайнего срока по умолчанию, МСК<input type="time" required value={defaultDeadlineTime(rules)} disabled={!admin||busy} onChange={e=>setRules({...rules,defaultDeadlineTime:e.target.value})}/></label>
 <label>Отложить решение по согласованию, мин.<input type="number" required min={5} max={1440} value={approvalReminderMinutes(rules)} disabled={!admin||busy} onChange={e=>setRules({...rules,approvalReminderMinutes:e.target.valueAsNumber})}/></label>
 <label>Порог упрощённого согласования крайнего срока, ₽<input type="number" required min={0} max={999999999} value={rules.lowBudgetApprovalLimit??defaultLowBudgetApprovalLimit} disabled={!admin||busy} onChange={e=>setRules({...rules,lowBudgetApprovalLimit:e.target.valueAsNumber})}/></label>
 </div><h3>Маршруты согласования</h3><p className="muted">Если цена ниже порога, перенос согласует постановщик. Буквенный код, важность и дополнительные согласующие задают отдельные этапы.</p>{(['deadline'] as const).map(kind=><div className="route-editor" key={kind}><strong>Перенос срока</strong>{rules.routes[kind].map((s,i)=><label key={i}>Этап {i+1}<select disabled={!admin||busy} value={s} onChange={e=>setRules({...rules,routes:{...rules.routes,[kind]:rules.routes[kind].map((old,j)=>j===i?e.target.value:old)}} as Rules)}>{selectors.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>)}</div>)}<div className="settings-save">{admin?<button disabled={busy} className="button primary">Сохранить новую версию</button>:<p className="muted">Изменение настроек доступно администратору.</p>}</div></form>;
}
