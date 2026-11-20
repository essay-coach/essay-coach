// Anonymiser for the one sentence that may go to the cloud (U1, claim K16).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  maskSentence, finalCheck, anonymizeSlip, parseEntities, entityPrompt, findEntitiesOnDevice, leakedEntities,
  TAGS, MAX_SENTENCE_CHARS,
} from '../public/js/anonymize.js';

const mask = (text, entities) => maskSentence(text, entities).text;

function slipIn(sentence, original, corrected, { offset = 0 } = {}) {
  const at = sentence.indexOf(original);
  return {
    start: offset + at,
    end: offset + at + original.length,
    original,
    corrected,
    category: 'verb tense',
    sentence: { text: sentence, start: offset, end: offset + sentence.length },
  };
}

test('contacts become [CONTACT]: email, web address, handle, phone number', () => {
  assert.equal(
    mask('Please write to rina.s@example.org, see https://example.org/rina or www.example.com, follow @rina_s, or call +62 812-5550-0199.'),
    'Please write to [CONTACT], see [CONTACT] or [CONTACT], follow [CONTACT], or call [CONTACT].',
  );
  assert.equal(mask('My page is rina-belajar.example.com and my number is 0812 5550 0199.'), 'My page is [CONTACT] and my number is [CONTACT].');
  assert.equal(mask('I wrote name@ on the form.'), 'I wrote [CONTACT] on the form.');
});

test('every token with a digit becomes [NUMBER], and a year becomes [YEAR]', () => {
  assert.equal(
    mask('In 2019 I scored 3.75 and paid Rp 2.500.000 for 2 courses.'),
    'In [YEAR] I scored [NUMBER] and paid [NUMBER] for [NUMBER] courses.',
  );
  assert.equal(mask('I got 85% in the 1990s test (2020/2021), my 3rd try.'), 'I got [NUMBER] in the [YEAR] test ([YEAR]), my [NUMBER] try.');
  assert.equal(mask('It cost USD 300 or $45.'), 'It cost [NUMBER] or [NUMBER].');
});

test('capitalised runs become [NAME], [INSTITUTION] or [PLACE]', () => {
  assert.equal(
    mask('My lecturer Budi Santoso from Universitas Cakra Nusantara visited PT Sinar Laut in Makassar.'),
    'My lecturer [NAME] from [INSTITUTION] visited [INSTITUTION] in [PLACE].',
  );
  assert.equal(
    mask('The Ministry of Education and Culture funded the University of the West.'),
    'The [INSTITUTION] funded the [INSTITUTION].',
  );
  assert.equal(mask("I stayed at Rina's house in Desa Sukamekar, East Nusa Tenggara."), "I stayed at [NAME]'s house in [PLACE], [PLACE].");
  assert.equal(mask('I flew from the UK to New Zealand with Siti binti Ahmad.'), 'I flew from the [PLACE] to [PLACE] with [NAME].');
});

test('the allow-list keeps I, months, weekdays and language names', () => {
  for (const sentence of [
    'On Monday in March I spoke English and Indonesian with my class.',
    "I'm sure that I've improved my Japanese since January.",
    'My GPA went up after I joined a STEM class.',
  ]) assert.equal(mask(sentence), sentence);
});

test('the first word of a sentence: masked unless it is a common starter that stands alone', () => {
  assert.equal(mask('Budi helped me.'), '[NAME] helped me.');
  assert.equal(mask('Many students helped me.'), 'Many students helped me.');
  assert.equal(mask('Will Thompson helped me.'), '[NAME] helped me.');
  assert.equal(mask('Dr. Will helped me.'), '[NAME] helped me.');
  assert.equal(mask('Bandung is my home.'), '[PLACE] is my home.');
  assert.equal(mask('In Bandung I studied hard.'), 'In [PLACE] I studied hard.');
  assert.equal(mask('I was late. Rina waited for me.'), 'I was late. [NAME] waited for me.');
  assert.equal(mask('I was late. Then we left.'), 'I was late. Then we left.');
  assert.equal(mask('She said, "Thank you for coming."'), 'She said, "Thank you for coming."');
});

test('place names and titles are found in lowercase too, but ordinary words stay', () => {
  assert.equal(mask('i was born in bandung, west java.'), 'i was born in [PLACE], [PLACE].');
  assert.equal(mask('my teacher pak slamet helped me.'), 'my teacher [NAME] helped me.');
  assert.equal(mask('I took a solo trip and hated rote learning.'), 'I took a solo trip and hated rote learning.');
  assert.equal(mask('I went to Solo by train.'), 'I went to [PLACE] by train.');
});

