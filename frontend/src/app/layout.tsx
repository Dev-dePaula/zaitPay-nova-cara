import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AuthProvider } from '@/lib/auth';
import { PrefsProvider } from '@/lib/prefs';
import './globals.css';

export const metadata: Metadata = {
  title: 'ZaitPay',
  description: 'Sua conta digital: Pix, transferências, cobranças e API.',
};

// Aplica o tema salvo antes da hidratação para evitar "flash" de tema errado.
const themeScript = `try{var t=localStorage.getItem('zp_theme');if(t!=='light')document.documentElement.classList.add('dark')}catch(e){document.documentElement.classList.add('dark')}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <PrefsProvider>
          <AuthProvider>{children}</AuthProvider>
        </PrefsProvider>
      </body>
    </html>
  );
}
