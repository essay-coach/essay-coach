// The two transparency panels: "Inference log" and "Data sent to the cloud".
import { $, h } from './dom.js';

const clock = () => new Date().toLocaleTimeString('en-GB');

// One line per model call: feature, inference mode asked for, source reported by the SDK, duration.
export function logInference({ feature, mode, source, ms, ok, note = '' }) {
  const parts = [clock(), feature, `mode ${mode}`, `source ${source ?? 'not reported'}`, `${ms} ms`, ok ? 'ok' : 'failed'];
  if (note) parts.push(note);
  $('log-empty')?.remove();
  $('log-list').prepend(h('li', {}, parts.join(' · ')));
}

// Every cloud request must call this first, so users and judges see exactly what leaves the device.
// note: a short remark shown before the payload. The returned entry can be marked later, when the SDK
// reports that a request made with "on-device first" was answered on the device.
export function recordCloudPayload(feature, payload, { note = '' } = {}) {
  $('sent-empty')?.remove();
  const li = h('li', {}, `${clock()} · ${feature} · ${note ? `${note} · ` : ''}${JSON.stringify(payload)}`);
  $('sent-list').prepend(li);
  return {
    stayedOnDevice() {
      li.append(h('strong', {}, ' Result: stayed on this device. The SDK reported "on_device", so this text was not sent.'));
    },
  };
}
