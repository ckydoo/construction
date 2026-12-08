import assert from 'node:assert/strict';
import { dodoSandboxConfig } from '../src/lib/dodo-sandbox-config';
const vars:Record<string,string>={DODO_SANDBOX_ENABLED:'true',DODO_TEST_API_KEY:'dodo_test_example',DODO_TEST_WEBHOOK_SECRET:'whsec_dGVzdA==',DODO_SANDBOX_ORG_ID:'00000000-0000-4000-8000-000000000001',DODO_SANDBOX_ORIGIN:'https://myla.test',DODO_TEST_PRODUCT_STARTER:'pdt_1',DODO_TEST_PRODUCT_PRO:'pdt_2',DODO_TEST_PRODUCT_ENTERPRISE:'pdt_3'};
for(const [k,v] of Object.entries(vars)) process.env[k]=v;
assert.equal(dodoSandboxConfig().ready,true);
for(const [key,value] of [['DODO_SANDBOX_ENABLED','false'],['DODO_TEST_API_KEY','dodo_live_secret'],['DODO_TEST_WEBHOOK_SECRET',''],['DODO_SANDBOX_ORG_ID','invalid'],['DODO_SANDBOX_ORIGIN','http://myla.test'],['DODO_SANDBOX_ORIGIN','https://myla.test/path'],['DODO_TEST_PRODUCT_PRO','']]) {
 const previous=process.env[key];process.env[key]=value;assert.equal(dodoSandboxConfig().ready,false,key);process.env[key]=previous;
}
console.log('Dodo sandbox configuration and live-key rejection checks passed');
