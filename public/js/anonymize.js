// Anonymiser for the one sentence that may go to the cloud (U1, claim K16). No DOM and no network here.
//
// Three steps, all on the device:
//   1. Code layer (maskSpans without entities): fixed rules that prefer masking too much.
//   2. On-device layer (findEntitiesOnDevice): the on-device model lists names and other identifying
//      details that the rules missed, and the code masks every returned string it finds.
//   3. Final check (finalCheck): the rules run once more on the result. Anything they still find is
//      masked, and a sentence that still fails is never offered for sending.
// Known limits of the code layer alone (state of Nov 20, 2026):
//   - Most names written in lowercase. Only a word after a title or after a cue such as "desa" or "named"
//     is caught, and only the first word of a two-word name.
//   - A campus abbreviation that is not on the short list below, and a title that is not on the list ("daeng").
//   - A first name at the start of a sentence that is also a sentence starter. Four are handled ("Will",
//     "Can", "Do", "An", see NAME_STARTERS), and only when the next words show a person: "Will was ...",
//     "Will, my teacher, ...", "Will's ...", "Will and I ...", "Will helped me ...". Still readable: the
//     name before a verb that is not on the lists or is in the wrong form ("Will lives nearby", "Will works
//     here", "Will teach me last year"), before a past form followed by a noun ("Will made coffee", "Will
//     visited Jakarta"), and any other starter used as a name ("So", "Even").
//     Also still readable: the name before a verb that does not agree with it ("Will are my best friend",
//     "Will have two jobs", "Will don't like spicy food"), before a modal ("Will might join", "Will must
//     have known", "Will will visit"), before "and the" ("Will and the other tutors"), before a dash or a
//     bracket ("Will - my roommate - lent me ...", "Will (my roommate) lent me ..."), and "An" before an
//     adverb ("An always helped me").
//   - A fraction that is not joined to a number. "one and a half million", "half a million", "three quarters
//     of" and "one point five million" are masked as one amount, but "half of my pay" and "a quarter of the
//     class" stay, and so does a fraction sign ("½ million" becomes "½ [NUMBER]").
// In the other direction the rules mask too much on purpose: a capitalised first word that is not on
// STARTERS ("Poverty taught me ..." becomes "[NAME] taught me ..."), a starter that is also a first name
// where it is an ordinary noun and the subject ("Will, not talent, decides ...", "Do's and don'ts were
// written ...", "Can, bottle and paper waste is sorted ..."), every number word also when it is not
// money ("six months", and with a fraction "one and a half years" becomes "[NUMBER] years"), "three
// quarters" also where it means three school terms, and "and half" after a number in a sentence such as
// "I was twelve and half asleep".

export const TAGS = ['NAME', 'INSTITUTION', 'PLACE', 'NUMBER', 'YEAR', 'CONTACT'];
export const MAX_SENTENCE_CHARS = 400;

const L = 'A-Za-z\\u00C0-\\u024F';
const WORD_RE = new RegExp(`[${L}]+(?:['’-][${L}]+)*`, 'g');
const TAG_RE = /\[(?:NAME|INSTITUTION|PLACE|NUMBER|YEAR|CONTACT)\]/g;
const set = (text) => new Set(text.trim().split(/\s+/));
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasUpper = (word) => /[A-ZÀ-Þ]/.test(word);

// Capitalised words that stay: the pronoun "I", months, weekdays, language names and a few
// abbreviations that identify nobody.
const ALLOW = set(`I English Indonesian Bahasa
  January February March April May June July August September October November December
  Monday Tuesday Wednesday Thursday Friday Saturday Sunday
  Javanese Sundanese Malay Mandarin Chinese Japanese Korean Arabic French German Spanish Dutch
  Portuguese Russian Hindi Italian Latin
  GPA STEM IT AI NGO PhD MBA TV OK`);
