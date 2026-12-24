/** Shared by HTML and PDF: quotation validity is not an invoice due date. */
export function documentIntro(resource:string,status:unknown,quoteIntro:string,tax=false){
 if(resource==='estimates'&&['DRAFT','INTERNAL_REVIEW'].includes(String(status||'DRAFT')))return 'This is a draft quotation for review. It has not been submitted to the customer.';
 if(resource==='arInvoices')return tax?'Please find your tax invoice below.':'Please find your invoice below.';
 if(resource==='changeOrders')return 'Please review the extra work and price below. Once approved, it becomes part of the contract.';
 return resource==='estimates'?quoteIntro:'Please find the document details below.';
}
export function documentPaymentTerms(resource:string,dueDate:unknown,configured:string){
 if(resource==='changeOrders')return 'The approved amount is claimed with the work, on the same terms as the contract.';
 if(configured.trim())return configured;
 if(resource==='estimates')return 'Payment terms will be agreed separately. Quotation validity is not a payment due date.';
 return dueDate?'Payment is due by the due date shown above. Please quote the document number on all remittances.':'Payment terms are to be agreed. Please quote the document number on all remittances.';
}
