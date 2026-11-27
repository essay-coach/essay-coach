# Essay Coach

An on-device coach for scholarship essays and personal statements, made for Indonesian applicants and built with **Firebase AI Logic hybrid inference** in Chrome.

Not affiliated with or endorsed by any scholarship programme. Check your programme's own rules.

- Hosted app: https://bha26-essay-coach.web.app
- Reproduce our test: https://bha26-essay-coach.web.app/test/ (published on purpose; to repeat it you need desktop Chrome with Gemini Nano 4 ready on the device)

## Value proposition

Gemini Nano 4 checks the grammar of your essay inside Chrome, so your full essay never leaves your computer, and the app asks you to try your own fix before it shows the suggestion. When you ask why something is wrong, one masked sentence that you have reviewed goes to the cloud, and Gemini explains the slip by comparing English with Indonesian grammar.

The contest FAQ calls the on-device model Gemini Nano 4. The Chrome flag that turns it on is called "Gemma 4 for Built-in AI".

## Who it is for

Indonesian applicants who write a scholarship essay in English.

- LPDP's guide for its first 2026 intake requires a personal statement in the online form (guide dated 22 January 2026).
- LPDP reports that it has supported 58,444 degree scholarship recipients (press release SP-1/2026).
- UNESCO UIS counts 79,191 Indonesian students abroad in 2024 (accessed 19 Nov 2026).
- EF EPI 2025 ranks Indonesia 80 of 123, with a score of 471 and a writing score of 479. EF EPI uses volunteer online test takers, so it does not describe all Indonesians.

These numbers describe the setting. They do not say how many people will use this app.

## Paraphrasing, translation and AI detectors

Some applicants write a rough draft themselves and then ask an AI tool to paraphrase it so it sounds polished. Others speak English well but write it with difficulty, so they translate their Indonesian draft with a machine translator and then ask an AI tool to make it sound professional. In both cases the essay can stop sounding like the person who will sit the interview.

- The Australia Awards 2026 AI guide allows checking spelling and grammar, but not rewriting, paraphrasing or polishing your writing to sound more professional. It says that written and spoken communication may be assessed in interviews, that writing which does not match how you speak may raise concerns about authenticity, and that AI detection tools are used for indicative checks only.
- AI detectors can also flag text that a person wrote. In one study, seven GPT detectors of March 2023 flagged on average 61.22% of 91 human-written TOEFL essays as AI-generated, while essays by US eighth graders were classified almost perfectly (Liang et al., 2023, *Patterns*). The essays came from one Chinese education forum, not from Indonesian applicants, and Turnitin was not among the detectors tested.

Essay Coach therefore does not paraphrase, translate or polish. It proposes the smallest grammar fix, and it asks you to try your own fix first. It makes no promise about Turnitin or any other detector. Two plain-code features show how much of the essay is still yours: "Your own words kept" after a check, and "Bring back your own words" for a paragraph that a tool has already rewritten.

## What works today (25 November 2026)

In the code, with 264 automated tests that use stand-in models:

- Paragraph check on the device, the slip list from a word diff, and the output guard.
- Attempt-first fixing: the suggested fix stays hidden until you try your own or choose "Show the fix". Optional punctuation suggestions, and slips with nothing to retype, show the fix at once. A typed fix that is not an exact match is judged on the device, in your own essay and in sample mode.
- Masking of one sentence, the consent dialog, and the cloud explanation in Indonesian and English.
- A pattern profile across drafts, kept on this computer without essay text.
- "Your own words kept": after a check, the share of your words that are still in the essay with your decisions. Plain code, no AI.
- "Bring back your own words": paste a paragraph you wrote and the same paragraph after a tool rewrote it, then choose, part by part, whose words to keep. Plain code on this computer, nothing is sent or saved.
- Sample mode with bundled fictional essays, a "Data sent to the cloud" panel, and App Check with reCAPTCHA Enterprise.

Run on a device so far, on one macOS laptop on 19 November 2026 (see "What we measured"):

