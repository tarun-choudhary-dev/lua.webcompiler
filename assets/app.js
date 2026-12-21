// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// webcompiler Lua — the front end.
// This file only draws and listens. Everything about running Lua lives behind
// engine/index.js: init, run, feed, eof, stop.
import { LuaEngine } from '../engine/index.js';
import { createEditor } from './editor.bundle.js';

const $ = id => document.getElementById(id);
const els = {
  runBtn: $('runBtn'), runLabel: $('runLabel'), stopBtn: $('stopBtn'),
  duration: $('duration'), output: $('output'), bootNote: $('bootNote'), bootMsg: $('bootMsg'),
  themeToggle: $('themeToggle'), snippetSelect: $('snippetSelect'), cursorPos: $('cursorPos'),
  stdinArea: $('stdinArea'), inputBar: $('inputBar'), stdinInput: $('stdinInput'), eofBtn: $('eofBtn'),
};

const ISOLATED = self.crossOriginIsolated === true && typeof SharedArrayBuffer === 'function';

let runWantsInput = false;
let promptTimer = null;

/* The input bar belongs to the run: it appears the moment the program pauses
   for a line, which is when its prompt reaches the console. */
function armInputBar() {
  if (!runWantsInput || !ISOLATED) return;
  if (!els.inputBar.hidden) return;
  clearTimeout(promptTimer);
  promptTimer = setTimeout(() => { if (busy) showInputBar(true); }, 400);
}

const READS_INPUT = /\bio\s*\.\s*read\b/;

function noteInputSupport() {
  if (!runWantsInput || ISOLATED) return;
  appendOutput(
    '# this page is not cross-origin isolated: it did not receive\n' +
    '# Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: require-corp.\n' +
    '# Without them a running program cannot pause for a line, so the stdin tab below is\n' +
    '# what the program reads. The site has to send those two headers for live input.\n',
    'out-warn',
  );
}

/* An empty stdin tab on a host without isolation feeds the program end of input
   at once, and it carries on with empty answers. Stop before the run instead. */
function refuseWithoutInput() {
  appendOutput(
    '# the run was not started: this program reads input, the page is not cross-origin\n' +
    '# isolated, and the stdin tab is empty, so it would only have received end of input.\n' +
    '# Type the lines it should read into the stdin tab, or have the site send the two\n' +
    '# headers so the program can pause and ask for them instead.\n',
    'out-warn',
  );
}

const EXAMPLES = {
  hello: `print("Hello, Lua 5.4!")

local names = { "Lua", "WASM", "browser" }
for i, name in ipairs(names) do
  print(i, name)
end

print(string.format("%d squared is %d", 7, 7 ^ 2))
`,
  tables: `local inventory = {
  { name = "apple", price = 0.5, qty = 12 },
  { name = "bread", price = 2.4, qty = 3 },
  { name = "cheese", price = 6.0, qty = 1 },
}

local total = 0
for _, item in ipairs(inventory) do
  local line = string.format("%-8s %3d x %5.2f = %6.2f", item.name, item.qty, item.price, item.qty * item.price)
  print(line)
  total = total + item.qty * item.price
end

print(string.rep("-", 30))
print(string.format("total: %.2f", total))
`,
  functions: `local function memoize(fn)
  local cache = {}
  return function(n)
    if cache[n] == nil then cache[n] = fn(n) end
    return cache[n]
  end
end

local fib
fib = memoize(function(n)
  if n < 2 then return n end
  return fib(n - 1) + fib(n - 2)
end)

for i = 0, 15 do
  io.write(fib(i), i < 15 and " " or "\\n")
end

local t = { 5, 3, 9, 1 }
table.sort(t)
print("sorted:", table.concat(t, " "))
`,
  input: `-- Run, then answer in the input bar under the output.
io.write("Your name? ")
local name = io.read("l")

if name == nil then
  print("(no input: use the input bar, or the stdin tab)")
else
  print("Hello, " .. name .. "!")
  io.write("Count to: ")
  local n = io.read("n") or 0
  for i = 1, n do print(i) end
end
`,
  error: `local function divide(a, b)
  return a / b
end

print("10 / 2 =", divide(10, 2))

local t = nil
print(t.field)
`,
};

