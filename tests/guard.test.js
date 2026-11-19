// Tests for public/js/guard.js. Run with: npm test (Node 20+, no dependencies).
// The paragraphs are the team's fictional test paragraphs. The model answers marked "device run" are real
// outputs of the on-device model from the internal run of Nov 19, 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEdits } from '../public/js/edits.js';
import { cleanModelText, guardCorrection, isSpellingVariant, GUARD_LIMITS } from '../public/js/guard.js';

const P03 = 'I graduated from university in 2024 with a degree in civil engineering. Since then, I am working as a '
  + 'site engineer for a small construction company. I have learn that many bridges in rural area are not designed '
  + 'for heavy rain.';
// Device run, prompt v2, run 3: half a sentence is gone.
const P03_RAW = '{"corrected": "I graduated from university in 2024 with a degree in civil engineering. Since then, '
  + 'I have learned that many bridges in rural areas are not designed for heavy rain."}';

const P19 = 'My research interest is in the field of food security. In my village, farmers often loses their rice '
  + 'harvest because of floods. I want to develop an early warning system that send simple message to farmers '
  + 'before heavy rain.';
const P19_FIXED = 'My research interest is in the field of food security. In my village, farmers often lose their rice '
  + 'harvest because of floods. I want to develop an early warning system that sends a simple message to farmers '
  + 'before heavy rain.';
// Device run, prompt v1, run 1: the answer starts with a bold label.
const P19_RAW = `**Corrected paragraph:**\n\n${P19_FIXED}`;

const P07 = 'After graduating, I worked at a non-profit organisation that supports women farmers. I organised training '
  + 'programmes on soil health and helped forty families sell their harvest online. This experience showed me that '
  + 'good policy must be tested in the field.';
// Device run, prompt v1: British spelling changed to American spelling in a paragraph without errors.
const P07_RAW = 'After graduating, I worked at a non-profit organization that supports women farmers. I organized '
  + 'training programs on soil health and helped forty families sell their harvest online. This experience showed '
  + 'me that good policy must be tested in the field.';

const P21 = "My long-term goal is to build a training centre for young farmers in my region. The centre will teach "
  + "practical skills, such as soil testing and simple bookkeeping. A master's degree in agricultural economics "
  + 'will give me the knowledge to plan it well.';
const P21_RAW = P21.replace('training centre', 'training center').replace('The centre', 'The center');

const pairs = (edits) => edits.map((e) => [e.original, e.corrected]);
const reasons = (result) => result.dropped.map((d) => d.reason);

test('cleanModelText removes labels, emphasis, code fences, JSON wrappers and wrapping quotes', () => {
  assert.equal(cleanModelText(P19_RAW), P19_FIXED);
  assert.equal(cleanModelText('Corrected paragraph: I like tea.'), 'I like tea.');
  assert.equal(cleanModelText("Sure! Here's the corrected paragraph:\nI like tea."), 'I like tea.');
  assert.equal(cleanModelText('Here is my answer for you:\n\nI like tea.'), 'I like tea.');
  assert.equal(cleanModelText('```json\n{"corrected": "I like tea."}\n```'), 'I like tea.');
  assert.equal(cleanModelText('```\nI like tea.\n```'), 'I like tea.');
  assert.equal(cleanModelText('{"corrected": "She said \\"yes\\" twice."}'), 'She said "yes" twice.');
  assert.equal(cleanModelText('{"corrected": "I like tea."}\n\nNote: one verb was fixed.'), 'I like tea.');
  assert.equal(cleanModelText('"I like tea."'), 'I like tea.');
  assert.equal(cleanModelText('“I like tea.”'), 'I like tea.');
  assert.equal(cleanModelText('This experience **makes** me *very* happy.'), 'This experience makes me very happy.');
  assert.equal(cleanModelText('I like tea.\n\nChanges made: "likes" became "like".'), 'I like tea.');
  assert.equal(cleanModelText('  I like tea.\r\n'), 'I like tea.');
});

test('cleanModelText keeps quotes and stars that belong to the text', () => {
  assert.equal(cleanModelText('"Never give up," my father said. "Try again."'), '"Never give up," my father said. "Try again."');
  assert.equal(cleanModelText('We scored 5 * 3 points.'), 'We scored 5 * 3 points.');
  assert.equal(cleanModelText("The farmers' harvest was good."), "The farmers' harvest was good.");
});