- The paragraph check on the test page, with prompt versions 1, 2 and 3.
- The retest on 10 new paragraphs.
- The two masking layers on the first masking set.
- The second masking set and both try-first judge sets, on 21 November on a Windows laptop (Chrome 158).
- Sample mode on 25 November on the same macOS laptop: with the on-device model ready, "Check this sample" sent no request and the SDK reported `on_device`. With the app's own model call replayed with the on-device status set to unavailable (not a click on the screen), the Network tab showed the App Check token request, a reCAPTCHA Enterprise request and one `generateContent` call to the cloud model.

On the hosted site (version 2026-11-25.2), in Chrome 158 on the same macOS laptop, on 25 November 2026 (the site now runs version 2026-11-26.1, which removes the direct Prompt API code from the test page and rewords two sentences, one on the home page and one in the consent dialog; we did not repeat these runs on it, but all 35 hosted files were compared with the repository and the home page and test page load):

- The sample screen, one cloud explanation of a fictional sentence with the consent dialog, and the answer in Indonesian. The log showed mode `ONLY_IN_CLOUD` and source `in_cloud`. This was one manual run, not a measurement.
- The Content Security Policy is enforced (header `Content-Security-Policy`). We saw no violation event in that run.
- In the Firebase console, App Check for Firebase AI Logic shows "Basic - Enforced", with 100% of requests verified.

No recorded device test yet:

- The full own-essay flow on the hosted site with a real personal statement. We tested with fictional text only.

## How we used Firebase AI Logic

The inference mode is chosen by data sensitivity. Every model call that the app and the test page make goes through the Firebase AI Logic SDK (`public/js/firebase.js`, five model makers). The app also asks Chrome directly whether the on-device model is available (`LanguageModel.availability()`), which only reads a status. Before version 2026-11-25.2 the test page also had a fallback button that called Chrome's Prompt API directly. The five result files in `docs/results` were not made with it (each records the path `firebase-sdk-only-on-device`). The button was removed in 2026-11-25.2, and its code and two Console snippets that used that code were removed in 2026-11-26.1. All of them remain in the git history.

| Feature | Inference mode | What leaves the device |
|---|---|---|
| Correction of your own essay, with minimal edits (Gemini Nano 4) | `ONLY_ON_DEVICE` | Nothing |
| Judging the fix you typed, when it is not an exact match, in your own essay and in sample mode. Without a ready on-device model only an exact match is recognised, and the card says so | `ONLY_ON_DEVICE` | Nothing |
| Second masking layer for one sentence | `ONLY_ON_DEVICE` | Nothing |
| Explanation of one slip (Gemini in the cloud) | `ONLY_IN_CLOUD` | One masked sentence, the error category, the team's hint for that category and, once you have seen it, the suggested fix. Only after you see them and tap "Send this sentence" |
| Sample mode, bundled fictional essays | `PREFER_ON_DEVICE` with the SDK's cloud fallback when the on-device model is ready, `ONLY_IN_CLOUD` when it is not | Fictional sample text, a fixed instruction text (listed in the panel), and a sample sentence you approve for an explanation, as you edited it. A fix you type is checked on the device only |

Plain code, no AI: the slip list (word diff), the output guard, the first masking layer, the checks on each cloud answer, and the pattern profile.

- **Own essay, device only.** A personal statement is full of identifying details. There is no cloud fallback for your own text. Without the on-device model, the app offers sample mode instead.
- **Explanation, cloud only.** Chrome's Prompt API accepts only English, Japanese, Spanish, German and French (Chrome Prompt API documentation, accessed 19 Nov 2026; the page says more languages are in development). An explanation in Indonesian has to come from the cloud.
- **Samples, device first.** The sample essays are fictional and hold no personal data, so the cloud fallback carries no personal data. If the cloud cannot be reached, a stored example result is shown and labelled.

**Output guard.** It drops a change that deletes or rewrites content, moves a phrase of three or more words, changes a number written in digits or a negation, or only switches British and American spelling. It removes labels and notes the model adds, and rejects an answer that changes more than 40% of the words.

**Masking.** Rules in code replace the details they detect with tags such as `[NAME]`: capitalised names, institutions and places, numbers and dates in digits or in words, amounts with a fraction written in words, years and contact details. A sentence starter that is also a first name (Will, Can, Do, An) is masked when the next words show a person. Then the on-device model reads the sentence for names the rules missed. Lowercase names and details the rules do not know depend on that second layer and on your own review. The app masks the details it detects; you review and edit before sending. The full essay is never sent. In sample mode without the on-device model, only the rule-based layer runs, and the preview says so. Text with more than one sentence is blocked.

