// Clone command — generate a working Next.js project from extracted design + real page HTML
// Automatically fetches all CSS from the source site for pixel-perfect cloning.

import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { chromium } from 'playwright';

// ── Fetch full page HTML + all CSS URLs via Playwright ─────────────────────
export async function fetchPageData(url) {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    const cssFiles = [];
    page.on('response', async (response) => {
      const resUrl = response.url();
      const contentType = response.headers()['content-type'] || '';
      if (contentType.includes('text/css') || resUrl.match(/\.css(\?.*)?$/)) {
        try {
          const text = await response.text();
          if (text && text.trim().length > 50) {
            cssFiles.push({ url: resUrl, content: text });
          }
        } catch { /* skip */ }
      }
    });

    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForTimeout(2000);

    const html = await page.content();
    const title = await page.title();

    const inlineStyles = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('style'))
        .map(s => s.textContent || '')
        .filter(s => s.trim().length > 50)
        .join('\n\n');
    });

    await context.close();
    return { html, title, cssFiles, inlineStyles };
  } finally {
    await browser.close();
  }
}

function extractFontLinks(html) {
  const fontLinks = [];
  const linkRe = /<link[^>]+href=["']([^"']*fonts\.googleapis\.com[^"']*)["'][^>]*>/gi;
  let m;
  while ((m = linkRe.exec(html)) !== null) {
    fontLinks.push(m[0].replace(/\brel=["'][^"']*["']/, 'rel="stylesheet"'));
  }
  return fontLinks;
}

function extractBodyHTML(html) {
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  if (!bodyMatch) return '';
  return bodyMatch[1]
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
}

