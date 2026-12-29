import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './styles.css';
import './refinement.css';
import './theme.css';
import './reminders.css';
import './reports-v5.css';
import './management.css';
import './usability.css';
import './appearance.css';
import './telegram-login.css';
import './staff-onboarding.css';
import './personal-workspace.css';
import './mobile-workspace.css';
import './task-card.css';
import './search-filter.css';
import './workspace-guide.css';
import './task-kanban.css';
import './task-options.css';
import './crm.css';
import './workspace-layout.css';
import './workspace-ui.css';
// Old installed shortcuts and notification links used /mobile by default.
const entry=new URL(location.href);
if(/^\/mobile\/?$/.test(entry.pathname)&&(entry.searchParams.get('compact')!=='1'||entry.searchParams.has('full'))){
 entry.pathname='/';
 const q=entry.searchParams;
 q.delete('compact');q.set('full','1');
 if(q.get('view')==='account'){q.set('view','settings');q.set('section','account');}
 if(q.get('draft')==='text')q.set('view','bot');
 history.replaceState(history.state,'',entry);
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
