'use client';
import { useEffect, useRef, useState } from 'react';
import { money } from '@/lib/format';
import { useDisplayCurrency, useDisplayMoney } from './DisplayCurrencyProvider';

// Restrained brand-derived palette: orange emphasis, navy and slate neutrals.
const COLORS=['#F58712','#03203F','#51697B','#7E96AE','#AFC0D2','#D3DDE8'];

/** Charts normally report in the workspace base currency. Dashboard charts may
 *  opt into the browser-only personal display currency; report charts do not. */
function useChartMoney(currency?:string, personal=false){
  const display=useDisplayCurrency();
  const formatMoney=useDisplayMoney();
  const code=currency||display.baseCurrency||'USD';
  return (value:unknown)=>personal?formatMoney(value,code,true):money(value,code,true);
}

export function BarChart({data,height=180,compact=false,currency,personal=false}:{data:{label:string;value:number}[];height?:number;compact?:boolean;currency?:string;personal?:boolean}){
  const fmt=useChartMoney(currency,personal);
  const max=Math.max(...data.map(d=>d.value),1);
  const box=useRef<HTMLDivElement>(null);const [W,setW]=useState(560);
  // Draw at the real width, so words keep their shape on a phone and a wide screen.
  useEffect(()=>{const el=box.current;if(!el)return;const o=new ResizeObserver(([e])=>setW(Math.max(220,Math.round(e.contentRect.width))));o.observe(el);return()=>o.disconnect();},[]);
  const H=height,padL=compact?8:76,padB=28,padT=20;
  const bw=(W-padL-16)/Math.max(data.length,1);
  return <div ref={box} className="w-full"><svg viewBox={`0 0 ${W} ${H}`} className="block w-full" style={{height}}>
    {[0,.25,.5,.75,1].map(t=><g key={t}><line x1={padL} x2={W-8} y1={padT+(H-padT-padB)*(1-t)} y2={padT+(H-padT-padB)*(1-t)} stroke="currentColor" strokeOpacity=".08" strokeDasharray="3 4"/>
      {!compact&&<text x={padL-8} y={padT+(H-padT-padB)*(1-t)+4} textAnchor="end" fontSize={12} fill="currentColor" opacity=".8">{fmt(max*t)}</text>}</g>)}
    {data.map((d,i)=>{ const h=(d.value/max)*(H-padT-padB); const x=padL+i*bw+bw*0.18; const w=bw*0.64; const hZero=d.value<=0?0:Math.max(h,2); const y=H-padB-hZero;
      return <g key={i}><rect x={x} y={y} width={w} height={hZero} rx="2" fill={i===data.length-1?'#D9740B':'#F58712'} opacity={i===data.length-1?1:.78}/>
        <text x={x+w/2} y={H-8} textAnchor="middle" fontSize="12" fill="currentColor" opacity=".9">{d.label}</text>
        {!compact&&h>24&&bw>=64&&<text x={x+w/2} y={y-4} textAnchor="middle" fontSize={12} fill="currentColor" opacity=".9">{fmt(d.value)}</text>}</g>;})}
  </svg></div>;
}
export function DonutChart({data,size=170,currency,personal=false}:{data:{label:string;value:number}[];size?:number;currency?:string;personal?:boolean}){
  const fmt=useChartMoney(currency,personal);
  const total=data.reduce((t,d)=>t+d.value,0)||1;
  let acc=0; const r=62,c=2*Math.PI*r;
  return <div className="flex items-center gap-4">
    <svg viewBox="0 0 160 160" style={{width:size,height:size}} className="shrink-0 -rotate-90">
      <circle cx="80" cy="80" r={r} fill="none" stroke="currentColor" strokeOpacity=".08" strokeWidth="18"/>
      {data.map((d,i)=>{const len=(d.value/total)*c;const el=<circle key={i} cx="80" cy="80" r={r} fill="none" stroke={COLORS[i%COLORS.length]} strokeWidth="18" strokeDasharray={`${len} ${c-len}`} strokeDashoffset={-acc} strokeLinecap="butt"/>;acc+=len;return el;})}
      <text x="80" y="76" textAnchor="middle" fontSize={personal?13:17} fontWeight="600" fill="currentColor" transform="rotate(90 80 80)" opacity=".9">{fmt(total)}</text>
      <text x="80" y="95" textAnchor="middle" fontSize="13" fill="currentColor" transform="rotate(90 80 80)" opacity=".8">total cost</text>
    </svg>
    <div className="min-w-0 flex-1 space-y-2">{data.map((d,i)=><div key={d.label} className="flex items-center gap-2 text-xs"><span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{background:COLORS[i%COLORS.length]}}/><span className="min-w-0 flex-1 truncate muted">{d.label}</span><span className="font-medium tabular-nums">{fmt(d.value)}</span></div>)}</div>
  </div>;
}
export function Sparkline({values,color='#F58712'}:{values:number[];color?:string}){
  const max=Math.max(...values,1),min=Math.min(...values,0);const W=100,H=30;
  const pts=values.map((v,i)=>`${(i/(values.length-1))*W},${H-((v-min)/(max-min||1))*(H-4)-2}`).join(' ');
  return <svg viewBox={`0 0 ${W} ${H}`} className="h-8 w-20" preserveAspectRatio="none"><polyline points={pts} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/></svg>;
}
export function MiniBars({values,color='#F58712'}:{values:number[];color?:string}){
  const max=Math.max(...values,1);
  return <div className="flex h-8 items-end gap-0.5">{values.map((v,i)=><div key={i} className="w-1.5 rounded-t-sm" style={{height:`${Math.max(8,(v/max)*100)}%`,background:color,opacity:.35+i/(values.length*2)}}/>)}</div>;
}