test('cleanModelText never throws and returns an empty string for unusable input', () => {
  for (const bad of [null, undefined, 42, {}, [], '', '   ', '{"corrected": "cut off', '{"other": 1}', '```\n```']) {
    assert.equal(cleanModelText(bad), '');
  }
  assert.equal(cleanModelText({ corrected: 'I like tea.' }), 'I like tea.');
});

test('G1: a deleted half sentence is dropped and the other fixes stay (device run P03)', () => {
  const result = guardCorrection(P03, P03_RAW);
  assert.equal(result.action, 'trimmed');
  assert.deepEqual(reasons(result), ['content-deletion']);
  assert.match(result.dropped[0].edit.original, /^am working as a site engineer .* company\. I$/);
  assert.deepEqual(pairs(result.edits), [['learn', 'learned'], ['area', 'areas']]);
  assert.equal(result.text, P03.replace('have learn', 'have learned').replace('rural area', 'rural areas'));
});

test('a leading "**Corrected paragraph:**" label is not an edit (device run P19)', () => {
  const result = guardCorrection(P19, P19_RAW);
  assert.equal(result.action, 'ok');
  assert.deepEqual(result.dropped, []);
  assert.deepEqual(pairs(result.edits), [['loses', 'lose'], ['send', 'sends a']]);
  assert.equal(result.text, P19_FIXED);
});

test('G3: British spelling is kept (device runs P07 and P21)', () => {
  const p07 = guardCorrection(P07, P07_RAW);
  assert.equal(p07.action, 'trimmed');
  assert.equal(p07.text, P07);
  assert.deepEqual(p07.edits, []);
  assert.deepEqual(p07.dropped.map((d) => [d.edit.original, d.edit.corrected, d.reason]), [
    ['organisation', 'organization', 'spelling-variant'],
    ['organised', 'organized', 'spelling-variant'],
    ['programmes', 'programs', 'spelling-variant'],
  ]);
  const p21 = guardCorrection(P21, P21_RAW);
  assert.equal(p21.text, P21);
  assert.deepEqual(p21.dropped.map((d) => [d.edit.original, d.edit.corrected]), [['centre', 'center'], ['centre', 'center']]);
});

test('G3 works in both directions and next to a real fix', () => {
  const result = guardCorrection('The color of our logo show my favorite idea.', 'The colour of our logo shows my favourite idea.');
  assert.equal(result.text, 'The color of our logo shows my favorite idea.');
  assert.deepEqual(pairs(result.edits), [['show', 'shows']]);
  assert.deepEqual(reasons(result), ['spelling-variant', 'spelling-variant']);
});

test('spelling families are recognised in either direction', () => {
  const variants = [
    ['organise', 'organize'], ['Organisation', 'Organization'], ['realised', 'realized'], ['analysing', 'analyzing'],
    ['colour', 'color'], ['neighbourhood', 'neighborhood'], ['favourite', 'favorite'], ['behavioural', 'behavioral'],
    ['centre', 'center'], ['centres', 'centers'], ['kilometres', 'kilometers'], ['theatre', 'theater'],
    ['catalogue', 'catalog'], ['dialogues', 'dialogs'], ['travelled', 'traveled'], ['modelling', 'modeling'],
    ['counsellor', 'counselor'], ['defence', 'defense'], ['practised', 'practiced'], ['programme', 'program'],
    ['programmes', 'programs'], ['odour', 'odor'], ['practising', 'practicing'], ['learnt', 'learned'],
    ['enrolment', 'enrollment'], ['grey', 'gray'], ['per cent', 'percent'], ['towards', 'toward'],
  ];
  for (const [british, american] of variants) {
    assert.equal(isSpellingVariant(british, american), true, `${british} -> ${american}`);
    assert.equal(isSpellingVariant(american, british), true, `${american} -> ${british}`);
  }
});

