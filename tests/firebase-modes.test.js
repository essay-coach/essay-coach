// The inference mode of every model, read from the real public/js/firebase.js.
// firebase.js imports the SDK from the gstatic CDN, which node cannot load. The hook below swaps those
// three imports for small stand-ins: getGenerativeModel returns its own arguments, so each test can read
// the mode and the settings a model was made with. The mode values are the ones the SDK uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { SETTINGS, SAMPLE_CLOUD_INSTRUCTION, PROMPTS } from '../public/js/config.js';

const SDK = 'https://www.gstatic.com/firebasejs/';
const STUBS = {
  'firebase-app.js': 'export const initializeApp = (config) => ({ config });',
  'firebase-app-check.js': 'export const initializeAppCheck = () => ({}); export class ReCaptchaEnterpriseProvider {}',
  'firebase-ai.js': [
    "export const InferenceMode = { PREFER_ON_DEVICE: 'prefer_on_device', ONLY_ON_DEVICE: 'only_on_device', ONLY_IN_CLOUD: 'only_in_cloud', PREFER_IN_CLOUD: 'prefer_in_cloud' };",
    'export const getAI = (app, options) => ({ app, options });',
    'export const getGenerativeModel = (ai, params) => ({ ai, params });',
    'export class GoogleAIBackend {}',
    "export const Schema = { object: (fields) => ({ type: 'object', ...fields }), string: () => ({ type: 'string' }) };",
  ].join('\n'),
};

// module.registerHooks came with node 22.15. On an older node these tests are skipped, not failed.
const canHook = typeof nodeModule.registerHooks === 'function';
const run = { skip: canHook ? false : 'needs node 22.15 or newer (module.registerHooks)' };

if (canHook) {
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (!specifier.startsWith(SDK)) return nextResolve(specifier, context);
      const name = specifier.split('/').at(-1);
      return { url: `data:text/javascript,${encodeURIComponent(STUBS[name])}`, shortCircuit: true };
    },
  });
}

const fb = canHook ? await import('../public/js/firebase.js') : null;
const AI = { name: 'stand-in' };
const OTHER_STATUSES = ['downloadable', 'downloading', 'unavailable', 'checking', '', 'AVAILABLE', 'available ', null, undefined, 1];

test('own essay: the models that see the essay are on-device only, whatever the options are', run, () => {
  for (const options of [undefined, {}, { json: true }, { json: false, onDownloadProgress() {} }, { deviceStatus: 'available' }, { mode: 'only_in_cloud' }]) {
    const { ai, params } = fb.createCorrectionModel(AI, options);
    assert.equal(ai, AI);
    assert.equal(params.mode, 'only_on_device');
    assert.equal(params.mode, fb.InferenceMode.ONLY_ON_DEVICE);
    assert.deepEqual(Object.keys(params).sort(), ['mode', 'onDeviceParams']);
  }
  for (const maker of ['createAttemptCheckModel', 'createEntityModel']) {
    const { params } = fb[maker](AI);
    assert.equal(params.mode, 'only_on_device', maker);
    assert.equal('inCloudParams' in params, false, maker);
  }
});

