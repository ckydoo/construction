'use client';

import { useEffect, useRef, useState } from 'react';

export const CAPTCHA_TIMEOUT_MS = 45000;
export const CAPTCHA_RETRY_DELAY_MS = 800;
type TurnstileApi = {
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
};
declare global { interface Window { turnstile?: TurnstileApi } }

/** One automatic retry per verification cycle; explicit user retry starts a new cycle.
 * Tokens, passwords and upstream error details are never persisted or logged here.
 */
export default function TurnstileChallenge({ siteKey, onToken, onError }: {
  siteKey: string; onToken: (token: string) => void; onError: () => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onToken, onError });
  callbacks.current = { onToken, onError };
  const retries = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<'checking'|'retrying'|'verified'|'failed'>('checking');
  useEffect(() => {
    let disposed=false, failed=false, widget:string|undefined, api:TurnstileApi|undefined;
    let script:HTMLScriptElement|undefined;
    let retryTimer:ReturnType<typeof setTimeout>|undefined;
    callbacks.current.onToken('');
    setPhase('checking');
    const timeout=setTimeout(fail,CAPTCHA_TIMEOUT_MS);
    function fail(){
      if(disposed||failed)return;
      failed=true;clearTimeout(timeout);callbacks.current.onToken('');
      if(retries.current<1){
        retries.current++;setPhase('retrying');
        retryTimer=setTimeout(()=>{if(!disposed)setAttempt(n=>n+1);},CAPTCHA_RETRY_DELAY_MS);
      }else{setPhase('failed');callbacks.current.onError();}
    }
    function render(){
      if(disposed||failed||widget!==undefined)return;
      api=window.turnstile;
      if(!api||!element.current){fail();return;}
      try{
        widget=api.render(element.current,{
          sitekey:siteKey, size:'flexible', retry:'never',
          'refresh-expired':'manual','refresh-timeout':'manual',
          callback:(token:string)=>{
            if(disposed||failed)return;
            if(!token){fail();return;}
            clearTimeout(timeout);retries.current=0;setPhase('verified');callbacks.current.onToken(token);
          },
          'expired-callback':fail,'timeout-callback':fail,'error-callback':fail,
        });
      }catch{fail();}
    }
    if(window.turnstile)render();
    else{
      // Own the script lifecycle so a blocked first download can genuinely be retried.
      script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async=true;script.onload=render;script.onerror=fail;document.head.appendChild(script);
    }
    return()=>{
      disposed=true;clearTimeout(timeout);clearTimeout(retryTimer);
      if(script){script.onload=null;script.onerror=null;script.remove();}
      if(widget!==undefined){try{api?.remove(widget);}catch{/* Already removed by provider. */}}
      callbacks.current.onToken('');
    };
  },[attempt,siteKey]);
  return <div className="space-y-2">
    <div ref={element} aria-label="Security verification" />
    <p role="status" aria-live="polite" className="text-sm muted">
      {phase==='checking'?'Checking your connection… You can keep filling in your details.':phase==='retrying'?'The check didn’t finish. Trying once more…':phase==='verified'?'Connection verified.':"The connection check didn’t finish. Your details are still here."}
    </p>
    {phase==='failed'&&<button type="button" className="btn-outline btn-md" onClick={()=>{retries.current=0;callbacks.current.onToken('');setPhase('checking');setAttempt(n=>n+1);}}>Try again</button>}
  </div>;
}
