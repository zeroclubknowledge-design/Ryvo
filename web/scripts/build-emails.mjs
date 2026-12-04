// Builds RYVO's Supabase auth emails from Inky sources (Foundation for Emails).
//   node scripts/build-emails.mjs            → supabase/templates/*.html (paste these into Supabase)
//   node scripts/build-emails.mjs --preview <dir>  → also writes copies with a sample code, for checking
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import juice from 'juice';

const require = createRequire(import.meta.url);
const { Inky } = require('inky');
const root = new URL('../../supabase/templates/', import.meta.url);
const src = new URL('src/', root);
const foundation = await readFile(require.resolve('foundation-emails/dist/foundation-emails.css'), 'utf8');
const theme = await readFile(new URL('ryvo-email.css', src), 'utf8');
const layout = await readFile(new URL('layout.html', src), 'utf8');

// Mobile rules: kept in <style>, never inlined.
// RYVO's own Montserrat, served from the site, for mail apps that load web fonts
// (Apple Mail, iOS Mail, Outlook for Mac, Samsung Mail, Thunderbird).
const fontFace = `
@font-face { font-family: 'Montserrat'; font-style: normal; font-weight: 100 900; font-display: swap;
  src: url('https://www.ryvoplayers.com/fonts/Montserrat-Variable.ttf') format('truetype'); }`;

const responsive = fontFace + `
@media only screen and (max-width: 596px) {
  table.body table.container { width: 94% !important; }
  table.body th.card-body { padding: 30px 22px 26px 22px !important; }
  table.body h1.headline { font-size: 28px !important; line-height: 34px !important; }
  table.body p.lead { font-size: 15px !important; line-height: 24px !important; }
  table.body p.code { font-size: 38px !important; line-height: 46px !important; letter-spacing: 9px !important; padding-left: 9px !important; }
  table.body td.code-cell { padding: 22px 8px 20px 8px !important; }
  table.body th.brand-left, table.body th.brand-right { display: table-cell !important; width: auto !important; }
}
:root { color-scheme: dark light; supported-color-schemes: dark light; }
u + .body a, #MessageViewBody a { color: inherit; text-decoration: none; }`;

// Supabase caps a template at 50,000 characters. Inlining Foundation leaves
// repeated and overridden properties on every tag, so keep only the last value
// of each property, drop the vendor-prefix noise, and squeeze the whitespace.
const DROP = /^(-webkit-hyphens|-moz-hyphens|hyphens|-moz-box-sizing|-webkit-box-sizing|box-sizing|Margin|word-wrap)$/;
function slim(html) {
  html = html.replace(/style="([^"]*)"/g, (_, css) => {
    const props = new Map();
    for (const decl of css.split(';')) {
      const i = decl.indexOf(':');
      if (i < 0) continue;
      const name = decl.slice(0, i).trim(), value = decl.slice(i + 1).trim();
      if (!name || DROP.test(name)) continue;
      props.delete(name);
      props.set(name, value);
    }
    return `style="${[...props].map(([n, v]) => `${n}:${v}`).join(';')}"`;
  });
  return html.replace(/>\s*\n\s*</g, '><').replace(/\n\s*\n/g, '\n').replace(/[ \t]{2,}/g, ' ');
}

const preview = process.argv.includes('--preview') ? process.argv[process.argv.indexOf('--preview') + 1] : null;
const inky = new Inky();

for (const name of ['confirm-signup', 'sign-in-code']) {
  const raw = await readFile(new URL(`${name}.html`, src), 'utf8');
  const meta = Object.fromEntries([...raw.matchAll(/^(title|preheader|reason): (.+)$/gm)].map(m => [m[1], m[2].trim()]));
  const content = raw.replace(/^<!--[\s\S]*?-->\s*/, '');
  const page = layout.replace('%%TITLE%%', meta.title).replace('%%PREHEADER%%', meta.preheader).replace('%%REASON%%', meta.reason).replace('%%CONTENT%%', content);
  let html = inky.releaseTheKraken(page);
  html = juice(html, { extraCss: foundation + '\n' + theme, removeStyleTags: true, preserveMediaQueries: true, applyWidthAttributes: true, applyHeightAttributes: false });
  html = html.replace('</head>', `<style type="text/css">${responsive}</style>\n</head>`);
  html = html.replace(/&amp;(nbsp|#\d+);/g, '&$1;');
  html = html.replaceAll(' width="auto"', '');
  html = slim(html);
  // Supabase fills these in with Go templates: keep them exactly as written.
  html = html.replace(/\{\{\s*\.(\w+)\s*\}\}/g, '{{ .$1 }}').replace(/%7B%7B%20\.(\w+)%20%7D%7D/g, '{{ .$1 }}');
  for (const v of ['Token', 'Email']) if (!html.includes(`{{ .${v} }}`)) throw Error(`${name}: lost {{ .${v} }}`);
  await writeFile(new URL(`${name}.html`, root), html);
  if (preview) {
    await mkdir(preview, { recursive: true });
    const sample = html.replaceAll('{{ .Token }}', '482913').replaceAll('{{ .Email }}', 'ada@example.com').replaceAll('{{ .ConfirmationURL }}', 'https://www.ryvoplayers.com/signin');
    await writeFile(`${preview}/${name}.html`, sample);
  }
  console.log(`${name}.html · ${(html.length / 1024).toFixed(1)} KB`);
}
