import type { Metadata } from 'next';
import { Figtree, Fraunces } from 'next/font/google';
import './globals.css';

const figtree = Figtree({
  subsets: ['latin'],
  variable: '--font-figtree',
  display: 'swap',
});

const fraunces = Fraunces({
  subsets: ['latin'],
  variable: '--font-fraunces',
  display: 'swap',
});

const TITLE = 'KinoScope Studio — Crítica cinematográfica para tu cortometraje';
const DESCRIPTION =
  'Sube tu cortometraje y recibe notas honestas de dirección, montaje, fotografía, sonido y guion con citas exactas por código de tiempo.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, type: 'website' },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className={`${figtree.variable} ${fraunces.variable} dark`}>
      <body
        suppressHydrationWarning
        className="bg-[#0b0c10] text-zinc-100 font-sans antialiased selection:bg-amber-400/30 selection:text-amber-100"
      >
        {children}
      </body>
    </html>
  );
}
