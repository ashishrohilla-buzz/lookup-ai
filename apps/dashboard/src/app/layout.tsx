import { type Metadata, type Viewport } from 'next';
import { Inter } from 'next/font/google';
import { type ReactNode } from 'react';

import './globals.css';

/**
 * =============================================================================
 * Root layout
 * =============================================================================
 * The single HTML shell for every route. Phase 0 deliberately contains no
 * navigation, no providers and no session handling — those arrive with the
 * features that need them (auth in Phase 2, dashboard shell in Phase 4).
 * =============================================================================
 */

/**
 * Self-hosted via next/font: the font files are downloaded at build time and
 * served from our own origin. This removes a third-party request from the
 * critical path, avoids layout shift (`display: swap` + size-adjust metrics),
 * and keeps us clear of the GDPR questions that come with Google-hosted fonts.
 */
const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-inter',
});

/**
 * Static metadata. `metadataBase` is required for correctly absolutised Open
 * Graph and canonical URLs — a detail that matters more than usual given the
 * product is itself an SEO tool.
 */
export const metadata: Metadata = {
  title: {
    default: 'Lookup AI',
    template: '%s · Lookup AI',
  },
  description:
    'Lookup AI — an AI-powered SEO and digital-intelligence platform that unifies your content, analytics, and engineering workflows.',
  applicationName: 'Lookup AI',
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000'),
  robots: {
    // The application is authenticated software, not public content: indexing it
    // would leak surface area and add nothing. Marketing pages, when they exist,
    // will override this per route.
    index: false,
    follow: false,
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Never block zooming: pinch-zoom is an accessibility requirement.
  maximumScale: 5,
  colorScheme: 'light dark',
};

interface RootLayoutProps {
  readonly children: ReactNode;
}

export default function RootLayout({ children }: RootLayoutProps): ReactNode {
  return (
    // `suppressHydrationWarning` is required on <html> once a theme is read from
    // localStorage before paint (Phase 4); harmless and pre-emptive here.
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
