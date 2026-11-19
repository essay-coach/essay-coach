// Output guard for the on-device corrector. Plain code, no AI, and it never throws.
// The model's answer is cleaned, turned into positioned edits, and every edit that breaks a rule is dropped
// before the writer sees anything. Rules (team decision, Nov 19, 2026, after the first device run):
//   G1  drop an edit that removes 3 or more words net (the model deleted content);
//   G2  drop an edit that inserts 4 or more words net (the model rewrote instead of correcting);
//   G3  drop an edit that only switches British and American spelling, in either direction;
//   G4  if the remaining edits touch more than 40% of the words, or the answer is empty or cannot be
//       read, reject the whole answer and keep the original text.
// Added after the code review of Nov 19, 2026:
//   G5  a phrase the model moved (one deletion plus one insertion of the same words) stays or goes as a pair,
//       and when G1 or G2 fires inside a sentence, every other edit in that sentence is dropped too;
//   G6  drop a short opener or note of the model at the start or end ("Sure!", "(No errors found.)");
//   G7  drop an edit that changes a number or adds or removes a negation.
//   G4 now allows up to 4 changed words in a short text, so "He have two cat." can still be corrected.
// Second review, Nov 19, 2026:
//   G3 reads possessives and more word families, uses closed word lists for -our and -re, and no longer
//   treats "forwards", "practise" / "practice" or "licence" / "license" as plain variants. Inside a larger
//   edit the writer's spelling is kept: "organised" -> "organized a" is shown as "organised a".
import { PUNCTUATION_RE, tokenize } from './diff.js';
import { diffEdits, applyEdits } from './edits.js';

export const GUARD_LIMITS = { deletionWords: 3, insertionWords: 4, touchedShare: 0.4 };