**Explanation.** One cloud call returns the explanation and the contrast in Indonesian and English, plus one example pair. A button switches the language without a new request. Code checks every answer and shows the team's bundled hint instead when the answer repeats six words in a row of your sentence or gives a fix you have not seen. Each answer is labelled "AI explanation, may be wrong".

## What we measured

**Correction, internal test, 25 team-written paragraphs.** The paragraphs are fictional, and the answer key has 52 errors (`public/test/paragraphs.json`, SHA-256 `c276518c...89f9`). One macOS laptop ran each paragraph 3 times per prompt through the Firebase AI Logic SDK with `ONLY_ON_DEVICE`, in two sessions on 19 November 2026: versions 1 and 2 in the afternoon (150 on-device runs), version 3 in the evening (75 on-device runs). The median was 2.4 s per paragraph in both sessions.

| Prompt | Error instances found (52 errors, 3 runs) | False edits, raw | False edits after the guard | Guard result on 75 answers |
|---|---|---|---|---|
| Version 1 | 150 of 156 | 36 | 19 | 68 unchanged, 7 trimmed, 0 rejected |
| Version 2 (minimal edits) | 137 of 156 | 1 | 0 | 74 unchanged, 1 trimmed, 0 rejected |
| Version 3 (in the app: version 2 plus a tense rule) | 145 of 156 | 0 | 0 | 75 unchanged, 0 trimmed, 0 rejected |

- The version 3 row is not a blind result: its tense rule was written after we had seen these 25 paragraphs.
- Same output in all 3 runs: version 2 for 20 of 25 paragraphs, version 3 for 16 of 25. The raw rate of version 2 was 0.03 false edits per 100 words.
- Verb tense that depends on a time word is where version 3 still misses errors. Our own count from the raw results file: across the 3 runs, version 3 missed 4 different errors on these 25 paragraphs (2 verb tense, 1 noun number, 1 preposition; 11 of 156 error instances) and 1 more verb tense error on the 10 held-out paragraphs below (3 of 60 instances). Three of the 5 errors missed on the 35 paragraphs are tense errors.
- The guard removed false edits of versions 1 and 2 and lost no error that the model had found. Its rules were written after that run, with those outputs in view, so this is not a blind test of the guard. In the evening session it changed none of the 135 answers.

**Retest, internal test, 10 team-written held-out paragraphs, 20 errors, 3 runs, one laptop.** The answer key (`public/test/heldout.json`, SHA-256 `35596ae7...25d7`) was recorded before the model ran. Version 3 found 57 of 60 error instances and version 2 found 51 of 60, both without a false edit. Seven verbs that were already correct next to a time word stayed unchanged in all 3 runs (21 checks). The gap comes from two tense errors whose time word is named in the version 3 prompt, so it is not evidence for every time word.

**Machine-translated paragraphs, internal test, 10 paragraphs x 3 runs, one Windows laptop.** We wrote 10 fictional Indonesian paragraphs in the style of a personal statement, and a team member put them through Google Translate on 21 November 2026 and pasted the English unedited (`public/test/mt_paragraphs.json`, SHA-256 `707b2f58...107f`, committed before the run). We found no grammar error in the translations, so the set measures unnecessary changes only. With prompt version 3 on the device (30 of 30 runs `on_device`, median 8.5 s), the model proposed 10 changes to correct text in 7 of 30 outputs (0.98 per 100 words), for example dropping "is what" from "that experience is what led me". The output guard kept all of them, so they would appear as slips. The outputs were identical in all 3 runs for 6 of 10 paragraphs. The labels are one reviewer's judgement.

**Masking, internal test, 40 team-written sentences.** The set has 68 labelled details (`public/test/pii_sentences.json`, SHA-256 `c96ad534...3cc9`). On 19 November 2026, with the code of that day, the two layers together masked 66 of 68 details on the device. One first name and part of one amount written in words stayed readable. The code layer alone masked 57 of 68. This is not a blind score, because the rules were written with the same sentences in view. Ordinary words were masked as well in 6 of the 40 sentences.