test('U2: the judge of a typed fix is on-device only, whatever is passed, and has no cloud settings', run, async () => {
  const { JUDGE_SCHEMA } = await import('../public/js/attempt.js');
  // The page uses this one model for the writer's own essay and for sample mode. Nothing passed to the
  // maker can turn it into a cloud model: not a mode, not cloud settings, not the status of the device.
  const extras = [
    [], [undefined], [null], [{}], ['sample'], [{ mode: 'only_in_cloud' }], [{ mode: 'prefer_on_device' }],
    [{ mode: 'prefer_in_cloud', inCloudParams: { model: SETTINGS.cloudModel } }],
    [{ sample: true, deviceStatus: 'unavailable' }], [{ deviceStatus: 'available' }, { mode: 'only_in_cloud' }],
  ];
  for (const extra of extras) {
    const { ai, params } = fb.createAttemptCheckModel(AI, ...extra);
    assert.equal(ai, AI);
    assert.equal(params.mode, 'only_on_device', JSON.stringify(extra));
    assert.equal(params.mode, fb.InferenceMode.ONLY_ON_DEVICE);
    assert.deepEqual(Object.keys(params).sort(), ['mode', 'onDeviceParams'], JSON.stringify(extra));
    assert.equal(params.onDeviceParams.createOptions, fb.ON_DEVICE_CREATE);
    // The answer is limited to the three true/false checks.
    assert.deepEqual(params.onDeviceParams.promptOptions, { responseConstraint: JUDGE_SCHEMA });
  }
  // firebase.js has no second maker for typed words.
  assert.deepEqual(Object.keys(fb).filter((name) => /attempt|judge|verdict/i.test(name)), ['createAttemptCheckModel']);
});

test('sample mode: status "available" gives PREFER_ON_DEVICE, with the on-device settings of the own essay', run, () => {
  assert.deepEqual(fb.sampleModeFor('available'), { name: 'PREFER_ON_DEVICE', label: 'on-device first, cloud as fallback', preferOnDevice: true });
  for (const json of [true, false]) {
    const { params } = fb.createSampleCorrectionModel(AI, { deviceStatus: 'available', json });
    assert.equal(params.mode, 'prefer_on_device');
    assert.equal(params.mode, fb.InferenceMode.PREFER_ON_DEVICE);
    assert.deepEqual(params.onDeviceParams, fb.createCorrectionModel(AI, { json }).params.onDeviceParams);
    assert.equal(params.inCloudParams.model, SETTINGS.cloudModel);
    assert.equal(params.inCloudParams.systemInstruction, SAMPLE_CLOUD_INSTRUCTION);
  }
});

test('sample mode: any other status gives ONLY_IN_CLOUD, so no model download can start', run, () => {
  for (const status of OTHER_STATUSES) {
    assert.deepEqual(fb.sampleModeFor(status), { name: 'ONLY_IN_CLOUD', label: 'cloud only', preferOnDevice: false }, String(status));
    const { params } = fb.createSampleCorrectionModel(AI, { deviceStatus: status, json: true });
    assert.equal(params.mode, 'only_in_cloud', String(status));
    assert.equal('onDeviceParams' in params, false, String(status));
    assert.equal(params.inCloudParams.model, SETTINGS.cloudModel);
    assert.equal(params.inCloudParams.systemInstruction, SAMPLE_CLOUD_INSTRUCTION, String(status));
  }
  // Without options the sample model is cloud only too.
  assert.equal(fb.createSampleCorrectionModel(AI).params.mode, 'only_in_cloud');
});

test('U1: the explanation model stays cloud only, and no model prefers the cloud', run, () => {
  const { params } = fb.createExplanationModel(AI);
  assert.equal(params.mode, 'only_in_cloud');
  assert.equal('onDeviceParams' in params, false);
  // The two names sampleModeFor returns are names of the SDK's InferenceMode.
  for (const status of ['available', 'unavailable']) assert.ok(fb.InferenceMode[fb.sampleModeFor(status).name]);
  assert.deepEqual(Object.keys(fb).filter((name) => /Rubric|Label/.test(name)), []);
});

test('sample mode: the cloud instruction is a fixed text, and the version 3 correction prompt is untouched', () => {
  assert.equal(typeof SAMPLE_CLOUD_INSTRUCTION, 'string');
  assert.match(SAMPLE_CLOUD_INSTRUCTION, /subject-verb agreement/);
  assert.doesNotMatch(SAMPLE_CLOUD_INSTRUCTION, /\{|\[|<</);
  assert.equal(PROMPTS.correctV3.split('\n').length, 7);
  assert.match(PROMPTS.correctV3, /^Fix only grammar, spelling, and punctuation errors in the paragraph below\.\nMake the smallest change for each error\./);
});
