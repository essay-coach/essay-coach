// Bundled hints: one per error category, in English and in Indonesian. No model call.
// Only three statements compare English with Indonesian grammar. Each one is marked "claim K15" and
// names its source: WALS Online, language Indonesian (copy saved 2026-11-19). Feature 66A is "No past
// tense", 34A is plural marking of nouns "always optional", and 37A and 38A are the articles.

const NO_PAST_FORM = { // claim K15, source: WALS Online, Indonesian, features 66A, 34A, 37A, 38A.
  en: 'Indonesian verbs do not change form for past time, but English verbs do.',
  id: 'Kata kerja bahasa Indonesia tidak berubah bentuk untuk waktu lampau, tetapi kata kerja bahasa Inggris berubah.',
};

export const HINTS = {
  punctuation: {
    en: 'Check the punctuation here. A comma alone cannot join two full sentences.',
    id: 'Cek tanda baca di bagian ini. Koma saja tidak bisa menyambung dua kalimat lengkap.',
  },
  capitalization: {
    en: 'Check the capital letters here. Names of people, places, months and languages start with a capital, and so does the word "I".',
    id: 'Cek huruf besarnya. Nama orang, tempat, bulan, dan bahasa diawali huruf besar, begitu juga kata "I".',
  },
  spelling: {
    en: 'This word may be misspelled. Check it letter by letter.',
    id: 'Kata ini mungkin salah eja. Coba kamu cek lagi hurufnya satu per satu.',
  },
  article: { // claim K15, source: WALS Online, Indonesian, features 66A, 34A, 37A, 38A.
    en: 'Indonesian nouns do not need a word like a, an or the. In English a singular countable noun needs one, so it is easy to miss.',
    id: 'Kata benda bahasa Indonesia tidak wajib diberi kata seperti a, an, atau the. Di bahasa Inggris, kata benda tunggal yang bisa dihitung memerlukan salah satunya, jadi bagian ini mudah terlewat.',
  },
  preposition: {
    en: 'This preposition does not fit the words around it. Many pairs are fixed, such as "interested in" and "depend on".',
    id: 'Kata depan ini tidak cocok dengan kata di sekitarnya. Banyak pasangan yang sudah tetap, misalnya "interested in" dan "depend on".',
  },
  'noun number': { // claim K15, source: WALS Online, Indonesian, features 66A, 34A, 37A, 38A.
    en: 'Indonesian nouns do not have to be marked as plural, but English nouns do. After many, several or two use the plural, and after every or each use the singular.',
    id: 'Kata benda bahasa Indonesia tidak wajib diberi tanda jamak, tetapi kata benda bahasa Inggris wajib. Setelah many, several, atau two, kata benda memakai bentuk jamak, dan setelah every atau each memakai bentuk tunggal.',
  },
  'subject-verb agreement': {
    en: 'With he, she, it or one thing, a present-tense verb takes -s. With they or several things it does not.',
    id: 'Kalau subjeknya he, she, it, atau satu benda, kata kerja bentuk present memakai -s. Kalau subjeknya they atau beberapa benda, kata kerjanya tanpa -s.',
  },
  'verb form': {
    en: 'Check the form of this verb. After have, has or had use the past participle, and after to, can or will use the base form.',
    id: 'Cek bentuk kata kerjanya. Setelah have, has, atau had, kata kerja memakai bentuk ketiga (past participle), dan setelah to, can, atau will memakai bentuk dasar.',
  },
  'verb tense': {
    en: `${NO_PAST_FORM.en} Match the verb to the time words in this sentence, such as "last year", "since" or "in 2024".`,
    id: `${NO_PAST_FORM.id} Cocokkan kata kerjanya dengan kata waktu di kalimat ini, misalnya "last year", "since", atau "in 2024".`,
  },
  'word order': {
    en: 'The words are right, but their order is not. Put the subject before the verb and the adjective before the noun.',
    id: 'Katanya sudah benar, tetapi urutannya belum. Taruh subjek sebelum kata kerja dan kata sifat sebelum kata benda.',
  },
  other: {
    en: 'Something small is off in the highlighted words. Read the sentence aloud and try another wording.',
    id: 'Ada yang kurang tepat di bagian yang disorot. Baca kalimatmu pelan-pelan, lalu coba susunan lain.',
  },
};

// lang: 'en' or 'id'. Unknown categories get the "other" hint.
export function hintFor(category, lang = 'en') {
  const hint = Object.hasOwn(HINTS, category) ? HINTS[category] : HINTS.other;
  return lang === 'id' ? hint.id : hint.en;
}
