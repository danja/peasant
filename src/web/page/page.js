// The browser half of `peasant serve`. It shows what the server says and sends
// what is typed; the session itself is entirely on the other side.
//
// Everything from the server is added as text and never as HTML. Model output
// and file contents are both in there.

const KEY = 'peasant-token';
const LABELS = { allow: 'Yes', deny: 'No', always: 'Always', cancel: 'Cancel' };
const RETRY_MS = 2000;
// Questions can follow each other, with the buttons in the same place. Until this
// has passed they do nothing, so a double tap cannot answer one nobody has read.
const SETTLE_MS = 700;

const $ = (id) => document.getElementById(id);
const log = $('log');
const text = $('text');

let token = localStorage.getItem(KEY);
let state = { phase: 'starting', status: '', question: null };
let stream = null;

// A link with the token in it signs in, and then stops showing it.
const linked = /^#token=(.+)$/.exec(location.hash)?.[1];
if (linked) {
  remember(linked);
  history.replaceState(null, '', location.pathname);
}

function remember(value) {
  token = value;
  localStorage.setItem(KEY, value);
}

function call(path, options = {}) {
  return fetch(path, { ...options, headers: { authorization: `Bearer ${token}` } });
}

async function post(path, body = {}) {
  try {
    const res = await call(path, { method: 'POST', body: JSON.stringify(body) });
    if (res.status === 401) signOut();
    return res.ok;
  } catch {
    return false;
  }
}

function signOut() {
  stream?.abort();
  stream = null;
  localStorage.removeItem(KEY);
  $('login-error').textContent = token ? 'That token was not accepted.' : '';
  token = null;
  $('app').hidden = true;
  $('login').hidden = false;
  $('token').focus();
}

// One connection at a time, made again whenever it drops. Each begins with the
// whole log, so nothing said in between is lost.
async function connect() {
  stream?.abort();
  const mine = new AbortController();
  stream = mine;
  $('login').hidden = true;
  $('app').hidden = false;
  while (stream === mine) {
    try {
      const res = await call('/events', { signal: mine.signal });
      if (res.status === 401) { signOut(); return; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      $('link').textContent = '';
      await read(res.body, mine);
    } catch { /* said below, and tried again */ }
    if (stream !== mine) return;
    $('link').textContent = 'reconnecting...';
    await new Promise((resolve) => { setTimeout(resolve, RETRY_MS); });
  }
}

async function read(body, mine) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done || stream !== mine) return;
    const lines = (rest + value).split('\n');
    rest = lines.pop();
    follow(() => { for (const line of lines) show(JSON.parse(line)); });
  }
}

// Stays at the end of the log, unless the reader has scrolled away from it.
function follow(change) {
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  change();
  if (atEnd) log.scrollTop = log.scrollHeight;
}

function show(event) {
  switch (event.type) {
    case 'reset':
      $('workspace').textContent = event.workspace.split('/').pop();
      $('workspace').title = event.workspace;
      log.replaceChildren();
      for (const entry of event.log) show(entry);
      show({ type: 'state', state: event.state });
      break;
    case 'output':
      for (const { text: content, styles } of event.spans) {
        const span = document.createElement('span');
        span.className = styles.join(' ');
        span.textContent = content;
        log.append(span);
      }
      break;
    case 'user': {
      const said = document.createElement('div');
      said.className = 'said';
      said.textContent = event.text;
      log.append(said);
      break;
    }
    case 'prefill':
      text.value = event.text;
      break;
    case 'state':
      showState(event.state);
      break;
  }
}

function showState(next) {
  const asked = state.question?.id;
  state = next;
  const working = state.phase === 'working';
  $('status').textContent = state.status || {
    starting: 'starting...',
    working: state.question ? 'waiting for your answer' : 'working...',
    ended: 'This session could not start. Choose New to try again.',
  }[state.phase] || '';
  $('send').disabled = state.phase !== 'ready';
  $('send').hidden = working;
  $('stop').hidden = !working;
  $('question').hidden = !state.question;
  document.title = state.question ? '(?) peasant' : working ? '... peasant' : 'peasant';
  if (!state.question || state.question.id === asked) return;

  const { id, question, choices } = state.question;
  $('question-text').textContent = question;
  $('choices').replaceChildren(...choices.map((choice) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = LABELS[choice];
    // Only for a single call. A lasting grant to a whole server is not offered
    // as the obvious thing to press.
    if (choice === 'allow' && choices.includes('always')) button.className = 'usual';
    button.disabled = true;
    setTimeout(() => { button.disabled = false; }, SETTLE_MS);
    button.onclick = () => post('/answer', { id, choice });
    return button;
  }));
}

async function send() {
  const message = text.value.trim();
  if (message === '' || state.phase !== 'ready') return;
  if (await post('/send', { text: message })) {
    text.value = '';
    log.scrollTop = log.scrollHeight;
  }
}

// Leaving a session stops what it is doing, so that is asked about.
function open(id) {
  if (state.phase === 'working' && !confirm('Stop the task that is running?')) return;
  $('picker').close();
  post('/open', { id });
}

$('login').onsubmit = (e) => {
  e.preventDefault();
  const typed = $('token').value.trim().toLowerCase();
  if (typed === '') return;
  remember(typed);
  $('token').value = '';
  connect();
};
$('compose').onsubmit = (e) => { e.preventDefault(); send(); };
text.onkeydown = (e) => {
  // On a phone Enter is the only way to start a new line.
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing || matchMedia('(pointer: coarse)').matches) return;
  e.preventDefault();
  send();
};
$('stop').onclick = () => post('/interrupt');
$('new').onclick = () => open(null);
$('sessions').onclick = async () => {
  let sessions;
  try {
    const res = await call('/sessions');
    if (!res.ok) return;
    sessions = await res.json();
  } catch { return; }
  $('list').replaceChildren(...sessions.map((s) => {
    const button = document.createElement('button');
    const when = document.createElement('small');
    button.type = 'button';
    button.textContent = s.summary ?? s.id;
    when.textContent = `${new Date(s.created).toLocaleString()} · ${s.turns} turn${s.turns === 1 ? '' : 's'}`;
    button.append(when);
    button.onclick = () => open(s.id);
    return button;
  }));
  if (sessions.length === 0) $('list').textContent = 'None yet.';
  $('picker').showModal();
};
// A phone that was asleep may hold a connection that is dead and does not know.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && token) connect();
});

if (token) connect();
else signOut();