const DOC_KEY = 'wc-doc-lua';
const STDIN_KEY = 'wc-stdin-lua';

/* ---------------- theme ---------------- */
const rootEl = document.documentElement;
let dark = localStorage.getItem('wc-theme') !== 'light';
function applyTheme() {
  rootEl.dataset.theme = dark ? 'dark' : 'light';
  editor?.setDark(dark);
  localStorage.setItem('wc-theme', dark ? 'dark' : 'light');
}
els.themeToggle.addEventListener('click', () => { dark = !dark; applyTheme(); });

/* ---------------- editor ---------------- */
const editor = createEditor({
  parent: $('editor'),
  doc: localStorage.getItem(DOC_KEY) || EXAMPLES.hello,
  language: 'lua',
  dark,
  onChange: text => localStorage.setItem(DOC_KEY, text),
  onCursor: ({ line, col }) => { els.cursorPos.textContent = `Ln ${line}, Col ${col}`; },
  onRun: () => runCode(),
});
applyTheme();

els.snippetSelect.addEventListener('change', () => {
  const key = els.snippetSelect.value;
  if (key && EXAMPLES[key]) editor.setDoc(EXAMPLES[key]);
  els.snippetSelect.value = '';
});

/* ---------------- panes ---------------- */
document.querySelectorAll('.ptab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.ptab').forEach(t => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + tab.dataset.pane));
  });
});
function showPane(name) {
  document.querySelector(`.ptab[data-pane="${name}"]`)?.click();
}

/* ---------------- output ---------------- */
/* The echo of a typed line belongs under the prompt that asked for it, never
   above it. The prompt is printed by the program, so when the output so far
   still ends with a newline the prompt has not reached the page yet: the echo
   is held and printed after the next piece of output, which is the prompt. */
let outEndsWithNewline = true;
let pendingEcho = null;

function appendOutput(text, cls) {
  if (pendingEcho !== null) {
    const held = pendingEcho;
    pendingEcho = null;
    rawAppend(text, cls);
    rawAppend(held, 'out-stdin');
    outEndsWithNewline = true;
    return;
  }
  rawAppend(text, cls);
  outEndsWithNewline = /\n$/.test(text);
}

function echoTypedLine(value, cls) {
  const line = value + '\n';
  if (outEndsWithNewline === false) { rawAppend(line, cls || 'out-stdin'); return; }
  pendingEcho = line;
  setTimeout(() => {
    if (pendingEcho === null) return;
    const held = pendingEcho;
    pendingEcho = null;
    rawAppend(held, cls || 'out-stdin');
    outEndsWithNewline = true;
  }, 2500);
}

function rawAppend(text, cls) {
  const span = document.createElement('span');
  if (cls) span.className = cls;
  span.textContent = text;
  els.output.appendChild(span);
  els.output.scrollTop = els.output.scrollHeight;
}
function clearOutput() { els.output.textContent = ''; pendingEcho = null; outEndsWithNewline = true; }

/* ---------------- live input ---------------- */
let liveActive = false;
function showInputBar(show) {
  liveActive = show;
  els.inputBar.hidden = !show;
  if (show) els.stdinInput.focus();
}

els.inputBar.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = els.stdinInput.value;
  if (!liveActive) return;
  if (engine.feed(value + '\n')) {
    echoTypedLine(value);
    els.stdinInput.value = '';
  } else {
    appendOutput('# input not sent: the buffer is full or input is closed\n', 'out-warn');
  }
});

els.eofBtn.addEventListener('click', () => {
  engine.eof();
  showInputBar(false);
  appendOutput('# end of input sent\n', 'out-meta');
});

