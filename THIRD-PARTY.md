# Third party components — webcompiler-lua

The code in this folder written for webcompiler.online is licensed under the
GNU Affero General Public License, version 3 or later (see `LICENSE`). That does
not replace the licences of the components below, which keep their own terms and
notices and are redistributed unmodified.

| Component | Licence | Copyright | Where | Notice |
|---|---|---|---|---|
| Lua 5.4 | MIT | Lua.org, PUC-Rio | `engine/wasmoon/glue.wasm` | `engine/wasmoon/LICENSE` |
| wasmoon 1.16.0 | MIT | ceifa | `engine/wasmoon/index.js` | `engine/wasmoon/LICENSE` |
| Emscripten runtime | MIT / University of Illinois-NCSA | Emscripten authors | `engine/wasmoon/glue.wasm` | `THIRD-PARTY.md` |
| CodeMirror 6 and Lezer (legacy Lua mode) | MIT | Marijn Haverbeke | `assets/editor.bundle.js` | `THIRD-PARTY.md` |
| Inter, JetBrains Mono | SIL OFL 1.1 | The Inter Project Authors, JetBrains s.r.o. | `assets/fonts/` | `THIRD-PARTY.md` |

Nothing in this folder loads from a third party at runtime except the Python
app, which fetches the Pyodide runtime from jsdelivr and verifies it by SHA-256.
