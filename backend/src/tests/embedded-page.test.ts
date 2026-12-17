// ─── The page the Shopify admin opens (npm test) ─────────────────────
// frontend/index.html is what loads inside the admin's iframe. Three things in it fail silently — no
// error anywhere, just a blank or half-styled app inside Shopify — so they are pinned here:
//   • App Bridge must be the FIRST script, loaded plainly (it refuses to run otherwise);
//   • Polaris web components 2.x must be loaded exactly once, right after it;
//   • the embedded page must not be pinned to the window height, or everything below the first screen
//     cannot be scrolled to;
//   • every page sits in the one page frame, and the merchant-facing controls are Polaris elements.
//
// The frontend's Polaris wrapper layer (components/polaris/*), ThemeContext, index.css and the page frame
// files this test used to read no longer exist, so each check below now reads where the same fact lives
// today. The checks about the wrapper components themselves (their element names, their hand-attached
// listeners, "no native inputs in the settings forms") have no subject left and were removed, not weakened.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const frontend = path.resolve(import.meta.dirname, '../../../frontend');
const readFrontend = (file: string) => fs.readFileSync(path.join(frontend, file), 'utf8').replace(/\r\n/g, '\n');

// Comments may mention the scripts (they do, at length); only real tags count.
const html = readFrontend('index.html').replace(/<!--[\s\S]*?-->/g, '');
const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((match) => match[1]!.trim());

