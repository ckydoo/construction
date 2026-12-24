'use client';
/** The notice stays in view; the detail behind it is one tap away. */
export default function AIHelp({ask=false,left=false}:{ask?:boolean;left?:boolean}){
  return <details className={ask?`${left?'text-left':'text-center'} text-xs muted open:max-h-[45vh] open:overflow-y-auto`:'text-sm muted'}>
    <summary className="cursor-pointer list-none leading-relaxed [&::-webkit-details-marker]:hidden">By using Myla, you agree that your {ask?'question, the files you add, and the records needed to answer it go to an external AI service.':'description goes to an external AI service. Do not include confidential details.'} <span className="font-semibold text-brand-800 underline-offset-2 hover:underline dark:text-brand-300">About AI and privacy</span></summary>
    <ul className="mt-3 list-disc text-left space-y-1.5 pl-5">
      {ask?<>
        <li>Myla looks up only records that you have permission to view, and sends the AI service only what your question needs. The AI providers used do not keep this data or train on it.</li>
        <li>A file you add is sent to the AI service to be read, and kept in your Documents. New files stay hidden from clients and subcontractors.</li>
        <li>Every requested change is presented for review. No record is changed until you approve it.</li>
        <li>National ID numbers, emergency contacts and bank account numbers held in your records are never sent, but a file is sent whole, with everything written in it. Avoid typing confidential details into the chat.</li>
        <li>Your chats are saved so you can return to them. Only you can open them in Myla, and you can delete them at any time. When you ask a follow-up, up to six earlier questions and answers from the same chat are sent with it.</li>
      </>:<>
        <li>The AI service receives your description only. It does not receive your client, job or pricing records.</li>
        <li>The draft is a starting point. You complete the pricing and save it in the quotation editor. Nothing is sent to a client.</li>
      </>}
      <li>AI can make mistakes, so verify its output. A daily request limit is shared across your company.</li>
    </ul>
  </details>;
}