test('real spelling and grammar fixes are not mistaken for spelling variants', () => {
  const fixes = [
    ['realy', 'really'], ['finaly', 'finally'], ['untill', 'until'], ['smaler', 'smaller'], ['filed', 'filled'],
    ['controled', 'controlled'], ['for', 'four'], ['your', 'you'], ['sence', 'sense'], ['absense', 'absence'],
    ['advize', 'advise'], ['surprize', 'surprise'], ['prise', 'prize'], ['tire', 'tier'], ['english', 'English'],
    ['organisation', 'Organization'], ['organise', 'organised'], ['learn', 'learned'], ['centre', 'central'],
    ['program', 'programs'], ['', 'the'], ['color', ''], ['color', 'color'],
  ];
  for (const [from, to] of fixes) assert.equal(isSpellingVariant(from, to), false, `${from} -> ${to}`);
});

test('G2: an added sentence is dropped as a rewrite', () => {
  const original = 'My village have one school. I walks there every day.';
  const answer = 'My village has one school. I walk there every day. This shows how determined I am to learn.';
  const result = guardCorrection(original, answer);
  assert.equal(result.action, 'trimmed');
  assert.deepEqual(reasons(result), ['rewrite']);
  assert.equal(result.text, 'My village has one school. I walk there every day.');
});

test('G1 and G2 count net words, so a small swap or a three-word insert passes', () => {
  assert.equal(GUARD_LIMITS.deletionWords, 3);
  assert.equal(GUARD_LIMITS.insertionWords, 4);
  const base = 'Since then I am working in a small clinic near the river and I enjoy it very much.';
  const twoGone = guardCorrection(`${base} It is really very nice.`, `${base} It is nice.`);
  assert.equal(twoGone.action, 'ok');
  const threeGone = guardCorrection(`${base} It is really very very nice.`, `${base} It is nice.`);
  assert.deepEqual(reasons(threeGone), ['content-deletion']);
  const threeAdded = guardCorrection(`${base} It is nice.`, `${base} It is nice to work there.`);
  assert.equal(threeAdded.action, 'ok');
  const fourAdded = guardCorrection(`${base} It is nice.`, `${base} It is nice to work there daily.`);
  assert.deepEqual(reasons(fourAdded), ['rewrite']);
});

test('G4: a rewritten paragraph is rejected and the original is kept', () => {
  const original = 'I want to study public health because my village has no clinic and many people get sick.';
  const answer = 'My goal is studying community medicine since our town lacks a hospital and numerous residents fall ill.';
  const result = guardCorrection(original, answer);
  assert.equal(result.action, 'rejected');
  assert.equal(result.reason, 'too-many-changes');
  assert.equal(result.text, original);
  assert.deepEqual(result.edits, []);
});

test('G4: an empty or unreadable answer is rejected and nothing throws', () => {
  for (const bad of [null, undefined, '', '   ', 42, {}, '{"corrected": "cut off', '{"corrected": ""}', '``````']) {
    const result = guardCorrection(P03, bad);
    assert.equal(result.action, 'rejected');
    assert.equal(result.reason, 'empty-or-unreadable');
    assert.equal(result.text, P03);
    assert.deepEqual(result.edits, []);
  }
  for (const odd of [null, undefined, 42, {}]) {
    const result = guardCorrection(odd, 'Some text.');
    assert.equal(typeof result.text, 'string');
    assert.ok(['ok', 'trimmed', 'rejected'].includes(result.action));
  }
});

test('an unchanged paragraph passes with no edits', () => {
  const result = guardCorrection(P21, `{"corrected": ${JSON.stringify(P21)}}`);
  assert.deepEqual(result, { text: P21, edits: [], dropped: [], action: 'ok', reason: null });
});

test('the returned text is always the original plus the returned edits', () => {
  for (const [original, raw] of [[P03, P03_RAW], [P19, P19_RAW], [P07, P07_RAW], [P21, P21_RAW]]) {
    const result = guardCorrection(original, raw);
    assert.equal(applyEdits(original, result.edits, result.edits.map((e) => e.id)), result.text);
    assert.equal(applyEdits(original, result.edits, []), original);
  }
});

