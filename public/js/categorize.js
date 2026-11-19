// Rule-based error category for one edit. Plain code, no model call: the label is instant, repeatable and
// costs no inference. The rules look at the edit and at the word before and after it. They are general
// English rules with small word lists, so some edits end up as "other" or in a neighbouring category.
import { isSpellingVariant } from './guard.js';

export const CATEGORY_LIST = [
  'punctuation', 'capitalization', 'spelling', 'article', 'preposition', 'noun number',
  'subject-verb agreement', 'verb form', 'verb tense', 'word order', 'other',
];

export const CATEGORY_LABELS = {
  punctuation: 'Punctuation',
  capitalization: 'Capitalization',
  spelling: 'Spelling',
  article: 'Articles',
  preposition: 'Prepositions',
  'noun number': 'Noun number',
  'subject-verb agreement': 'Subject-verb agreement',
  'verb form': 'Verb form',
  'verb tense': 'Verb tense',
  'word order': 'Word order',
  other: 'Other',
};

const set = (list) => new Set(list.split(' '));

const ARTICLES = set('a an the');
const PREPOSITIONS = set('in on at to for of with by from about into onto over under between among during since through across toward towards within without before after around against upon than as');
const CONJUNCTIONS = set('and but so or because');
const BE = set('am is are was were be been being');
const HAVE = set('have has had');
const DO = set('do does did');
const MODALS = set('will would can could shall should may might must');
const AUXILIARIES = new Set([...BE, ...HAVE, ...DO, ...MODALS]);
const FORM_TRIGGERS = new Set([...AUXILIARIES, 'to']);
const AGREEMENT_PAIRS = [
  ['is', 'are'], ['was', 'were'], ['has', 'have'], ['does', 'do'], ['am', 'is'], ['am', 'are'],
  ["isn't", "aren't"], ["wasn't", "weren't"], ["hasn't", "haven't"], ["doesn't", "don't"],
];
const DETERMINERS = set('a an the this these those my your his her its our their many much several some any few fewer more most all both each every another other various different no of one two three four five six seven eight nine ten numerous multiple certain such');
const SUBJECT_PRONOUNS = set('i you we they he she it who');
const ADVERBS = set('always often also never usually still really just sometimes already not only now ever even');
const VERB_FOLLOWERS = set('me him her us them a an the to that my our their his its your how what why it this these those not');
const OBJECT_PRONOUNS = set('me him us them');
const NOUN_FOLLOWERS = new Set([...AUXILIARIES, ...PREPOSITIONS, 'and', 'or', 'that', 'which', 'who', '']);

// base form -> [past, past participle]
const IRREGULAR = new Map((
  'become became become|begin began begun|break broke broken|bring brought brought|build built built|'
  + 'buy bought bought|catch caught caught|choose chose chosen|come came come|cost cost cost|cut cut cut|'
  + 'draw drew drawn|drink drank drunk|drive drove driven|eat ate eaten|fall fell fallen|feel felt felt|'
  + 'fight fought fought|find found found|fly flew flown|forget forgot forgotten|get got gotten|'
  + 'give gave given|go went gone|grow grew grown|hear heard heard|hold held held|keep kept kept|'
  + 'know knew known|lead led led|leave left left|lose lost lost|make made made|mean meant meant|'
  + 'meet met met|pay paid paid|put put put|read read read|ride rode ridden|rise rose risen|run ran run|'
  + 'say said said|see saw seen|sell sold sold|send sent sent|set set set|show showed shown|'
  + 'sing sang sung|sit sat sat|sleep slept slept|speak spoke spoken|spend spent spent|'
  + 'stand stood stood|swim swam swum|take took taken|teach taught taught|tell told told|'
  + 'think thought thought|understand understood understood|wear wore worn|win won won|'
  + 'write wrote written'
).split('|').map((row) => {
  const [base, past, participle] = row.split(' ');
  return [base, [past, participle]];
}));
const PAST_TO_BASE = new Map();
for (const [base, forms] of IRREGULAR) for (const form of forms) if (!PAST_TO_BASE.has(form)) PAST_TO_BASE.set(form, base);

