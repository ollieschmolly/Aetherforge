import type { Metadata } from 'next';
import { Cinzel, Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const cinzel = Cinzel({
  subsets: ['latin'],
  weight: ['600', '700'],
  variable: '--font-display',
  display: 'swap',
});

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['500', '600'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Aetherforge — Arcane Destruction Sandbox',
  description:
    'A real-time Three.js wizard sandbox featuring terrain-deforming meteors, burning structures, freezing rivers, building-cleaving blades, and gravitational black holes.',
  openGraph: {
    title: 'Aetherforge — Arcane Destruction Sandbox',
    description:
      'A real-time Three.js wizard sandbox featuring terrain-deforming meteors, burning structures, freezing rivers, building-cleaving blades, and gravitational black holes.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Aetherforge — Arcane Destruction Sandbox',
    description:
      'A real-time Three.js wizard sandbox featuring terrain-deforming meteors, burning structures, freezing rivers, building-cleaving blades, and gravitational black holes.',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${cinzel.variable} ${plusJakarta.variable} ${jetbrainsMono.variable}`}
    >
      <body
        suppressHydrationWarning
        data-state="title"
        className="overflow-hidden bg-[#0e1116] text-[#f3ece0] antialiased selection:bg-[#d97736]/30 selection:text-[#fff5e4]"
      >
        {children}
      </body>
    </html>
  );
}
