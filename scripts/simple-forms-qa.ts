import assert from 'node:assert/strict';
import { RESOURCES, RESOURCE_MAP } from '../src/lib/resources';
import { splitFormFields, completeShortForm, isAutoNamed, newRecordDefaults, FORM_LAYOUTS } from '../src/lib/simple-forms';
import { visibleFields } from '../src/lib/module-visibility';

const config = { modules: [...new Set(RESOURCES.map(r=>r.module))], resources: RESOURCES.map(r=>r.id) };
for (const enabled of [false,true]) for (const def of RESOURCES) {
  const fields = visibleFields(def, {...config,tax:{enabled,rate:15}});
  const before = JSON.stringify(fields);
  const {main,more} = splitFormFields(def.id, fields);
  assert.deepEqual([...main,...more].map(f=>f.key).sort(), fields.filter(f=>!f.readOnly).map(f=>f.key).sort());
  // A required field may only be tucked away when Myla can fill it in itself.
  assert.ok(more.every(f=>!f.required||isAutoNamed(def.id,f.key)));
  assert.ok(fields.filter(f=>f.required&&!f.readOnly).every(f=>main.includes(f)||isAutoNamed(def.id,f.key)));
  const {groups} = splitFormFields(def.id, fields);
  assert.deepEqual(groups.flatMap(g=>g.fields.map(f=>f.key)).sort(), more.map(f=>f.key).sort(), 'every tucked-away field is shown under More details');
  assert.equal(JSON.stringify(fields),before);
  assert.ok([...main,...more].every(f=>!f.hidden&&!f.readOnly));
  if(!enabled) assert.ok([...main,...more].every(f=>!/^(tax|vat)/i.test(f.key)));
}
const clients=splitFormFields('clients',RESOURCE_MAP.clients.fields);
assert.ok(clients.main.some(f=>f.key==='phone'));
assert.ok(clients.more.some(f=>f.key==='creditLimit'));
const invoice=splitFormFields('arInvoices',RESOURCE_MAP.arInvoices.fields);
assert.deepEqual(invoice.main.map(f=>f.key),['projectId','name','items','dueDate']);
for(const key of ['clientId','invoiceDate','amount','total']) assert.ok(invoice.more.some(f=>f.key===key));
// The approved short forms, and the titles written for a person who leaves them blank.
for(const [id,count] of Object.entries({projects:6,clients:4,arInvoices:4,apBills:5,purchaseOrders:5,employees:5,timesheets:5,tasks:4,dailyLogs:5})) {
  // The form asks which part of the job only once the job has parts (RecordForm.tsx).
  assert.equal(splitFormFields(id,visibleFields(RESOURCE_MAP[id],config).filter(f=>f.key!=='section')).main.length,count,id);
  for(const key of FORM_LAYOUTS[id].first) assert.ok(RESOURCE_MAP[id].fields.some(f=>f.key===key),`${id}.${key}`);
}
const paid=(direction:string)=>splitFormFields('payments',RESOURCE_MAP.payments.fields,{direction}).main.map(f=>f.key);
assert.deepEqual(paid('PAYMENT'),['direction','apBillId','amount','paymentDate','method']);
assert.deepEqual(paid('RECEIPT'),['direction','clientId','amount','paymentDate','method']);
assert.ok(splitFormFields('apBills',RESOURCE_MAP.apBills.fields.filter(f=>f.key!=='vendorId')).main.some(f=>f.key==='supplierName'));
assert.equal(completeShortForm('apBills',{vendorInvoiceNo:'778'}).name,'Bill 778');
assert.equal(completeShortForm('apBills',{name:'Cement',vendorInvoiceNo:'778'}).name,'Cement');
assert.equal(completeShortForm('timesheets',{weekStart:'2026-12-28'}).weekEnd,'2027-01-03');
assert.equal(completeShortForm('arInvoices',{}).name,undefined,'an invoice still needs its own description');
assert.equal(completeShortForm('arInvoices',{items:[{description:'Slab',qty:1,unitPrice:5,total:5},{description:'',qty:1,unitPrice:0,total:0}]}).items.length,1);
const from=(d:string)=>(n=0)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);};
assert.equal(newRecordDefaults('timesheets',from('2026-12-27')).weekStart,'2026-12-21');
assert.equal(newRecordDefaults('timesheets',from('2026-12-28')).weekStart,'2026-12-28');
assert.equal(newRecordDefaults('arInvoices',from('2026-12-23')).dueDate,'2027-01-22');
assert.equal(splitFormFields('unknown',RESOURCE_MAP.clients.fields).more.length,0);
console.log('Simple forms QA passed: no missing fields, required and invoice fields visible, tax and read-only rules retained.');

// Starting setups are independent of size, additive and still plan-limited.
import { resolveWorkspace, MODULES, COMPANY_SIZES, isWorkspaceSetup } from '../src/lib/catalog';
import { entitledModules, entitledResources } from '../src/lib/billing-plans';
for (const size of COMPANY_SIZES.map(s=>s.id)) {
  const input = { companyType:'GENERAL_CONTRACTOR', size, minimal:true };
  const essentials = resolveWorkspace({...input, setup:'essentials'});
  assert.deepEqual(essentials.resources, ['clients','contacts','estimates','projects','tasks','arInvoices','payments']);
  const team = resolveWorkspace({...input, setup:'team'});
  for (const id of ['purchaseOrders','vendors','employees','timesheets','budgets']) assert.ok(team.resources.includes(id));
  const full = resolveWorkspace({...input, setup:'full'});
  assert.equal(full.modules.length, MODULES.length);
  assert.deepEqual(essentials.limits, full.limits, 'setup never changes size or plan limits');
  const upgraded = resolveWorkspace({...input, setup:'essentials', addons:['finance','documents']});
  assert.ok(upgraded.resources.includes('apBills'));
  assert.ok(upgraded.resources.includes('documents'));
  const allowed = entitledModules('STARTER',full.modules);
  const resources = entitledResources('STARTER',full.resources);
  assert.ok(allowed.length < full.modules.length);
  assert.ok(resources.every(r=>MODULES.some(m=>allowed.includes(m.id)&&m.resources.includes(r))));
}
assert.equal(isWorkspaceSetup('invalid'),false);
assert.equal(isWorkspaceSetup('team'),true);
const legacy=resolveWorkspace({companyType:'GENERAL_CONTRACTOR',size:'MICRO',minimal:true});
assert.ok(legacy.resources.includes('contracts'), 'legacy settings path stays unchanged');
console.log('Workspace setup QA passed: all sizes, additive extras, existing defaults and plan boundaries.');