test("quotes and labels in the writer's own text are not stripped from the answer", () => {
  const quoted = '"Never stop learn," my teacher said.';
  const result = guardCorrection(`"${quoted.slice(1, -1)}"`, '"Never stop learning," my teacher said.');
  assert.equal(result.action, 'ok');
  const letter = '"I wants to study abroad."';
  assert.equal(guardCorrection(letter, '"I want to study abroad."').text, '"I want to study abroad."');
  const listed = 'My goals:\nI wants to teach.';
  assert.equal(guardCorrection(listed, 'My goals:\nI want to teach.').text, 'My goals:\nI want to teach.');
});

// ---- Fixes from the code review of Nov 19, 2026 ------------------------------------------------------------

test('G5: a moved phrase is dropped as a pair and never doubled (review R1-01)', () => {
  const original = 'Last year I with my friends started a reading club in our village.';
  const result = guardCorrection(original, 'Last year I started a reading club with my friends in our village.');
  assert.equal(result.action, 'trimmed');
  assert.equal(result.text, original);
  assert.deepEqual(result.edits, []);
  assert.ok(reasons(result).includes('moved-phrase') || reasons(result).includes('rewrite'));

  // A two-word move passes G1 and G2, so both halves stay and the writer decides.
  const short = 'I every day walk to school with my sister and we talk about our plans for the future.';
  const moved = 'I walk to school every day with my sister and we talk about our plans for the future.';
  const kept = guardCorrection(short, moved);
  assert.equal(kept.action, 'ok');
  assert.equal(kept.text, moved);
});

test('G5: a partly rewritten sentence is left as the writer wrote it (review R1-02)', () => {
  const answer = 'I graduated from university in 2024 with a degree in civil engineering. Since then, I have been '
    + 'working as a site engineer for a small construction company. I have learned that the government should build '
    + 'stronger roads which will connect every village in rural areas are not designed for heavy rain.';
  const result = guardCorrection(P03, answer);
  assert.equal(result.action, 'trimmed');
  assert.equal(result.text, P03.replace('I am working', 'I have been working'));
  assert.ok(reasons(result).includes('rewrite'));
  assert.ok(reasons(result).includes('rewritten-sentence'));
});

test('G6: openers and notes of the model are not edits (review R1-03)', () => {
  const clean = 'My village has one school. I walk there every day.';
  const answers = [`Sure! ${clean}`, `Okay, ${clean}`, `Here you go: ${clean}`, `${clean} No errors.`,
    `${clean} (No errors found.)`, `{"corrected": "${clean} (1 error fixed)"}`];
  for (const answer of answers) {
    const result = guardCorrection(clean, answer);
    assert.equal(result.text, clean, answer);
    assert.deepEqual(result.edits, [], answer);
    assert.deepEqual(reasons(result), ['model-note'], answer);
  }
  // The writer's text has a title line of its own: the model's label in front of it is still removed.
  const titled = 'Personal statement:\nI wants to teach.';
  assert.equal(guardCorrection(titled, `Corrected paragraph:\n${titled.replace('wants', 'want')}`).text, 'Personal statement:\nI want to teach.');
  const labelled = 'Answer: I wants to teach.';
  assert.equal(guardCorrection(labelled, 'Corrected paragraph: Answer: I want to teach.').text, 'Answer: I want to teach.');
});

test('G7: a changed number or a changed negation is dropped (review R1-04)', () => {
  const answer = P03.replace('2024', '2014').replace('are not designed', 'are designed').replace('have learn', 'have learned');
  const result = guardCorrection(P03, answer);
  assert.equal(result.text, P03.replace('have learn', 'have learned'));
  assert.deepEqual(reasons(result), ['meaning-change', 'meaning-change']);
  // A negation that is corrected, not removed, passes.
  assert.equal(guardCorrection('I am happy because she do not gives up easily in her work.',
    "I am happy because she doesn't give up easily in her work.").action, 'ok');
});

test('G4: a short text can still be corrected, but not rewritten (review R1-05)', () => {
  assert.equal(guardCorrection('He have two cat.', 'He has two cats.').text, 'He has two cats.');
  const eight = guardCorrection("She don't has many book in she house.", "She doesn't have many books in her house.");
  assert.equal(eight.action, 'ok');
  assert.equal(eight.text, "She doesn't have many books in her house.");
  assert.equal(guardCorrection('He have two cat.', 'They own three dogs.').reason, 'too-many-changes');
});

