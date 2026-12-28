/* Google Tag Manager, for the public marketing pages only. Do not add it to the
 * root layout: sign-in and workspace pages show customers' records, and the
 * privacy notice (src/lib/legal.ts) says it does not run there. Pages that use it
 * must link out with <a>, not next/link, so it is gone once the visitor leaves. */
const CONTAINER = 'GTM-K4CK4MWL';
const start = "window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());";

export default function TagManager() {
  return <>
    <script async src={`https://www.googletagmanager.com/gtm.js?id=${CONTAINER}`} />
    <script dangerouslySetInnerHTML={{ __html: start }} />
  </>;
}
