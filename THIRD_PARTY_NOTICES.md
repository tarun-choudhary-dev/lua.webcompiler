# Third party notices — webcompiler Lua

This app is the project's own code under the Share-Alike Commercial License
(SACL) v1.0, see `engine/LICENSE`. The components below are third party work and
keep their own licences.

## Lua 5.4 — `engine/wasmoon/glue.wasm`
- Lua 5.4, Copyright (c) 1994-2024 Lua.org, PUC-Rio, MIT.
- Compiled to WebAssembly with Emscripten.

## wasmoon — `engine/wasmoon/index.js`
- wasmoon 1.16.0, Copyright (c) ceifa, MIT. Full text: `engine/wasmoon/LICENSE`.
- Used unmodified: the published UMD bundle and its WebAssembly module.

## Emscripten runtime
- Emscripten, MIT and the University of Illinois/NCSA licence, as embedded in
  the wasmoon bundle.

## CodeMirror editor — `assets/editor.bundle.js`
- CodeMirror 6 packages and the legacy Lua mode, MIT, Copyright (c) Marijn Haverbeke.

## Fonts — `assets/fonts/`
- Inter, SIL Open Font License 1.1. JetBrains Mono, SIL Open Font License 1.1.
- Latin subsets, served from this folder.

## Nothing loads from a third party at runtime
Every byte this app needs is in this folder.
