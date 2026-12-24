/* Home's Myla Assistant box: who sees what, and what it hands to the assistant. */
import assert from 'node:assert/strict';
import React,{createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {AppRouterContext} from 'next/dist/shared/lib/app-router-context.shared-runtime';
import HomeAssistant from '../src/components/HomeAssistant';
import {homeSearches,setMylaStart,takeMylaStart} from '../src/lib/myla-start';

(globalThis as any).React=React; // tsx compiles JSX to React.createElement
const config={modules:['crm','estimating','projects','finance','fieldOps'],resources:['clients','estimates','projects','tasks','arInvoices']};
const show=(role:string,status:string,more:any={})=>renderToStaticMarkup(createElement(AppRouterContext.Provider,{value:{push(){}} as any},
  createElement(HomeAssistant,{org:'company-a',meta:{role,config,user:{},...more,billing:{enabled:true,status,...more.billing}}})));
const box=/data-testid="home-assistant"/,trial=/data-testid="home-assistant-trial"/;

for(const status of ['active','comped']){const html=show('OWNER',status);assert.match(html,box);assert.match(html,/Which invoices are overdue\?/);assert.match(html,/Ask a question or add a file/);assert.match(html,/external AI service/);}
for(const role of ['OWNER','ADMIN']){const html=show(role,'trialing');assert.match(html,trial);assert.doesNotMatch(html,box);assert.match(html,/href="\/company-a\/billing"/);}
assert.equal(show('VIEWER','trialing'),'','staff on a trial cannot choose a plan, so they see nothing');
assert.equal(show('OWNER','trialing',{billing:{enabled:false}}),'','no plans to show while billing is off');
for(const status of ['past_due','locked','trial_required'])assert.equal(show('OWNER',status),'',`${status}: the payment notices cover this`);
assert.equal(show('OWNER','active',{user:{temporaryPassword:true}}),'');
assert.equal(show('OWNER','active',{config:{modules:[],resources:[]}}),'','nothing to ask about');
const readOnly=show('OWNER','active',{billing:{readOnly:true}});assert.match(readOnly,box);assert.doesNotMatch(readOnly,/type="file"/);

assert.deepEqual(homeSearches(['clients','tasks','arInvoices']).map(s=>s.resource),['arInvoices','tasks']);
assert.deepEqual(homeSearches(['projects']).map(s=>s.resource),['projects']);
setMylaStart('company-a',{question:'Who owes us?'});
assert.equal(takeMylaStart('company-b'),null,'never handed to another company');assert.equal(takeMylaStart('company-a'),null);
setMylaStart('company-a',{question:'Who owes us?'});
assert.equal(takeMylaStart('company-a')?.question,'Who owes us?');assert.equal(takeMylaStart('company-a'),null,'used once');
console.log('PASS Home assistant: paid, trial, staff, unpaid, read-only and switched-off cases; one-time handoff within one company. Rendered markup only, not a browser test.');
