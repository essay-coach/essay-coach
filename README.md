# Essay Coach (working title)

A private coach for scholarship essays and personal statements, made for Indonesian applicants and built with **Firebase AI Logic hybrid inference** in Chrome.

Not affiliated with or endorsed by any scholarship programme. Check your programme's own rules.

- Hosted app: https://bha26-essay-coach.web.app
- Reproduce our test: https://bha26-essay-coach.web.app/test/ (published on purpose, so anyone can repeat the test)

## Value proposition

Gemini Nano 4 checks the grammar of your essay inside Chrome, so the essay never leaves your computer, and you try each fix yourself before you see the suggestion. When you ask why something is wrong, one masked sentence that you have reviewed goes to the cloud, and Gemini explains the slip by comparing English with Indonesian grammar.

The contest FAQ calls the on-device model Gemini Nano 4. The Chrome flag that turns it on is called "Gemma 4 for Built-in AI".

## Who it is for

Indonesian applicants who write a scholarship essay in English.

- LPDP's guide for its first 2026 intake requires a personal statement in the online form (guide dated 22 January 2026).
- LPDP reports that it has supported 58,444 degree scholarship recipients (press release SP-1/2026).
- UNESCO UIS counts 79,191 Indonesian students abroad in 2024 (accessed 19 Nov 2026).
- EF EPI 2025 ranks Indonesia 80 of 123, with a score of 471 and a writing score of 479. EF EPI uses volunteer online test takers, so it does not describe all Indonesians.

These numbers describe the setting. They do not say how many people will use this app.

## What works today (19 November 2026)

In the code, with 181 automated tests that use stand-in models:

- Paragraph check on the device, the slip list from a word diff, and the output guard.
- Attempt-first fixing: the suggested fix stays hidden until you type your own.
- Masking of one sentence, the consent dialog, and the cloud explanation in Indonesian and English.
- A pattern profile across drafts, kept on this computer without essay text.
- Sample mode with bundled fictional essays, a "Data sent to the cloud" panel, and App Check with reCAPTCHA Enterprise.

Run on a device so far: the paragraph check on the test page (see "What we measured").

Not run on a device or in a browser yet:

- The cloud explanation call, the consent dialog and the new app screen.
- The on-device masking layer.
- `PREFER_ON_DEVICE` in sample mode.
- The retest on 10 new paragraphs, planned for 24 November.
- The Content Security Policy, which is sent in report-only mode for now.

## How we used Firebase AI Logic

The inference mode is chosen by data sensitivity. Every AI call goes through the Firebase AI Logic SDK (`public/js/firebase.js`, five model makers).

| Feature | Inference mode | What leaves the device |
|---|---|---|
| Correction of your own essay, with minimal edits (Gemini Nano 4) | `ONLY_ON_DEVICE` | Nothing |
| Judging the fix you typed, when it is not an exact match | `ONLY_ON_DEVICE` | Nothing |
| Second masking layer for one sentence | `ONLY_ON_DEVICE` | Nothing |
| Explanation of one slip (Gemini in the cloud) | `ONLY_IN_CLOUD` | One masked sentence, the error category, the team's hint for that category and, once you have seen it, the suggested fix. Only after you see them and tap "Send this sentence" |
| Sample mode, bundled fictional essays | `PREFER_ON_DEVICE` with the SDK's cloud fallback when the on-device model is ready, `ONLY_IN_CLOUD` when it is not | Fictional sample text only. Anything you type stays on the device |

Plain code, no AI: the slip list (word diff), the output guard, the first masking layer, the checks on each cloud answer, and the pattern profile.

- **Own essay, device only.** A personal statement is full of identifying details. There is no cloud fallback for your own text. Without the on-device model, the app offers sample mode instead.
- **Explanation, cloud only.** Chrome's Prompt API accepts only English, Japanese, Spanish, German and French (Chrome Prompt API documentation, accessed 19 Nov 2026; the page says more languages are in development). An explanation in Indonesian has to come from the cloud.
- **Samples, device first.** The sample essays are fictional and hold no personal data, so the cloud fallback is safe there. If the cloud cannot be reached, a stored example result is shown and labelled.

**Output guard.** It drops a change that deletes or rewrites content, moves a phrase of three or more words, changes a number written in digits or a negation, or only switches British and American spelling. It removes labels and notes the model adds, and rejects an answer that changes more than 40% of the words.

**Masking.** Rules in code replace the details they detect with tags such as `[NAME]`: capitalised names, institutions and places, numbers and dates in digits or in words, years and contact details. Then the on-device model reads the sentence for names the rules missed. Lowercase names and details the rules do not know depend on that second layer and on your own review. The app masks the details it detects; you review and edit before sending. The full essay is never sent. In sample mode without the on-device model, only the rule-based layer runs, and the preview says so. Text with more than one sentence is blocked.

**Explanation.** One cloud call returns the explanation and the contrast in Indonesian and English, plus one example pair. A button switches the language without a new request. Code checks every answer and shows the team's bundled hint instead when the answer repeats six words in a row of your sentence or gives a fix you have not seen. Each answer is labelled "AI explanation, may be wrong".

## What we measured

Internal test, 25 team-written paragraphs. The paragraphs are fictional, and the answer key has 52 errors (`public/test/paragraphs.json`, SHA-256 `c276518c...89f9`). One macOS laptop ran each paragraph 3 times per prompt through the Firebase AI Logic SDK with `ONLY_ON_DEVICE`: 150 on-device runs, median 2.4 s per paragraph.

