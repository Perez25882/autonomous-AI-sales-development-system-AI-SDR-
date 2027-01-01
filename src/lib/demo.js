/** Builds and checks concept pages. Output is one static file: no scripts, no outside resources. */

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

// Requirement wording -> the page part that shows it.
const PARTS = [
  ['booking', /\b(book|booking|appointment|reserv|schedul)/i],
  ['catalogue', /\b(menu|price|pricing|catalog|product|service|room|treatment|shop|order)/i],
  ['gallery', /\b(gallery|photo|portfolio|picture|image)/i],
  ['contact', /\b(contact|enquir|inquir|whatsapp|phone|call|email|form|message)/i],
  ['location', /\b(map|location|direction|find us|visit|address|hours|opening)/i],
  ['reviews', /\b(review|testimonial|feedback)/i],
];

const DEFAULT_TEXT = {
  booking: ['Book online', 'Choose a service, pick a time, and send a request in under a minute.'],
  catalogue: ['What we offer', 'Everything in one clear list, easy to read on a phone.'],
  gallery: ['Our work', 'A place for real photographs, supplied by the business.'],
  contact: ['Get in touch', 'One short form, so an enquiry never depends on finding an email address.'],
  location: ['Visit us', 'Directions and opening hours, confirmed by the business.'],
  reviews: ['What customers say', 'A place for genuine reviews, shown only with permission.'],
  other: ['More', 'Details to be agreed with the business.'],
};

const ACCENTS = ['#1f5f4a', '#7a3b1d', '#234a7d', '#6a2f57', '#5a5a12'];

