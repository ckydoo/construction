/* The published terms, privacy notice and refund rules. Every statement here
 * must stay true of the product: change this file when billing, hosting, the AI
 * service or data handling changes, and move LEGAL_UPDATED when the meaning changes. */
import { GRACE_DAYS, PLANS, TRIAL_DAYS } from './billing-plans';
import { BRAND } from './brand';

export const LEGAL_UPDATED = '28 December 2026';
export type LegalDocument = { title: string; intro: string; sections: [heading: string, paragraphs: string[]][] };

const contact = `Email ${BRAND.contactEmail} or call ${BRAND.contactPhone}.`;
const prices = PLANS.map(p => `${p.name} is USD ${p.priceUsd}`).join(', ');

export const LEGAL_DOCUMENTS: Record<string, LegalDocument> = {
  terms: {
    title: 'Terms of use',
    intro: 'These terms are the agreement between you and MYLA for using MYLA Construction ERP at myla.co.zw and app.myla.co.zw. By creating an account, accepting an invitation or using MYLA, you accept them.',
    sections: [
      ['Who we are', [
        `“MYLA”, “we” and “us” mean the business that runs MYLA Construction ERP from Zimbabwe. ${contact}`,
        '“You” means the company that owns a workspace and each person who uses it. If you create a workspace for a company, you confirm that you are at least 18 and allowed to agree to these terms for that company.',
      ]],
      ['What MYLA does', [
        'MYLA is online software for running a construction business. It covers jobs, quotations, invoices, payments, buying, staff time and wages, and documents. The sections you can use depend on your plan, your role and your workspace settings.',
      ]],
      ['Your account', [
        'Give correct details, keep your password private and tell us quickly if you think someone else has used your account. Owners and Admins decide who joins a workspace and what each person can do, and are responsible for removing people who leave.',
      ]],
      ['Fair use', [
        'Use MYLA only for lawful work that you are authorised to manage. Do not try to open another company’s workspace, get around security or plan limits, upload harmful software, overload the service, copy the software, or resell it without our written agreement.',
      ]],
      ['Your records belong to you', [
        'You own the records and files you put into MYLA. You allow us to store, copy and process them only to run, protect and support the service. We do not sell them.',
        'You are responsible for having the right to enter other people’s information, such as staff, client and supplier details.',
        'Owners and Admins can download a company export from Company controls. The company must be deactivated during the download and can be reactivated afterwards. Keep your own copies of records you must hold by law.',
      ]],
      ['Check the figures', [
        'You are responsible for checking quotations, invoices, wages, reports and other results before you rely on them. MYLA does not give engineering, safety, legal, tax or accounting advice or certification.',
        'Invoices made in MYLA are not ZIMRA fiscal invoices. If the law requires you to issue fiscal invoices, you must do so through an approved fiscal device or system.',
      ]],
      ['Myla Assistant', [
        'Myla Assistant uses artificial intelligence and can make mistakes. Check everything it writes. It changes a business record only after a person reviews and approves the change.',
      ]],
      ['Free trial, prices and payment', [
        `The free trial lasts ${TRIAL_DAYS} days and needs no card. After it, you need a paid plan. ${prices} a month for each company. Prices for longer periods are shown in Billing before you pay.`,
        'Prices are in US dollars. Tax may be added to card payments at checkout, depending on your country. You see the full amount before you pay.',
        'Card subscriptions renew automatically, and your card is charged for each new period until you cancel. Paynow payments do not renew automatically. We issue an invoice and you choose to pay it.',
        'Upgrades are charged for the rest of the current period. Downgrades start at the end of the period. If we change a price, we will tell you at least 30 days before it applies to you, and it will apply only from your next period.',
      ]],
      ['Late payment', [
        `If a payment is late, your workspace becomes read-only for ${GRACE_DAYS} days and is then locked until you pay. Your records are not deleted because of late payment.`,
      ]],
      ['Cancelling and refunds', [
        'You can cancel at any time in Billing. The Refunds and cancellation page explains what happens next and is part of these terms.',
      ]],
      ['Availability and changes to the service', [
        'We work to keep MYLA available and secure, but we do not promise that it will never be interrupted or free of errors. We may improve or change features. If we plan to close the service, we will give you reasonable notice and time to download your records.',
      ]],
      ['Suspending or ending access', [
        'We may suspend or end access if you seriously break these terms, put other customers at risk, or if the law requires it. We will tell you why and give you a chance to put it right, unless the risk or the law means we must act at once.',
      ]],
      ['Our responsibility to you', [
        'As far as the law allows, we are not responsible for lost profit, lost business or other indirect loss, or for loss caused by incorrect information entered into MYLA, by unchecked results, or by events outside our reasonable control.',
        'As far as the law allows, our total responsibility to a company for all claims in any 12 months is limited to the amount that company paid us in those 12 months.',
        'Nothing in these terms removes a right or responsibility that the law does not allow us to remove, including your rights under the Consumer Protection Act [Chapter 14:14] and our responsibility for fraud.',
      ]],
      ['Changes to these terms', [
        'We may update these terms. The date at the top shows the latest version. If a change matters to you, we will tell workspace Owners by email or in MYLA at least 14 days before it applies, unless the law requires it sooner. If you do not agree, you can cancel before it applies.',
      ]],
      ['Law and disputes', [
        'The laws of Zimbabwe apply to these terms, and the courts of Zimbabwe may decide disputes. Please contact us first so that we can try to solve the problem. This does not remove any protection that the law of your own country gives you as a consumer.',
      ]],
    ],
  },
  privacy: {
    title: 'Privacy notice',
    intro: 'This notice explains what personal information MYLA Construction ERP uses, why, who handles it and what you can ask us to do. It follows Zimbabwe’s Cyber and Data Protection Act [Chapter 12:07].',
    sections: [
      ['Who is responsible', [
        `MYLA is responsible for account, billing, support and website information. ${contact}`,
        'Each company decides what it records in its workspace about its staff, clients, suppliers and subcontractors. That company is responsible for those records, and we handle them on its instructions.',
      ]],
      ['Information we use', [
        'Account information: your name, email address, sign-in details, role and company details.',
        'Workspace information: the records and files that people in the workspace add. These can include contact details, staff records, time sheets, wages and bank details.',
        'Billing information: your plan, invoices, payment references and payment status. Card and mobile money details are entered with the payment company, and MYLA does not receive full card numbers.',
        'Technical information: IP address, browser details, security checks, error reports and a history of changes made in a workspace.',
        'Support information: the messages you send us.',
      ]],
      ['Why we use it', [
        'We use this information to provide the service you signed up for, take payment, send service emails, answer you, keep MYLA secure, fix problems and meet legal duties. We rely on our agreement with you, our legal duties, our legitimate interest in running a safe service, and your consent where the law requires it.',
        'We do not sell personal information or use workspace records for advertising. You can object to marketing messages at any time.',
      ]],
      ['Companies that help us run MYLA', [
        'Supabase provides the database, sign-in and file storage. Vercel hosts the site and gives us visitor statistics for the public home page. Google Tag Manager runs on our public home and product pages, where it can load Google’s tools for counting visits and measuring our adverts. Google may receive your IP address, browser details and the pages you view there. It does not run on the sign-in page or inside a workspace. Cloudflare provides the security check at sign-in. Brevo delivers email.',
        'Paynow handles payments in Zimbabwe, and Dodo Payments handles card payments. They use payment information under their own privacy notices.',
        'We may also share information when the law requires it, or with a new owner if the business is sold, under the same protection.',
      ]],
      ['Myla Assistant', [
        'When someone uses Myla Assistant, their question, the files they add and the records needed to answer are sent through OpenRouter to an AI company. We send requests only to services set not to keep the information or train on it. National ID numbers, emergency contacts and bank account numbers in staff records are not looked up for the assistant, but it does receive whatever you type or upload.',
      ]],
      ['Where information is kept', [
        'The main database, files and application run in Ireland. Some of the companies above may also handle information in other countries, including the United States. This means information leaves Zimbabwe. We choose providers that protect it by contract and security measures.',
      ]],
      ['How long we keep it', [
        'We keep workspace records while the workspace exists, including after a subscription ends, so that you can return to them. Deleting a record in a workspace hides it, and it can remain stored until the company is deleted.',
        'An Owner or Admin can ask for permanent deletion in Company controls. If the company has paid us before, contact us and we will complete it with you. We keep payment and other records for as long as the law requires.',
      ]],
      ['Security', [
        'Information is encrypted while it travels between your device and MYLA. Access is limited by company and role, and changes to records are logged. No online service is completely secure, so use a strong password and remove people who no longer need access.',
        'If a breach affects personal information, we will tell the data protection authority, the companies involved and the people affected when the law requires it and within its time limits.',
      ]],
      ['Your rights', [
        'You can ask to see your personal information, correct it, delete it, or object to how it is used, and you can withdraw consent. We may need to confirm who you are, and the law may require us to keep some information.',
        `If your employer or another company keeps your information in MYLA, ask that company first. For everything else, contact us. ${contact}`,
        'You can also complain to the data protection authority. In Zimbabwe this is POTRAZ, the Postal and Telecommunications Regulatory Authority of Zimbabwe.',
      ]],
      ['Cookies and browser storage', [
        'MYLA uses cookies to keep you signed in and to remember how your screen is set up. Your browser also stores choices such as theme and display currency. We do not use advertising cookies on the sign-in page or inside a workspace.',
        'On our public home and product pages, Google’s tools can set cookies that count visits and show which adverts bring people to MYLA. You can block or delete these cookies in your browser, and the pages will still work.',
      ]],
      ['Children', [
        'MYLA is for businesses. People under 18 should not create a workspace.',
      ]],
      ['Changes to this notice', [
        'The date at the top shows the latest version. We will tell workspace Owners by email or in MYLA about important changes before they apply.',
      ]],
    ],
  },
  refunds: {
    title: 'Refunds and cancellation',
    intro: 'These rules apply to MYLA Construction ERP subscriptions and are part of the Terms of use.',
    sections: [
      ['Cancelling', [
        'You can cancel your subscription at any time from Billing in your workspace. You keep access until the end of the period you have paid for, and you are not charged again. Your workspace records are not deleted when you cancel.',
      ]],
      ['Refunds', [
        'We refund duplicate or mistaken charges in full. We do not refund part of a period you have already paid for, whether that is a month, a quarter or a year, unless the law gives you that right.',
      ]],
      ['Your legal right to cancel', [
        'Where Zimbabwe’s Consumer Protection Act [Chapter 14:14] applies to your purchase, you may cancel within seven days of making the agreement, without giving a reason, and get back what you paid within 14 days of cancelling. Email us within the seven days to use this right.',
      ]],
      ['Asking for a refund', [
        `Email ${BRAND.contactEmail} with your company name, the payment date and the amount. Refunds go back to the payment method you used.`,
      ]],
    ],
  },
};
