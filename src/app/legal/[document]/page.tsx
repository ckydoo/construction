import Link from 'next/link';
import {notFound} from 'next/navigation';
import Logo from '@/components/Logo';
import {BRAND} from '@/lib/brand';
import {LEGAL_DOCUMENTS,LEGAL_UPDATED} from '@/lib/legal';
type Props={params:Promise<{document:string}>};
const find=(document:string)=>Object.hasOwn(LEGAL_DOCUMENTS,document)?LEGAL_DOCUMENTS[document]:null;
export async function generateMetadata({params}:Props){
 return {title:`${find((await params).document)?.title||'Legal information'} · MYLA`,robots:{index:false,follow:false}};
}
export default async function LegalPage({params}:Props){
 const {document}=await params;const entry=find(document);if(!entry)notFound();
 return <main className="mobile-auth min-h-screen bg-slate-50 px-5 py-8 dark:bg-ink-950"><article className="mx-auto max-w-2xl">
  <Logo variant="lockup" autoDark className="h-9 w-auto max-w-full"/>
  <p className="mt-8 text-xs font-semibold uppercase tracking-wide text-brand-800 dark:text-brand-300">MYLA · Legal information</p>
  <h1 className="mt-2 text-3xl font-semibold">{entry.title}</h1>
  <p className="mt-2 text-sm muted">In force from {LEGAL_UPDATED}</p>
  <p className="mt-5 text-sm leading-7">{entry.intro}</p>
  <div className="mt-6 space-y-6">{entry.sections.map(([heading,paragraphs])=><section key={heading}><h2 className="text-lg font-semibold">{heading}</h2>{paragraphs.map(text=><p key={text} className="mt-2 break-words text-sm leading-7 muted">{text}</p>)}</section>)}</div>
  <footer className="mt-8 space-y-4 border-t divider pt-5 text-sm">
   <nav aria-label="Legal pages" className="flex flex-wrap gap-x-5">{Object.entries(LEGAL_DOCUMENTS).filter(([id])=>id!==document).map(([id,d])=><Link key={id} className="inline-flex min-h-11 items-center text-brand-800 underline dark:text-brand-300" href={`/legal/${id}`}>{d.title}</Link>)}</nav>
   <a className="block break-all text-brand-800 underline dark:text-brand-300" href={`mailto:${BRAND.contactEmail}`}>{BRAND.contactEmail}</a>
   <Link className="inline-flex min-h-11 items-center font-semibold" href="/login">Back to sign in</Link></footer>
 </article></main>;
}
