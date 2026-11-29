import assert from 'node:assert/strict';
import {entitledModules,entitledResources} from '../src/lib/billing-plans';
import {MODULES} from '../src/lib/catalog';
import {RESOURCES} from '../src/lib/resources';
import {writeGuard,readGuard} from '../src/lib/guard';
import {visibleFields} from '../src/lib/module-visibility';
for(const plan of ['STARTER','PRO'] as const){
 const config={modules:entitledModules(plan,MODULES.map(m=>m.id)),resources:entitledResources(plan,RESOURCES.map(r=>r.id))};
 assert.equal(writeGuard(config,'OWNER','tasks'),null);
 assert.equal(readGuard(config,'OWNER','tasks'),null);
 assert.ok(writeGuard({...config,modules:config.modules.filter(m=>m!=='projects')},'OWNER','tasks'));
 assert.ok(writeGuard(config,'UNKNOWN_ROLE','tasks'));
 const fields=visibleFields(RESOURCES.find(r=>r.id==='apBills')!,config).map(f=>f.key);
 assert.ok(fields.includes('supplierName'));
 if(plan==='STARTER'){
   assert.ok(writeGuard(config,'OWNER','purchaseOrders'));
   assert.ok(!fields.includes('purchaseOrderId')&&!fields.includes('goodsReceiptId'));
 }else{
   assert.equal(writeGuard(config,'OWNER','purchaseOrders'),null);
   assert.ok(fields.includes('purchaseOrderId')&&fields.includes('goodsReceiptId'));
 }
}
console.log('PASS: Starter/Pro task server guards, disabled Projects, invalid role, procurement gates and standalone supplier field. Pure guard tests, not authenticated API/RLS tests.');
