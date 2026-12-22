import React from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import MylaActions from '../../src/components/MylaActions';
const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
const intent={resource:'clients',operation:'update' as const,request:"Update Eastern Roofing's phone to +263771234567",hasDetails:true};
const noop=()=>{};
createRoot(document.getElementById('fixture-root')!).render(<QueryClientProvider client={client}><div className="mobile-workspace p-4"><MylaActions org="fixture" intent={intent} onBusyChange={noop} onClose={noop}/></div></QueryClientProvider>);
