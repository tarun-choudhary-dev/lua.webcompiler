# webcompiler Lua

> **This folder is one language of the site, not a standalone app.** It needs the
> shared `assets/` folder that sits one level above it: the editor bundle, the
> stylesheet and the fonts live there and are used by every language. Deploy the
> whole tree, or copy `assets/` alongside this folder, and it works.

Lua 5.4 in the browser. Lua is compiled to WebAssembly by Emscripten (wasmoon)
and runs in a Web Worker, with `print`, `io.write` and `io.read` wired to the
console and to a live input bar. Nothing typed here leaves the visitor's
browser and no request goes to a third party.

## What it is

- Real Lua 5.4: tables, metatables, closures, `string.format`, `math`, `os.time`,
  the standard library as the runtime ships it.
- Output streams while the program runs; errors show the Lua message and the
  traceback lines the runtime gives.
- Live input: `io.read("l")`, `io.read("n")` and `io.read("a")` wait for a line
  from the input bar under the output, with an EOF button. The stdin tab holds
  input typed before Run and is consumed first.
- Examples menu, timing, Stop, and a deadline so a runaway loop cannot hang the
  tab: Lua is synchronous, so the engine stops it by replacing the Worker.
- Dark theme Obsidian Gold and a light theme, remembered in `localStorage`.

## Layout

```
index.html                 the app shell
assets/app.css             all styles; every colour is a CSS variable
assets/app.js              UI only: it talks to the engine API and nothing else
assets/editor.bundle.js    vendored CodeMirror 6, no CDN
assets/fonts/              Inter and JetBrains Mono, self hosted
engine/index.js            THE ENGINE API: init, run, feed, eof, stop, dispose
engine/lua-worker.js       the Worker: binds print / io.write / io.read
engine/wasmoon/            Lua 5.4 compiled to WebAssembly, MIT
_headers                   cross-origin isolation for live input
.nojekyll                  keeps GitHub Pages from dropping folders
```

`assets/app.js` imports only `engine/index.js`. Replace the runtime inside
`engine/` and the front end does not change.

## Run locally

```
cd webcompiler-lua
python3 -m http.server 8080
# open http://localhost:8080
```

`file://` does not work: Workers and WebAssembly need HTTP. Any static server
works, including from a subdirectory.

## Live input and hosting

Input is asked for while the program runs, never before it. When the program
reaches `io.read`, the run pauses, the prompt appears in the output and the input
bar opens under it; the visitor types, presses Enter and the program continues
with that line. The bar is hidden until the program asks and closes once it has
the line.

That pause works through `SharedArrayBuffer`, which browsers only expose to a
**cross-origin isolated** page. The bundled `_headers` file sets the two headers
it needs:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

- **Hosts that honour `_headers`:** Cloudflare Pages and Netlify send both
  automatically. On nginx they are two `add_header` lines; on any host with a
  headers panel, add them there.
- **Hosts that do not:** GitHub Pages, plain object storage and anything that
  ignores `_headers` cannot send them. There the browser withholds
  `SharedArrayBuffer`, a running program cannot be paused, and the app says so
  in the console instead of failing silently: it prints that live input needs
  the two headers and that the stdin tab is being used instead.
- The stdin tab is always optional. It feeds lines to `io.read` first, which is
  handy for pasting a long list of answers, and it is never required before Run.

## Deploy

Upload this folder as it is to any static host. No build step, no server code,
every path relative, so a subfolder works as well as a domain root. `_headers`
sets the two cross origin headers on Cloudflare Pages and Netlify; without them
the app still works and the stdin tab becomes the whole input.

## Limits

- 272 KB of WebAssembly, the smallest engine on the site.
- Execution deadline 5 seconds for a program that reads no input, and a 12 second
  idle watchdog for one that waits on `io.read`, reset each time a line is sent.
- Output is capped at 64 KB per run.
- No file system: `io.open` is not available, and `io.read` reads program input
  only. `os.execute` and `os.exit` do nothing useful inside the sandbox.
- One script per run; there is no `require` of installed modules.

## Licence

The front end and the engine glue are the project's own code under the
Share-Alike Commercial License (SACL) v1.0, see `engine/LICENSE`. Lua 5.4 and
wasmoon keep their MIT licence, see `engine/wasmoon/LICENSE`.
