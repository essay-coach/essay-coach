// Checks on the hosting config and on the fixed text of the page (round 2, lane Y1a).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDom } from './helpers/fake-dom.js';
import { renderMarkedEssay } from '../public/js/view.js';
import { CATEGORY_LABELS } from '../public/js/categorize.js';

test('review R2-16: the CSP is report-only for now and lists the sources the app needs', () => {
  const config = JSON.parse(readFileSync('firebase.json', 'utf8'));
  const { headers } = config.hosting.headers.find((entry) => entry.source === '**');
  const keys = headers.map((header) => header.key);
  assert.ok(keys.includes('X-Content-Type-Options') && keys.includes('Referrer-Policy'));
  // Not enforced until the team has looked at the violations Chrome reports.
  assert.equal(keys.includes('Content-Security-Policy'), false);
  const csp = headers.find((header) => header.key === 'Content-Security-Policy-Report-Only').value;
  assert.deepEqual(csp.split('; '), [
    "default-src 'self'",
    "script-src 'self' https://www.gstatic.com https://www.google.com https://www.recaptcha.net",
    "connect-src 'self' https://*.googleapis.com https://www.google.com https://www.gstatic.com https://www.recaptcha.net",
    'frame-src https://www.google.com https://www.recaptcha.net',
    "img-src 'self' data: https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline'",
    "base-uri 'self'",
    "form-action 'none'",
    "object-src 'none'",
  ]);
  // The test page stays published (team decision on R2-15).
  assert.equal(config.hosting.ignore.some((pattern) => pattern.startsWith('test')), false);
});

test('review R2-16: the pages have no inline script and no inline event handler', () => {
  for (const file of ['public/index.html', 'public/test/index.html']) {
    const html = readFileSync(file, 'utf8');
    const scripts = html.match(/<script\b[^>]*>[^]*?<\/script>/g) ?? [];
    assert.ok(scripts.length >= 1, file);
    for (const tag of scripts) assert.match(tag, /^<script type="module" src="[^"]+"><\/script>$/, file);
    assert.doesNotMatch(html, /\son[a-z]+\s*=\s*["']/i, file);
    assert.doesNotMatch(html, /javascript:/i, file);
  }
});

test('index.html: what the page says about connections, the model and sample mode', () => {
  const html = readFileSync('public/index.html', 'utf8');
  const controller = readFileSync('public/js/controller.js', 'utf8');
  // R2-07: the page talks to Firebase when it opens, so it does not say that nothing is sent.
  assert.doesNotMatch(html + controller, /Nothing has been sent|Nothing is uploaded/);
  assert.match(html, /<li id="sent-empty">No essay text has been sent to a cloud model\.<\/li>/);
  assert.match(html, /loads the Firebase SDK from gstatic\.com and runs App Check with reCAPTCHA Enterprise\. Those connections carry no essay text\./);
  // R2-08: one model name, the flag name from the contest FAQ, and the device needs.
  assert.doesNotMatch(html, /Gemini Nano(?! 4)/);
  assert.match(html, /The flag "Gemma 4 for Built-in AI" switched on in <code>chrome:\/\/flags<\/code>/);
  assert.match(html, /At least 22 GB of free storage\./);
  assert.match(html, /more than 4 GB of video memory, or a processor with 4 cores and 16 GB of RAM\./);
  assert.match(html, /contest FAQ, copy dated 2026-11-15/);
  assert.match(html, /Chrome Prompt API documentation, copy dated 2026-11-19/);
  // J4: the banner of sample mode.
  assert.match(html, /Sample mode: fictional essays\. The SDK uses the on-device model when it is ready and falls back to the cloud when it is not\. Anything you type stays on this device\./);
  // R2-23 and R2-24.
  assert.match(html, /<button id="check" type="button" aria-describedby="check-status">/);
  assert.match(html, /<button id="go-own" type="button">Use my own essay<\/button>/);
  assert.doesNotMatch(html + controller, /Check my paragraph|about 10 seconds/);
});

test('review R2-21: each link in the essay says its number, category and state, and "^" has hidden text', () => {
  installFakeDom();
  const container = document.createElement('div');
  const slip = (id, start, end, state, category, optional = false) => ({
    id, paragraphIndex: 0, start, end, optional, category, attempt: { state },
  });
  const review = {
    paragraphs: [{ index: 0, text: 'i am student, in Malang.' }],
    slips: [
      slip('a', 0, 1, 'accepted', 'capitalization'),
      slip('b', 5, 5, 'open', 'article'),
      slip('c', 12, 13, 'open', 'punctuation', true),
      slip('d', 14, 16, 'rejected', 'preposition'),
    ],
  };
  const clicked = [];
  renderMarkedEssay(container, review, { onSlipLink: (item) => clicked.push(item.id) });
  const links = container.tag('a');
  const label = (category) => CATEGORY_LABELS[category].toLowerCase();
  assert.deepEqual(links.map((link) => link.getAttribute('aria-label')), [
    `Slip 1, ${label('capitalization')}, fixed: i`,
    `Slip 2, ${label('article')}, open: missing word here`,
    `Suggestion 1, ${label('punctuation')}, optional, open: ,`,
    `Slip 3, ${label('preposition')}, kept as written: in`,
  ]);
  assert.deepEqual(links.map((link) => link.getAttribute('data-tone')), ['done', 'open', 'optional', 'kept']);
  assert.equal(links[1].textContent, '^ missing word here');
  assert.equal(links[1].all((el) => el.className === 'visually-hidden').length, 1);
  // The words of the essay are still all there, in order.
  assert.equal(container.textContent.replace('^ missing word here', ''), review.paragraphs[0].text);

  const css = readFileSync('public/styles.css', 'utf8');
  assert.match(css, /a\.slip-done \{ text-decoration-style: double;/);
});

test('review R2-21: a link runs the handler it was given', async () => {
  installFakeDom();
  const container = document.createElement('div');
  const clicked = [];
  renderMarkedEssay(container, {
    paragraphs: [{ index: 0, text: 'I has a cat.' }],
    slips: [{
      id: 'x', paragraphIndex: 0, start: 2, end: 5, optional: false, category: 'subject-verb agreement', attempt: { state: 'open' },
    }],
  }, { onSlipLink: (item) => clicked.push(item.id) });
  await container.tag('a')[0].click();
  assert.deepEqual(clicked, ['x']);
});