export async function generateClone(design, outDir, sourceUrl) {
  const projectDir = outDir;
  mkdirSync(join(projectDir, 'src/app'), { recursive: true });
  mkdirSync(join(projectDir, 'src/components'), { recursive: true });
  mkdirSync(join(projectDir, 'public'), { recursive: true });

  const { colors, typography, borders, shadows } = design;

  const primaryHex   = colors.primary?.hex   || '#3b82f6';
  const secondaryHex = colors.secondary?.hex || '#8b5cf6';
  const accentHex    = colors.accent?.hex    || '#f59e0b';
  const bgColor      = colors.backgrounds[0] || '#ffffff';
  const textColor    = colors.text[0]        || '#171717';
  const fontFamily   = typography.families[0]?.name || 'Inter';
  const monoFont     = typography.families.find(f => f.name.toLowerCase().includes('mono'))?.name || 'monospace';
  const radiusMd     = borders.radii.find(r => r.label === 'md')?.value || 8;
  const shadowMd     = shadows.values.find(s => s.label === 'md')?.raw || '0 4px 6px rgba(0,0,0,0.1)';
  const neutrals     = colors.neutrals.slice(0, 5);

  let bodyHTML = '';
  let pageTitle = design.meta.title || 'Cloned Site';
  let fontLinks = [];
  let allCSS = '';

  try {
    console.log('  → Fetching live page and CSS...');
    const { html, title, cssFiles, inlineStyles } = await fetchPageData(sourceUrl || design.meta.url);

    pageTitle = title || pageTitle;
    fontLinks = extractFontLinks(html);
    bodyHTML = extractBodyHTML(html);

    const origin = new URL(sourceUrl || design.meta.url).origin;
    const cssChunks = [];

    for (const { url: cssUrl, content } of cssFiles) {
      const rewritten = content.replace(
        /url\(\s*["']?(?!https?:\/\/|data:)([^"')]+)["']?\s*\)/g,
        (match, path) => path.startsWith('/') ? `url("${origin}${path}")` : match
      );
      cssChunks.push(`/* Source: ${cssUrl} */\n${rewritten}`);
    }

    if (inlineStyles) cssChunks.push(`/* Inline styles */\n${inlineStyles}`);

    allCSS = cssChunks.join('\n\n');
    console.log(`  → Fetched ${cssFiles.length} CSS files (${Math.round(allCSS.length / 1024)}KB total)`);

  } catch (e) {
    console.warn('  ⚠ Could not fetch live page data:', e.message);
  }

  const pkgName = (design.meta.title || 'cloned-design')
    .toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').slice(0, 40);

  writeFileSync(join(projectDir, 'package.json'), JSON.stringify({
    name: `${pkgName}-clone`,
    version: '0.1.0',
    private: true,
    scripts: { dev: 'next dev', build: 'next build', start: 'next start' },
    dependencies: { next: '^15.0.0', react: '^19.0.0', 'react-dom': '^19.0.0' },
    devDependencies: { tailwindcss: '^4.0.0', '@tailwindcss/postcss': '^4.0.0' },
  }, null, 2), 'utf-8');

  writeFileSync(join(projectDir, 'src/app/globals.css'), `:root {
  --color-primary:    ${primaryHex};
  --color-secondary:  ${secondaryHex};
  --color-accent:     ${accentHex};
  --color-background: ${bgColor};
  --color-foreground: ${textColor};
${neutrals.map((n, i) => `  --color-neutral-${i + 1}: ${n.hex};`).join('\n')}
  --font-sans: '${fontFamily}', system-ui, sans-serif;
  --font-mono: '${monoFont}', monospace;
  --radius:    ${radiusMd}px;
  --shadow:    ${shadowMd};
}
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
img, svg, video { max-width: 100%; display: block; }
a { color: inherit; }
button { cursor: pointer; }
`);

  if (allCSS) {
    writeFileSync(join(projectDir, 'src/app/site.css'), allCSS);
  }

  const safeFontName = encodeURIComponent(fontFamily);
  const fontLinkTags = fontLinks.length > 0
    ? fontLinks.map(l => `        ${l}`).join('\n')
    : `        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=${safeFontName}:wght@400;500;600;700&display=swap" rel="stylesheet" />`;

  const cssImports = allCSS
    ? `import './globals.css';\nimport './site.css';`
    : `import './globals.css';`;

  writeFileSync(join(projectDir, 'src/app/layout.js'), `${cssImports}

export const metadata = {
  title: '${pageTitle.replace(/'/g, "\\'")}',
  description: 'Cloned from ${design.meta.url}',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
${fontLinkTags}
      </head>
      <body suppressHydrationWarning>{children}</body>
    </html>
  );
}
`);

  if (bodyHTML) {
    writeFileSync(join(projectDir, 'src/components/PageContent.jsx'), `'use client';

// Auto-generated from ${design.meta.url}
// All original CSS has been bundled into site.css automatically.

const html = ${JSON.stringify(bodyHTML)};

export default function PageContent() {
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}
`);

    writeFileSync(join(projectDir, 'src/app/page.js'), `import PageContent from '../components/PageContent';

export default function Home() {
  return <PageContent />;
}
`);
  } else {
    const headingScale = typography.headings.slice(0, 3);
    const bodySize = typography.body?.size || 16;
    writeFileSync(join(projectDir, 'src/app/page.js'), `import './globals.css';

export default function Home() {
  return (
    <main style={{ maxWidth: '1200px', margin: '0 auto', padding: '48px 24px' }}>
      <section style={{ textAlign: 'center', padding: '80px 0' }}>
        <h1 style={{ fontSize: '${headingScale[0]?.size || 48}px', fontWeight: ${headingScale[0]?.weight || 700}, marginBottom: '16px' }}>
          ${pageTitle.replace(/'/g, "\\'")}
        </h1>
      </section>
    </main>
  );
}
`);
  }

  let imageDomain = '';
  try { imageDomain = new URL(design.meta.url).hostname; } catch {}

  writeFileSync(join(projectDir, 'next.config.mjs'), `/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '${imageDomain}' },
      { protocol: 'https', hostname: '**' },
    ],
  },
};
export default nextConfig;
`);

  writeFileSync(join(projectDir, 'postcss.config.mjs'),
    `const config = { plugins: { "@tailwindcss/postcss": {} } };\nexport default config;\n`
  );

  writeFileSync(join(projectDir, 'README.md'), `# ${pageTitle} — Clone

Generated from ${design.meta.url} by designlang.

## Getting Started

\`\`\`bash
npm install
npm run dev
\`\`\`

## Structure

- \`src/app/site.css\` — All original CSS fetched automatically
- \`src/app/globals.css\` — Extracted design tokens
- \`src/components/PageContent.jsx\` — Real page HTML
`);

  return {
    dir: projectDir,
    files: [
      'package.json',
      'src/app/globals.css',
      ...(allCSS ? ['src/app/site.css'] : []),
      'src/app/layout.js',
      'src/app/page.js',
      'src/components/PageContent.jsx',
      'next.config.mjs',
      'postcss.config.mjs',
      'README.md',
    ],
  };
}