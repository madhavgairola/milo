import type { Metadata } from 'next';
import Script from 'next/script';
import { Instrument_Serif, Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const instrumentSerif = Instrument_Serif({
  weight: ['400'],
  style: ['normal', 'italic'],
  subsets: ['latin'],
  variable: '--font-serif',
});

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
});

export const metadata: Metadata = {
  title: 'Milo — Context-Aware AI Study Partner',
  description:
    'Memory-driven study partner that connects your notes, maintains a living summary.md learner brain, and quizzes you across Quick Drill, Deep Dive, and Teach Milo modes.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${instrumentSerif.variable} ${plusJakarta.variable} ${jetbrainsMono.variable} dark`}
    >
      <body className="min-h-screen bg-obsidian text-ivory selection:bg-amber-warm/30 selection:text-ivory">
        {children}
        <Script
          src="https://piixpal.dvkk.dev/piixpal.min.js"
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}
