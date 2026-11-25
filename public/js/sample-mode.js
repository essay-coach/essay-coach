// Sample mode (team decision 2b, Nov 19, 2026). Bundled fictional essays may be corrected in the cloud,
// clearly labelled. The user's own text never may: the cloud path takes a sample ID, never free text, and
// rejects anything that is not a bundled sample. When the on-device model is on this computer, the sample
// model asks the SDK for on-device first with the cloud as fallback (see firebase.js sampleModeFor).

export const SAMPLE_ESSAYS = Object.freeze({
  'sample-volunteer': Object.freeze({
    label: 'Fictional sample essay: volunteer teacher',
    text: 'Last year I have joined a volunteer program in my city. I teached children how to read and I am learning many things about patience. This experience make me want to study education, because I believe every children deserve a good teacher.',
  }),
  'sample-engineer': Object.freeze({
    label: 'Fictional sample essay: site engineer',
    text: 'I graduated from university in 2024 with a degree in civil engineering. Since then, I am working as a site engineer for a small construction company. I have learn that many bridges in rural area are not designed for heavy rain.',
  }),
});

// Corrections written by the team, shown as "Stored example result" when the cloud cannot be reached.
export const STORED_SAMPLE_RESULTS = Object.freeze({
  'sample-volunteer': 'Last year I joined a volunteer program in my city. I taught children how to read and I am learning many things about patience. This experience makes me want to study education, because I believe every child deserves a good teacher.',
  'sample-engineer': 'I graduated from university in 2024 with a degree in civil engineering. Since then, I have been working as a site engineer for a small construction company. I have learned that many bridges in rural areas are not designed for heavy rain.',
});

// Returns the text that may be sent to the cloud for a sample. Throws for anything else.
export function cloudTextForSample(sampleId) {
  if (typeof sampleId !== 'string' || !Object.hasOwn(SAMPLE_ESSAYS, sampleId)) {
    throw new Error('Sample mode only sends bundled fictional essays to the cloud.');
  }
  return SAMPLE_ESSAYS[sampleId].text;
}

export function storedResultForSample(sampleId) {
  cloudTextForSample(sampleId); // throws for anything that is not a bundled sample
  return STORED_SAMPLE_RESULTS[sampleId];
}

// The only way the app sends a correction request to the cloud. It takes a sample id, never free text.
// record(feature, payload, {note}) lists the exact payload under "Data sent to the cloud" before the
// request. mayStayOnDevice: the model was made with on-device first and the cloud as fallback, so the
// entry says the SDK may send the text, and it is marked afterwards when the SDK reports "on_device".
export const MAY_SEND_NOTE = 'fictional sample paragraph, the SDK may send it to the cloud';

// instruction: the fixed system instruction the cloud model gets in sample mode (config.js SAMPLE_CLOUD_INSTRUCTION).
// It goes to the cloud with the prompt and the text, so it is listed with them.
export async function correctSampleInCloud(sampleId, {
  model, prompt, instruction = '', record, mayStayOnDevice = false,
} = {}) {
  const text = cloudTextForSample(sampleId);
  if (typeof record !== 'function') throw new Error('A cloud request must be recorded before it is sent.');
  const payload = instruction ? { sampleId, prompt, instruction, text } : { sampleId, prompt, text };
  const entry = mayStayOnDevice ? record('sample correction', payload, { note: MAY_SEND_NOTE }) : record('sample correction', payload);
  const result = await model.generateContent(`${prompt}\n\n${text}`);
  const { inferenceSource } = result.response;
  // Only what the SDK reports counts: without a reported source the entry stays as it is.
  if (mayStayOnDevice && String(inferenceSource ?? '').toLowerCase().includes('device')) entry?.stayedOnDevice?.();
  return { text: result.response.text(), inferenceSource };
}
