import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const code=ts.transpileModule(readFileSync('src/components/TurnstileChallenge.tsx','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function fixture(){
 let cursor=0,cleanup:(()=>void)|undefined,previous:any[],pending:(()=>any)|undefined;
 const slots:any[]=[],timers=new Map<number,()=>void>();let timerId=0;
 const scripts:any[]=[],widgets:any[]=[];let token='',errors=0,removed=0;
 const window:any={};
 const api={render:(_el:any,options:any)=>{widgets.push(options);return String(widgets.length);},remove:()=>{removed++;}};
 const react={useRef:(initial:any)=>{const i=cursor++;return slots[i]??(slots[i]={current:initial});},useState:(initial:any)=>{const i=cursor++;if(!(i in slots))slots[i]=initial;return [slots[i],(next:any)=>{slots[i]=typeof next==='function'?next(slots[i]):next;}];},useEffect:(fn:any,deps:any[])=>{if(!previous||deps.some((d,i)=>d!==previous[i])){pending=fn;previous=deps;}}};
 const jsx=(type:any,props:any)=>{if(props.ref)props.ref.current={};return {type,props};};
 const exports:any={};
 new Function('require','exports','window','document','setTimeout','clearTimeout',code)((id:string)=>id==='react'?react:{jsx,jsxs:jsx},exports,window,{createElement:()=>({removed:false,remove(){this.removed=true;}}),head:{appendChild:(s:any)=>scripts.push(s)}},(fn:any)=>{const id=++timerId;timers.set(id,fn);return id;},(id:number)=>timers.delete(id));
 const render=()=>{cursor=0;const tree=exports.default({siteKey:'test-site',onToken:(t:string)=>{token=t;},onError:()=>{errors++;}});if(pending){cleanup?.();const fn=pending;pending=undefined;cleanup=fn();}return tree;};
 const tick=()=>{const entry=timers.entries().next().value;assert.ok(entry,'timer exists');timers.delete(entry[0]);entry[1]();};
 const load=()=>{window.turnstile=api;scripts.at(-1).onload();};
 render();
 return {render,tick,load,scripts,widgets,timers,get token(){return token;},get errors(){return errors;},get removed(){return removed;},unmount:()=>cleanup?.()};
}
// A failed SDK download is actually re-requested once, then stops.
const blocked=fixture();blocked.scripts[0].onerror();assert.equal(blocked.errors,0);blocked.tick();blocked.render();assert.equal(blocked.scripts.length,2);assert.equal(blocked.scripts[0].removed,true);
blocked.scripts[1].onerror();assert.equal(blocked.errors,1);assert.equal(blocked.timers.size,0);
const failedTree=blocked.render();const retry=failedTree.props.children[2];assert.equal(retry.type,'button');retry.props.onClick();blocked.render();assert.equal(blocked.scripts.length,3);blocked.unmount();assert.equal(blocked.timers.size,0);
// Successful tokens stop the timer. Expiry clears them and renews once.
const good=fixture();good.load();const first=good.widgets[0];assert.equal(first.retry,'never');first.callback('valid-token');assert.equal(good.token,'valid-token');assert.equal(good.timers.size,0);
first['expired-callback']();assert.equal(good.token,'');good.tick();good.render();assert.equal(good.widgets.length,2);first.callback('stale-token');assert.equal(good.token,'');good.widgets[1].callback('new-token');assert.equal(good.token,'new-token');good.unmount();assert.equal(good.token,'');assert.equal(good.removed,2);
// Both stalled attempts time out, without an indefinite spinner or retry loop.
const stalled=fixture();stalled.tick();stalled.tick();stalled.render();stalled.tick();assert.equal(stalled.errors,1);assert.equal(stalled.timers.size,0);stalled.unmount();
const native=readFileSync('apps/native/src/App.tsx','utf8');assert.match(native,/if \(error\) throw error;\s+setPassword\(""\)/);assert.doesNotMatch(native,/finally\s*\{\s*setPassword\(""\)/);
const auth=readFileSync('src/lib/auth.ts','utf8');assert.match(auth,/signInWithPassword\(\{ email, password, options: captchaToken/);
console.log('PASS: actual component lifecycle with mocked SDK/clock — script failure, one automatic retry, terminal failure, manual retry, success, expiry, stale callbacks, timeout and unmount cleanup. Native password preserved on failure; server token forwarding unchanged. Not a live Cloudflare/device test.');
