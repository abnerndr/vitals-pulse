import type { Metadata } from 'next';
import { fontMono, fontSans } from '@/lib/fonts';
import { Providers } from '@/providers/providers';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'VitalsPulse', template: '%s | VitalsPulse' },
  description: 'PageSpeed Insights monitoring for your projects.',
  icons: { icon: '/favicon.svg' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: next-themes sets the theme class on <html> before hydration.
    <html
      lang="pt-BR"
      suppressHydrationWarning
      className={`${fontSans.variable} ${fontMono.variable}`}
    >
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