**Second masking set, internal test, 30 team-written sentences, one Windows laptop.** The set (`public/test/pii_sentences_v2.json`, SHA-256 `0b838e4e...0ca6`) was committed before the masking rules were changed on 20 November. On 21 November the two layers masked 55 of 56 labelled details: 53 of the 54 blind details and both amount details whose wording matches test sentences written for the new amount rule. One first name stayed readable. Ordinary words were masked too, 35 spans in 21 of 30 sentences ("parents", "teacher" became [NAME]).

**Try-first judge, internal test, 24 typed fixes x 3 runs, one Windows laptop.** The judge changed on 21 November after the first measurement. Before: the model chose one of three words. After: it sees the suggested fix as a reference sentence and answers three true/false checks, and plain code turns them into the verdict; a contraction written out ("do not" for "don't") is read by plain code as unchanged.

| Set | Judge | Wrong fixes called right | Faulty fixes accepted | Right fixes accepted | Same verdict in 3 runs | Median time |
|---|---|---|---|---|---|---|
| `attempt_set.json` (`cc6c9ace...5acd`) | before | 11 of 24 | 16 of 48 | 24 of 24 | 18 of 24 | 2.4 s |
| `attempt_set.json` | after | 2 of 24 | 5 of 48 | 19 of 24 | 14 of 24 | 5.9 s |
| `attempt_set_v2.json` (`a085b2d5...6a5c`) | after | 4 of 24 | 6 of 48 | 16 of 24 | 7 of 24 | 6.2 s |

The first set is not blind for the new judge, because the change was made after its results were read. The second set was committed before the change, but by the same writer who had read those results.

Scores come from `scripts/score_test.py`, `scripts/apply_guard.mjs`, `scripts/score_pii.py` and `scripts/score_attempts.py`. The result files of 19 November are in `docs/results/`: the afternoon run and the evening retest (raw and guarded), and the masking run.

These are internal-test numbers, not a study with real applicants.

## Known limits

- A fix that only changes spacing is not shown as a slip.
- A paragraph over 300 words is skipped with a note. This is an app limit, not a measured model limit.
- Some spelling variants are dropped by the guard ("draught" to "draft"), while practise/practice and licence/license changes are shown.
- The retest set has no word-order paragraph.
- Slips are counted per changed word. "every children deserve" becomes "every child deserves" and shows as two slips.
- Masking also hides some ordinary words: "city" or "school" in the first masking test, and "Will", "Can" or "Do" at the start of a sentence when the next words look like a person ("Will, not talent, decides ..." becomes "[NAME], not talent, decides ..."). The explanation can be less exact then. You can edit the sentence before you send it.
- A first name at the start of a sentence can stay readable to the code layer, for example before a verb that does not agree with it ("Will are my best friend"), before a modal ("Will might join") or before a dash or a bracket ("Will (my roommate) lent me ..."). Only the on-device layer and your own review can catch it then.
- Sample mode without the on-device model calls the cloud model with a fixed instruction text. We tuned that text on the two bundled sample essays and measured it on the same two, so it says little about other essays. The free tier of the cloud model has a request limit: we saw HTTP 429 when we sent requests in quick succession. When the limit is reached, the app shows the stored result of the sample and says so.
- A fix typed before the on-device model is ready is not judged, and that slip cannot be tried again.
- The try-first judge is strict: in the tests above it turned down 5 to 8 of 24 right wordings and still accepted a few faulty ones. Its verdict is a hint. After two tries the suggested fix is shown, and you choose.

- Machine-translated English is a weak fit. In our small test the translations had no grammar error, and the model still proposed a few unnecessary changes (see "What we measured"). The app cannot bring back a writer's own voice when there is no English draft by the writer. Word-choice errors (a correct word with the wrong meaning in context) have no category of their own.
- The try-first judge reads one sentence only. A time word in the sentence before is not seen: in sample mode it accepted "teach" for "teached" although the paragraph starts with "Last year" ("taught").

## Before you test

