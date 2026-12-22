'use client';
/** The notice stays in view; the detail behind it is one tap away. */
export default function AIHelp({ask=false}:{ask?:boolean}){
  return <details className="text-sm muted">
    <summary className="cursor-pointer list-none leading-relaxed [&::-webkit-details-marker]:hidden">By using Myla, you agree that your {ask?'question goes to an external AI service. Your records do not.':'description goes to an external AI service. Do not include confidential details.'} <span className="font-semibold text-brand-800 underline-offset-2 hover:underline dark:text-brand-300">About AI and privacy</span></summary>
    <ul className="mt-3 list-disc space-y-1.5 pl-5">
      {ask?<>
        <li>The AI service interprets your question only. Myla then searches your records and shows only those you have permission to view.</li>
        <li>Every requested change is presented for review. No record is changed until you approve it.</li>
        <li>Financial totals and forecasts are not supported. Each question is independent, so include the client, job or reference number.</li>
      </>:<>
        <li>The AI service receives your description only. It does not receive your client, job or pricing records.</li>
        <li>The draft is a starting point. You complete the pricing and save it in the quotation editor. Nothing is sent to a client.</li>
      </>}
      <li>AI can make mistakes, so verify its output. A daily request limit is shared across your company.</li>
    </ul>
  </details>;
}
