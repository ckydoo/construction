import type {MylaAnswer} from './ask-myla';
export type AskResult=MylaAnswer&{saved?:{chatId:string;turnId:string;title:string}|false};
/** Asks Myla and reports each check as the server starts it. */
export async function askMyla<T=AskResult>(url:string,body:unknown,ms:number,stop:AbortSignal,onStep:(text:string)=>void):Promise<T>{
  const form=typeof FormData!=='undefined'&&body instanceof FormData;
  const response=await fetch(url,{method:'POST',headers:{...(form?{}:{'Content-Type':'application/json'}),Accept:'application/x-ndjson'},body:form?body as FormData:JSON.stringify(body),signal:AbortSignal.any([stop,AbortSignal.timeout(ms)])});
  const fail=(e:any)=>Object.assign(new Error(e?.error||'Myla is unavailable. Try again shortly.'),{code:e?.code});
  if(!response.ok||!response.body||!response.headers.get('content-type')?.includes('ndjson'))throw fail(await response.json().catch(()=>null));
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest='';
  for(;;){
    const {value,done}=await reader.read();rest+=value||'';
    const lines=rest.split('\n');rest=done?'':lines.pop()!;
    for(const line of lines){
      if(!line)continue;
      const event=JSON.parse(line);
      if(event.step)onStep(event.step);
      else if(event.error)throw fail(event.error);
      else if(event.answer)return event.answer;
    }
    if(done)throw new Error('The connection was lost before the answer arrived. No records were changed. Please try again.');
  }
}
