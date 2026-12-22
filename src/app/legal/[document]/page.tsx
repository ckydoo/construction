import Link from 'next/link';
import {notFound} from 'next/navigation';
import Logo from '@/components/Logo';
import {BRAND} from '@/lib/brand';
export const metadata={title:'MYLA legal information',robots:{index:false,follow:false}};
const documents:Record<string,{title:string;sections:[string,string][]}>={
 terms:{title:'Terms of use',sections:[
  ['Using your workspace','Use MYLA only for work you are authorised to manage. Keep account credentials private, grant colleagues appropriate access and do not attempt to access another workspace or disrupt the service.'],
  ['Your records and decisions','You are responsible for reviewing information entered or generated in your workspace. Quotations, reports and AI suggestions require human review. Software output is not engineering, safety, legal or accounting certification.'],
  ['Subscription and service terms','Review the subscription information shown in your workspace before making a purchase. Contact MYLA using the details below for questions about billing, cancellation or service terms.'],
 ]},
 privacy:{title:'Privacy notice',sections:[
  ['Information used by the application','MYLA accepts account and company details, workspace records and uploaded files. Access depends on workspace membership and permissions. Avoid entering information your organisation is not authorised to process.'],
  ['Authentication and connection checks','Authentication uses Supabase. Sign-in includes a Cloudflare Turnstile security check where configured. The application uses session cookies and browser preferences for features such as theme and display currency.'],
  ['Hosting and optional AI','The current implementation uses Vercel and Supabase. Optional AI requests are routed through OpenRouter. Review the information you include in a request before sending it.'],
  ['Privacy questions','Use the contact below for questions about your information. If your employer or client manages your workspace, contact its administrator about access to workplace records.'],
 ]},
 refunds:{title:'Refunds and cancellation',sections:[
  ['Cancelling','You can cancel your subscription at any time from Billing in your workspace. You keep access until the end of the period you have paid for, and you are not charged again. Your workspace records are not deleted when you cancel.'],
  ['Refunds','We refund duplicate or mistaken charges in full. We do not refund part of a period you have already paid for, whether that is a month, a quarter or a year.'],
  ['Asking for a refund','Email us at the address below with your company name, the payment date and the amount. Refunds go back to the payment method you used.'],
 ]},
};
export default async function LegalPage({params}:{params:Promise<{document:string}>}){
 const {document}=await params;const entry=Object.hasOwn(documents,document)?documents[document]:null;if(!entry)notFound();
 return <main className="mobile-auth min-h-screen bg-slate-50 px-5 py-8 dark:bg-ink-950"><article className="mx-auto max-w-2xl">
  <Logo variant="lockup" autoDark className="h-9 w-auto max-w-full"/>
  <p className="mt-8 text-xs font-semibold uppercase tracking-wide text-brand-800 dark:text-brand-300">MYLA · Legal information</p>
  <h1 className="mt-2 text-3xl font-semibold">{entry.title}</h1>
  <div className="mt-6 space-y-6">{entry.sections.map(([heading,text])=><section key={heading}><h2 className="text-lg font-semibold">{heading}</h2><p className="mt-2 text-sm leading-7 muted">{text}</p></section>)}</div>
  <footer className="mt-8 space-y-4 border-t divider pt-5 text-sm"><a className="block break-all text-brand-800 underline dark:text-brand-300" href={`mailto:${BRAND.contactEmail}`}>{BRAND.contactEmail}</a><Link className="inline-flex min-h-11 items-center font-semibold" href="/login">Back to sign in</Link></footer>
 </article></main>;
}