const I_FORMS = /^I(?:['’](?:m|ve|d|ll))?$/;
const isAllowed = (word) => ALLOW.has(word) || I_FORMS.test(word);

// A capitalised month stays only after one of these words ("in May", "since March"). Elsewhere it may be
// a first name ("my sister May") and is masked.
const MONTH_NAMES = set('January February March April May June July August September October November December');
const MONTH_LEADS = set('in of since until till by last next during from to before after every each this early late mid');
// Months in English and Indonesian, compared in lowercase. Next to a number they are part of a date.
const MONTHS = set(`january february march april may june july august september october november december
  januari februari maret mei juni juli agustus oktober desember`);
// Numbers written in words, in English and Indonesian.
const NUMBER_WORDS = set(`zero two three four five six seven eight nine ten eleven twelve thirteen fourteen
  fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred
  thousand million billion trillion hundreds thousands millions billions dozen dozens teens twenties thirties
  forties fifties fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth
  fifteenth sixteenth seventeenth eighteenth nineteenth twentieth thirtieth fortieth fiftieth sixtieth
  seventieth eightieth ninetieth hundredth thousandth millionth
  nol satu dua tiga empat lima enam tujuh delapan sembilan sepuluh sebelas belas puluh puluhan ratus ratusan
  ribu ribuan juta jutaan miliar triliun seratus seribu sejuta kedua ketiga keempat kelima keenam ketujuh
  kedelapan kesembilan kesepuluh`);
// Common in ordinary sentences ("one of my goals", "first, ..."): masked only inside a longer number or a date.
const SOFT_NUMBERS = set('one first second third');
const CURRENCY_WORDS = set('rupiah rupiahs dollar dollars euro euros pound pounds ringgit yen baht peso pesos');
// Fraction words. They are masked only as part of an amount: after a counting number ("three quarters",
// "one and a half") or in front of a large unit ("half a million"). Alone they stay ("half of my class").
const FRACTIONS = set(`half quarter quarters third thirds fourths fifths sixths sevenths eighths ninths tenths
  setengah seperempat sepertiga perempat`);
const ONE_FRACTIONS = set('half quarter third');
// After a fraction these words start the thing it is a share of ("half of my class", "half the village").
const SHARE_LEADS = set('of the my our his her their your its this that these those');
const MAGNITUDES = set('hundred thousand million billion trillion dozen ratus ribu juta miliar triliun');
// Number words that give an order, not a count. No amount with a fraction starts with one of them, so
// "the first half" and "the third quarter" stay.
const ORDINAL_RE = /^(?:first|second|third|ke[a-z]+)$|th$/;

// Sentence starters that are never a name. At the start of a sentence they stay even when a
// capitalised word follows ("In Bandung ..." becomes "In [PLACE] ...").
const SAFE_LEADS = set(`The A In On At From For With Without By To As After Before Since During When While
  Where Although Though Because If Unless Until Once Through Throughout Despite Among Between Across
  Around Near Toward Towards Under Over Within Beyond Besides Unlike Like
  My Our His Her Their Its This That These Those We They He She It You There Here
  Every Each Some Many Most All Both Several Few Another No`);

// Other common sentence starters. Alone at the start of a sentence they stay; when they start a run of
// capitalised words ("Will Thompson"), the whole run is masked.
const STARTERS = new Set([...SAFE_LEADS, ...set(`An Will However Therefore Moreover Furthermore
  Additionally Also Then Thus Hence Meanwhile Finally First Firstly Second Secondly Third Thirdly Next
  Later Now Today Nowadays Recently Currently Previously Initially Eventually Afterwards Soon Sometimes
  Often Always Never Still Yet So But And Or Not Even Only Just Other One Two Three Such What Why How
  Who Which Whether Whenever Growing Being Having Studying Working Living Learning Teaching Reading
  Writing Seeing Looking Instead Indeed Overall Personally Fortunately Unfortunately Honestly Hopefully
  Surprisingly Education People Students Children Teachers Parents Family Life School University
  College Last According Based Given Thanks Thank Please Let Can Could Would Should Do Does Did Is Are
  Was Were Have Has Had Rather Otherwise Similarly Consequently Nevertheless Nonetheless Regardless
  Anyone Everyone Someone Everything Something Nothing Earlier Back Together Perhaps Maybe Clearly
  Obviously Certainly Actually Generally Usually Specifically Especially Particularly Ultimately Again
  Further Lastly Whereas Yes Well Half Above Below Upon Along
  Yesterday Tomorrow Tonight Lately Already Write Reach Contact`)]);

// Starters that are also first names. As a helping verb or an article they have their subject or noun
// after them ("Will you ...", "Can we ...", "Do people ...", "An hour ..."). So at the start of a sentence
// they are masked when what follows shows a person: 's, a comma, "and I", or a verb in a form that needs a
// subject in front of it (see personFollows in codeSpans). The nouns "will" and "can" are masked by the
// same rule when they are the subject ("Will is what kept me studying." becomes "[NAME] is what ...").
// Accepted as a limit by the team on Nov 21, 2026 (findings Q03 and Q04, option a).
const NAME_STARTERS = set('Will Can Do An');
const NAME_PARTNERS = set('me my our his her their');
const MID_ADVERBS = set('always never often once also still later then even usually sometimes soon first finally just already eventually');
// Verb forms that have their subject in front of them. The plain form is left out on purpose, because
// "Will help ..." and "Do tell ..." are ordinary. So are forms that are also common nouns ("lives", "works").
const SUBJECT_VERBS = set(`is was has had does did isn't wasn't hasn't hadn't doesn't didn't
  would could should can wouldn't couldn't shouldn't can't cannot won't
  went came took gave knew became began spoke wrote ran grew drove chose fell wore sang drew threw flew
  forgot forgave ate drank rode shook stole got swam told taught said heard brought bought caught met sat
  stood slept meant lent won
  says tells teaches gives takes makes knows thinks believes comes goes speaks writes helps understands
  remembers encourages inspires reminds`);
// Past forms that can also describe a noun ("Can lost time ...", "Do educated women ..."; the second kind
// is any word that ends in "ed"). They count as a verb only when the next word cannot be that noun
// (VERB_FOLLOWERS) or when the sentence ends there.
const PAST_OR_ADJECTIVE = set('made found lost paid sent spent built held kept left sold led felt saw thought understood broke woke');
// Words that end in "ed" and are not a past form.
const ED_BASE = set('need feed speed succeed proceed exceed bleed breed heed seed weed reed deed greed creed indeed embed shed shred sled');
const VERB_FOLLOWERS = set(`me us him her them you it my our his their your its the a an this that these those
  to in at on with for from about into as by until after before when while because if whether what why how
  who where there here away back up down out off over again too together abroad alone hard well next
  beside near behind across around through every each all both some many`);

const TITLES = set('Mr Mrs Ms Miss Dr Prof Professor Pak Bu Ibu Bapak Mas Mbak Kak Sir Madam Haji Hajjah Ustaz Ustadz Kyai');
// Lowercase titles that are followed by a name even when the name is typed in lowercase ("pak slamet").
const LOWER_TITLES = set('mr mrs ms dr pak bu bapak ibu mas mbak kak bang kang teh om tante kyai kiai haji hajjah gus ustaz ustadz');

// Cue words: the one or two words after them are masked in any letter case ("desa suka maju",
// "village of suka maju", "a boy named ucok", "people call me ucok").
const PLACE_CUES = set('desa dusun kampung kelurahan kecamatan kabupaten provinsi');
const NAME_CUES = set('named called nicknamed');
const CALL_OBJECTS = set('me him her us them');
const CUE_STOP = set(`the a an and or but so because when where while who whom whose which that this these those
  is was are were am be been has have had do does did will would can could should may might must not very
  also just only in on at of to for from with by as near after before then there here back out up off
  helped taught told said asked gave went came lives lived works worked studied halaman saya kami kita yang
  dan di ke dari itu ini`);
// Campus abbreviations that are also written in lowercase.
const CAMPUS_ABBR = set('ui ugm itb ipb unpad undip unair unhas unsri unand unnes uny uns usu upi uin');

// A capitalised run with one of these words is an institution (compared in lowercase).
const INSTITUTION = set(`university universitas institute institut college school sekolah sma smk smp sd
  sman smkn smpn man mts madrasah pesantren politeknik polytechnic academy akademi faculty fakultas
  department foundation yayasan ministry kementerian hospital clinic klinik puskesmas company pt cv ltd
  inc corp corporation tbk llc group bank club association organisation organization community
  komunitas council agency committee society union centre center lembaga dinas badan koperasi
  cooperative trust`);
const CONNECTORS = set('of de van von bin binti al el da der den');
const INSTITUTION_CONNECTORS = set('for and dan');

const PLACE_WORDS = set('Desa Kelurahan Kecamatan Kabupaten Kota Provinsi Dusun Kampung Pulau Village Regency District Province Island City');
const PLACE_ABBR = set('US USA UK UAE DKI DIY NTT NTB');
// Place names that are ordinary English words: masked only when capitalised.
const LOWER_SKIP = set('solo rote turkey china guinea');

// Indonesian provinces and islands (the compass words of a province name are added by the pattern below).
const REGIONS = `aceh, sumatra, sumatera, riau, riau islands, kepulauan riau, jambi, bengkulu, lampung,
  bangka belitung, bangka, belitung, banten, java, jawa, bali, nusa tenggara, kalimantan, borneo,
  sulawesi, gorontalo, maluku, moluccas, papua, lombok, sumbawa, flores, sumba, timor, madura, nias,
  halmahera, seram, buru, bintan, komodo, mentawai, natuna, raja ampat, morotai, biak, rote, alor,
  simeulue, wakatobi`;
const CITIES = `jakarta, surabaya, bandung, medan, semarang, makassar, palembang, depok, tangerang, bekasi,
  bogor, malang, yogyakarta, jogja, jogjakarta, solo, surakarta, denpasar, padang, pekanbaru,
  banjarmasin, pontianak, samarinda, balikpapan, manado, batam, bandar lampung, jayapura, ambon, kupang,
  mataram, banda aceh, palu, kendari, cirebon, tasikmalaya, sukabumi, serang, purwokerto, magelang,
  kediri, madiun, jember, banyuwangi, tegal, pekalongan, salatiga, garut, cimahi, karawang, bukittinggi,
  sorong, manokwari, merauke, ternate, palangkaraya, palangka raya, tarakan, singkawang, pangkalpinang,
  tanjungpinang, sleman, bantul, gresik, sidoarjo, nusantara`;
const COUNTRIES = `indonesia, malaysia, singapore, brunei, thailand, vietnam, cambodia, laos, myanmar,
  philippines, timor-leste, east timor, papua new guinea, australia, new zealand, fiji, samoa, tonga,
  vanuatu, palau, kiribati, tuvalu, nauru, micronesia, solomon islands, marshall islands, japan, china,
  south korea, north korea, korea, taiwan, hong kong, macau, mongolia, india, pakistan, bangladesh,
  sri lanka, nepal, bhutan, maldives, afghanistan, kazakhstan, uzbekistan, kyrgyzstan, tajikistan,
  turkmenistan, iran, iraq, syria, lebanon, israel, palestine, jordan, saudi arabia, yemen, oman,
  united arab emirates, qatar, bahrain, kuwait, turkey, türkiye, armenia, azerbaijan, georgia, cyprus,
  united kingdom, great britain, britain, england, scotland, wales, northern ireland, ireland, iceland,
  norway, sweden, finland, denmark, netherlands, holland, belgium, luxembourg, france, germany,
  switzerland, austria, liechtenstein, monaco, andorra, spain, portugal, italy, san marino, vatican,
  malta, greece, albania, north macedonia, montenegro, kosovo, serbia, bosnia, croatia, slovenia,
  slovakia, czechia, czech republic, poland, hungary, romania, bulgaria, moldova, ukraine, belarus,
  lithuania, latvia, estonia, russia, united states of america, united states, america, canada, mexico,
  guatemala, belize, honduras, el salvador, nicaragua, costa rica, panama, cuba, jamaica, haiti,
  dominican republic, bahamas, barbados, trinidad and tobago, puerto rico, colombia, venezuela, guyana,
  suriname, ecuador, peru, brazil, bolivia, paraguay, uruguay, argentina, chile, egypt, libya, tunisia,
  algeria, morocco, mauritania, mali, niger, chad, sudan, south sudan, eritrea, djibouti, ethiopia,
  somalia, kenya, uganda, rwanda, burundi, tanzania, mozambique, malawi, zambia, zimbabwe, botswana,
  namibia, south africa, lesotho, eswatini, madagascar, mauritius, seychelles, comoros, angola, congo,
  gabon, equatorial guinea, cameroon, central african republic, nigeria, benin, togo, ghana,
  ivory coast, burkina faso, liberia, sierra leone, guinea-bissau, guinea, senegal, gambia, cape verde,
  asia, europe, africa, oceania`;

const PLACE_ALTERNATIVES = [...new Set([REGIONS, CITIES, COUNTRIES].join(',').split(',').map((name) => name.trim()).filter(Boolean))]
  .sort((a, b) => b.length - a.length)
  .map((name) => escapeRe(name).replace(/[ -]/g, '[\\s-]+'))
  .join('|');
const PLACE_SOURCE = `(?<![${L}])(?:(?:north|south|east|west|central|southeast|southwest)\\s+)?(?:${PLACE_ALTERNATIVES})`
  + `(?:\\s+(?:utara|selatan|timur|barat\\s+daya|barat|tengah|tenggara|pegunungan|province|regency|city|islands?))?(?![${L}])`;
const PLACE_RE = new RegExp(PLACE_SOURCE, 'gi');
const PLACE_TEST = new RegExp(PLACE_SOURCE, 'i');

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const URL_RE = /(?:https?:\/\/|www\.)[^\s<>"'“”]+/gi;
const DOMAIN_RE = /(?<![A-Za-z0-9@._-])(?:[A-Za-z0-9-]+\.)+(?:com|org|net|edu|gov|io|info|app|dev|(?:ac|co|sch|go|or|web|my|biz|desa)\.id|(?:co|ac|org)\.uk|(?:com|edu)\.(?:au|sg|my)|ac\.jp)(?![A-Za-z0-9-])(?:\/[^\s<>"'“”]*)?/gi;
// Emails written so that a filter misses them (review R3-06): "name(at)mail.com", "name [at] mail [dot] com"
// and "name dot surname at campus dot ac dot id". The part in front of the sign is masked with it.
const MAIL_PART = /[A-Za-z0-9_%+-]+(?:\.[A-Za-z0-9_%+-]+)*/.source;
const MAIL_SIGN = /\s*[[(]\s*(?:at|dot)\s*[\])]\s*/.source;
const BRACKET_AT_RE = new RegExp(`(?:${MAIL_PART})?${MAIL_SIGN}(?:${MAIL_PART})?(?:${MAIL_SIGN}(?:${MAIL_PART})?)*`, 'gi');
// A chain of words joined by the words "dot" and "at". It is a contact only when it has a "dot".
const SPELLED_DOT_RE = /\sdot\s+(?:com|id|ac|org|net|co|edu|sch|go|io|uk)\b/i;
// "budi.santoso at gmail.com", "budi_santoso{at}yahoo.com", "budisantoso(a)gmail.com": the name goes with the domain.
const AT_WORD_MAIL_RE = /[A-Za-z0-9._-]+\s*(?:\bat\b|\(a\)|\{at\}|\[a\])\s*[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:com|id|org|net|edu|io|uk|co|ac|sch|go|gov|info)\b/gi;
const SPELLED_MAIL_RE = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]+(?:\s+(?:dot|at)\s+[A-Za-z0-9_-]+)+/gi;
const HANDLE_RE = /(?<![A-Za-z0-9._%+-])@[A-Za-z0-9_](?:[A-Za-z0-9_.]*[A-Za-z0-9_])?/g;
const PHONE_RE = /(?<![A-Za-z0-9])\+?\(?\d[\d\s().-]{5,}\d(?![A-Za-z0-9])/g;
const YEAR_RE = /^(?:1\d{3}|20\d{2})(?:s|[-–/](?:\d{2}|\d{4}))?$/;
const CURRENCY_BEFORE_RE = /(?<![A-Za-z])(?:Rp\.?|IDR|USD|US\$|EUR|GBP|AUD|SGD|MYR|JPY|CAD|NZD)\s*$/i;
const TRAILING_PUNCTUATION = /[.,;:!?)\]'"”’>]+$/;

function merge(spans) {
  const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  for (const span of sorted) {
    const last = out[out.length - 1];
    if (last && span.start < last.end) last.end = Math.max(last.end, span.end);
    else out.push({ ...span });
  }
  return out;
}

function wordTokens(text) {
  return [...text.matchAll(WORD_RE)].map((match) => {
    // "Budi's" is the word "Budi": the 's stays in the sentence.
    const word = match[0].replace(/['’]s$/i, '');
    return { word, start: match.index, end: match.index + word.length, cap: hasUpper(word) };
  });
}

// The code layer. Returns unmerged spans {start, end, tag} on `text`.
function codeSpans(text) {
  const spans = [];
  const hit = (start, end) => spans.some((span) => span.start < end && start < span.end);
  const add = (start, end, tag) => {
    if (end > start) spans.push({ start, end, tag });
  };

  // 1. Contacts: emails (also disguised ones), web addresses, @handles, phone numbers, and anything else with "@".
  for (const pattern of [EMAIL_RE, URL_RE, DOMAIN_RE, HANDLE_RE, /\S*@\S*/g]) {
    for (const match of text.matchAll(pattern)) {
      const body = match[0].replace(TRAILING_PUNCTUATION, '') || match[0];
      add(match.index, match.index + body.length, 'CONTACT');
    }
  }
  for (const match of text.matchAll(AT_WORD_MAIL_RE)) {
    add(match.index, match.index + (match[0].replace(TRAILING_PUNCTUATION, '') || match[0]).length, 'CONTACT');
  }
  for (const match of text.matchAll(BRACKET_AT_RE)) {
    const lead = match[0].length - match[0].trimStart().length;
    add(match.index + lead, match.index + match[0].trimEnd().length, 'CONTACT');
  }
  for (const match of text.matchAll(SPELLED_MAIL_RE)) {
    // "look at the dot on the map" is not a contact: the word after "dot" must look like a domain ending.
    if (SPELLED_DOT_RE.test(match[0])) add(match.index, match.index + match[0].length, 'CONTACT');
  }
  for (const match of text.matchAll(PHONE_RE)) {
    const digits = match[0].replace(/\D/g, '').length;
    const grouped = /^\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?$/.test(match[0]);
    const years = /^\d{4}\s*[-–]\s*\d{4}$/.test(match[0]);
    if (!grouped && !years && digits >= 8 && (/^[+(0]/.test(match[0]) || digits >= 10)) {
      add(match.index, match.index + match[0].length, 'CONTACT');
    }
  }

  // 2. Every token with a digit. A currency code in front of it is part of the number.
  for (const match of text.matchAll(/\S+/g)) {
    if (!/\d/.test(match[0])) continue;
    const lead = match[0].match(/^[("'“‘[<]+/)?.[0].length ?? 0;
    const tail = match[0].match(TRAILING_PUNCTUATION)?.[0].length ?? 0;
    let start = match.index + lead;
    const end = match.index + match[0].length - tail;
    if (end <= start || hit(start, end)) continue;
    const money = text.slice(0, start).match(CURRENCY_BEFORE_RE);
    if (money) start -= money[0].length;
    add(start, end, !money && YEAR_RE.test(text.slice(start, end)) ? 'YEAR' : 'NUMBER');
  }

  // 3. Capitalised words and runs of them.
  const tokens = wordTokens(text);
  const gapBefore = (i) => text.slice(tokens[i - 1].end, tokens[i].start);
  const abbreviated = (token) => TITLES.has(token.word) || LOWER_TITLES.has(token.word)
    || (token.word.length === 1 && token.cap && token.word !== 'I' && token.word !== 'A');
  const isInitial = (i) => {
    if (i === 0) return /^[\s"'“‘([]*$/.test(text.slice(0, tokens[0].start));
    const gap = gapBefore(i);
    if (/^\.\s+$/.test(gap) && abbreviated(tokens[i - 1])) return false; // "Dr. Sari", "B. J. Santoso"
    return /[.!?]["'”’)\]]*\s+["'“‘([]*$/.test(gap) || /(?:^|[\s,:;(])["“‘]$/.test(gap);
  };
  const joins = (i) => {
    const gap = gapBefore(i);
    return /^\s+$/.test(gap) || (/^\.\s+$/.test(gap) && abbreviated(tokens[i - 1]));
  };
  const runMember = (i) => i < tokens.length && tokens[i].cap && !I_FORMS.test(tokens[i].word)
    && !hit(tokens[i].start, tokens[i].end);

  function buildRun(first) {
    const members = [first];
    let last = first;
    let institution = INSTITUTION.has(tokens[first].word.toLowerCase());
    for (;;) {
      let next = last + 1;
      // Up to two lowercase connectors inside a name: "University of the West", "Siti binti Ahmad".
      let bridged = 0;
      while (bridged < 2 && next < tokens.length && !tokens[next].cap && joins(next) && (
        CONNECTORS.has(tokens[next].word)
        || (institution && INSTITUTION_CONNECTORS.has(tokens[next].word))
        || (bridged === 1 && tokens[next].word === 'the')
      )) {
        next += 1;
        bridged += 1;
      }
      if (!runMember(next) || !joins(next)) break;
      members.push(next);
      last = next;
      institution ||= INSTITUTION.has(tokens[next].word.toLowerCase());
    }
    return members;
  }

  // A month name stays only after a word such as "in" or "since".
  const allowedAt = (i) => {
    const { word } = tokens[i];
    if (!isAllowed(word)) return false;
    return !MONTH_NAMES.has(word)
      || (i > 0 && MONTH_LEADS.has(tokens[i - 1].word.toLowerCase()) && /^\s+$/.test(gapBefore(i)));
  };

  // Numbers and dates written in words: "twenty", "thirty-five", "two million rupiah", "dua puluh",
  // "the seventeenth of August". A month next to a number is masked with it.
  const spaced = (i) => i > 0 && i < tokens.length && /^\s+$/.test(gapBefore(i));
  const lower = (i) => tokens[i]?.word.toLowerCase() ?? '';
  const numberWord = tokens.map((token) => {
    const parts = token.word.toLowerCase().split('-');
    if (parts.some((part) => NUMBER_WORDS.has(part))) return 'hard';
    return parts.length === 1 && SOFT_NUMBERS.has(parts[0]) ? 'soft' : null;
  });
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const word = lower(i);
    if (CURRENCY_WORDS.has(word) && /\d\s+$/.test(text.slice(0, token.start))) add(token.start, token.end, 'NUMBER');
    // Lowercase "may" and "march" are ordinary words.
    if (!MONTHS.has(word) || (!token.cap && (word === 'may' || word === 'march'))) continue;
    const prev = spaced(i) ? (lower(i - 1) === 'of' && spaced(i - 1) ? i - 2 : i - 1) : -1;
    const next = spaced(i + 1) ? (lower(i + 1) === 'the' && spaced(i + 2) ? i + 2 : i + 1) : -1;
    const near = [prev, next].filter((k) => k >= 0 && numberWord[k] !== null);
    const digitNear = /\d(?:st|nd|rd|th)?,?\s+(?:of\s+)?$/i.test(text.slice(0, token.start))
      || /^,?\s+(?:the\s+)?\d/.test(text.slice(token.end));
    if (near.length === 0 && !digitNear) continue;
    add(token.start, token.end, 'NUMBER');
    for (const k of near) numberWord[k] = 'hard';
  }
  // Amounts with a fraction: "one and a half million", "three quarters of", "half a million", "a million
  // and a half", "one-third", "one point five million". The words in between ("and", "a", "of", "point")
  // become part of the number, so the loop below masks the whole amount with its currency word. This runs
  // after the dates, so a fraction next to a month ("the first half of March") is not read as a date.
  const counts = tokens.map((_, k) => numberWord[k] !== null && !ORDINAL_RE.test(lower(k).split('-').pop()));
  const harden = (from, to) => {
    for (let k = from; k <= to; k += 1) numberWord[k] = 'hard';
  };
  // Where the number starts when digits come first ("2 and a half"): word index -> position in the text.
  const digitLead = new Map();
  for (let i = 0; i < tokens.length; i += 1) {
    const word = lower(i);
    const parts = word.split('-');
    if (parts.length > 1 && parts.includes('one') && parts.some((part) => FRACTIONS.has(part))) numberWord[i] = 'hard';
    // "one point five", "satu koma lima". "At one point three of us ..." is not a number.
    if ((word === 'point' || word === 'koma') && spaced(i) && counts[i - 1] && spaced(i + 1) && counts[i + 1]
      && !(word === 'point' && lower(i - 1) === 'one' && lower(i - 2) === 'at')) harden(i - 1, i + 1);
    if (!FRACTIONS.has(word)) continue;
    // In front of a large unit: "half a million", "a quarter of a million", "setengah juta".
    let unit = i + 1;
    if (lower(unit) === 'of' && spaced(unit)) unit += 1;
    if ((lower(unit) === 'a' || lower(unit) === 'an') && spaced(unit)) unit += 1;
    const large = spaced(unit) && MAGNITUDES.has(lower(unit));
    if (large) harden(i, unit);
    // Straight after a counting number: "three quarters", "two fifths", "one third", "satu setengah".
    // "half", "quarter" and "third" only after "one", so "of the twelve half were girls" stays as it was.
    if (spaced(i) && counts[i - 1] && (lower(i - 1) === 'one' || !ONE_FRACTIONS.has(word))) harden(i - 1, i);
    // After "and": "one and a half", "a million and a half", "two and half", "2 and a half". Not when the
    // fraction is a share of what comes next, because "in 2020 and half of my class ..." and "I was twelve
    // and half my friends ..." are two things.
    const article = spaced(i) && (lower(i - 1) === 'a' || lower(i - 1) === 'an') ? 1 : 0;
    const and = i - article - 1;
    if (and < 0 || lower(and) !== 'and' || !spaced(and + 1) || (SHARE_LEADS.has(lower(i + 1)) && spaced(i + 1) && !large)) continue;
    if (spaced(and) && counts[and - 1]) {
      harden(and - 1, i);
    } else {
      // Digits in front, but not a year.
      const digits = text.slice(0, tokens[and].start).match(/(?<!\S)\d{1,3}(?:[.,]\d+)?\s+$/);
      if (digits) {
        harden(and, i);
        digitLead.set(and, tokens[and].start - digits[0].length);
      }
    }
  }
  for (let i = 0; i < tokens.length; i += 1) {
    if (numberWord[i] === null) continue;
    let last = i;
    let hard = numberWord[i] === 'hard';
    for (;;) {
      let next = last + 1;
      if (lower(next) === 'and' && spaced(next) && numberWord[next + 1]) next += 1;
      if (next >= tokens.length || numberWord[next] === null || !spaced(next)) break;
      hard ||= numberWord[next] === 'hard';
      last = next;
    }
    if (hard) {
      const end = CURRENCY_WORDS.has(lower(last + 1)) && spaced(last + 1) ? last + 1 : last;
      add(digitLead.get(i) ?? tokens[i].start, tokens[end].end, 'NUMBER');
    }
    i = last;
  }

  // True when what follows the first word of a sentence shows that the word is a person (see NAME_STARTERS).
  const personFollows = (i) => {
    // "Will's advice", "Will, my teacher, ..."
    if (/^(?:['’]s(?![A-Za-z])|,)/.test(text.slice(tokens[i].end))) return true;
    let k = i + 1;
    if (!spaced(k) || tokens[k].cap) return false;
    // "Will and I", "Will and my sister", "Will and Budi". "Will and courage" is the ordinary noun.
    if (tokens[k].word === 'and' || tokens[k].word === 'or') {
      return spaced(k + 1) && (tokens[k + 1].cap || NAME_PARTNERS.has(tokens[k + 1].word));
    }
    // One adverb may stand in between: "Will often said ...". Not after "An" ("An often told story").
    if (tokens[i].word !== 'An' && (MID_ADVERBS.has(tokens[k].word) || /ly$/.test(tokens[k].word))
      && spaced(k + 1) && !tokens[k + 1].cap) k += 1;
    const verb = tokens[k].word.replace('’', "'");
    if (SUBJECT_VERBS.has(verb)) return true;
    if (!PAST_OR_ADJECTIVE.has(verb) && !(/^[a-z]{2,}ed$/.test(verb) && !ED_BASE.has(verb))) return false;
    return /^\s*(?:[.!?]|$)/.test(text.slice(tokens[k].end)) || (spaced(k + 1) && VERB_FOLLOWERS.has(tokens[k + 1].word));
  };

  const used = new Array(tokens.length).fill(false);
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (used[i] || hit(token.start, token.end)) continue;
    // A title in any letter case before a lowercase word: "pak slamet", "Mbak dewi", "kyai haji ahmad".
    // Only the first word after the title, or after a chain of titles, is masked. A second name
    // ("pak slamet riyadi") is left to the on-device layer, so that an ordinary word is not masked.
    const named = (k) => tokens[k + 1] && !tokens[k + 1].cap && /^\.?\s+$/.test(gapBefore(k + 1))
      && !hit(tokens[k + 1].start, tokens[k + 1].end);
    if ((LOWER_TITLES.has(token.word.toLowerCase()) || TITLES.has(token.word)) && named(i)) {
      let last = i + 1;
      while (LOWER_TITLES.has(tokens[last].word) && named(last)) last += 1;
      add(token.start, tokens[last].end, 'NAME');
      for (let k = i + 1; k <= last; k += 1) used[k] = true;
      continue;
    }
    if (!token.cap || I_FORMS.test(token.word)) continue;

    let run = buildRun(i);
    for (const member of run) used[member] = true;
    let startsSentence = isInitial(i);
    if (startsSentence && SAFE_LEADS.has(token.word)) {
      run = run.slice(1);
      startsSentence = false;
    }
    const institution = run.some((member) => INSTITUTION.has(tokens[member].word.toLowerCase()));
    if (!institution) {
      while (run.length > 0 && allowedAt(run[0])) {
        run = run.slice(1);
        startsSentence = false;
      }
      while (run.length > 0 && allowedAt(run[run.length - 1])) run = run.slice(0, -1);
    }
    if (run.length === 0) continue;
    const from = tokens[run[0]].start;
    const to = tokens[run[run.length - 1]].end;
    const place = PLACE_TEST.test(text.slice(from, to))
      || run.some((member) => PLACE_ABBR.has(tokens[member].word) || PLACE_WORDS.has(tokens[member].word));
    // One capitalised word at the start of a sentence stays only when it is a common starter, and a
    // starter that is also a first name stays only when nothing after it shows a person.
    const first = tokens[run[0]].word;
    if (startsSentence && run.length === 1 && !place && STARTERS.has(first)
      && !(NAME_STARTERS.has(first) && personFollows(run[0]))) continue;
    // "Yesterday Budi met me": the time word stays, because the tense explanation needs it. Only words that
    // cannot be a name are skipped this way.
    const lead = startsSentence && run.length > 1 && TIME_LEADS.has(tokens[run[0]].word) ? 1 : 0;
    add(lead ? tokens[run[1]].start : from, to, institution ? 'INSTITUTION' : place ? 'PLACE' : 'NAME');
  }

  // 3b. Cue words and campus abbreviations in lowercase. A capitalised word after a cue is already masked
  // by step 3. A word made of "x" only is a part that was masked before (see maskSpans and finalCheck).
  const cueGap = (k) => k > 0 && /^\s+["'“‘]?$/.test(gapBefore(k));
  for (let i = 0; i < tokens.length; i += 1) {
    const word = lower(i);
    if (CAMPUS_ABBR.has(tokens[i].word)) add(tokens[i].start, tokens[i].end, 'INSTITUTION');
    let from = -1;
    let tag = 'NAME';
    if (PLACE_CUES.has(word)) {
      from = i + 1;
      tag = 'PLACE';
    } else if (word === 'village' && lower(i + 1) === 'of' && spaced(i + 1)) {
      from = i + 2;
      tag = 'PLACE';
    } else if (NAME_CUES.has(word)) {
      from = i + 1;
    } else if (word === 'call' && CALL_OBJECTS.has(lower(i + 1)) && spaced(i + 1)) {
      from = i + 2;
    }
    if (from < 0 || from >= tokens.length || tokens[from].cap) continue;
    let last = -1;
    for (let k = from; k < Math.min(from + 2, tokens.length); k += 1) {
      const target = lower(k);
      const gap = k === from ? cueGap(k) : spaced(k);
      if (!gap || tokens[k].cap || /^x+$/.test(target) || CUE_STOP.has(target) || PRONOUNS.has(target) || numberWord[k] === 'hard') break;
      last = k;
    }
    if (last >= from) add(tag === 'PLACE' && PLACE_CUES.has(word) ? tokens[i].start : tokens[from].start, tokens[last].end, tag);
  }

  // 4. Place names in any letter case.
  for (const match of text.matchAll(PLACE_RE)) {
    if (match[0] === match[0].toLowerCase() && LOWER_SKIP.has(match[0])) continue;
    add(match.index, match.index + match[0].length, 'PLACE');
  }
  return spans;
}

const PRONOUNS = set('i me my mine we us our ours he him his she her hers they them their theirs you your yours it its');

// Spans for the strings the on-device model returned. Every occurrence in the sentence is masked.
const TIME_LEADS = new Set('Yesterday Tomorrow Tonight Today Lately Already Recently Currently Now Then'.split(' '));
// Words of a model answer that are never masked on their own when the full answer is not in the sentence.
const ENTITY_FILLERS = new Set(`the of and in at to from near a an my our his her their this that town city village
  district province country island university school college institute company foundation office mr mrs ms dr
  prof pak bu ibu bapak`.split(/\s+/));
function entitySpans(text, entities) {
  const spans = [];
  const queue = [];
  for (const raw of Array.isArray(entities) ? entities : []) {
    if (typeof raw !== 'string') continue;
    // The model may add a full stop or quotes around what it found.
    const entity = raw.trim().replace(/^[\s.,;:!?"'“”‘’()[\]]+|[\s.,;:!?"'“”‘’()[\]]+$/g, '').replace(/\s+/g, ' ');
    if (entity.length < 2 || entity.length > 80 || PRONOUNS.has(entity.toLowerCase())) continue;
    queue.push(entity);
    // "the town of wonosobo" for a sentence that only says "wonosobo": when the full answer is not in the
    // sentence, its words are tried one by one, so a detail the model saw is not sent because of its wording.
    if (!text.toLowerCase().includes(entity.toLowerCase())) {
      for (const word of entity.split(' ')) {
        if (word.length >= 3 && !ENTITY_FILLERS.has(word.toLowerCase()) && !PRONOUNS.has(word.toLowerCase())) queue.push(word);
      }
    }
  }
  for (const entity of queue) {
    const pattern = new RegExp(`(?<![${L}0-9])${escapeRe(entity).replace(/ /g, '\\s+')}(?![${L}0-9])`, 'gi');
    for (const match of text.matchAll(pattern)) {
      const words = match[0].toLowerCase().split(/\s+/);
      let tag = 'NAME';
      if (words.some((word) => INSTITUTION.has(word))) tag = 'INSTITUTION';
      else if (PLACE_TEST.test(match[0])) tag = 'PLACE';
      else if (/\d/.test(match[0])) tag = 'NUMBER';
      spans.push({ start: match.index, end: match.index + match[0].length, tag });
    }
  }
  return spans;
}

// All masked spans of a sentence, merged and sorted: [{start, end, tag}]. entities: strings from the
// on-device layer (optional).
export function maskSpans(sentence, entities = []) {
  const text = String(sentence ?? '');
  let spans = merge([...codeSpans(text), ...entitySpans(text, entities)]);
  // The rules run once more on what is left; anything they still find is masked too.
  let rest = text;
  for (const span of spans) rest = rest.slice(0, span.start) + 'x'.repeat(span.end - span.start) + rest.slice(span.end);
  const more = codeSpans(rest);
  if (more.length > 0) spans = merge([...spans, ...more]);
  return spans;
}

// mark: optional {start, end} that is wrapped in << >>. It must not overlap a span.
function render(text, spans, mark = null) {
  const parts = spans.map((span) => ({ start: span.start, end: span.end, text: `[${span.tag}]`, order: 2 }));
  if (mark) {
    parts.push({ start: mark.start, end: mark.start, text: '<<', order: 0 });
    parts.push({ start: mark.end, end: mark.end, text: '>>', order: 1 });
  }
  parts.sort((a, b) => a.start - b.start || a.order - b.order);
  let out = '';
  let at = 0;
  for (const part of parts) {
    out += text.slice(at, part.start) + part.text;
    at = Math.max(at, part.end);
  }
  return out + text.slice(at);
}

// {text, spans}: the sentence with every span replaced by its tag, such as [NAME] or [PLACE].
export function maskSentence(sentence, entities = []) {
  const text = String(sentence ?? '');
  const spans = maskSpans(text, entities);
  return { text: render(text, spans), spans };
}

// Final check on text that is about to be shown or sent. Tags and the << >> marks are ignored.
// ok is false when the rules still find a digit, an "@", a capitalised word outside the allow-list or
// any other detail they mask. problems: [{text, tag}] names each part.
export function finalCheck(text) {
  const source = String(text ?? '').replace(/<<|>>/g, '');
  const guarded = source.replace(TAG_RE, (tag) => `[${'x'.repeat(tag.length - 2)}]`);
  const problems = merge(codeSpans(guarded)).map((span) => ({ text: source.slice(span.start, span.end), tag: span.tag }));
  // The rules only know Latin letters. A word in another script may be a name, so it blocks sending.
  for (const match of source.matchAll(/(?:(?!\p{Script=Latin})[\p{L}\p{M}])+/gu)) problems.push({ text: match[0], tag: 'NAME' });
  return { ok: problems.length === 0, problems };
}

const touches = (spans, start, end) => spans.some((span) => (start === end
  ? span.start < start && start < span.end
  : span.start < end && start < span.end));

// False when the text has a sentence end before its last word (review R3-13). paragraphs.js splits only
// where the next sentence starts with a capital letter, so "i came. then i left." arrives here as one piece.
// A full stop after a title, "St.", "e.g.", "i.e.", "vs." or an initial is not a sentence end.
// An initial ("Budi S. Hartono") is not a sentence end only when the next word starts with a capital letter,
// and a full stop glued to the next word ("late.then") is a sentence end unless the token is a web address.
const TITLE_END = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|St|vs|e\.g|i\.e)\.$/;
const INITIAL_END = /(?:^|[\s(.])[A-HJ-Z]\.$/;
const DOMAIN_PARTS = new Set('www com id ac org net co edu sch go io uk gov info my sg au nl de jp'.split(' '));
function hasGluedStop(source) {
  return source.split(/\s+/).some((token) => {
    if (token.includes('@')) return false;
    const parts = token.replace(/[.!?,;:"'”’)\]]+$/, '').split(/[.!?]+/);
    if (parts.length < 2 || parts.some((part) => DOMAIN_PARTS.has(part.toLowerCase()))) return false;
    return parts.slice(0, -1).some((part, i) => /[A-Za-z]{2,}$/.test(part) && /^[A-Za-z]{2,}/.test(parts[i + 1]));
  });
}
export function isOneSentence(text) {
  const source = String(text ?? '').trim();
  if (hasGluedStop(source)) return false;
  for (const match of source.matchAll(/[.!?]+["'”’)\]]*(?=\s+\S)/g)) {
    const head = source.slice(0, match.index + match[0].length);
    if (TITLE_END.test(head)) continue;
    if (INITIAL_END.test(head) && /^\s+[A-Z]/.test(source.slice(match.index + match[0].length))) continue;
    return false;
  }
  return true;
}

// The sentence of a slip with the suggested fix in place of the slip, or null when the slip cannot be
// located. explain.js gives this text to the on-device layer as well, so a fix that would be sent is
// checked by both layers (review R3-23).
export function sentenceWithFix(slip) {
  const sentence = String(slip?.sentence?.text ?? '');
  const offset = slip?.sentence?.start ?? 0;
  const start = (slip?.start ?? -1) - offset;
  const end = (slip?.end ?? -1) - offset;
  if (!(start >= 0 && end >= start && end <= sentence.length)) return null;
  return sentence.slice(0, start) + String(slip.corrected ?? '') + sentence.slice(end);
}

// The sentence around one slip, anonymised, with the slip marked <<like this>>.
// Returns {blocked, reason, sentence, spans}. blocked is true when the slip or its fix overlaps a masked
// part, when the text is too long or is more than one sentence, or when the result fails the final check.
// A blocked slip gets no cloud explanation. entities: strings the on-device layer found in the sentence
// and in the sentence with the fix.
export function anonymizeSlip(slip, entities = []) {
  const sentence = String(slip?.sentence?.text ?? '');
  const offset = slip?.sentence?.start ?? 0;
  const start = (slip?.start ?? -1) - offset;
  const end = (slip?.end ?? -1) - offset;
  const spans = maskSpans(sentence, entities);
  const blocked = (reason) => ({ blocked: true, reason, sentence: render(sentence, spans), spans });
  if (!(start >= 0 && end >= start && end <= sentence.length)) return blocked('range');
  if (touches(spans, start, end)) return blocked('slip-personal');
  const corrected = String(slip.corrected ?? '');
  const fixed = sentence.slice(0, start) + corrected + sentence.slice(end);
  if (touches(maskSpans(fixed, entities), start, start + corrected.length)) return blocked('fix-personal');
  const marked = render(sentence, spans, { start, end });
  if (marked.length > MAX_SENTENCE_CHARS || !isOneSentence(sentence)) return blocked('too-long');
  if (!finalCheck(marked).ok) return blocked('final-check');
  return { blocked: false, reason: null, sentence: marked, spans };
}

// ---- On-device layer ---------------------------------------------------------------------------------

export function entityPrompt(sentence) {
  return [
    'List every word or phrase in the sentence below that could identify a person or a group.',
    'Include names of people, nicknames, schools, universities, companies, organisations, villages, cities, regions and countries, and other identifying details such as an ID number, an address or an exact date.',
    'Copy each one exactly as it is written in the sentence. Do not list ordinary words.',
    'If there is none, return an empty list.',
    'Return JSON: {"entities": ["..."]}',
    '',
    `Sentence: ${sentence}`,
  ].join('\n');
}

export function parseEntities(raw) {
  const text = String(raw ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data?.entities;
  if (!Array.isArray(list)) throw new Error('The on-device model did not return a list.');
  return list.filter((item) => typeof item === 'string').map((item) => item.trim()).filter(Boolean);
}

// model: from firebase.js createEntityModel() (on-device only, JSON constraint {entities: [string]}).
// Returns the strings the model found. onSource gets the inference source the SDK reports.
export async function findEntitiesOnDevice(model, sentence, onSource = null) {
  const result = await model.generateContent(entityPrompt(sentence));
  if (typeof onSource === 'function') onSource(result.response.inferenceSource ?? null);
  return parseEntities(result.response.text());
}

// ---- Scoring helper for the anonymisation test (claim K16) -------------------------------------------

const LEAK_STOP = set('of the and for de di dan bin binti van a an in at');

// Labelled entities ({type, text}) that are still readable in `output`. An entity counts as leaked when
// any of its words (two characters or more, small joining words aside) is still there, in any letter case.
// scripts/score_pii.py uses the same rule.
export function leakedEntities(output, entities) {
  const hay = String(output ?? '');
  return entities.filter((entity) => entity.text.split(/\s+/)
    .map((piece) => piece.replace(/^[("'“‘[]+|[)"'”’\].,;:!?]+$/g, ''))
    .filter((piece) => piece.length >= 2 && !LEAK_STOP.has(piece.toLowerCase()))
    .some((piece) => new RegExp(`(?<![A-Za-z0-9])${escapeRe(piece)}(?![A-Za-z0-9])`, 'i').test(hay)));
}
