/* A written answer from Myla. It understands paragraphs, lists, tables and bold
 * text only. Anything else, including a link or HTML in the text, stays as plain
 * text. The only links are to records that Myla itself looked up. */
import Link from '@/components/AppLink';
import type {ReactNode} from 'react';
type Links={text:string;href:string}[];
type Block={kind:'p';lines:string[]}|{kind:'list';ordered:boolean;items:string[]}|{kind:'table';head:string[];rows:string[][]};
const BULLET=/^\s*[-*•]\s+/,NUMBER=/^\s*\d{1,2}[.)]\s+/,RULE=/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const cells=(line:string)=>line.trim().replace(/^\||\|$/g,'').split('|').map(c=>c.trim());

export function textBlocks(text:string):Block[]{
  const out:Block[]=[],lines=text.replace(/\r/g,'').split('\n');
  for(let i=0;i<lines.length;i++){
    const line=lines[i];if(!line.trim())continue;
    if(line.includes('|')&&RULE.test(lines[i+1]||'')&&(lines[i+1]||'').includes('-')){
      const head=cells(line),rows:string[][]=[];i++;
      while(lines[i+1]?.includes('|'))rows.push(cells(lines[++i]));
      out.push({kind:'table',head,rows});continue;
    }
    const mark=BULLET.test(line)?BULLET:NUMBER.test(line)?NUMBER:null;
    if(mark){
      const items=[line.replace(mark,'')];
      for(;;){
        if(mark.test(lines[i+1]||''))items.push(lines[++i].replace(mark,''));
        else if(!(lines[i+1]||'').trim()&&mark.test(lines[i+2]||''))i++;
        else if(/^\s{2,}\S/.test(lines[i+1]||''))items[items.length-1]+=` ${lines[++i].trim().replace(BULLET,'')}`;
        else break;
      }
      out.push({kind:'list',ordered:mark===NUMBER,items});continue;
    }
    const clean=line.replace(/^#{1,6}\s+(.*)$/,'**$1**'),last=out.at(-1);
    if(last?.kind==='p'&&(lines[i-1]||'').trim())last.lines.push(clean);else out.push({kind:'p',lines:[clean]});
  }
  return out;
}
/** For the clipboard. */
export const plainText=(text:string)=>text.replace(/\*\*(.+?)\*\*/g,'$1');

function inline(text:string,links:Links):ReactNode[]{
  const known=[...links].filter(l=>/^\/(?!\/)/.test(l.href)).sort((a,b)=>b.text.length-a.text.length);
  const find=known.length?new RegExp(`(?<![\\p{L}\\p{N}-])(${known.map(l=>l.text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')})(?![\\p{L}\\p{N}]|-[\\p{L}\\p{N}])`,'u'):null;
  const linked=(part:string,key:string):ReactNode[]=>find?part.split(find).map((x,i)=>i%2?<Link key={`${key}.${i}`} href={known.find(l=>l.text===x)!.href} className="font-medium text-brand-800 underline decoration-brand-500/40 underline-offset-2 hover:decoration-current dark:text-brand-300">{x}</Link>:x):[part];
  return text.split(/\*\*(.+?)\*\*/).flatMap<ReactNode>((part,i)=>i%2?[<strong key={i} className="font-semibold text-ink-900 dark:text-white"><>{linked(part,String(i))}</></strong>]:linked(part,String(i)));
}
const amount=(v:string)=>/^[-+(]?(?:[A-Z]{3} ?|[A-Z]{0,3}\$ ?)?-?\d[\d.,]*\)?\s?%?$/.test(v.replace(/\*\*/g,''));

export default function MylaText({text,links=[]}:{text:string;links?:Links}){
  return <div className="space-y-3 break-words text-[15px] leading-relaxed text-ink-800 dark:text-ink-100">{textBlocks(text).map((b,i)=>{
    if(b.kind==='p')return <p key={i}>{b.lines.map((l,j)=><span key={j}>{j>0&&<br/>}{inline(l,links)}</span>)}</p>;
    if(b.kind==='list'){const Tag=b.ordered?'ol':'ul';return <Tag key={i} className={`space-y-1.5 pl-5 ${b.ordered?'list-decimal':'list-disc'} marker:text-slate-400`}>{b.items.map((x,j)=><li key={j} className="pl-1">{inline(x,links)}</li>)}</Tag>;}
    const right=b.head.map((_,c)=>b.rows.length>0&&b.rows.every(r=>!r[c]||r[c]==='—'||r[c]==='-'||amount(r[c])));
    return <div key={i} className="-mx-3 overflow-x-auto" tabIndex={0} role="region" aria-label="Table"><table className="w-full border-separate border-spacing-0 text-sm"><thead><tr>{b.head.map((h,c)=><th key={c} scope="col" className={`bg-slate-100 px-3 py-2 font-semibold first:rounded-l-lg last:rounded-r-lg dark:bg-ink-800 ${right[c]?'text-right':'text-left'}`}>{inline(h,[])}</th>)}</tr></thead>
      <tbody>{b.rows.map((r,j)=><tr key={j}>{b.head.map((_,c)=><td key={c} className={`px-3 py-2 align-top ${right[c]?'whitespace-nowrap text-right tabular-nums':'min-w-[8rem]'}`}>{inline(r[c]||'',links)}</td>)}</tr>)}</tbody></table></div>;
  })}</div>;
}
