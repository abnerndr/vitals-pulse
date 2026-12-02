import localFont from 'next/font/local';

// Why next/font/local instead of next/font/google: the fonts are bundled from the
// @fontsource-variable npm packages (same families, variable woff2), so builds and
// Docker images need no network access to Google Fonts and stay reproducible.
// Fonts are still self-hosted and preloaded by next/font (no layout shift).

// UI and titles (exposed to Tailwind as --font-sans, see globals.css).
export const fontSans = localFont({
  src: [
    {
      path: '../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2',
      style: 'normal',
    },
  ],
  weight: '200 800',
  variable: '--font-plus-jakarta',
  fallback: ['ui-sans-serif', 'system-ui', 'sans-serif'],
  display: 'swap',
});

// Scores, URLs, crons and tokens (exposed to Tailwind as --font-mono).
export const fontMono = localFont({
  src: [
    {
      path: '../../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2',
      style: 'normal',
    },
  ],
  weight: '100 800',
  variable: '--font-jetbrains-mono',
  display: 'swap',
  fallback: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
});