test('on-device layer: every returned string is masked wherever it occurs', async () => {
  const sentence = "my friend dewi and dewi's brother live in sukamekar.";
  assert.equal(mask(sentence), sentence); // the code layer alone misses lowercase names
  assert.equal(mask(sentence, ['Dewi', 'sukamekar', 'my', 'I', '', 7]), "my friend [NAME] and [NAME]'s brother live in [NAME].");

  assert.deepEqual(parseEntities('{"entities": [" dewi ", "", 3, "sukamekar"]}'), ['dewi', 'sukamekar']);
  assert.deepEqual(parseEntities('```json\n{"entities": []}\n```'), []);
  assert.throws(() => parseEntities('{"names": []}'), /did not return a list/);
  assert.throws(() => parseEntities('not json'));

  const prompts = [];
  let source = null;
  const model = {
    async generateContent(prompt) {
      prompts.push(prompt);
      return { response: { text: () => '{"entities": ["dewi"]}', inferenceSource: 'on_device' } };
    },
  };
  assert.deepEqual(await findEntitiesOnDevice(model, sentence, (reported) => { source = reported; }), ['dewi']);
  assert.equal(prompts[0], entityPrompt(sentence));
  assert.ok(prompts[0].endsWith(`Sentence: ${sentence}`));
  assert.equal(source, 'on_device');
});

test('final check: no digit, no "@", no capitalised word outside the allow-list', () => {
  assert.deepEqual(finalCheck('I met [NAME] in <<the>> [PLACE] in [YEAR], on a Monday.'), { ok: true, problems: [] });
  assert.deepEqual(finalCheck('I met Budi in <<the>> park.').problems, [{ text: 'Budi', tag: 'NAME' }]);
  assert.equal(finalCheck('I was <<born>> in 2001.').problems[0].text, '2001');
  assert.equal(finalCheck('Please write <<to>> me at rina@').problems[0].tag, 'CONTACT');
  assert.equal(finalCheck('<<Rina go>> to school.').ok, false);
  assert.equal(finalCheck('<<He go>> to school.').ok, true);
  // Tags are the only capitalised text in brackets that passes.
  for (const tag of TAGS) assert.equal(finalCheck(`I saw [${tag}] there.`).ok, true);
  assert.equal(finalCheck('I saw [BUDI] there.').ok, false);
});

test('anonymizeSlip marks the slip, and blocks a slip that touches a masked part', () => {
  const ok = anonymizeSlip(slipIn('Since 2021, I work at PT Sinar Laut in Makassar.', 'work', 'have worked', { offset: 40 }));
  assert.deepEqual([ok.blocked, ok.sentence], [false, 'Since [YEAR], I <<work>> at [INSTITUTION] in [PLACE].']);
  assert.equal(finalCheck(ok.sentence).ok, true);

  const first = anonymizeSlip(slipIn('he go to school every day.', 'he go', 'He goes'));
  assert.deepEqual([first.blocked, first.sentence], [false, '<<he go>> to school every day.']);

  const insertion = { ...slipIn('I went school with Rina.', 'school', 'to'), end: 7 };
  insertion.start = 7;
  assert.equal(anonymizeSlip(insertion).sentence, 'I went <<>>school with [NAME].');

  assert.equal(anonymizeSlip(slipIn('I was born in bandung.', 'bandung', 'Bandung')).reason, 'slip-personal');
  assert.equal(anonymizeSlip(slipIn('I study at the university of Indonesia.', 'university', 'University')).reason, 'fix-personal');
  // A string from the on-device layer blocks the slip in the same way.
  assert.equal(anonymizeSlip(slipIn('my friend dewi go to school.', 'dewi go', 'dewi goes'), ['dewi']).reason, 'slip-personal');
  assert.equal(anonymizeSlip(slipIn(`I ${'really '.repeat(70)}like it.`, 'like', 'liked')).reason, 'too-long');
  assert.ok(MAX_SENTENCE_CHARS <= 400);
  assert.equal(anonymizeSlip({ ...slipIn('I like it.', 'like', 'liked'), start: 50, end: 54 }).reason, 'range');
  for (const blocked of [anonymizeSlip(slipIn('I was born in bandung.', 'bandung', 'Bandung')), anonymizeSlip({})]) {
    assert.equal(blocked.blocked, true);
    assert.doesNotMatch(blocked.sentence, /<<|>>/);
  }
});

