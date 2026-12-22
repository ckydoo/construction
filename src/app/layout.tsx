import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import Providers from '@/components/Providers';
import { BRAND } from '@/lib/brand';

// Served from our own site, so pages look the same on every computer.
const inter = localFont({ src: './fonts/inter-latin.woff2', weight: '100 900', variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: BRAND.title,
  description: BRAND.description,
  applicationName: BRAND.name,
  icons: { icon: '/icon.png', apple: '/icon.png' },
};
export default function RootLayout({children}:{children:React.ReactNode}){
  return <html lang="en" className={inter.variable} suppressHydrationWarning><body className="bg-slate-50 font-sans text-ink-900 antialiased dark:bg-ink-950 dark:text-slate-100"><Providers>{children}</Providers></body></html>;
}
