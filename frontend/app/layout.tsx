import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Contexta Health",
  description: "Live English ↔ French medical translation for the clinical room.",
};

/**
 * Apply the `dark` class from the OS colour-scheme preference before paint, so
 * the dark token set in globals.css (darkMode: "class") actually activates. Runs
 * inline pre-hydration to avoid a light-then-dark flash.
 */
const themeScript = `(function(){try{if(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches){document.documentElement.classList.add('dark');}}catch(e){}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