// ---- Claim K16: the 40 fictional sentences of public/test/pii_sentences.json ---------------------------

const SET_FILE = 'public/test/pii_sentences.json';
const SET_SHA256 = 'c96ad53469b93c56d07a69044286cb53b1c5dc1afb1fba79a8636af05cfb3cc9';

// Code layer alone. First run on Nov 19, 2026 (S01 to S30, rules untouched): 53 of 57 details.
// The numbers below are from after the code review of the same day, which changed the rules with those
// misses in view and added S31. The second review of that day added nine harder sentences (S32 to S40) and
// the rule for disguised emails. Until then the count was 57 of 68. On Nov 20 two rules were added for the
// two details that both layers had left readable in the test of Nov 19: the first name in S11 and the
// amount in S36. Those rules were written with S11 and S36 in view, so the count of 59 proves nothing about
// them; they have to be checked on the second set (pii_sentences_v2.json), which was not opened while the
// rules were written. The numbers guard against regressions; they are not a blind result.
// [details no longer readable, details labelled] per type.
const CODE_LAYER_RECALL = {
  person: [11, 17],
  school: [4, 5],
  organisation: [6, 6],
  village: [2, 4],
  city: [7, 7],
  province: [4, 4],
  country: [5, 5],
  year: [6, 6],
  amount: [7, 7],
  contact: [7, 7],
};

test('K16: the code layer alone leaves no digit and no contact in the 40 test sentences', (t) => {
  const raw = readFileSync(SET_FILE);
  assert.equal(createHash('sha256').update(raw).digest('hex'), SET_SHA256, 'the set changed: rebuild it and update the numbers');
  const { sentences, types } = JSON.parse(raw.toString('utf8'));
  assert.equal(sentences.length, 40);

  const recall = Object.fromEntries(types.map((type) => [type, [0, 0]]));
  const missed = [];
  for (const sentence of sentences) {
    const output = mask(sentence.text);
    assert.doesNotMatch(output, /\d/, sentence.id);
    assert.doesNotMatch(output, /@/, sentence.id);
    assert.equal(finalCheck(output).ok, true, sentence.id);
    assert.equal(mask(output.replace(/\[(\w+)\]/g, 'x')), output.replace(/\[(\w+)\]/g, 'x'), `${sentence.id}: a second pass finds nothing new`);
    const leaked = leakedEntities(output, sentence.entities);
    for (const entity of sentence.entities) {
      recall[entity.type][1] += 1;
      if (!leaked.includes(entity)) recall[entity.type][0] += 1;
    }
    missed.push(...leaked.map((entity) => `${sentence.id} ${entity.text} (${entity.type})`));
  }
  assert.deepEqual(recall.contact, [7, 7]);

  const totals = Object.values(recall).reduce(([a, b], [c, d]) => [a + c, b + d]);
  t.diagnostic(`code layer alone: ${totals[0]} of ${totals[1]} labelled details masked`);
  for (const [type, [masked, all]] of Object.entries(recall)) t.diagnostic(`  ${type}: ${masked} of ${all}`);
  t.diagnostic(`  still readable: ${missed.join('; ')}`);
  assert.deepEqual(recall, CODE_LAYER_RECALL);
  assert.deepEqual(totals, [59, 68]);
  // What the fixed rules still miss in this set: lowercase names without a title or cue word, the second
  // word of a lowercase name after a title, a lowercase village without a cue word, and a campus
  // abbreviation and a title that are not on the lists.
  assert.deepEqual(missed, [
    'S08 dewi (person)', 'S08 sukamekar (village)', 'S31 slamet riyadi (person)',
    'S32 rahmat (person)', 'S32 yuliana (person)', 'S33 lembah wangi (village)', 'S34 ucn (school)',
    'S39 rustam (person)', 'S40 wayan sudarma (person)',
  ]);
});

test('K16: strings from the on-device layer close the gaps the code layer leaves (stand-in model answers)', () => {
  const { sentences } = JSON.parse(readFileSync(SET_FILE, 'utf8'));
  // This shows that the code masks what the model returns. It says nothing about how often the real
  // on-device model returns these strings; that is measured on the test page.
  const standIn = {
    S08: ['dewi', 'sukamekar'], S11: ['Will'], S17: ['two million rupiah'], S31: ['slamet riyadi'],
    S32: ['rahmat', 'yuliana'], S33: ['lembah wangi'], S34: ['ucn'], S36: ['one and a half million rupiah'],
    S39: ['daeng rustam'], S40: ['wayan sudarma'],
  };
  for (const sentence of sentences) {
    const output = mask(sentence.text, standIn[sentence.id] ?? []);
    assert.deepEqual(leakedEntities(output, sentence.entities), [], sentence.id);
  }
});