- Your own essay needs desktop Chrome with the **Gemma 4 for Built-in AI** flag enabled in `chrome://flags` (contest FAQ), then a restart of Chrome.
- Chrome's documented device needs are at least 22 GB of free storage, and either a GPU with more than 4 GB of VRAM or a CPU with 16 GB of RAM and 4 cores (Chrome Prompt API documentation, accessed 19 Nov 2026).
- On other devices the app shows a message and a labelled sample mode with fictional essays.

## Privacy

- Your essay is processed only by the on-device model. The cloud receives at most one masked sentence per explanation, after you preview and approve it. The dialog opens with the focus on "Don't send". In the preview you can remove words or replace them with a tag; text cannot be added.
- This project runs on the free Spark plan, so Gemini API calls are "Unpaid Services": Google may use what is sent to improve its products, and human reviewers may read it (Gemini API Additional Terms and Firebase AI Logic data governance, both accessed 19 Nov 2026). The consent dialog says this before anything is sent.
- Firebase AI monitoring is switched on for this project with a sampling rate of 100% (read in the Firebase console on 20 Nov 2026), so every request and its answer are also stored in the project logs, where the team can read them. The consent dialog says this too: "The app team can also read what you send. Firebase AI monitoring is on for this project and stores requests and answers in the project logs."
- Every try of a cloud request is listed in the "Data sent to the cloud" panel.
- Explanations you received are saved on this computer only; "Delete my history" removes them.
- The pattern profile stores categories, decisions and counts, not essay text.
- The app loads no analytics SDK and has no account system. All sample essays are fictional.

## FAQ for judges

**Why does the app never rewrite the essay?** Some scholarship programmes restrict AI-written applications. Chevening prohibits using AI to generate essay answers (Chevening FAQ, read on 19 and 26 Nov 2026, same wording). The Australia Awards 2026 AI guide allows checking spelling and grammar but not drafting, rewriting or paraphrasing. The Rhodes Trust asks applicants to name the AI tool they used and how. None of this is an approval of this app. The coach proposes minimal grammar fixes, and every change needs an action by the writer.

**Why make me try the fix myself?** Students tend to rely on AI help instead of learning from it (Darvishi et al., 2024, *Computers & Education* 210), and deliberate friction improved writing outcomes in a similar writing task (Al-Damen et al., 2026, pre-proof).

**Why explain in Indonesian?** In one classroom study, feedback in the learner's first language was taken up more (Aldosari, 2026: 0.81 against 0.68 of feedback adopted; teacher feedback, Saudi learners). We have not tested this for AI explanations yet.

**Why a guard layer?** Corrections from a language model can differ between sessions on the same text (Lin & Crosthwaite, 2024), and in our own test the guard cut the false edits of prompt version 1 from 36 to 19 and those of version 2 from 1 to 0. The guard rules were written after we had seen those outputs, so this is not a blind result.

**Will this help my essay pass Turnitin or another AI detector?** We make no such claim and have not tested any detector. Detectors can flag human writing too (Liang et al., 2023), and the Australia Awards guide uses them as an indicative check only. What the app does is keep your own wording: it never paraphrases, and it shows how many of your words are kept.

**Why not Chrome's Proofreader API?** The contest is about Firebase AI Logic, so every model call in this app goes through its SDK.

## Run locally

1. Install the Firebase CLI and sign in: `firebase login`.
2. The project is set in `.firebaserc`. Start the Hosting emulator with `npm run serve`, then open the address it prints. The app reads the Firebase web config from the reserved Hosting URL `/__/firebase/init.json`, so no config is stored in this repository.
3. Run the tests with `npm test` (Node 22 or later, no npm dependencies to install). `tests/firebase-modes.test.js` needs Node 22.15 or newer and is skipped on older versions. `tests/score-pii.test.js` and `tests/score-attempts.test.js` call Python 3 and are skipped without it. Check the answer key with `python scripts/test_key.py`.
4. Enable the secret scanner once per clone: `git config core.hooksPath .githooks`.

## Third-party code and AI use

The Firebase JavaScript SDK 13.4.0 is loaded from the official Firebase CDN. There are no other dependencies. The AI usage log, with a date for each change, is in `docs/AI_LOG.md`.

## License

Apache License 2.0. See `LICENSE`.