const QUOTE_PAIRS = [['"', '"'], ['“', '”'], ["'", "'"], ['‘', '’'], ['`', '`']];
const LEADING_LABEL = new RegExp(
  '^(?:(?:sure|okay|ok|certainly)[,!.]?\\s+)?'
  + "(?:here(?:'s| is) (?:the |your )?(?:corrected|revised|fixed) (?:paragraph|text|version|sentence)"
  + '|(?:the )?(?:corrected|revised|fixed)(?: (?:paragraph|text|version|sentence))?'
  + '|correction|output|answer|result)\\s*:\\s*',
  'i',
);
const FIRST_LINE_LABEL = /^[^\n]{0,80}:[ \t]*\n+(?=\S)/;
const TRAILING_NOTES = /\n\s*\n\s*\(?(?:notes?|explanations?|changes(?: made)?|corrections?(?: made)?|what i changed)\s*:[\s\S]*$/i;

function stripWrappingQuotes(text) {
  for (const [open, close] of QUOTE_PAIRS) {
    if (text.length < 2 || !text.startsWith(open) || !text.endsWith(close)) continue;
    const inner = text.slice(1, -1);
    const single = open === "'" || open === '‘';
    const quotedInside = single ? /(^|\s)['‘]|['’](\s|$)/.test(inner) : inner.includes(open) || inner.includes(close);
    if (!quotedInside) return inner.trim();
  }
  return text;
}

// Removes what a model adds around its answer: code fences, a JSON wrapper {"corrected": "..."},
// Markdown emphasis, leading labels such as "Corrected paragraph:", closing notes, and wrapping quotes.
// Returns '' when nothing usable is left. Never throws.
export function cleanModelText(raw, { keepWrappingQuotes = false, keepLabels = false } = {}) {
  try {
    // NFC first: text in NFD form ("e" plus a separate accent) would otherwise show up as a false slip.
    if (typeof raw === 'string') raw = raw.normalize('NFC');
    // keepLabels: one switch for the three label rules, or { lead, firstLine, notes } for each of them.
    const keep = keepLabels && typeof keepLabels === 'object'
      ? keepLabels : { lead: keepLabels, firstLine: keepLabels, notes: keepLabels };
    let text = raw;
    if (text && typeof text === 'object' && typeof text.corrected === 'string') text = text.corrected;
    if (typeof text !== 'string') return '';
    text = text.replace(/\r\n?/g, '\n').trim();

    const fence = text.match(/```[\w-]*[ \t]*\n?([\s\S]*?)```/);
    text = (fence ? fence[1] : text.replace(/^```[\w-]*[ \t]*\n?/, '')).trim();

    if (text.startsWith('{')) {
      // An answer that starts like JSON but cannot be parsed is unusable (the outer catch returns '').
      // Text after the closing brace, such as a note, is ignored.
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = JSON.parse(text.slice(0, text.lastIndexOf('}') + 1));
      }
      text = typeof parsed?.corrected === 'string' ? parsed.corrected.trim() : '';
    } else if (text.length > 1 && text.startsWith('"') && text.endsWith('"') && text.includes('\\')) {
      try {
        const parsed = JSON.parse(text);
        if (typeof parsed === 'string') text = parsed.trim();
      } catch { /* not a JSON string: the quote rule below handles it */ }
    }

    for (let pass = 0; pass < 3; pass += 1) {
      const before = text;
      text = text
        .replace(/^>[ \t]?/gm, '')
        .replace(/\*\*|__/g, '')
        .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1$2')
        .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?![\w_])/g, '$1$2')
        .replace(/`([^`\n]+)`/g, '$1')
        .trim();
      if (!keep.lead) text = text.replace(LEADING_LABEL, '');
      if (!keep.firstLine) text = text.replace(FIRST_LINE_LABEL, '');
      if (!keep.notes) text = text.replace(TRAILING_NOTES, '');
      text = text.trim();
      if (!keepWrappingQuotes) text = stripWrappingQuotes(text);
      if (text === before) break;
    }
    return text;
  } catch {
    return '';
  }
}

// --- G3: British and American spelling ----------------------------------------------------------------------
// Both spellings are reduced to one form. Two different words with the same reduced form are spelling variants.
// The rules are narrow on purpose, so real fixes such as "realy" -> "really", "for" -> "four",
// "sence" -> "sense" or "advize" -> "advise" are not treated as variants.

// Stems that take -ise in both spellings ("advise", "sunrise"): "sunrize" -> "sunrise" is a real fix.
const ALWAYS_ISE = new Set([
  'adv', 'advert', 'appra', 'appr', 'bru', 'chast', 'circumc', 'clockw', 'compr', 'comprom', 'conc', 'cru', 'dem',
  'desp', 'dev', 'disgu', 'enterpr', 'exc', 'exerc', 'expert', 'franch', 'improv', 'inc', 'likew', 'merchand',
  'otherw', 'parad', 'pra', 'prec', 'prem', 'prom', 'repr', 'rev', 'superv', 'surpr', 'telev', 'treat', 'upr',
  'sunr', 'moonr', 'surm', 'pract', 'imprec', 'lia', 'bra', 'mala', 'mayonna', 'chem', 'mort', 'turquo', 'torto',
  'porpo', 'lengthw', 'unw',
]);
// Stems that take -ize in both spellings: "capsise" -> "capsize" is a real fix.
const ALWAYS_IZE = new Set(['caps', 'res', 'downs', 'ups', 'overs', 'outs']);
const DOUBLE_L_STEMS = 'travel|cancel|model|label|level|fuel|signal|counsel|marvel|quarrel|dial|equal|total|channel'
  + '|tunnel|panel|jewel|cruel|funnel|shovel|towel|unravel|rival|spiral|initial|libel|marshal|parcel|pencil|barrel'
  + '|chisel|refuel|remodel|trial|duel|swivel|grovel|snorkel';
// Closed lists (second review, Nov 19, 2026): only these words have an -our / -or or an -re / -er pair, so
// "authour" -> "author" and "parametre" -> "parameter" stay real fixes.
const OUR_STEMS = 'arb|ard|arm|behavi|cand|clam|col|demean|endeav|fav|ferv|flav|glam|harb|hon|hum|lab|neighb|od'
  + '|parl|ranc|rig|rum|sav|savi|splend|succ|tum|val|vap|vig';
const OUR_SUFFIXES = 's|ed|ing|ings|er|ers|ful|fully|less|ite|ites|itism|ism|isms|ist|ists|ize|izes|ized|izing'
  + '|ization|able|ably|al|ally|hood|hoods|ly|y|ies|ation|ations';
const RE_STEMS = '(?:epi)?cent|(?:amphi)?theat|(?:kilo|centi|milli|micro|nano|deci)?met|(?:kilo|centi|milli|deci)?lit'
  + '|fib|calib|somb|(?:lack)?lust|spect|sab|meag|sepulch|goit|mit|louv';
// "practise" / "practice" and "licence" / "license" are left out on purpose: in British English the noun and
// the verb are spelled differently, so that change can be a real fix. Only "practised" and "practising" are
// plain variants.
const FAMILY_RULES = [
  [/^practis(ed|ing)$/, 'practic$1'],
  [/^([a-z]{3,})is(e|es|ed|ing|er|ers|ation|ations|ational|ationally|able)$/,
    (word, stem, suffix) => (ALWAYS_ISE.has(stem) || ALWAYS_IZE.has(stem) ? word : `${stem}iz${suffix}`)],
  [/^([a-z]{3,})ys(e|es|ed|ing|er|ers)$/, '$1yz$2'],
  [new RegExp(`^((?:dis|mis|un|multi|tri|bi|water)?(?:${OUR_STEMS}))our(${OUR_SUFFIXES})?$`),
    (word, stem, suffix) => `${stem}or${suffix ?? ''}`],
  [new RegExp(`^(${RE_STEMS})re(s|d)?$`),
    (word, stem, suffix) => `${stem}er${suffix === 'd' ? 'ed' : suffix ?? ''}`],
  [/^([a-z]{3,})ogue(s|d)?$/, (word, stem, suffix) => `${stem}og${suffix === 'd' ? 'ed' : suffix ?? ''}`],
  [new RegExp(`^(${DOUBLE_L_STEMS})l(ed|ing|er|ers|or|ors|ous|est|ist|ists)$`), '$1$2'],
  [/^(def|off|pret)ence(s?)$/, '$1ense$2'],
  [/^(judg|acknowledg|abridg|lodg)ement(s?)$/, '$1ment$2'],
  [/^(enrol|fulfil|instil|distil|enthral|appal)(s|ment|ments)?$/, '$1l$2'],
  [/^(skil|wil)ful(ly|ness)?$/, '$1lful$2'],
  [/^sceptic(s|al|ally|ism)?$/, 'skeptic$1'],
  [/^((?:pro|kilo|milli)?gram)me(s?)$/, '$1$2'],
  [/^grey(s|er|est|ish|ed|ing)?$/, 'gray$1'],
  [/^plough(s|ed|ing)?$/, 'plow$1'],
  [/^(s?)mould(s|ed|ing|y|er|ers|ered|ering)?$/, (word, s, suffix) => `${s}mold${suffix ?? ''}`],
];
// Short word list: British spelling -> American spelling.
const WORD_LIST = new Map(Object.entries({
  tyre: 'tire', tyres: 'tires', cheque: 'check', cheques: 'checks', kerb: 'curb', kerbs: 'curbs', mum: 'mom',
  mums: 'moms', mummy: 'mommy', maths: 'math', aluminium: 'aluminum', ageing: 'aging', likeable: 'likable',
  sizeable: 'sizable', liveable: 'livable', cosy: 'cozy', cosier: 'cozier', cosiest: 'coziest',
  moustache: 'mustache', pyjamas: 'pajamas', sulphur: 'sulfur', yoghurt: 'yogurt', jewellery: 'jewelry',
  speciality: 'specialty', specialities: 'specialties', enquiry: 'inquiry', enquiries: 'inquiries',
  enquire: 'inquire', artefact: 'artifact', artefacts: 'artifacts', towards: 'toward', afterwards: 'afterward',
  learnt: 'learned', spelt: 'spelled', burnt: 'burned', dreamt: 'dreamed', spoilt: 'spoiled', leant: 'leaned',
  leapt: 'leaped', smelt: 'smelled', spilt: 'spilled', instalment: 'installment', instalments: 'installments',
  woollen: 'woolen', tranquillity: 'tranquility', centring: 'centering', fibreglass: 'fiberglass',
  manoeuvre: 'maneuver', manoeuvres: 'maneuvers', manoeuvred: 'maneuvered', manoeuvring: 'maneuvering',
  manoeuvrable: 'maneuverable', focussed: 'focused', focussing: 'focusing', focusses: 'focuses',
  aeroplane: 'airplane', aeroplanes: 'airplanes', draught: 'draft', draughts: 'drafts', draughty: 'drafty',
  paediatric: 'pediatric', paediatrics: 'pediatrics', paediatrician: 'pediatrician',
  paediatricians: 'pediatricians', anaemia: 'anemia', anaemic: 'anemic', anaesthetic: 'anesthetic',
  anaesthetics: 'anesthetics', anaesthesia: 'anesthesia', haemoglobin: 'hemoglobin', haemorrhage: 'hemorrhage',
  leukaemia: 'leukemia', orthopaedic: 'orthopedic', orthopaedics: 'orthopedics', gynaecology: 'gynecology',
  gynaecologist: 'gynecologist', oesophagus: 'esophagus', oestrogen: 'estrogen', diarrhoea: 'diarrhea',
  foetus: 'fetus', foetal: 'fetal', encyclopaedia: 'encyclopedia', mediaeval: 'medieval',
}));

function americanWord(word) {
  if (WORD_LIST.has(word)) return WORD_LIST.get(word);
  let out = word;
  for (const [pattern, replacement] of FAMILY_RULES) out = out.replace(pattern, replacement);
  return out;
}

// Every run of letters is reduced on its own, so a possessive ("organisation's", "neighbours'") or a
// hyphenated word ("well-organised") is read like the plain word.
function american(phrase) {
  return phrase.replace(/[a-z]+/g, (word) => americanWord(word)).replace(/\bper cent\b/g, 'percent');
}

const startsUpper = (text) => text[0] !== text[0].toLowerCase();

// True when the two texts differ only by British versus American spelling (either direction).
export function isSpellingVariant(a, b) {
  const x = String(a ?? '').trim().replace(/[‘’ʼ]/g, "'");
  const y = String(b ?? '').trim().replace(/[‘’ʼ]/g, "'");
  if (x === '' || y === '') return false;
  const lowerX = x.toLowerCase();
  const lowerY = y.toLowerCase();
  if (lowerX === lowerY || startsUpper(x) !== startsUpper(y)) return false; // A capital-letter fix is a real edit.
  return american(lowerX) === american(lowerY);
}

// --- G1, G2 and G4 to G7 ------------------------------------------------------------------------------------

function wordCount(text) {
  return tokenize(String(text ?? '')).filter((t) => !PUNCTUATION_RE.test(t)).length;
}

const plain = (text) => String(text ?? '').replace(/[‘’ʼ]/g, "'").toLowerCase();
const wordsOf = (text) => tokenize(plain(text)).filter((t) => !PUNCTUATION_RE.test(t)).join(' ');
const numbersIn = (text) => (String(text ?? '').match(/\d+/g) ?? []).join(' ');
// Contractions typed without the apostrophe ("dont", "cant", "didnt") count as negations too, so the fix
// "dont" -> "don't" reaches the writer (final check, Nov 19).
const NEGATION_RE = new RegExp("\\b(?:not|no|never|none|nobody|nothing|neither|nor|cannot"
  + "|(?:do|does|did|is|are|was|were|has|have|had|wo|would|should|could|ca|must|might|need|ai)nt)\\b|n't\\b", 'g');
const negationsIn = (text) => (plain(text).match(NEGATION_RE) ?? []).length;

const NOTE_RE = new RegExp('^\\W*(?:sure|okay|ok|certainly|of course|here you go|here it is|here you are'
  + '|no (?:errors?|changes?|mistakes?|corrections?)(?: (?:were |was |are |is )?(?:found|needed|made|necessary))?'
  + '|unchanged|\\d+ (?:errors?|changes?|corrections?|mistakes?) (?:fixed|found|made|corrected)'
  + '|(?:the )?(?:corrected|revised|fixed) (?:paragraph|text|version|sentence))\\W*$', 'i');
const ENDS_SENTENCE = /[.!?]["'”’)\]]*$/;

// G6: words the model put before the first word or after the last one that are not part of the essay.
function isModelNote(edit, source) {
  if (edit.original !== '' || !/[\p{L}\d]/u.test(edit.corrected)) return false;
  const atStart = source.slice(0, edit.start).trim() === '';
  const atEnd = source.slice(edit.end).trim() === '';
  if (!atStart && !atEnd) return false;
  const text = edit.corrected.trim();
  if (NOTE_RE.test(text) || /^[([{][\s\S]*[)\]}]$/.test(text)) return true;
  // Before the first word: a sentence or label of its own. After the final full stop: a new sentence.
  return atStart ? /[.!?:]$/.test(text) : ENDS_SENTENCE.test(source.trimEnd());
}

function dropReason(edit, limits, source, paired) {
  const removed = wordCount(edit.original);
  const added = wordCount(edit.corrected);
  if (removed - added >= limits.deletionWords) return 'content-deletion';
  if (added - removed >= limits.insertionWords) return 'rewrite';
  if (isModelNote(edit, source)) return 'model-note';
  if (isSpellingVariant(edit.original, edit.corrected)) return 'spelling-variant';
  // G7. The two halves of a moved phrase cancel out, so they are not checked one by one.
  if (!paired && (numbersIn(edit.original) !== numbersIn(edit.corrected)
    || negationsIn(edit.original) !== negationsIn(edit.corrected))) return 'meaning-change';
  return null;
}

// G3 inside a larger edit: a word of the model that is only another spelling of a word the writer used in
// the same edit is written the writer's way, with the capital letter of the model's word.
function keepWriterSpelling(edit) {
  if (edit.original === '' || edit.corrected === '') return edit;
  const pool = edit.original.match(/\p{L}+/gu) ?? [];
  const corrected = edit.corrected.replace(/\p{L}+/gu, (word) => {
    const lower = word.toLowerCase();
    const k = pool.findIndex((own) => own.toLowerCase() !== lower && american(own.toLowerCase()) === american(lower));
    if (k === -1) return word;
    const [own] = pool.splice(k, 1);
    if (startsUpper(own) === startsUpper(word)) return own;
    return (startsUpper(word) ? own[0].toUpperCase() : own[0].toLowerCase()) + own.slice(1);
  });
  return corrected === edit.corrected ? edit : { ...edit, corrected };
}

// G5: a moved phrase is one deletion and one insertion with the same words. Returns id -> partner id.
function movePairs(edits) {
  const pairs = new Map();
  const insertions = edits.filter((edit) => edit.original === '' && wordsOf(edit.corrected) !== '');
  for (const deletion of edits) {
    if (deletion.corrected !== '' || wordsOf(deletion.original) === '') continue;
    const match = insertions.find((edit) => !pairs.has(edit.id) && wordsOf(edit.corrected) === wordsOf(deletion.original));
    if (!match) continue;
    pairs.set(deletion.id, match.id);
    pairs.set(match.id, deletion.id);
  }
  return pairs;
}

function sentenceStarts(text) {
  const starts = [0];
  for (const match of text.matchAll(/[.!?]+["'”’)\]]*\s+/g)) starts.push(match.index + match[0].length);
  return starts;
}

const REWRITE_REASONS = ['content-deletion', 'rewrite', 'moved-phrase'];

// Checks one model answer against the original paragraph.
// Returns { text, edits, dropped: [{ edit, reason }], action: 'ok' | 'trimmed' | 'rejected', reason }.
// - text: the original with only the surviving edits applied (the original itself when rejected).
// - edits: the surviving positioned edits (see edits.js), ready for applyEdits(original, edits, chosenIds).
// - dropped[].reason: 'content-deletion' (G1), 'rewrite' (G2), 'spelling-variant' (G3), 'moved-phrase' or
//   'rewritten-sentence' (G5), 'model-note' (G6) or 'meaning-change' (G7).
// - reason: null, or why the answer was rejected: 'empty-or-unreadable', 'too-many-changes', 'guard-error'.
export function guardCorrection(original, rawCorrected, limits = GUARD_LIMITS) {
  let source = '';
  const rejected = (reason, dropped = []) => ({ text: source, edits: [], dropped, action: 'rejected', reason });
  try {
    source = typeof original === 'string' ? original : String(original ?? '');
    const rules = { ...GUARD_LIMITS, ...(limits ?? {}) };
    const trimmed = source.trim();
    const quoted = QUOTE_PAIRS.some(([open, close]) => trimmed.length > 1 && trimmed.startsWith(open) && trimmed.endsWith(close));
    // A label or note that the writer's own text has too is kept. Any other label is the model's: when the
    // writer's text starts with "Answer:", a "Corrected paragraph:" in front of it is still removed.
    const ownLead = trimmed.match(LEADING_LABEL)?.[0] ?? '';
    const keepLabels = { lead: ownLead !== '', firstLine: FIRST_LINE_LABEL.test(trimmed), notes: TRAILING_NOTES.test(trimmed) };
    let cleaned = cleanModelText(rawCorrected, { keepWrappingQuotes: quoted, keepLabels });
    const modelLead = ownLead === '' ? '' : cleaned.match(LEADING_LABEL)?.[0] ?? '';
    if (modelLead !== '' && wordsOf(modelLead) !== wordsOf(ownLead)) cleaned = cleaned.slice(modelLead.length).trim();
    if (cleaned === '') return rejected('empty-or-unreadable');

    const edits = diffEdits(source, cleaned);
    const pairs = movePairs(edits);
    const reasons = new Map();
    for (const edit of edits) {
      const reason = dropReason(edit, rules, source, pairs.has(edit.id));
      if (reason) reasons.set(edit.id, reason);
    }
    // G5: when one half of a moved phrase is dropped, the other half goes too. Otherwise the phrase
    // would be doubled or lost.
    for (const [id, partner] of pairs) {
      if (!reasons.has(id) && reasons.has(partner)) reasons.set(id, 'moved-phrase');
    }
    // G5: a sentence the model partly rewrote is left as the writer wrote it. An added sentence between
    // two sentences does not count against the sentence before it.
    const starts = sentenceStarts(source);
    const sentenceOf = (edit) => starts.filter((start) => start <= edit.start).length - 1;
    const betweenSentences = (edit) => edit.original === ''
      && (source.slice(edit.end).trim() === '' || /(?:^|[.!?]["'”’)\]]*)$/.test(source.slice(0, edit.start).trimEnd()));
    const rewritten = new Set(edits
      .filter((edit) => REWRITE_REASONS.includes(reasons.get(edit.id)) && !betweenSentences(edit))
      .map(sentenceOf));
    for (const edit of edits) {
      if (!reasons.has(edit.id) && rewritten.has(sentenceOf(edit))) reasons.set(edit.id, 'rewritten-sentence');
    }

    const kept = edits.filter((edit) => !reasons.has(edit.id)).map(keepWriterSpelling);
    const dropped = edits.filter((edit) => reasons.has(edit.id)).map((edit) => ({ edit, reason: reasons.get(edit.id) }));
    const words = wordCount(source);
    const touched = kept.reduce((sum, e) => sum + Math.max(wordCount(e.original), wordCount(e.corrected)), 0);
    // G4. A short text may have up to 4 changed words, but never all of its words.
    if (touched > Math.max(rules.touchedShare * words, Math.min(4, words - 1))) return rejected('too-many-changes', dropped);

    const text = applyEdits(source, kept, kept.map((e) => e.id));
    return { text, edits: kept, dropped, action: dropped.length > 0 ? 'trimmed' : 'ok', reason: null };
  } catch {
    return rejected('guard-error');
  }
}
