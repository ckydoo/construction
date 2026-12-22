import {visibleAIModes,availableAIModes,RELEASED_AI_DRAFT_MODES} from '../src/lib/ai-assistant';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(name:string)=>readFileSync(`src/components/${name}.tsx`,'utf8');
for(const name of ['AIAssistant','QuotationAssistant','AIPlanTasks','AIHelp','QuoteStudio']){
  assert.doesNotMatch(read(name),/\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/,`${name}: no blocking browser dialogs`);
}
const assistant=read('AIAssistant'),quotation=read('QuotationAssistant'),help=read('AIHelp'),tasks=read('AIPlanTasks');
// Opened tools stay mounted, so moving between them never discards work and needs no warning.
assert.match(assistant,/hidden=\{m!==mode\}/);assert.match(assistant,/opened\.includes\(m\)/);
for(const source of [assistant,quotation]){
 assert.doesNotMatch(source,/checked=\{consent\}|!consent|setConsent/);assert.match(source,/consent:true/);
 assert.match(source,/Generate draft/);assert.match(source,/role="status"/);
}
assert.match(assistant,/checked=\{reviewed\}/);assert.match(assistant,/!reviewed/);
// A quotation draft is reviewed and saved in the quotation editor, never here.
assert.match(quotation,/Draft, not saved/);assert.match(quotation,/Continue in quotation editor/);assert.match(quotation,/<QuoteStudio /);
const actions=read('MylaActions');
assert.match(actions,/No changes are made until you approve/);assert.match(actions,/\{approve:true\}/);
assert.equal(actions.match(/\{approve:true\}/g)!.length,1);assert.match(actions,/onClick=\{approve\}/);
assert.doesNotMatch(quotation,/Company rates|templateId|ai-templates|quote-templates/);
assert.ok(quotation.indexOf('result.draft.items.map')<quotation.indexOf('result.questions'));
assert.match(quotation,/result.warnings/);assert.match(quotation,/Unit price for/);assert.match(quotation,/Quantity for/); // Missing prices and quantities stay visible.
assert.match(help,/<details/);assert.match(help,/About AI and privacy/);
assert.match(help,/By using Myla, you agree/);assert.match(help,/external AI service/);
for(const name of ['AskMyla','MylaActions','AIAssistant','QuotationAssistant','AIHelp'])assert.doesNotMatch(read(name),/OpenRouter|model provider|checked=\{consent\}/);
assert.match(read('AskMyla'),/consent:true/);
const chats=read('MylaChatHistory'),chat=read('AskMyla');
assert.match(chats,/min-h-11/);assert.match(chats,/ConfirmDialog/);assert.match(chats,/Only you can see them/);
assert.match(help,/Your chats are saved/);
// Progress shows the server's own steps; a reopened change reports its outcome and cannot be approved.
assert.match(chat,/steps\.map/);assert.match(chat,/t\.live\?<MylaActions/);assert.doesNotMatch(chat,/approve:true/);
assert.match(tasks,/approved:true/);assert.match(tasks,/!approved/);
assert.match(tasks,/Do not regenerate the plan to retry/);
console.log('AI UX source regression checks passed: no browser dialogs, tabs that keep work, draft-first quotation review, concise help and use-based notice and retained draft approval gates. Interactive browser acceptance still required.');

const full={modules:['estimating','projects','fieldOps','crm'],resources:['estimates','projects','dailyLogs','clients']};
assert.equal(availableAIModes('OWNER',full).length,4); // Implementation/permissions preserved.
assert.deepEqual(RELEASED_AI_DRAFT_MODES,['quotation']);
assert.deepEqual(visibleAIModes('OWNER',full),['quotation']);
assert.deepEqual(visibleAIModes('OWNER',{...full,resources:['projects','dailyLogs','clients']}),[]); // Release never bypasses permissions.
assert.match(assistant,/tools=\{modes\.filter/);
for(const path of ['src/components/AIAssistant.tsx','src/components/AppShell.tsx','src/app/[org]/ai-assistant/page.tsx']){
 const content=readFileSync(path,'utf8');assert.match(content,/visibleAIModes/);assert.doesNotMatch(content,/availableAIModes/);assert.match(content,/mylaResources/);
}
console.log('PASS quotation-only drafting release: other modes stay hidden across assistant, page and sidebar; drafting logic preserved.');