describe('index.html', () => {
  it('loads App Bridge first, from Shopify, with no async, defer or module', () => {
    assert.match(scripts[0] ?? '', /src="https:\/\/cdn\.shopify\.com\/shopifycloud\/app-bridge\.js"/);
    assert.doesNotMatch(scripts[0]!, /\b(async|defer)\b|type=/);
  });

  it('hands App Bridge the app’s client id through the shopify-api-key meta tag', () => {
    assert.match(html, /<meta name="shopify-api-key" content="%VITE_SHOPIFY_API_KEY%"\s*\/?>/);
  });

  it('loads Polaris web components 2.x once, straight after App Bridge', () => {
    const polaris = scripts.filter((attributes) => /polaris/i.test(attributes));
    assert.equal(polaris.length, 1, 'a second Polaris script breaks the components');
    assert.equal(scripts[1], polaris[0], 'Polaris comes second, after App Bridge');
    // polaris-2.js follows the newest stable 2.x; polaris-2.0.js pins 2.0. Never the 1.x or unversioned
    // entry points, which do not carry the Admin Next theme.
    assert.match(polaris[0]!, /src="https:\/\/cdn\.shopify\.com\/shopifycloud\/polaris-2(\.\d+)?\.js"/);
  });

  it('keeps the Polaris types on the same major version as the script', () => {
    const { devDependencies } = JSON.parse(readFrontend('package.json')) as { devDependencies: Record<string, string> };
    assert.match(devDependencies['@shopify/polaris-types'] ?? '', /^[~^]?2\./);
  });

  it('defaults to the light theme before React runs', () => {
    // The inline script paints the theme before the bundle loads. The app has no theme switch of its own
    // any more (the old ThemeContext is gone), so this one line is the whole decision.
    assert.match(html, /var theme = 'light';/);
  });

  it('marks the page as embedded before the first paint', () => {
    assert.match(html, /setAttribute\('data-embedded'/);
  });
});

describe('the stylesheets', () => {
  const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
  const sheets = { 'src/app.css': strip(readFrontend('src/app.css')), 'src/host/host.css': strip(readFrontend('src/host/host.css')) };
  const rules = Object.entries(sheets).flatMap(([file, css]) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({ file, selectors: match[1]!.split(',').map((entry) => entry.trim()), body: match[2]! })));

  it('lets an embedded page scroll: html, body and #root are not pinned to the window height', () => {
    const page = /^(html(\[data-embedded\])?(\s+(body|#root))?|body|#root)$/;
    const pinned = rules
      .filter((rule) => rule.selectors.some((selector) => page.test(selector)))
      .filter((rule) => /(^|[;\s])height:\s*(100vh|100dvh|100%)/.test(rule.body) || /overflow(-y)?:\s*(hidden|scroll)/.test(rule.body))
      .map((rule) => `${rule.file}: ${rule.selectors.join(', ')}`);
    assert.deepEqual(pinned, []);
    assert.doesNotMatch(html, /<style[^>]*>[^<]*(html|body|#root)[^<]*\{[^}]*(height:\s*100|overflow:\s*hidden)/i);
  });

  it('leaves the page background to the admin when embedded', () => {
    assert.match(sheets['src/host/host.css'], /html\[data-embedded\][^{]*body[^{]*\{[^}]*background:\s*transparent/);
  });
});

describe('the page frame', () => {
  // Every page is drawn by the one Page component in components/viz.tsx (a Polaris <s-page>): it draws the
  // single header every page has — title, a line under it and the page's buttons — and gives the Shopify
  // admin its title and breadcrumb. A page that drew an <h1> of its own would show its title twice.
  const sourceFiles = (dir: string): string[] =>
    fs.readdirSync(path.join(frontend, dir), { withFileTypes: true }).flatMap((entry) => {
      const relative = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return sourceFiles(relative);
      return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [relative] : [];
    });
  const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  it('draws a page heading in exactly one place, apart from the guided setup', () => {
    const drawing = sourceFiles('src').filter((file) => /<h1\b/.test(withoutComments(readFrontend(file))));
    // The guided setup is a full-screen flow with its own welcome title, not a routed page inside the frame.
    assert.deepEqual(drawing.sort(), ['src/components/viz.tsx', 'src/pages/sections/Onboarding.tsx']);
  });

  it('the frame hands the admin its title and breadcrumb through Polaris', () => {
    const source = readFrontend('src/components/viz.tsx');
    assert.match(source, /<s-page\b[^>]*heading=\{heading\}/);
    assert.match(source, /slot="breadcrumb-actions"/);
    // Not in the admin's title bar as well, which would draw every button twice.
    assert.doesNotMatch(source, /slot="(primary-action|secondary-actions)"/);
  });
});

describe('the bare site’s store form', () => {
  // /login outside the admin: the visitor types their store and Shopify authenticates them. The page must
  // reach Shopify only through the server's answer, and only after checking that answer is a Shopify address.
  const page = readFrontend('src/pages/auth/OpenFromShopify.tsx');
  const repository = readFrontend('src/data/shopify.repository.ts');

  it('asks for the store with a Polaris field and goes on through the server', () => {
    assert.match(page, /<s-text-field\b/);
    assert.match(page, /openStoreOnShopify\(/);
  });

  it('no longer sends the visitor to the generic Shopify admin to find the app themselves', () => {
    const code = page.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /admin\.shopify\.com/);
    assert.doesNotMatch(code, /Go to your Shopify admin/);
  });

  it('only navigates to an address on Shopify', () => {
    const open = repository.match(/export async function openStoreOnShopify[\s\S]*?\n\}/)?.[0] ?? '';
    assert.match(open, /api\.post<[^>]*>\('\/shopify\/open'/);
    assert.ok(open.indexOf('isShopifyAddress(url)') !== -1, 'the answer is not checked');
    assert.ok(open.indexOf('isShopifyAddress(url)') < open.indexOf('openOutsideAdmin(url)'), 'the check must come before the navigation');
  });
});

describe('Polaris controls', () => {
  // Every button the merchant sees is a Polaris <s-button>. The only `.btn-*` classes left belong to the
  // standalone development chrome, which merchants never see.
  const dev = [/host\//, /layouts\//];
  const sources = (dir: string): string[] =>
    fs.readdirSync(path.join(frontend, dir), { withFileTypes: true }).flatMap((entry) => {
      const relative = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return sources(relative);
      return /\.tsx$/.test(entry.name) ? [relative] : [];
    });
  const merchantFiles = sources('src').filter((file) => !dev.some((pattern) => pattern.test(file)));

  it('no merchant-facing screen styles a button with a .btn-* class', () => {
    const offenders = merchantFiles.filter((file) => /className=[^\n]*\bbtn-(primary|secondary|ghost|destructive|outline)\b/.test(readFrontend(file)));
    assert.deepEqual(offenders, []);
  });

  it('the screens draw their buttons, badges and banners as Polaris elements', () => {
    const all = merchantFiles.map((file) => readFrontend(file)).join('\n');
    for (const element of ['s-button', 's-badge', 's-banner']) {
      assert.match(all, new RegExp(`<${element}\\b`), `no screen draws <${element}>`);
    }
  });
});