/** Splits what the prospect asked for into separate, traceable requirements. */
export function buildBrief({ company, service, requirements, evidence, studio }) {
  const items = requirements
    .split(/\r?\n|;/)
    .map((line) => line.replace(/^[\s\-*•\d.)]+/, '').trim())
    .filter((line) => line.length >= 3)
    .slice(0, 8)
    .map((text) => ({ text: text.slice(0, 300), part: PARTS.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other' }));
  return {
    company: company.name,
    industry: company.industry,
    studio: studio || 'an independent developer',
    service: service?.name ?? null,
    requirements: items,
    known_topics: evidence.filter((item) => item.kind === 'fact' && item.category === 'services').map((item) => item.excerpt),
    problems_to_fix: evidence.filter((item) => item.kind === 'problem').slice(0, 5).map((item) => item.claim),
    rules: [
      'Label the page as an independent, unaffiliated concept',
      'Do not use the company’s logo, photographs, or brand assets',
      'Do not invent reviews, prices, awards, or customers',
      'No scripts, tracking, or outside resources',
    ],
  };
}

export function templateCopy(brief) {
  return {
    headline: `A clearer website for ${brief.company}`.slice(0, 90),
    introduction: 'This concept shows how the requested features could work together on any screen size.',
    sections: brief.requirements.map(({ part }) => ({ title: DEFAULT_TEXT[part][0], text: DEFAULT_TEXT[part][1] })),
    button: brief.requirements.some(({ part }) => part === 'booking') ? 'Book a time' : 'Get in touch',
  };
}

const field = (label, type) =>
  `<label>${label}${type === 'textarea' ? '<textarea rows="3" disabled></textarea>' : `<input type="${type}" disabled>`}</label>`;
const placeholders = (words) => `<ul class="grid">${words.map((word) => `<li>${word}</li>`).join('')}</ul>`;

const WIDGETS = {
  booking: () => `<form class="card">${field('Service', 'text')}${field('Date', 'date')}${field('Time', 'time')}<button type="button" disabled>Request this time</button><p class="hint">Example form. It does not send anything.</p></form>`,
  catalogue: () => placeholders(['Item name and price, supplied by the business', 'Item name and price, supplied by the business', 'Item name and price, supplied by the business']),
  gallery: () => placeholders(['Photo space', 'Photo space', 'Photo space']),
  contact: () => `<form class="card">${field('Your name', 'text')}${field('Email or phone', 'text')}${field('Message', 'textarea')}<button type="button" disabled>Send enquiry</button><p class="hint">Example form. It does not send anything.</p></form>`,
  location: () => placeholders(['Map space', 'Opening hours, supplied by the business']),
  reviews: () => placeholders(['Space for a genuine review', 'Space for a genuine review']),
  other: () => '',
};

export function disclosure(brief) {
  return `Independent concept by ${brief.studio}. Not affiliated with, endorsed by, or commissioned by ${brief.company}.`;
}

export function renderDemo(brief, copy) {
  const accent = ACCENTS[[...brief.company].reduce((total, char) => total + char.codePointAt(0), 0) % ACCENTS.length];
  const sections = brief.requirements.map(({ part }, index) => {
    const section = copy.sections[index] ?? { title: DEFAULT_TEXT[part][0], text: DEFAULT_TEXT[part][1] };
    return `<section id="part-${index + 1}"><h2>${escapeHtml(section.title)}</h2><p>${escapeHtml(section.text)}</p>${WIDGETS[part]()}</section>`;
  });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Concept for ${escapeHtml(brief.company)}</title>
<style>
*{box-sizing:border-box;margin:0}
body{font:1.0625rem/1.6 system-ui,sans-serif;color:#1c1f1e;background:#fff;overflow-wrap:break-word}
.disclosure{background:#1c1f1e;color:#fff;padding:.75rem 1.25rem;font-size:.9rem}
.hero{background:${accent};color:#fff;padding:clamp(3rem,10vw,7rem) 1.25rem}
.hero>*,main>*{max-width:62rem;margin-inline:auto}
.brand{font-weight:700;margin-bottom:2rem}
h1{font-size:clamp(2rem,7vw,3.75rem);line-height:1.08;letter-spacing:-.03em;text-wrap:balance}
.hero p.lead{max-width:38rem;margin:1.25rem 0 2rem;margin-inline:auto;font-size:1.2rem}
.hero .inner{max-width:62rem}.hero .inner p.lead{margin-inline:0}
.cta{display:inline-block;background:#fff;color:${accent};padding:.8rem 1.4rem;border-radius:.4rem;font-weight:700;text-decoration:none}
main{padding:clamp(2rem,6vw,4.5rem) 1.25rem;display:grid;gap:clamp(2.5rem,7vw,5rem)}
h2{font-size:clamp(1.5rem,4vw,2.1rem);line-height:1.2;letter-spacing:-.02em;margin-bottom:.5rem}
section>p{max-width:42rem;color:#4b524f;margin-bottom:1.25rem}
.grid{list-style:none;padding:0;display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(14rem,1fr))}
.grid li{min-height:8rem;display:grid;place-items:center;text-align:center;padding:1rem;border:1px dashed #a9b2ae;border-radius:.5rem;color:#4b524f}
.card{display:grid;gap:1rem;max-width:28rem;padding:1.25rem;border:1px solid #d5dbd8;border-radius:.6rem}
label{display:grid;gap:.3rem;font-weight:600}
input,textarea{font:inherit;padding:.6rem;border:1px solid #a9b2ae;border-radius:.35rem;background:#f7f8f8;width:100%}
button{font:inherit;font-weight:700;padding:.7rem;border:0;border-radius:.4rem;background:${accent};color:#fff}
.hint{font-size:.9rem;color:#4b524f}
</style>
</head>
<body>
<p class="disclosure" role="note">${escapeHtml(disclosure(brief))}</p>
<header class="hero"><div class="inner"><p class="brand">${escapeHtml(brief.company)}</p><h1>${escapeHtml(copy.headline)}</h1><p class="lead">${escapeHtml(copy.introduction)}</p><a class="cta" href="#part-1">${escapeHtml(copy.button)}</a></div></header>
<main>
${sections.join('\n')}
</main>
</body>
</html>`;
}

/**
 * Checks a page before the owner can approve it. Applies equally to generated
 * pages and to HTML submitted by a coding agent, so it assumes hostile input.
 * Previews are also sandboxed, so this is not the only barrier.
 */
export function checkDemo(html, brief) {
  const plain = html.replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const checks = [
    ['Shows the independence notice', html.includes(escapeHtml(disclosure(brief)))],
    ['Has no scripts or event handlers', !/<script|<noscript|\son[a-z]+\s*=|javascript:/i.test(html)],
    ['Loads nothing from outside', !/<(link|iframe|object|embed|base|frame|svg|math)\b|@import|url\(\s*['"]?(?!data:image\/)|\b(src|srcset|poster|action|formaction|background|ping)\s*=\s*['"]?(?!data:image\/)|http-equiv/i.test(html)],
    ['Links only within the page', !/\bhref\s*=\s*(?!"#[\w-]*")/i.test(html)],
    ['Is hidden from search engines', /<meta name="robots" content="noindex, nofollow">/i.test(html)],
    ['Fits phone screens', /<meta name="viewport" content="width=device-width/i.test(html)],
    ['Declares a language, a title, and one main heading', /<html lang="[a-z]{2}/i.test(html) && /<title>[^<]+<\/title>/i.test(html) && (plain.match(/<h1[\s>]/gi) ?? []).length === 1],
    ['Is a reasonable size', html.length < 300_000],
  ].map(([name, passed]) => ({ name, passed }));
  return { passed: checks.every((check) => check.passed), checks };
}
