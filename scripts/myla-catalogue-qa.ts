import assert from 'node:assert/strict';
import {RESOURCES} from '../src/lib/resources';
import {MODULES,ROLE_RULES,canRead} from '../src/lib/catalog';
import {resourceFullyEnabled} from '../src/lib/module-visibility';
import {mylaResources,mylaCatalogue,builtInMylaPlan,parseMylaPlan,MYLA_RESOURCES} from '../src/lib/ask-myla';
import {mylaRecordFacts} from '../src/lib/myla-evidence';
const all={modules:MODULES.map(m=>m.id),resources:RESOURCES.map(r=>r.id)};
assert.equal(MYLA_RESOURCES.length,RESOURCES.length);
for(const role of Object.keys(ROLE_RULES)){
 const allowed=mylaResources(role,all);
 for(const r of RESOURCES)assert.equal(allowed.includes(r.id),resourceFullyEnabled(all,r.id)&&canRead(role,r.id),`${role}/${r.id}`);
 assert.deepEqual(mylaCatalogue(allowed).map(r=>r.id),RESOURCES.filter(r=>allowed.includes(r.id)).map(r=>r.id));
 assert.deepEqual(mylaResources(role,{modules:[],resources:all.resources}),[]);
}
for(const r of RESOURCES){
 const plan=parseMylaPlan({resource:r.id,filter:'recent',query:''});assert.equal(plan.resource,r.id);
 const count=builtInMylaPlan(`Count ${r.label}`);assert.equal(count?.resource,r.id);
 assert.equal(builtInMylaPlan(`Count ${r.label} assigned to Bob`),null);
 assert.ok(mylaCatalogue([r.id])[0].label);
}
for(const raw of [{resource:'clients',filter:'count',query:'',sql:'select *'},{resource:'clients',filter:'recent',query:'Harare'},{resource:'clients',filter:'count',status:'ACTIVE'},{resource:'clients',filter:'search',query:123},{resource:'clients',filter:'search',query:'x'.repeat(81)},{resource:'auth.users',filter:'recent'}])assert.throws(()=>parseMylaPlan(raw));
const facts=mylaRecordFacts('arInvoices',{total:471.5,currency:'USD',sourceId:'private',clientId:'secret-client-id',dueDate:'2026-12-01'},all);
assert.ok(facts.some(f=>f.value==='471.5'&&f.label.includes('USD')));
assert.doesNotMatch(JSON.stringify(facts),/secret-client-id|private/);
assert.ok(mylaRecordFacts('arInvoices',{},all).some(f=>f.value==='Not recorded'));
assert.deepEqual(mylaRecordFacts('auth.users',{},all),[]);
console.log(`PASS: ${RESOURCES.length}-register catalogue, every configured role's read permission, disabled modules, strict plans, exact count aliases and deterministic evidence. Not live RLS or model interpretation proof.`);
