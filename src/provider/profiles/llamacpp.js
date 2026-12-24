import { defineProfile } from './generic.js';

// LLAMACPP_THINKING=on asks the model to think before answering (Qwen and
// other templates that read enable_thinking), off asks it not to; unset leaves
// it to the server's setting for that model. Per request, so a server that
// keeps thinking off for other clients can still think for this one. The
// reasoning comes back in reasoning_content, kept out of the answer.
function thinking(env) {
  const raw = (env.LLAMACPP_THINKING ?? '').trim().toLowerCase();
  if (raw === '') return {};
  if (raw !== 'on' && raw !== 'off') {
    throw new Error(`LLAMACPP_THINKING=${JSON.stringify(env.LLAMACPP_THINKING)}: expected on or off`);
  }
  return { chat_template_kwargs: { enable_thinking: raw === 'on' } };
}

// UNVERIFIED: no local server has been probed from here.
//
// A local llama.cpp server (`llama-server`), which speaks the OpenAI shape.
//
// It usually serves exactly one model and reports it under whatever name it was
// started with, so the catch-all preference is the only sensible one.
export default defineProfile({
  name: 'llamacpp',
  baseUrl: 'http://127.0.0.1:8080/v1',
  keyVar: 'LLAMACPP_API_KEY',
  baseUrlVar: 'LLAMACPP_BASE_URL',
  modelVar: 'LLAMACPP_MODEL',

  // The window is whatever `llama-server -c` was given, which its catalogue
  // does not report. LLAMA_ARG_CTX_SIZE is the variable llama-server reads in
  // place of -c, so the same line configures both.
  contextWindowVar: 'LLAMA_ARG_CTX_SIZE',
  body: thinking,
  requiresKey: false,
  local: true,
  autoEnable: false,
  verified: false,
  prefer: [/./],

  // Measured 2026-12-24: HTTP 400, "request exceeds the context window".
  // Upstream llama-server words it "exceeds the available context size", which
  // has not been seen from here.
  tooLargeWhen: [/exceeds the (available )?context/i],
});
