/** Narrow quotation-award policy; drafts may be awarded after explicit acceptance. */
export function quoteAwardErrors(source:Record<string,any>, acceptance:any):Record<string,string>{
 const errors:Record<string,string>={};
 if(!['DRAFT','INTERNAL_REVIEW','SUBMITTED'].includes(String(source.status)))errors.status='Only an open quotation can be awarded.';
 const date=String(source.submittedDate||'');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)errors.submittedDate='Save a valid quotation date before awarding.';
 if(source.submissionReviewed!==true)errors.submissionReviewed='Review the scope and quotation amount and save the review checkbox before awarding.';
 if(!source.clientId)errors.clientId='Save the quotation client before awarding.';
 if(!acceptance||acceptance.confirmed!==true)errors.confirmed='Confirm that the client accepted this scope and quotation amount.';
 if(!['VERBAL','WRITTEN'].includes(acceptance?.method))errors.method='Choose verbal or written acceptance.';
 if(typeof acceptance?.acceptedBy!=='string'||!acceptance.acceptedBy.trim()||acceptance.acceptedBy.trim().length>160)errors.acceptedBy='Enter the client representative who accepted (up to 160 characters).';
 return errors;
}
/** Problems saved on the quotation itself, shown before anyone fills in acceptance. */
export function quoteAwardSourceIssues(source:Record<string,any>):string[]{
 return Object.values(quoteAwardErrors(source,{confirmed:true,method:'WRITTEN',acceptedBy:'-'}));
}
export function quoteAwardScope(source:Record<string,any>,acceptance:any,actor:string,userId:string,at:string):string{
 return [source.scope||'',`Client acceptance — ${acceptance.method==='VERBAL'?'Verbal':'Written'}; accepted by: ${acceptance.acceptedBy.trim()}; recorded by: ${actor} (${userId}); recorded at: ${at}; quotation: ${source.number||source.id}; quotation date: ${source.submittedDate}. Scope and amount reviewed; client acceptance explicitly confirmed.`].filter(Boolean).join('\n\n');
}