test('G4: a short text full of slips is still corrected (review R2-17)', () => {
  const result = guardCorrection('i live in indonesia since 2020', 'I have lived in Indonesia since 2020.');
  assert.equal(result.action, 'ok');
  assert.equal(result.text, 'I have lived in Indonesia since 2020.');
  assert.equal(guardCorrection('i live in indonesia since 2020', "I've lived in Indonesia since 2020.").action, 'ok');
});

test('G3 reads possessives and more word families (review R1-06)', () => {
  const variants = [
    ['organisational', 'organizational'], ["organisation's", "organization's"], ["programme's", "program's"],
    ["neighbours'", "neighbors'"], ['favouritism', 'favoritism'], ['judgements', 'judgments'],
    ['enrolments', 'enrollments'], ['skilfully', 'skillfully'], ['sceptic', 'skeptic'],
    ['manoeuvring', 'maneuvering'], ['focussed', 'focused'], ['colourise', 'colorize'], ['aeroplane', 'airplane'],
    ['draught', 'draft'], ['well-organised', 'well-organized'], ['Organisation’s', "Organization's"],
  ];
  for (const [british, american] of variants) {
    assert.equal(isSpellingVariant(british, american), true, `${british} -> ${american}`);
    assert.equal(isSpellingVariant(american, british), true, `${american} -> ${british}`);
  }
  const possessive = guardCorrection("Our organisation's programme help forty families in the village every year.",
    "Our organization's program helps forty families in the village every year.");
  assert.equal(possessive.text, "Our organisation's programme helps forty families in the village every year.");
  assert.deepEqual(reasons(possessive), ['spelling-variant', 'spelling-variant']);
});

test("G3 keeps the writer's spelling inside a larger edit (review R1-06)", () => {
  const attached = guardCorrection('Last year I organised workshop for the farmers in my village.',
    'Last year I organized a workshop for the farmers in my village.');
  assert.equal(attached.text, 'Last year I organised a workshop for the farmers in my village.');
  assert.deepEqual(pairs(attached.edits), [['organised', 'organised a']]);
  assert.equal(attached.action, 'ok');
  // The capital letter is a real fix, the spelling switch is not.
  const capital = guardCorrection('organisation of the event take two months in my village.',
    'Organization of the event took two months in my village.');
  assert.equal(capital.text, 'Organisation of the event took two months in my village.');
  // The writer's American spelling is kept the same way.
  const american = guardCorrection('We color map of the village for the children every month.',
    'We colour a map of the village for the children every month.');
  assert.equal(american.text, 'We color a map of the village for the children every month.');
});

test('G3 does not drop real fixes that look like spelling variants (review R1-07)', () => {
  const fixes = [
    ['forwards', 'forward'], ['backwards', 'backward'], ['authour', 'author'], ['parametre', 'parameter'],
    ['sunrize', 'sunrise'], ['surmize', 'surmise'], ['capsise', 'capsize'], ['practise', 'practice'],
    ['practice', 'practise'], ['licence', 'license'], ['license', 'licence'], ['devor', 'devour'],
    ['diametre', 'diameter'], ['humourous', 'humorous'],
  ];
  for (const [from, to] of fixes) assert.equal(isSpellingVariant(from, to), false, `${from} -> ${to}`);
  const forward = guardCorrection('I look forwards to learning more.', 'I look forward to learning more.');
  assert.equal(forward.text, 'I look forward to learning more.');
  assert.equal(forward.action, 'ok');
  const noun = guardCorrection('I need more practise before I take the licence test in my town next year.',
    'I need more practice before I take the license test in my town next year.');
  assert.deepEqual(pairs(noun.edits), [['practise', 'practice'], ['licence', 'license']]);
});

test('letters with accents are words, not punctuation (review R1-11)', () => {
  const result = guardCorrection('My résumé and my café job shows my naïve start.', 'My résumé and my café job show my naïve start.');
  assert.equal(result.action, 'ok');
  assert.deepEqual(pairs(result.edits), [['shows', 'show']]);
  // Four words and one changed word. With every accented letter read as punctuation, the word counts of
  // G1, G2 and G4 were wrong.
  assert.equal(guardCorrection('Sí, mañana está aquí.', 'Sí, mañana estará aquí.').text, 'Sí, mañana estará aquí.');
});
