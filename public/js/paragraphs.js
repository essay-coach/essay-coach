// Splits an essay into paragraphs and sentences, with character positions. Plain code, no DOM.

export function countWords(text) {
  const words = String(text ?? '').match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g);
  return words ? words.length : 0;
}

// Paragraphs of the essay, in order: [{index, text, start, end}], where text === essay.slice(start, end)
// and has no outer whitespace. Blank lines separate paragraphs. An essay without any blank line is split
// at every line break instead.
export function splitParagraphs(text) {
  const source = String(text ?? '');
  const separator = /\n[ \t\r]*\n/.test(source) ? /(?:\r?\n[ \t]*){2,}/g : /(?:\r?\n)+/g;
  const out = [];
  const push = (from, to) => {
    const raw = source.slice(from, to);
    const body = raw.trim();
    if (body === '') return;
    const start = from + (raw.length - raw.trimStart().length);
    out.push({ index: out.length, text: body, start, end: start + body.length });
  };
  let from = 0;
  for (const match of source.matchAll(separator)) {
    push(from, match.index);
    from = match.index + match[0].length;
  }
  push(from, source.length);
  return out;
}

const ABBREVIATION = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|St|No|vs|etc|e\.g|i\.e)\.$/;

// Sentences of one paragraph: [{text, start, end}] with text === paragraph.slice(start, end).
// A sentence ends at . ! or ? when the next word starts with a capital letter, a digit or a quote.
export function splitSentences(text) {
  const source = String(text ?? '');
  const out = [];
  let from = 0;
  for (const match of source.matchAll(/[.!?]+["'”’)\]]*\s+(?=["'“‘(\[]?[A-Z0-9])/g)) {
    const end = match.index + match[0].trimEnd().length;
    if (ABBREVIATION.test(source.slice(from, end))) continue;
    out.push({ text: source.slice(from, end), start: from, end });
    from = match.index + match[0].length;
  }
  const tail = source.slice(from).trimEnd();
  if (tail !== '') out.push({ text: tail, start: from, end: from + tail.length });
  return out;
}

// The sentence (or run of sentences) that holds the range start..end of a paragraph.
export function sentenceAround(text, start, end) {
  const source = String(text ?? '');
  const touching = splitSentences(source).filter((s) => s.start <= end && start <= s.end);
  if (touching.length === 0) return { text: source, start: 0, end: source.length };
  const from = touching[0].start;
  const to = touching[touching.length - 1].end;
  return { text: source.slice(from, to), start: from, end: to };
}

// The essay with each paragraph replaced by replacements[i]. Everything between paragraphs is kept.
export function rebuildEssay(text, paragraphs, replacements) {
  const source = String(text ?? '');
  let out = '';
  let cursor = 0;
  paragraphs.forEach((paragraph, i) => {
    out += source.slice(cursor, paragraph.start) + (replacements[i] ?? paragraph.text);
    cursor = paragraph.end;
  });
  return out + source.slice(cursor);
}
