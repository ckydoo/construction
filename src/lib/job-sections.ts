import {canRead} from './catalog';
import {resourceFullyEnabled,type ConfigLike} from './module-visibility';
/** The records a job keeps on site, in the groups people look for them. */
export const SITE_GROUPS=[
  {label:'Every day',resources:['dailyLogs','timesheets','crews','equipment','workOrders']},
  {label:'Questions and faults',resources:['rfis','punchLists','ncrs','itps']},
  {label:'Safety and permits',resources:['incidents','toolboxTalks','inspections','permits']},
  {label:'Meetings',resources:['meetings']},
];
export const JOB_SECTIONS=[
  {id:'overview',label:'Overview',resources:[] as string[]},
  {id:'work',label:'Work',resources:['tasks','changeOrders']},
  {id:'finances',label:'Finances',resources:['arInvoices','paymentApps','purchaseOrders','apBills','expenses','contracts','budgets']},
  {id:'site',label:'Site',resources:SITE_GROUPS.flatMap(g=>g.resources)},
  {id:'files',label:'Files',resources:['documents','submittals']},
];
export const jobResourceVisible=(config:ConfigLike,role:string,resource:string)=>resourceFullyEnabled(config,resource)&&canRead(role,resource);
export function visibleJobSections(config:ConfigLike,role:string){return JOB_SECTIONS.filter(s=>!s.resources.length||s.resources.some(r=>jobResourceVisible(config,role,r)));}