els.stdinArea.value = localStorage.getItem(STDIN_KEY) || '';
els.stdinArea.addEventListener('input', () => localStorage.setItem(STDIN_KEY, els.stdinArea.value));

/* ---------------- engine ---------------- */
let streamed = false;
const engine = new LuaEngine({
  onOutput: (text, channel) => {
    streamed = true;
    appendOutput(text, channel === 'stderr' ? 'out-stderr' : 'out-stdout');
    armInputBar();
  },
});

let ready = false;
let busy = false;
function renderStatus() {
  els.runBtn.disabled = !ready || busy;
  els.stopBtn.disabled = !busy;
}
function setBusy(next) { busy = next; renderStatus(); }

async function boot() {
  els.runLabel.textContent = 'Loading…';
  els.runBtn.classList.add('loading');
  try {
    await engine.init();
    ready = true;
    els.runBtn.classList.remove('loading');
    els.runLabel.textContent = 'Run';
    renderStatus();
    els.bootNote.style.display = 'none';
    appendOutput('# engine ready: Lua 5.4 on WebAssembly\n', 'out-meta');
    appendOutput('# Run, or Ctrl+Enter. io.read waits for the input bar.\n\n', 'out-meta');
  } catch (error) {
    els.runBtn.classList.remove('loading');
    els.runLabel.textContent = 'Failed';
    els.runBtn.disabled = true;
    els.bootMsg.innerHTML = '<strong>Engine failed to start</strong>';
    const detail = document.createElement('div');
    detail.textContent = error.message;
    els.bootMsg.appendChild(detail);
    els.bootNote.querySelector('.spinner').style.display = 'none';
  }
}

async function runCode() {
  if (!ready || busy) {
    if (!ready) appendOutput('# the engine is still starting\n', 'out-meta');
    else appendOutput('# a program is still running: press Stop first\n', 'out-warn');
    return;
  }
  const source = editor.getDoc();
  clearOutput();
  runWantsInput = READS_INPUT.test(source);
  if (!ISOLATED && runWantsInput && !(els.stdinArea && els.stdinArea.value.trim())) {
    noteInputSupport();
    refuseWithoutInput();
    return;
  }
  els.duration.textContent = '';
  setBusy(true);
  showPane('output');
  streamed = false;
  const started = performance.now();
  runWantsInput = READS_INPUT.test(source);
  noteInputSupport();
  armInputBar();
  try {
    const result = await engine.run(source, { stdin: els.stdinArea.value, live: ISOLATED });
    if (result.status === 'ok') {
      appendOutput(`\n✓ done · ${Math.round(result.durationMs)} ms\n`, 'out-ok');
    } else if (result.status === 'timeout') {
      appendOutput(`\n⏱ ${result.error.message}\n`, 'out-warn');
    } else {
      appendOutput(`\n✗ ${result.error.message}\n`, 'out-err');
      if (result.error.detail) appendOutput(result.error.detail + '\n', 'out-meta');
    }
    els.duration.textContent = `${Math.round(performance.now() - started)} ms`;
  } catch (error) {
    appendOutput(`\n[engine] ${error.message}\n`, 'out-warn');
  } finally {
    clearTimeout(promptTimer);
    runWantsInput = false;
    showInputBar(false);
    setBusy(false);
  }
}

els.runBtn.addEventListener('click', runCode);

els.stopBtn.addEventListener('click', async () => {
  appendOutput('\n# stopping — the Lua runtime is replaced\n', 'out-meta');
  engine.eof();
  ready = false;
  renderStatus();
  els.runLabel.textContent = 'Restarting…';
  els.runBtn.classList.add('loading');
  const ok = await engine.stop();
  ready = ok;
  els.runBtn.classList.remove('loading');
  els.runLabel.textContent = ok ? 'Run' : 'Failed';
  renderStatus();
});

boot();
