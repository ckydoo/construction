'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiSend } from '@/lib/client';
import { userMessage } from '@/lib/user-message';
import { Button, Icon, Field } from './ui';
import Logo from './Logo';

import { BRAND } from '@/lib/brand';
import TurnstileChallenge from './TurnstileChallenge';

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '';
import * as Lucide from '@/components/lucide';

const DEMO = [
  {label:'Owner', email:'owner@kestrelridge.co.zw', role:'OWNER'},
  {label:'Job manager', email:'pm@kestrelridge.co.zw', role:'PROJECT_MANAGER'},
  {label:'Finance', email:'finance@kestrelridge.co.zw', role:'FINANCE_MANAGER'},
  {label:'Safety', email:'safety@kestrelridge.co.zw', role:'SAFETY_OFFICER'},
  {label:'Client view', email:'client@westgate.co.zw', role:'CLIENT_EXTERNAL'},
];
const PASSWORD='Demo@1234';
type View = 'login' | 'register' | 'forgot';

function BrandPanel({demo}:{demo:boolean}){
  return <div className="relative hidden w-[42%] shrink-0 flex-col justify-between overflow-hidden bg-ink-900 p-10 text-white lg:flex">
    <div className="absolute inset-0 opacity-[0.035]" style={{backgroundImage:'linear-gradient(#fff 1px,transparent 1px),linear-gradient(90deg,#fff 1px,transparent 1px)',backgroundSize:'44px 44px'}}/>
    <div className="relative"><Logo variant="full" light className="w-full max-w-[420px]" title={`${BRAND.name} · ${BRAND.motto}`}/></div>
    <div className="relative max-w-md">
      <div className="mb-5 h-0.5 w-10 bg-brand-500"/>
      <h1 className="text-[28px] font-semibold leading-[1.2] tracking-tight text-white">One place for your jobs, your team and your money.</h1>
      <p className="mt-3 text-[13px] leading-relaxed text-slate-300">From first quote to handover — quotes, sites, plant, safety and money connected for small workshops and large contractors alike.</p>
    </div>
    <div className="relative">
      <div className="grid grid-cols-3 gap-4 border-t border-white/10 pt-5">
        {(demo?[['34','sections'],['49','lists'],['616','demo records']]:[['34','sections'],['49','lists'],['24/7','support']]).map(([n,l])=><div key={l}><p className="text-lg font-semibold tabular-nums text-white">{n}</p><p className="text-[11px] text-slate-400">{l}</p></div>)}
      </div>
      <p className="mt-6 text-[11px] text-slate-500">© 2026 {BRAND.name} · <a href={`tel:${BRAND.contactPhone}`} className="hover:text-slate-300">{BRAND.contactPhone}</a> · <a href={`mailto:${BRAND.contactEmail}`} className="hover:text-slate-300">{BRAND.contactEmail}</a></p>
    </div>
  </div>;
}

