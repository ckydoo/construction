/** Prioritise existing authorised columns, never introduce hidden fields or new totals. */
const PRIORITY:Record<string,string[]>={
 projects:['progress','clientId','plannedEnd','endDate','contractValue'],
 tasks:['plannedEnd','assignedTo','projectId','progress'],
 arInvoices:['total','amountPaid','dueDate','clientId'],
 apBills:['outstanding','total','dueDate','supplierName','vendorId'],
 estimates:['total','clientId','submittedDate','revision'],
 timesheets:['totalHours','weekStart','employeeId','projectId'],
 inventory:['quantity','unit','location','reorderLevel'],
};
export function mobileSummaryColumns(resource:string,visibleColumns:string[],titleKey:string):string[]{
 const eligible=visibleColumns.filter(c=>!['number','status',titleKey].includes(c));
 return [...new Set([...(PRIORITY[resource]||[]).filter(c=>eligible.includes(c)),...eligible])].slice(0,4);
}
