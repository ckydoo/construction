/* What Home hands to Myla Assistant: a question to answer, or files to look at
 * first. It is kept in memory only, so a question never appears in an address,
 * and it is used once. */
import type {MylaResource} from './ask-myla';
export type MylaStart={question?:string;files?:File[]};

/** Built-in searches. They never use the AI service, so they run at once. */
export const SEARCHES:{resource:MylaResource;icon:string;text:string}[]=[
  {resource:'estimates',icon:'FileText',text:'Which quotations are awaiting a decision?'},
  {resource:'arInvoices',icon:'Wallet',text:'Which invoices are overdue?'},
  {resource:'tasks',icon:'ListChecks',text:'Show overdue tasks'},
  {resource:'clients',icon:'Users',text:'How many clients do we have?'},
  {resource:'projects',icon:'HardHat',text:'Show my recent jobs'},
];
const HOME_ORDER:MylaResource[]=['arInvoices','tasks','estimates','projects','clients'];
/** The two searches Home suggests, from what this person may open. */
export function homeSearches(resources:MylaResource[]){
  return HOME_ORDER.filter(r=>resources.includes(r)).slice(0,2).map(r=>SEARCHES.find(s=>s.resource===r)!);
}

let waiting:{org:string;start:MylaStart}|null=null;
export function setMylaStart(org:string,start:MylaStart){waiting={org,start};}
export function takeMylaStart(org:string):MylaStart|null{
  const found=waiting?.org===org?waiting.start:null;waiting=null;return found;
}
