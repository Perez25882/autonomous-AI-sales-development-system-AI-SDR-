import { APP_DESCRIPTION, APP_NAME } from '../lib/app.js';
import './globals.css';

export const metadata = {
  title: { default: APP_NAME, template: `%s | ${APP_NAME}` },
  description: APP_DESCRIPTION,
  robots: { index: false, follow: false },
};

export const viewport = { colorScheme: 'light dark' };

// Every page needs its own script nonce, so none can be built in advance.
export const dynamic = 'force-dynamic';

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
