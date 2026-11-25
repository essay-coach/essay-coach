// Firebase setup for the web app. The SDK is loaded as ES modules from the official Firebase CDN (v13.4.0).
// The Firebase web config is not stored in this repository: Firebase Hosting (and the Hosting emulator)
// serve it at the reserved URL /__/firebase/init.json.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js';
import {
  getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, Schema,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-ai.js';
import { SETTINGS, EXPLAIN_SYSTEM_INSTRUCTION, SAMPLE_CLOUD_INSTRUCTION } from './config.js';
import { JUDGE_SCHEMA } from './attempt.js';

export { InferenceMode };

const ENGLISH_TEXT = [{ type: 'text', languages: ['en'] }];
export const ON_DEVICE_CREATE = { expectedInputs: ENGLISH_TEXT, expectedOutputs: ENGLISH_TEXT };

export async function initFirebase() {
  const response = await fetch('/__/firebase/init.json');
  if (!response.ok) {
    throw new Error(`Firebase config not found (HTTP ${response.status}). Serve the app with Firebase Hosting or the Hosting emulator.`);
  }
  const app = initializeApp(await response.json());

  if (['localhost', '127.0.0.1'].includes(location.hostname)) {
    // Local development only: the SDK prints an App Check debug token in the console.
    // Register it in the Firebase console. Never paste a token into source files.
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
  }
  if (SETTINGS.recaptchaEnterpriseSiteKey) {
    initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(SETTINGS.recaptchaEnterpriseSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } else {
    console.warn('App Check is not configured yet: SETTINGS.recaptchaEnterpriseSiteKey is empty.');
  }

  // Limited-use App Check tokens give replay protection for protected models.
  const ai = getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true });
  return { app, ai };
}

// On-device settings for paragraph correction, shared by the own-essay model and the sample model.
// With json = true, the Prompt API's responseConstraint forces {"corrected": "..."} (prompt versions 2 and 3).
// onDownloadProgress(fraction) is called with 0..1 while Chrome downloads the model.
function correctionOnDeviceParams({ json = false, onDownloadProgress = null } = {}) {
  const createOptions = typeof onDownloadProgress !== 'function' ? ON_DEVICE_CREATE : {
    ...ON_DEVICE_CREATE,
    monitor(monitor) {
      monitor.addEventListener('downloadprogress', (event) => onDownloadProgress(event.loaded));
    },
  };
  const onDeviceParams = { createOptions };
  if (json) {
    onDeviceParams.promptOptions = {
      responseConstraint: {
        type: 'object',
        properties: { corrected: { type: 'string' } },
        required: ['corrected'],
        additionalProperties: false,
      },
    };
  }
  return onDeviceParams;
}

// Paragraph correction of the writer's own essay. The essay must never leave the device, so this model
// is on-device only, whatever the options are. It has no cloud settings at all.
export function createCorrectionModel(ai, options = {}) {
  return getGenerativeModel(ai, { mode: InferenceMode.ONLY_ON_DEVICE, onDeviceParams: correctionOnDeviceParams(options) });
}

// Attempt check (U2): is the writer's own version of one sentence correct? The sentence comes from the
// essay, so this runs on the device only. The answer is three true/false checks (JUDGE_SCHEMA).
export function createAttemptCheckModel(ai) {
  return getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: {
      createOptions: ON_DEVICE_CREATE,
      promptOptions: { responseConstraint: JUDGE_SCHEMA },
    },
  });
}

// Sample mode: the inference mode for a bundled fictional essay, chosen from the status of the on-device
// model. Contest FAQ (copy dated 2026-11-15): "Using PREFER_ON_DEVICE, the SDK runs on-device when a local
// model is available and falls back to the cloud when it isn't." The app asks for that mode only when the
// model is already on this computer. For any other status it asks for the cloud only, so that no model
// download starts without the user asking for it.
export function sampleModeFor(deviceStatus) {
  return deviceStatus === 'available'
    ? { name: 'PREFER_ON_DEVICE', label: 'on-device first, cloud as fallback', preferOnDevice: true }
    : { name: 'ONLY_IN_CLOUD', label: 'cloud only', preferOnDevice: false };
}

// Sample mode: correction of a bundled fictional essay. Call it through sample-mode.js
// correctSampleInCloud(), which accepts sample ids only and lists the payload before the request.
export function createSampleCorrectionModel(ai, { deviceStatus = 'unavailable', json = false } = {}) {
  const inCloudParams = {
    model: SETTINGS.cloudModel,
    systemInstruction: SAMPLE_CLOUD_INSTRUCTION,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: Schema.object({ properties: { corrected: Schema.string() } }),
    },
  };
  if (sampleModeFor(deviceStatus).preferOnDevice) {
    return getGenerativeModel(ai, {
      mode: InferenceMode.PREFER_ON_DEVICE, onDeviceParams: correctionOnDeviceParams({ json }), inCloudParams,
    });
  }
  return getGenerativeModel(ai, { mode: InferenceMode.ONLY_IN_CLOUD, inCloudParams });
}

// Anonymiser, on-device layer (U1): lists names and other identifying details in one sentence of the
// essay, so the code in anonymize.js can mask them. The sentence is the writer's own text, so this runs
// on the device only.
export function createEntityModel(ai) {
  return getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: {
      createOptions: ON_DEVICE_CREATE,
      promptOptions: {
        responseConstraint: {
          type: 'object',
          properties: { entities: { type: 'array', items: { type: 'string' } } },
          required: ['entities'],
          additionalProperties: false,
        },
      },
    },
  });
}

// Explanation of one slip in Indonesian and English (U1), cloud only. Call it through explain.js
// sendExplanation(), which sends one anonymised sentence with the category, the fix the writer has seen and
// the team's grammar note for the category, and only after the writer agreed in the consent dialog.
// One call returns both languages. maxOutputTokens leaves room for four short sentences in each language
// and one example pair, and not for a rewritten essay; explain.js also checks the answer in code.
export function createExplanationModel(ai) {
  return getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: {
      model: SETTINGS.cloudModel,
      systemInstruction: EXPLAIN_SYSTEM_INSTRUCTION,
      generationConfig: {
        maxOutputTokens: 400,
        responseMimeType: 'application/json',
        responseSchema: Schema.object({
          properties: {
            explanation_id: Schema.string(),
            explanation_en: Schema.string(),
            contrast_id: Schema.string(),
            contrast_en: Schema.string(),
            example_wrong: Schema.string(),
            example_right: Schema.string(),
          },
        }),
      },
    },
  });
}
