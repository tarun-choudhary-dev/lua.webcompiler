// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* Lua 5.4 in a Worker. engine/index.js owns the protocol; this file only
   speaks Lua to the runtime and host functions to the guest. */
importScripts('./wasmoon/index.js');

const LuaFactory = self.wasmoon.LuaFactory;
const WASM_URL = new URL('./wasmoon/glue.wasm', self.location.href).href;
const OUTPUT_LIMIT = 65536;

/* The prelude replaces print and io.write with calls into the host, and routes
   io.read through the host so a program can wait for a line. */
const PRELUDE = `
local __tostring = tostring
local function __fmt(v)
  if type(v) == "string" then return v end
  return __tostring(v)
end
function print(...)
  local n = select("#", ...)
  local parts = {}
  for i = 1, n do parts[i] = __fmt((select(i, ...))) end
  __write(table.concat(parts, "\\t") .. "\\n")
end
io.write = function(...)
  local n = select("#", ...)
  for i = 1, n do __write(__fmt((select(i, ...)))) end
  return io
end
io.read = function(fmt) local v = __read(fmt) if v == false then return nil end return v end
`;

let engine = null;
let factory = null;

async function boot() {
  if (engine) return;
  factory = new LuaFactory(WASM_URL);
  engine = await factory.createEngine({ openStandardLibs: true, injectObjects: false });
  engine.global.set('__write', (text) => post('out', String(text)));
  engine.global.set('__read', (fmt) => readInput(fmt));
  await engine.doString(PRELUDE);
}

let sink = null;
let sent = 0;

function post(type, text) {
  if (!text) return;
  if (sent > OUTPUT_LIMIT) return;
  sent += text.length;
  self.postMessage({ type, text });
}

/* ---- input -------------------------------------------------------------- */
let reader = null;

function makeReader(stdin, buffer) {
  const lines = stdin ? String(stdin).split(/\r?\n/) : [];
  // A trailing newline means the last split element is an empty string, not a line.
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  let index = 0;
  const ctrl = buffer ? new Int32Array(buffer, 0, 4) : null;
  const data = buffer ? new Uint8Array(buffer, 16) : null;
  const cap = data ? data.byteLength : 0;
  const decoder = new TextDecoder();
  let localRead = 0;

  function takeBuffered() {
    const write = Atomics.load(ctrl, 1);
    if (localRead >= write) return null;
    const bytes = [];
    while (localRead < write) {
      const byte = data[localRead % cap];
      localRead += 1;
      if (byte === 10) return decoder.decode(new Uint8Array(bytes));
      bytes.push(byte);
    }
    // No newline yet: keep the partial line for the next call.
    localRead -= bytes.length;
    return null;
  }

  return {
    line() {
      if (index < lines.length) return lines[index++];
      if (!ctrl) return null;
      for (;;) {
        const line = takeBuffered();
        if (line !== null) return line;
        if (Atomics.load(ctrl, 2)) return null;
        const write = Atomics.load(ctrl, 1);
        if (Atomics.load(ctrl, 1) === write) {
          // Block this Worker until a line arrives. The main thread's watchdog
          // is what ends a program that waits forever.
          Atomics.wait(ctrl, 1, write, 60000);
        }
      }
    },
  };
}

function readInput(fmt) {
  if (!reader) return false;
  if (fmt === 'a' || fmt === '*a' || fmt === 'A') {
    let all = '';
    for (;;) {
      const line = reader.line();
      if (line === null) break;
      all += line + '\n';
    }
    return all;
  }
  const line = reader.line();
  if (line === null) return false;
  if (fmt === 'n' || fmt === '*n' || fmt === 'N') {
    const match = line.match(/-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/);
    return match ? Number(match[0]) : false;
  }
  return line;
}

/* ---- protocol ----------------------------------------------------------- */
self.onmessage = async (event) => {
  const data = event.data || {};
  const id = data.id;
  try {
    if (data.type === 'init') {
      await boot();
      self.postMessage({ id, ok: true, version: 'Lua 5.4' });
      return;
    }
    if (data.type === 'run') {
      await boot();
      sent = 0;
      reader = makeReader(data.stdin, data.buffer || null);
      try {
        await engine.doString(data.source);
        self.postMessage({ id, ok: true });
      } catch (error) {
        const message = cleanLuaError(error);
        self.postMessage({ id, ok: false, error: message.text, detail: message.detail });
      } finally {
        reader = null;
      }
      return;
    }
    self.postMessage({ id, ok: false, error: 'unknown request' });
  } catch (error) {
    self.postMessage({ id, ok: false, error: String(error && error.message ? error.message : error) });
  }
};

function cleanLuaError(error) {
  const raw = String(error && error.message ? error.message : error);
  // wasmoon prefixes the runtime path; keep the useful part.
  const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
  const first = lines.find(l => /\.lua:\d+/.test(l)) || lines[0] || 'Lua error';
  const rest = lines.filter(l => l !== first).slice(0, 6);
  const cleaned = first
    .replace(/^\[string "[^"]*"\]/, 'main.lua')
    .replace(/^.*?(?=[^/\\]*\.lua:\d+)/, '');
  return { text: cleaned, detail: rest.join('\n') };
}
