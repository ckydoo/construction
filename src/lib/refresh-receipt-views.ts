import type {QueryClient} from '@tanstack/react-query';
/** Keep open details and workflow summaries in sync with ledger-backed amounts. */
export async function refreshReceiptViews(qc:QueryClient,org:string){
 await Promise.all(['records','record','related','convert','receipt-allocations','profitability','overview'].map(key=>qc.invalidateQueries({queryKey:[key,org]})));
}