const REGULAR_VERBS = set('want need help work live study learn believe hope plan require provide include allow motivate inspire depend offer create improve develop support focus play start continue change use try apply join decide realize realise graduate volunteer participate contribute achieve receive deserve encourage manage organize organise solve face explain discuss prepare finish complete return move visit travel share serve train practice practise love like enjoy look seem appear happen ask answer call talk walk watch wait open close follow remember consider expect increase reduce affect influence involve research design handle aim wish intend collect gather attend enter pass earn save');
// Words from the list above that are also common nouns: the neighbouring words decide.
const NOUN_OR_VERB = set('work study plan need help hope support focus play start change use offer design research aim wish visit travel share practice love look answer call talk walk watch increase influence return move face train volunteer graduate');

const IRREGULAR_PLURALS = new Map(Object.entries({
  child: 'children', man: 'men', woman: 'women', person: 'people', foot: 'feet', tooth: 'teeth',
  mouse: 'mice', life: 'lives', knife: 'knives', wife: 'wives', leaf: 'leaves', half: 'halves',
  shelf: 'shelves', analysis: 'analyses', thesis: 'theses', crisis: 'crises', phenomenon: 'phenomena',
  criterion: 'criteria', curriculum: 'curricula', this: 'these', that: 'those',
}));

const WORDS = /[A-Za-z]+(?:['’][A-Za-z]+)*|\d+/g;
const wordsOf = (text) => String(text ?? '').match(WORDS) ?? [];
const lower = (word) => word.toLowerCase().replace('’', "'");

function sameWords(a, b) {
  return a.length === b.length && [...a].sort().join(' ') === [...b].sort().join(' ');
}

// Drops the words both sides start with and end with. What is left is the real change.
function residual(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  return [a.slice(head, a.length - tail), b.slice(head, b.length - tail)];
}

function context(edit, text) {
  const source = String(text ?? '');
  const before = wordsOf(source.slice(0, edit.start ?? 0)).map(lower);
  const after = source.slice(edit.end ?? 0).match(/^\s*([A-Za-z]+(?:['’][A-Za-z]+)*|\S)/);
  const next = after ? lower(after[1]) : '';
  const prev = before.at(-1) ?? '';
  return {
    prev,
    next: /^[a-z]/.test(next) ? next : '',
    // The word that governs the verb: skip one adverb ("have never see").
    governor: ADVERBS.has(prev) ? before.at(-2) ?? '' : prev,
  };
}

const isDoubled = (stem) => stem.length > 2 && stem.at(-1) === stem.at(-2);

function stems(word) {
  const out = new Set([word]);
  if (PAST_TO_BASE.has(word)) out.add(PAST_TO_BASE.get(word));
  if (word.length > 4 && word.endsWith('ies')) out.add(`${word.slice(0, -3)}y`);
  if (word.length > 3 && word.endsWith('es')) out.add(word.slice(0, -2));
  if (word.length > 2 && word.endsWith('s') && !word.endsWith('ss')) out.add(word.slice(0, -1));
  if (word.length > 4 && word.endsWith('ied')) out.add(`${word.slice(0, -3)}y`);
  if (word.length > 3 && word.endsWith('ed')) {
    const stem = word.slice(0, -2);
    out.add(stem);
    out.add(word.slice(0, -1));
    if (isDoubled(stem)) out.add(stem.slice(0, -1));
  }
  if (word.length > 4 && word.endsWith('ing')) {
    const stem = word.slice(0, -3);
    out.add(stem);
    out.add(`${stem}e`);
    if (isDoubled(stem)) out.add(stem.slice(0, -1));
  }
  return out;
}

function sharedBase(a, b) {
  const other = stems(b);
  const common = [...stems(a)].filter((stem) => other.has(stem));
  if (common.length === 0) return null;
  return common.sort((x, y) => y.length - x.length)[0];
}

function formOf(word, base) {
  if (word === base) return 'base';
  const irregular = IRREGULAR.get(base);
  if (irregular && word === irregular[0]) return 'past';
  if (irregular && word === irregular[1]) return 'participle';
  if (word.endsWith('ing')) return 'ing';
  if (word.endsWith('ed')) return irregular ? 'overregular' : 'past';
  if (word.endsWith('s')) return 's';
  return 'unknown';
}

const isVerbBase = (word) => IRREGULAR.has(word) || REGULAR_VERBS.has(word);

// "make" -> "makes" is agreement, "area" -> "areas" is noun number. Without a part-of-speech tagger,
// the neighbouring words and a verb list decide.
function numberOrAgreement(base, { prev, next }) {
  if (DETERMINERS.has(prev) || /^\d+$/.test(prev)) return 'noun number';
  if (SUBJECT_PRONOUNS.has(prev) || ADVERBS.has(prev)) return 'subject-verb agreement';
  if (isVerbBase(base)) {
    if (!NOUN_OR_VERB.has(base)) return 'subject-verb agreement';
    return NOUN_FOLLOWERS.has(next) ? 'noun number' : 'subject-verb agreement';
  }
  return OBJECT_PRONOUNS.has(next) ? 'subject-verb agreement' : 'noun number';
}

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

function closeSpelling(a, b) {
  if (Math.min(a.length, b.length) < 3 || a[0] !== b[0]) return false;
  return distance(a, b) <= (Math.max(a.length, b.length) >= 8 ? 3 : 2);
}

function oneWord(a, b, ctx) {
  if (isSpellingVariant(a, b)) return 'spelling';
  if (IRREGULAR_PLURALS.get(a) === b || IRREGULAR_PLURALS.get(b) === a) return 'noun number';
  const base = sharedBase(a, b);
  if (base) {
    const forms = new Set([formOf(a, base), formOf(b, base)]);
    if (formOf(a, base) === 'overregular') return 'verb form'; // "teached", "goed"
    if (forms.size === 2 && !forms.has('unknown')) {
      if (forms.has('base') && forms.has('s')) return numberOrAgreement(base, ctx);
      if (forms.has('ing')) return 'verb form';
      if (forms.has('past') && forms.has('participle')) return 'verb form';
      // After an auxiliary or "to" the form is wrong ("have learn"); elsewhere the tense is.
      return FORM_TRIGGERS.has(ctx.governor) ? 'verb form' : 'verb tense';
    }
  }
  return closeSpelling(a, b) ? 'spelling' : 'other';
}

// edit: {original, corrected, type, start, end} as made by diffEdits. text: the paragraph the edit
// belongs to (used for the neighbouring words). Returns one entry of CATEGORY_LIST.
export function categorizeEdit(edit, text = '') {
  const original = String(edit?.original ?? '');
  const corrected = String(edit?.corrected ?? '');
  const o = wordsOf(original);
  const c = wordsOf(corrected);
  if (edit?.type === 'punctuation' || o.join(' ') === c.join(' ')) return 'punctuation';
  const ol = o.map(lower);
  const cl = c.map(lower);
  if (ol.join(' ') === cl.join(' ')) return 'capitalization';
  if (ol.length > 1 && sameWords(ol, cl)) return 'word order';

  const [ro, rc] = residual(ol, cl);
  const changed = [...ro, ...rc];
  if (changed.length === 0) return 'other';
  const hasPunctuation = /[^\sA-Za-z0-9'’]/.test(original + corrected);
  if (hasPunctuation && changed.every((word) => CONJUNCTIONS.has(word))) return 'punctuation';
  if (changed.every((word) => ARTICLES.has(word))) return 'article';
  const ctx = context(edit ?? {}, text);
  if (changed.every((word) => PREPOSITIONS.has(word))) {
    // "to" in front of a verb is the infinitive marker, not a preposition.
    return changed.every((word) => word === 'to') && isVerbBase(ctx.next) ? 'verb form' : 'preposition';
  }
  if (ro.length === 1 && rc.length === 1) {
    const [a, b] = [ro[0], rc[0]];
    if (AGREEMENT_PAIRS.some(([x, y]) => (a === x && b === y) || (a === y && b === x))) return 'subject-verb agreement';
    if (!AUXILIARIES.has(a) && !AUXILIARIES.has(b)) return oneWord(a, b, ctx);
  }
  // An auxiliary was added, dropped or swapped: "have joined" -> "joined", "am working" -> "have been working".
  if (changed.some((word) => AUXILIARIES.has(word))) return 'verb tense';
  return 'other';
}
