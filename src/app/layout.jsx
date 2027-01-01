import { APP_DESCRIPTION, APP_NAME } from '../lib/app.js';
import './globals.css';

export const metadata = {
  title: { default: APP_NAME, template: `%s | ${APP_NAME}` },
  description: APP_DESCRIPTION,
  robots: { index: false, follow: false },
};

export const viewport = { colorScheme: 'light dark' };

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <span className="brand">{APP_NAME}</span>
          <span className="brand-note">Working title</span>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
