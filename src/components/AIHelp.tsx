'use client';
/** The notice stays in view; the detail behind it is one tap away. */
export default function AIHelp({ask=false}:{ask?:boolean}){
  return <details className={ask?'text-center text-xs muted open:max-h-[45vh] open:overflow-y-auto':'text-sm muted'}>
    <summary className="cursor-pointer list-none leading-relaxed [&::-webkit-details-marker]:hidden">By using Myla, you agree that your {ask?'question goes to an external AI service. Your records do not.':'description goes to an external AI service. Do not include confidential details.'} <span className="font-semibold text-brand-800 underline-offset-2 hover:underline dark:text-brand-300">About AI and privacy</span></summary>
    <ul className="mt-3 list-disc text-left space-y-1.5 pl-5">
      {ask?<>
        <li>The AI service interprets your question only. Myla then searches your records and shows only those you have permission to view.</li>
        <li>Every requested change is presented for review. No record is changed until you approve it.</li>
        <li>Financial totals and forecasts are not supported. </li>
        <li>Your chats are saved so you can return to them. Only you can open them in Myla, and you can delete them at any time. When you ask a follow-up, up to three earlier questions from the same chat are sent with it.</li>
      </>:<>
        <li>The AI service receives your description only. It does not receive your client, job or pricing records.</li>
        <li>The draft is a starting point. You complete the pricing and save it in the quotation editor. Nothing is sent to a client.</li>
      </>}
      <li>AI can make mistakes, so verify its output. A daily request limit is shared across your company.</li>
    </ul>
  </details>;
}
