import { Suspense, type ReactNode } from 'react';
import { headers } from 'next/headers';
import { Inter } from 'next/font/google';
import { TriangleAlertIcon } from 'lucide-react';
import { SkipLink, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@gt-sales/ui';

import { StaffSessionProvider } from '../components/staff-session-provider';
import { StaffPhotosProvider } from '../components/staff-photos';
import { TopLoadingBar } from '../components/top-loading-bar';
import { Toaster } from '../lib/toast';
import './globals.css';
import './staff-shell.css';

// Feeds the shared `--font-sans-inter` token (see @gt-sales/ui tokens.css)
// per shadcn preset b4gfJS2z4 (font: inter). next/font self-hosts the files.
const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans-inter',
  display: 'swap',
});

export const metadata = {
  title: 'GT Sales CRM',
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // The nonce src/proxy.ts put in this request's CSP (audit M-1); reading it
  // renders every page per request, which a nonce needs anyway.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const preview = process.env.NEXT_PUBLIC_DEPLOYMENT_ENV === 'preview';
  return (
    <html
      lang="en"
      className={`crm-ui ${inter.variable}${preview ? ' crm-preview' : ''}`}
      suppressHydrationWarning
    >
      <head>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html:
              "(()=>{let t;try{t=localStorage.getItem('gt-sales-theme')}catch{}const d=t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);document.documentElement.style.colorScheme=d?'dark':'light'})()",
          }}
        />
      </head>
      <body>
        <Suspense fallback={null}>
          <TopLoadingBar />
        </Suspense>
        <SkipLink />
        {preview ? (
          <div className="crm-preview-banner">
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger className="crm-preview-label" type="button">
                  <TriangleAlertIcon aria-hidden="true" />
                  Preview · Live data
                </TooltipTrigger>
                <TooltipContent>Changes affect real records</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        ) : null}
        <StaffSessionProvider>
          <StaffPhotosProvider>{children}</StaffPhotosProvider>
        </StaffSessionProvider>
        <Toaster />
      </body>
    </html>
  );
}