export default function AuthScreen({configured=true,demo=false}:{configured?:boolean;demo?:boolean}){
  const router=useRouter();
  const [view,setView]=useState<View>('login');
  const [name,setName]=useState(''), [company,setCompany]=useState('');
  const [email,setEmail]=useState(''), [password,setPassword]=useState('');
  const [showPw,setShowPw]=useState(false), [busy,setBusy]=useState(false);
  const [error,setError]=useState(''), [notice,setNotice]=useState('');
  const [captchaToken,setCaptchaToken]=useState(''), [captchaAttempt,setCaptchaAttempt]=useState(0);

  useEffect(()=>{
    const params=new URLSearchParams(window.location.search);
    if(params.get('verified')==='1'){
      setView('login');
      setNotice('Your email is verified.');
    }
  },[]);

  function switchView(next:View){ setView(next); setError(''); setNotice(''); setCaptchaToken(''); setCaptchaAttempt(n=>n+1); }

  async function submit(e:React.FormEvent){
    e.preventDefault(); setError(''); setNotice('');
    if (TURNSTILE_SITE_KEY && !captchaToken) { setError('The connection check is not ready yet. Wait for it to finish, or use Try again below.'); return; }
    setBusy(true);
    try{
      if(view==='register'){
        await apiSend('/api/auth/register','POST',{name,email,password,company,captchaToken});
        router.push('/onboarding'); router.refresh();
        return;
      }
      const r=await apiSend('/api/auth/login','POST',{email,password,captchaToken});
      if(r.pendingOfflineInvitation){router.push('/accept-invite/offline');router.refresh();return;}
      if(r.temporaryPassword){router.push(`/accept-invite/password?next=${encodeURIComponent(`/${r.slug}/dashboard`)}`);router.refresh();return;}
      router.push(r.onboarded?`/${r.slug}/dashboard`:'/onboarding'); router.refresh();
    }catch(err:any){
      setCaptchaToken(''); setCaptchaAttempt(n=>n+1);
      setError(userMessage(err, view === 'login' ? 'We couldn’t sign you in. Please try again.' : 'We couldn’t create your account. Please try again.'));
    }finally{ setBusy(false); }
  }

  async function forgot(e:React.FormEvent){
    e.preventDefault(); setBusy(true); setError(''); setNotice('');
    try{ const r=await apiSend('/api/auth/forgot-password','POST',{email}); setNotice(r.message||'If an account exists for that address, a password reset link is on its way.'); }
    catch(err:any){ setError(userMessage(err,'We couldn’t send a new link. Please try again.')); }
    finally{ setBusy(false); }
  }

  const authTab = view==='login'||view==='register';
  return <div className="mobile-auth flex min-h-screen bg-white dark:bg-ink-950">
    <BrandPanel demo={demo}/>
    <div className="auth-content flex flex-1 items-center justify-center px-5 py-10">
      <div className="w-full max-w-[400px]">
        <header className="auth-mobile-brand mb-7 lg:hidden"><Logo variant="lockup" autoDark className="h-9 w-auto max-w-full"/><p className="mt-3 text-xs font-medium tracking-wide muted">{BRAND.motto}</p></header>
        {authTab&&<div className="auth-switch mb-7 flex rounded-md bg-slate-100 p-1 dark:bg-ink-900">
          {(['login','register'] as const).map(m=><button key={m} type="button" aria-pressed={view===m} disabled={busy} onClick={()=>switchView(m)} className={`flex-1 rounded py-2 text-[13px] font-medium transition ${view===m?'bg-white text-ink-900 dark:bg-ink-800 dark:text-white':'muted'}`}>{m==='login'?'Sign in':'Create account'}</button>)}
        </div>}
        {!configured&&<div className="mb-5 rounded-md border border-amber-300 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"><p className="font-semibold">Sign-in is temporarily unavailable</p><p className="mt-1">Please try again shortly. If you need access now, contact your workspace administrator.</p></div>}
        {notice&&<div role="status" className="mb-5 flex gap-2.5 rounded-md border border-emerald-200 bg-emerald-50 p-3.5 text-xs leading-relaxed text-emerald-800 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-200"><Lucide.CheckCircle2 size={16} className="mt-0.5 shrink-0"/><p>{notice}</p></div>}
        <h2 className="text-[22px] font-semibold tracking-tight text-ink-900 dark:text-white">
          {view==='login'&&'Welcome back'}
          {view==='register'&&'Start your workspace'}
          {view==='forgot'&&'Reset your password'}
        </h2>
        <p className="mt-1.5 text-[13px] muted">
          {view==='login'&&'Sign in to your workspace to continue.'}
          {view==='register'&&'Create an account, then tell us about your company.'}
          {view==='forgot'&&'Enter your email and we’ll send reset instructions if your account is eligible.'}
        </p>
        <p className="mt-2 hidden text-[10px] font-semibold uppercase tracking-[0.18em] text-brand-700 dark:text-brand-300 lg:block">{BRAND.motto}</p>

        {authTab&&<form onSubmit={submit} className="mt-6 space-y-4">
          {view==='register'&&<><Field label="Your full name" required><input aria-label="Your full name" autoComplete="name" className="input" value={name} onChange={e=>setName(e.target.value)} placeholder="Tendai Muchengeti" required/></Field>
          <Field label="Company name" required><input aria-label="Company name" autoComplete="organization" className="input" value={company} onChange={e=>setCompany(e.target.value)} placeholder="e.g. Ridgeway Constructors" required/></Field></>}
          <Field label="Work email" required><div className="relative"><Lucide.Mail size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input className="input pl-9" aria-label="Work email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@company.co.zw" required/></div></Field>
          <Field label="Password" required hint={view==='register'?'Use at least 8 characters. Choose a password you do not use elsewhere.':undefined}><div className="relative"><Lucide.Lock size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input className="input pl-9 pr-10" aria-label="Password" placeholder={view==='register'?'Create a password':'Enter your password'} type={showPw?'text':'password'} autoComplete={view==='register'?'new-password':'current-password'} value={password} onChange={e=>setPassword(e.target.value)} required minLength={view==='register'?8:1}/><button type="button" onClick={()=>setShowPw(!showPw)} aria-label={showPw?'Hide password':'Show password'} className="absolute inset-y-0 right-1 flex w-11 items-center justify-center text-slate-400 hover:text-ink-600"><Icon name={showPw?'EyeOff':'Eye'} size={16}/></button></div></Field>
          {TURNSTILE_SITE_KEY&&<TurnstileChallenge key={`${view}-${captchaAttempt}`} siteKey={TURNSTILE_SITE_KEY} onToken={setCaptchaToken} onError={()=>{}} />}
          {error&&<div role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300"><Lucide.AlertCircle size={15} className="mt-0.5 shrink-0"/>{error}</div>}
          <Button type="submit" variant="primary" className="w-full" loading={busy}>{view==='login'?'Sign in':'Create account & continue'}<Lucide.ArrowRight size={15}/></Button>
        </form>}

        {view==='forgot'&&<div className="mt-6 space-y-4">
          <form onSubmit={forgot} className="space-y-3">
            <Field label="Work email" required><div className="relative"><Lucide.Mail size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input className="input pl-9" aria-label="Work email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@company.co.zw" required/></div></Field>
            <Button type="submit" variant="primary" className="w-full" loading={busy}>Request password reset</Button>
          </form>
          {error&&<div role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300"><Lucide.AlertCircle size={15} className="mt-0.5 shrink-0"/>{error}</div>}
        </div>}

        {view==='login'&&<div className="mt-4 flex items-center justify-between text-xs"><button type="button" onClick={()=>switchView('forgot')} className="font-medium text-brand-700 hover:underline dark:text-brand-300">Forgot password?</button></div>}
        {!authTab&&<button type="button" onClick={()=>switchView('login')} className="mt-5 flex items-center gap-1.5 text-xs font-medium text-brand-700 hover:underline dark:text-brand-300"><Lucide.ArrowLeft size={14}/>Back to sign in</button>}

        <footer className="auth-legal mt-7 border-t divider pt-4">
          {view==='register'&&<p className="mb-2 text-xs leading-relaxed muted">Read the legal information before creating your workspace. </p>}
          <nav aria-label="Legal information" className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-medium">
            <a href="/legal/terms" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-brand-800 underline underline-offset-4 dark:text-brand-300">Terms of use <span className="sr-only">(opens in a new tab)</span></a>
            <a href="/legal/privacy" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-brand-800 underline underline-offset-4 dark:text-brand-300">Privacy notice <span className="sr-only">(opens in a new tab)</span></a>
            <a href={`mailto:${BRAND.contactEmail}`} className="inline-flex min-h-11 items-center muted">Contact us</a>
          </nav>
          <p className="mt-1 text-[11px] leading-relaxed muted">Legal links open in a new tab so your entered details stay here.</p>
        </footer>

        {demo&&view==='login'&&<div className="mt-8">
          <div className="mb-3 flex items-center gap-3"><span className="h-px flex-1 bg-slate-200 dark:bg-ink-800"/><span className="text-[10px] font-semibold uppercase tracking-wider muted">Demo accounts · one-click access</span><span className="h-px flex-1 bg-slate-200 dark:bg-ink-800"/></div>
          <div className="flex flex-wrap gap-2">{DEMO.map(d=><button key={d.email} onClick={()=>{setEmail(d.email);setPassword(PASSWORD);setError('');setNotice('');switchView('login');}} className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${email===d.email?'border-brand-500 bg-brand-50 text-brand-800 dark:bg-brand-500/10 dark:text-brand-300':'border-slate-200 text-ink-600 hover:border-brand-300 hover:bg-brand-50/60 dark:border-ink-700 dark:text-slate-300'}`}>{d.label}</button>)}</div>
          <p className="mt-3 text-xs muted">Password: <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono dark:bg-ink-800">{PASSWORD}</code> · Full demo data is preloaded.</p>
        </div>}
      </div>
    </div>
  </div>;
}
