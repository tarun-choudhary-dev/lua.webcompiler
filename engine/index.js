// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · Lua 5.4 engine
   ----------------------------------------------------------------------------
   ENGINE API — the whole surface the UI may use:

     const engine = new LuaEngine({ onOutput, onStatus });
     await engine.init();
     const result = await engine.run(source, { stdin, live });
     engine.feed(text);   engine.eof();   await engine.stop();   engine.dispose();
     engine.ready, engine.info

   How it works: Lua 5.4 is compiled to WebAssembly by Emscripten (wasmoon) and
   loaded in a Worker. The Worker binds print, io.write and io.read to small
   host functions, so output streams to the console and io.read can wait for a
   line. A runaway program is stopped by terminating the Worker: Lua is
   synchronous, so there is no other way to interrupt it, and a fresh Worker is
   started for the next run.
   ========================================================================== */

const WORKER_URL = new URL('./lua-worker.js', import.meta.url);

export class LuaEngine {
  #worker = null;
  #seq = 0;
  #pending = new Map();
  #ready = false;
  #busy = false;
  #writer = null;
  #queue = [];
  #queuedEof = false;
  #idleTimer = null;
  #timedOut = false;
  #idleMs = 12000;
  #onOutput;
  #onStatus;

  constructor({ onOutput, onStatus } = {}) {
    this.#onOutput = onOutput;
    this.#onStatus = onStatus;
  }

  get ready() { return this.#ready; }
  get busy() { return this.#busy; }
  get info() { return { engine: 'Lua 5.4', runtime: 'Lua / WebAssembly (wasmoon)' }; }

  async init() {
    this.#onStatus?.('starting');
    await this.#startWorker();
    this.#ready = true;
    this.#onStatus?.('ready');
  }

  #startWorker() {
    this.#worker?.terminate();
    this.#worker = new Worker(WORKER_URL, { name: 'webcompiler-lua' });
    this.#worker.onmessage = (event) => {
      const data = event.data || {};
      if (data.type === 'out') { this.#onOutput?.(data.text, 'stdout'); return; }
      if (data.type === 'err') { this.#onOutput?.(data.text, 'stderr'); return; }
      const entry = this.#pending.get(data.id);
      if (!entry) return;
      this.#pending.delete(data.id);
      if (data.ok) entry.resolve(data);
      else entry.reject(Object.assign(new Error(data.error || 'the Lua runtime failed'), { luaError: true, detail: data.detail }));
    };
    this.#worker.onerror = (event) => {
      const error = new Error(event.message || 'the Lua worker crashed');
      for (const entry of this.#pending.values()) entry.reject(error);
      this.#pending.clear();
    };
    return this.#request({ type: 'init' });
  }

  #request(message) {
    const id = ++this.#seq;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ ...message, id });
    });
  }

  async run(source, { stdin = '', live = false } = {}) {
    if (!this.#ready) throw new Error('engine is not ready');
    if (this.#busy) throw new Error('engine is busy');
    this.#busy = true;
    this.#queue = [];
    this.#queuedEof = false;
    this.#timedOut = false;
    const started = performance.now();
    let buffer = null;
    const wantsInput = /\bio\s*\.\s*read\b/.test(source);
    if (live && wantsInput && typeof SharedArrayBuffer === 'function' && self.crossOriginIsolated) {
      buffer = new SharedArrayBuffer(16 + 65536);
      this.#writer = ringWriter(buffer);
      for (const line of this.#queue) this.#writer.write(line);
      this.#queue = [];
      if (this.#queuedEof) this.#writer.eof();
    }
    // A program that never reads input gets the short deadline; one that waits
    // on io.read gets the longer idle window, reset on every line sent.
    this.#idleMs = wantsInput ? 12000 : 5000;
    this.#arm();
    try {
      let reply;
      try {
        reply = await this.#request({ type: 'run', source, stdin, buffer });
      } catch (error) {
        if (this.#timedOut) {
          return {
            status: 'timeout', durationMs: performance.now() - started,
            error: { message: `stopped after ${Math.round(this.#idleMs / 1000)} s without finishing` },
          };
        }
        if (error.luaError) {
          return {
            status: 'error', durationMs: performance.now() - started,
            error: { message: error.message, detail: error.detail },
          };
        }
        throw error;
      }
      if (this.#timedOut) {
        return {
          status: 'timeout', durationMs: performance.now() - started,
          error: { message: `stopped after ${Math.round(this.#idleMs / 1000)} s without input or output` },
        };
      }
      return {
        status: reply.ok ? 'ok' : 'error',
        durationMs: performance.now() - started,
        error: reply.error ? { message: reply.error, detail: reply.detail } : null,
      };
    } finally {
      this.#disarm();
      this.#writer = null;
      this.#busy = false;
    }
  }

  #arm() {
    this.#disarm();
    this.#idleTimer = setTimeout(async () => {
      this.#timedOut = true;
      await this.#restart();
    }, this.#idleMs);
  }

  #disarm() {
    if (this.#idleTimer) { clearTimeout(this.#idleTimer); this.#idleTimer = null; }
  }

  /* Lua is synchronous inside the Worker, so the only way to stop it is to
     throw the Worker away. The next run gets a fresh one. */
  async #restart() {
    for (const entry of this.#pending.values()) entry.reject(new Error('the run was stopped'));
    this.#pending.clear();
    this.#ready = false;
    try { await this.#startWorker(); this.#ready = true; } catch { this.#ready = false; }
    this.#onStatus?.(this.#ready ? 'ready' : 'failed');
  }

  feed(text) {
    if (this.#writer) { this.#arm(); return this.#writer.write(text); }
    if (!this.#busy) return false;
    this.#queue.push(text);
    return true;
  }

  eof() {
    if (!this.#writer) { this.#queuedEof = true; return; }
    this.#writer.eof();
  }

  async stop() {
    this.#writer?.eof();
    this.#writer = null;
    this.#disarm();
    await this.#restart();
    return this.#ready;
  }

  dispose() {
    this.#disarm();
    this.#worker?.terminate();
    this.#worker = null;
    this.#ready = false;
  }
}

function ringWriter(buffer) {
  const ctrl = new Int32Array(buffer, 0, 4);
  const buf = new Uint8Array(buffer, 16);
  const cap = buf.byteLength;
  const encoder = new TextEncoder();
  return {
    write(text) {
      const bytes = encoder.encode(text);
      if (Atomics.load(ctrl, 2)) return false;
      const read = Atomics.load(ctrl, 0);
      const write = Atomics.load(ctrl, 1);
      if (bytes.length > cap - (write - read)) return false;
      const start = write % cap;
      const first = Math.min(bytes.length, cap - start);
      buf.set(bytes.subarray(0, first), start);
      if (first < bytes.length) buf.set(bytes.subarray(first), 0);
      Atomics.store(ctrl, 1, write + bytes.length);
      Atomics.notify(ctrl, 1);
      return true;
    },
    eof() { Atomics.store(ctrl, 2, 1); Atomics.notify(ctrl, 1); },
  };
}
