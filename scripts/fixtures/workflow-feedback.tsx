import React from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import ReceiptAllocationForm from '../../src/components/ReceiptAllocationForm';
import RecordForm from '../../src/components/RecordForm';
import ConvertFlow from '../../src/components/ConvertFlow';
const qc=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
const conversion=location.search.includes('convert');
createRoot(document.getElementById('fixture-root')!).render(<QueryClientProvider client={qc}>{location.search.includes('form')?<RecordForm org="company-a" def={{id:'test',singular:'Test record',fields:[{key:'name',label:'Record name',type:'text',required:true}],statusOptions:[]} as any} open onClose={()=>{}} onSubmit={()=>{}} refs={{}}/>:conversion?<ConvertFlow org="company-a" resource="estimates" row={{id:'q1',number:'EST-0002'}} open onClose={()=>{}}/>:<ReceiptAllocationForm org="company-a" open onClose={()=>{}} initialInvoice={{id:'i1',number:'INV-0003',clientId:'c1',total:5,amountPaid:0,currency:'USD'}}/>}</QueryClientProvider>);
