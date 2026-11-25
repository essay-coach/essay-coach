import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SAMPLE_ESSAYS, MAY_SEND_NOTE, cloudTextForSample, correctSampleInCloud,
} from '../public/js/sample-mode.js';

test('a bundled sample ID returns its fictional text', () => {
  assert.equal(cloudTextForSample('sample-volunteer'), SAMPLE_ESSAYS['sample-volunteer'].text);
});

test('free text from the editor is rejected', () => {
  assert.throws(() => cloudTextForSample('My real personal statement about my family...'));
});

test('prototype keys and non-strings are rejected', () => {
  for (const bad of ['__proto__', 'constructor', 'toString', '', null, undefined, 42, {}]) {
    assert.throws(() => cloudTextForSample(bad));
  }
});

test('samples cannot be changed at runtime', () => {
  assert.throws(() => { SAMPLE_ESSAYS['sample-user'] = { text: 'x' }; });
  assert.throws(() => { SAMPLE_ESSAYS['sample-volunteer'].text = 'x'; });
});

test('J4: with "on-device first" the entry says the SDK may send the text, and is marked only when the SDK reports on_device', async () => {
  const run = async (inferenceSource, mayStayOnDevice) => {
    const events = [];
    let marks = 0;
    const record = (feature, payload, extra) => {
      events.push([feature, payload.sampleId, extra?.note]);
      return { stayedOnDevice() { marks += 1; } };
    };
    const model = { generateContent: async () => ({ response: { text: () => '{"corrected":"x"}', inferenceSource } }) };
    const result = await correctSampleInCloud('sample-volunteer', {
      model, prompt: 'P', record, mayStayOnDevice,
    });
    assert.equal(result.inferenceSource, inferenceSource);
    return { events, marks };
  };
  assert.equal(MAY_SEND_NOTE, 'fictional sample paragraph, the SDK may send it to the cloud');
  assert.deepEqual(await run('on_device', true), { events: [['sample correction', 'sample-volunteer', MAY_SEND_NOTE]], marks: 1 });
  assert.deepEqual(await run('in_cloud', true), { events: [['sample correction', 'sample-volunteer', MAY_SEND_NOTE]], marks: 0 });
  // The SDK reported nothing: the entry is not marked.
  assert.deepEqual(await run(undefined, true), { events: [['sample correction', 'sample-volunteer', MAY_SEND_NOTE]], marks: 0 });
  // Cloud only: no remark, and never marked.
  assert.deepEqual(await run('on_device', false), { events: [['sample correction', 'sample-volunteer', undefined]], marks: 0 });
});

test('the system instruction of the cloud model is listed in the payload when there is one, after the prompt and before the text', async () => {
  const seen = [];
  const record = (feature, payload) => { seen.push(Object.keys(payload)); return {}; };
  const model = { generateContent: async () => ({ response: { text: () => '{"corrected":"x"}' } }) };
  await correctSampleInCloud('sample-volunteer', { model, prompt: 'P', instruction: 'I', record });
  await correctSampleInCloud('sample-volunteer', { model, prompt: 'P', record });
  assert.deepEqual(seen, [['sampleId', 'prompt', 'instruction', 'text'], ['sampleId', 'prompt', 'text']]);
});