| Prompt | Error instances found (52 errors, 3 runs) | False edits, raw | False edits after the guard | Guard result on 75 answers |
|---|---|---|---|---|
| Version 1 | 150 of 156 | 36 | 19 | 68 unchanged, 7 trimmed, 0 rejected |
| Version 2 (chosen, minimal edits) | 137 of 156 | 1 | 0 | 74 unchanged, 1 trimmed, 0 rejected |

- Version 2 gave the same output in all 3 runs for 20 of 25 paragraphs. Its raw rate was 0.03 false edits per 100 words.
- Version 2 most often missed verb tense that depends on a time word.
- The guard removed false edits and lost no error that the model had found. Its rules were written after this run, with these outputs in view, so this is not a blind test of the guard.
- Scores come from `scripts/score_test.py` and `scripts/apply_guard.mjs`. The result files of the Nov 19 run are in `docs/results/` (raw and guarded).
- Retest set: 10 new paragraphs with 20 errors (`public/test/heldout.json`, SHA-256 `35596ae7...25d7`). It has not been run yet.
- Masking set: 40 fictional sentences with 68 labelled details (`public/test/pii_sentences.json`, SHA-256 `c96ad534...3cc9`). The code layer alone masks 57 of 68 (83.8%) and leaves no digit and no @ sign; 11 details stay readable. This is not a blind score, because the same AI session wrote the rules and the sentences. The on-device layer has not been measured yet.

These are internal-test numbers, not a study with real applicants.

## Known limits

- A fix that only changes spacing is not shown as a slip.
- A paragraph over 300 words is skipped with a note. This is an app limit, not a measured model limit.
- Some spelling variants are dropped by the guard ("draught" to "draft"), while practise/practice and licence/license changes are shown.
- The retest set has no word-order paragraph.

## Before you test

- Your own essay needs desktop Chrome with the **Gemma 4 for Built-in AI** flag enabled in `chrome://flags` (contest FAQ), then a restart of Chrome.
- Chrome's documented device needs are at least 22 GB of free storage, and either a GPU with more than 4 GB of VRAM or a CPU with 16 GB of RAM and 4 cores (Chrome Prompt API documentation, accessed 19 Nov 2026).
- On other devices the app shows a message and a labelled sample mode with fictional essays.

## Privacy

- Your essay is processed only by the on-device model. The cloud receives at most one masked sentence per explanation, after you preview and approve it. The dialog opens with the focus on "Don't send". In the preview you can remove words or replace them with a tag; text cannot be added.
- This project runs on the free Spark plan, so Gemini API calls are "Unpaid Services": Google may use what is sent to improve its products, and human reviewers may read it (Gemini API Additional Terms and Firebase AI Logic data governance, both accessed 19 Nov 2026). The consent dialog says this before anything is sent.
- Firebase AI monitoring is switched on for this project (checked on 19 Nov 2026), so sampled requests and answers are also stored in the project logs, where the team can read them. The consent dialog says this too.
- Every try of a cloud request is listed in the "Data sent to the cloud" panel.
- Explanations you received are saved on this computer only; "Delete my history" removes them.
- The pattern profile stores categories, decisions and counts, not essay text.
- The app loads no analytics SDK and has no account system. All sample essays are fictional.

## FAQ for judges

**Why does the app never rewrite the essay?** Scholarship programmes restrict AI-written applications. Chevening prohibits using AI to generate essay answers (Chevening FAQ, accessed 19 Nov 2026). The Australia Awards 2026 AI guide allows checking spelling and grammar but not drafting, rewriting or paraphrasing. The Rhodes Trust asks applicants to name the AI tool they used and how. None of this is an approval of this app. The coach proposes minimal grammar fixes, and every change needs an action by the writer.

**Why make me try the fix myself?** Students tend to rely on AI help instead of learning from it (Darvishi et al., 2024, *Computers & Education* 210, 1,625 students), and deliberate friction improved writing outcomes in a similar writing task (Al-Damen et al., 2026, pre-proof).

**Why explain in Indonesian?** In one classroom study, feedback in the learner's first language was taken up more (Aldosari, 2026: 0.81 against 0.68 of feedback adopted; teacher feedback, Saudi learners). We have not tested this for AI explanations yet.

**Why a guard layer?** Corrections from a language model can differ between sessions on the same text (Lin & Crosthwaite, 2024), and in our own test the guard removed 18 false edits across the two prompts.

**Why not Chrome's Proofreader API?** The contest is about Firebase AI Logic, so every AI call in this app goes through its SDK.

## Run locally

1. Install the Firebase CLI and sign in: `firebase login`.
2. The project is set in `.firebaserc`. Start the Hosting emulator with `npm run serve`, then open the address it prints. The app reads the Firebase web config from the reserved Hosting URL `/__/firebase/init.json`, so no config is stored in this repository.
3. Run the tests with `npm test` (Node 22 or later, no dependencies to install). `tests/firebase-modes.test.js` needs Node 22.15 or newer and is skipped on older versions. Check the answer key with `python scripts/test_key.py`.
4. Enable the secret scanner once per clone: `git config core.hooksPath .githooks`.

## Third-party code and AI use

The Firebase JavaScript SDK 13.4.0 is loaded from the official Firebase CDN. There are no other dependencies. The AI usage log, with a date for each change, is in `docs/AI_LOG.md`.

## License

Apache License 2.0. See `LICENSE`.
