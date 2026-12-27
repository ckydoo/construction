import Link from '@/components/AppLink';
import Logo from './Logo';
import {Icon} from './ui';
import {BRAND} from '@/lib/brand';

/** Shared, presentation-only mobile primitives. Callers supply authorised links/actions. */
export function BrandWelcome(){
 return <section className="mobile-brand-panel" aria-label="Welcome to MYLA">
  <Logo variant="lockup" light className="h-10 w-auto max-w-full object-contain object-left"/>
  <div className="mobile-brand-rule"/>
  <p className="mobile-eyebrow">{BRAND.motto}</p>
  <h2 className="mt-2 text-2xl font-semibold leading-tight tracking-tight">Your work.<br/>Clearer. Better connected.</h2>
  <p className="mt-3 max-w-xs text-sm leading-relaxed text-slate-300">Jobs, people and money in one place.<br/>Built for the way your team works.</p>
 </section>;
}

type TileProps={label:string;description?:string;icon:string;compact?:boolean}&({href:string;onClick?:()=>void}|{href?:never;onClick:()=>void});
export function MobileActionTile({label,description,icon,compact=false,href,onClick}:TileProps){
 const content=<><span className="mobile-action-icon"><Icon name={icon} size={22}/></span><span className="min-w-0 flex-1"><span className="block font-semibold leading-snug">{label}</span>{description&&<span className="mt-1 block text-sm font-normal leading-relaxed muted">{description}</span>}</span>{!compact&&<Icon name="ChevronRight" size={18} className="shrink-0 muted"/>}</>;
 const className=`mobile-action-tile ${compact?'mobile-action-tile-compact':''}`;
 return href?<Link className={className} href={href} onClick={onClick}>{content}</Link>:<button type="button" className={className} onClick={onClick}>{content}</button>;
}