// ---- Fixes from the code review of Nov 19, 2026 --------------------------------------------------------

test('review R3-03: numbers and dates written in words are masked, common words stay', () => {
  assert.equal(mask('I was twenty years old in two thousand nineteen.'), 'I was [NUMBER] years old in [NUMBER].');
  assert.equal(mask('My brother is thirty-five now.'), 'My brother is [NUMBER] now.');
  assert.equal(mask('I was born on the seventeenth of August.'), 'I was born on the [NUMBER] of [NUMBER].');
  assert.equal(mask('We arrived on 17 August and left in May.'), 'We arrived on [NUMBER] [NUMBER] and left in May.');
  assert.equal(mask('My uncle lent me two million rupiah.'), 'My uncle lent me [NUMBER].');
  assert.equal(mask('ayah saya bekerja dua puluh tahun.'), 'ayah saya bekerja [NUMBER] tahun.');
  const plain = 'One of my goals is to teach, and first I need a degree.';
  assert.equal(mask(plain), plain);
  assert.equal(finalCheck('I am <<twenty>> years old.').ok, false);
});

test('review R3-02 and R3-04: titles in any letter case, cue words and campus abbreviations', () => {
  assert.equal(mask('Mbak dewi helped me.'), '[NAME] helped me.');
  assert.equal(mask('Professor budi taught me.'), '[NAME] taught me.');
  assert.equal(mask('my uncle bang ucok sells fruit.'), 'my uncle [NAME] sells fruit.');
  // Only the first word after a chain of titles is masked. The second name is left to the on-device layer.
  assert.equal(mask('we visited kyai haji ahmad dahlan.'), 'we visited [NAME] dahlan.');
  assert.equal(mask('i grew up in desa suka maju near the river.'), 'i grew up in [PLACE] near the river.');
  assert.equal(mask('the village of suka maju has no clinic.'), 'the village of [PLACE] has no clinic.');
  assert.equal(mask('a boy named ucok taught me chess.'), 'a boy named [NAME] taught me chess.');
  assert.equal(mask('people call me ucok at home.'), 'people call me [NAME] at home.');
  assert.equal(mask('i studied at ugm for a year.'), 'i studied at [INSTITUTION] for a year.');
  const ordinary = 'I called my mother every week.';
  assert.equal(mask(ordinary), ordinary);
});

test('review R3-05: a month name stays only where it reads as a month', () => {
  assert.equal(mask('My sister May and my friend April came.'), 'My sister [NAME] and my friend [NAME] came.');
  assert.equal(mask('In May I joined the club.'), 'In May I joined the club.');
});

// ---- Fixes of Nov 20, 2026: the two details that stayed readable in the test of Nov 19 -----------------
// The sentences below were written for these tests. None of them comes from a test set.

// Each pair is [sentence, expected output]. The final check must flag the sentence and pass the output,
// because that check decides whether a sentence may be sent.
function assertMasked(pairs) {
  for (const [sentence, expected] of pairs) {
    assert.equal(mask(sentence), expected);
    assert.equal(finalCheck(sentence).ok, false, `the final check flags: ${sentence}`);
    assert.equal(finalCheck(expected).ok, true, `the final check passes: ${expected}`);
  }
}

function assertUntouched(sentences) {
  for (const sentence of sentences) {
    assert.equal(mask(sentence), sentence);
    assert.equal(finalCheck(sentence).ok, true, sentence);
  }
}

