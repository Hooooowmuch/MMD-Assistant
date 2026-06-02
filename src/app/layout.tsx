import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'MMD Assistant',
  description: 'Local PMX prompt-to-motion generator with OpenRouter and live preview.'
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