test('a starter that is also a first name is masked when the next words show a person', () => {
  assertMasked([
    ['Will was a volunteer at the reading club.', '[NAME] was a volunteer at the reading club.'],
    ['Will, my host brother, cooked for us every night.', '[NAME], my host brother, cooked for us every night.'],
    ["Will's advice changed my plan.", "[NAME]'s advice changed my plan."],
    ['Will and I shared one small desk.', '[NAME] and I shared one small desk.'],
    ['Will and Budi carried the boxes.', '[NAME] and [NAME] carried the boxes.'],
    ['Will often said that mistakes are normal.', '[NAME] often said that mistakes are normal.'],
    ['Will encouraged me to apply again.', '[NAME] encouraged me to apply again.'],
    ["Will didn't laugh at my accent.", "[NAME] didn't laugh at my accent."],
    ['Will knows every street in the old town.', '[NAME] knows every street in the old town.'],
    ['I was nervous. Will smiled.', 'I was nervous. [NAME] smiled.'],
    ['"Will was right," my mother said.', '"[NAME] was right," my mother said.'],
    ['Can was a quiet student from another class.', '[NAME] was a quiet student from another class.'],
    ['An taught me how to cook rice.', '[NAME] taught me how to cook rice.'],
    ['Do helped us carry the books.', '[NAME] helped us carry the books.'],
  ]);
  // A slip in the verb next to the name can still be explained: the name is masked, the slip is not.
  const slip = anonymizeSlip(slipIn('Will teached me to swim.', 'teached', 'taught'));
  assert.deepEqual([slip.blocked, slip.sentence], [false, '[NAME] <<teached>> me to swim.']);
});

test('the same starters stay as ordinary words, and so does any other starter in front of a verb', () => {
  assertUntouched([
    // A helping verb with its subject after it, and "An" with its noun.
    'Will you read my essay before the deadline?',
    'Will students in my village have a library one day?',
    'Can education change a whole family?',
    'Do tell me what you think.',
    'An old teacher told me to keep writing.',
    // Close to a trigger: the plain verb form, a describing word that ends in "ed", "and" with a noun.
    'Will never forget that day.',
    'Will improved roads change my village?',
    'Can retired teachers still help at school?',
    'Do educated women earn more in my town?',
    'Will and courage kept me going.',
    'An often told story in my village is about a tiger.',
    // Starters that are not on NAME_STARTERS, in front of the same verbs or a comma.
    'Education was the only way out for my family.',
    'Teachers told me that I should apply.',
    'Everyone said that the test was hard.',
    'Life taught me to be patient.',
    'One was a teacher and the other was a farmer.',
    'However, my parents had other plans.',
    'So, my mother asked me to stay.',
  ]);
});

test('an amount with a fraction is masked as one amount, with its currency word', () => {
  assertMasked([
    ['My father earned two and a quarter million rupiah a month.', 'My father earned [NUMBER] a month.'],
    ['We paid half a million rupiah for the bus.', 'We paid [NUMBER] for the bus.'],
    ['The loan was a million and a half.', 'The loan was a [NUMBER].'],
    ['I sent three quarters of my salary to my family.', 'I sent [NUMBER] of my salary to my family.'],
    ['The fee was three quarters of a million rupiah.', 'The fee was [NUMBER].'],
    ['I saved one and a half thousand dollars in a year.', 'I saved [NUMBER] in a year.'],
    ['She waited one and a half years for the letter.', 'She waited [NUMBER] years for the letter.'],
    ['My rent was two and half million rupiah.', 'My rent was [NUMBER].'],
    ['It cost one-and-a-half million rupiah.', 'It cost [NUMBER].'],
    ['One third of the village has no clean water.', '[NUMBER] of the village has no clean water.'],
    ['Half a million rupiah was all we had.', '[NUMBER] was all we had.'],
    ['He borrowed 2 and a half million rupiah.', 'He borrowed [NUMBER].'],
    ['The price is one point five million rupiah.', 'The price is [NUMBER].'],
    ['gaji ayah saya satu setengah juta rupiah.', 'gaji ayah saya [NUMBER].'],
  ]);
});

test('ordinary phrases with a fraction or a number word are not changed by the fraction rule', () => {
  assertUntouched([
    'Half of my classmates left school early.',
    'A quarter of the class came late.',
    'In the first half of March I studied at home.',
    'The third quarter of the school year was the hardest.',
    'We waited half an hour for the bus.',
    'I worked there for a year and a half.',
    'I tried a second and a third time.',
    'It was the one and only chance I had.',
    'My point of view changed that day.',
  ]);
  // The number word was masked before; the words next to it stay.
  assert.equal(mask('At one point three of us shared one book.'), 'At one point [NUMBER] of us shared one book.');
  assert.equal(mask('I graduated in 2020 and half of my friends moved away.'), 'I graduated in [YEAR] and half of my friends moved away.');
  assert.equal(mask('I was twelve and a third of my class was older.'), 'I was [NUMBER] and a third of my class was older.');
  assert.equal(mask('I was twelve and half my friends had left school.'), 'I was [NUMBER] and half my friends had left school.');
});
