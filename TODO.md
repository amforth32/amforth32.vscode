# IntelliSense & Language Feature Ideas

Potential VS Code IntelliSense and editor-intelligence additions for `amforth-arm-asm`, `amforth-rv-asm`, and `amforth-forth`, building on the existing `amforth.toc`, `amforth.sym`, `macros.inc`, and instruction/directive tables in `extension.js`.

## High-Value Quick Wins

- [x] **1. Signature Help** (`registerSignatureHelpProvider`)
  - Show operand syntax and highlight the active parameter as commas are typed for ARM/RISC-V instructions, assembler directives, and workspace `.macro` definitions (e.g., `CODEWORD`, `COLON`, `CONSTANT`).
- [x] **2. Document Outline & Breadcrumbs** (`registerDocumentSymbolProvider`)
  - **Forth**: List `: word`, `constant`, `variable`, `value`, `2constant`, `user`, `create`, etc., with stack-effect comments as detail.
  - **Assembly**: List labels, `.macro` definitions, `.equ`/`.set` constants, and AmForth dictionary macros (`CODEWORD`, `COLON`, etc.).
- [ ] **3. Workspace Symbol Search** (`registerWorkspaceSymbolProvider`)
  - Enable `Ctrl+T` / `Cmd+T` lookup across `amforth.toc` words, `macros.inc` macros, and `amforth.sym` symbols.
- [ ] **4. Expanded Go to Definition & Document Links** (`registerDefinitionProvider`, `registerDocumentLinkProvider`)
  - Support punctuation Forth words in Go to Definition (e.g., `+`, `@`, `!`, `c@`, `>r`, `0=`).
  - Jump to `.macro` definitions in `macros.inc`.
  - Jump to file-local assembly labels (including GNU numeric local labels `1f` / `1b`) and `.equ`/`.set` definitions.
  - Make `.include "..."` paths clickable links in assembly files.
- [ ] **5. Live Buffer Awareness (Before Rebuild)**
  - Parse definitions in the currently open Forth file (`:`, `constant`, `variable`, `value`, `user`, `create`) for immediate completion, hover, and Go to Definition before rebuilding `amforth.toc`.
  - Parse local `.equ`, `.set`, and `.macro` definitions in the current assembly buffer before rebuilding `amforth.sym`.
- [ ] **6. Richer Inlay Hints** (`registerInlayHintsProvider`)
  - Add ARM Forth register alias hints (e.g., `r7` → `/TOS`, `r8` → `/DSP`, `r10` → `/FIP`, `r9` → `/FW`, `r11` → `/UP`, `r6` → `/DBG`) matching the existing RISC-V hints.
  - Annotate `.word XT_...` entries in assembly colon definitions with the Forth word name and stack effect from `amforth.toc`.
- [ ] **7. Richer Hover Information**
  - Numeric base conversion on hover for hex (`0x...`, `$...`), binary (`0b...`), and decimal literals (hex / dec / bin / printable ASCII).
  - Macro body preview and source location on hover for `macros.inc` macros.
  - Architecture details: ARM branch condition flag explanations (`bhi` → `C=1 && Z=0`) and RISC-V CSR descriptions/addresses (`mstatus`, `mtvec`, `mcause`, `mepc`, etc.).

## Navigation, Refactoring & Structural Editing

- [ ] **8. Document Highlight** (`registerDocumentHighlightProvider`)
  - Highlight all occurrences of the symbol, label, Forth word, or register under the cursor within the current file, including cross-highlighting native registers with their Forth alias (`s3` ↔ `TOS`, `r7` ↔ `TOS`).
- [ ] **9. Find All References** (`registerReferenceProvider`)
  - Find all uses of a Forth word across Forth sources and its generated `XT_`/`PFA_`/`VE_` references in assembly, as well as references to assembly labels and macros.
- [ ] **10. File-Local Rename** (`registerRenameProvider`)
  - Safe `F2` rename for local assembly labels and `.equ`/`.set` symbols within the current file.
- [ ] **11. Folding Ranges** (`registerFoldingRangeProvider`)
  - **Forth**: Fold `: ... ;` definitions, multi-line `( ... )` comments, and `{ ... }` / `{{ ... }}` pass-through blocks.
  - **Assembly**: Fold `.macro ... .endm`, `.if ... .endif`, and `CODEWORD`/`COLON` blocks.

## Diagnostics, Code Actions & Snippets

- [ ] **12. Lightweight Static Diagnostics** (`createDiagnosticCollection`)
  - **Forth**: Unclosed `:` without `;`, unbalanced control structures (`if`/`then`, `begin`/`until|again|repeat`, `do`/`loop|+loop`, `case`/`endcase`), unclosed `(` comments or strings, and `symbol <name>` references missing from `amforth.sym`.
  - **Assembly**: Branches to undefined local labels (including missing numeric labels for `1f`/`1b`), operand count mismatches for known instructions/macros, unresolved `.include` targets, and optional warnings for clobbering reserved Forth engine registers.
- [ ] **13. Code Actions / Quick Fixes** (`registerCodeActionProvider`)
  - Swap between native register and Forth alias (`s3` ↔ `TOS`, `r7` ↔ `TOS`).
  - Insert a `( -- )` stack-effect comment template on `: word` definitions.
  - Convert between Forth word names and `XT_...` labels in assembly.
- [ ] **14. Code Snippets** (`contributes.snippets`)
  - Boilerplate snippets for `CODEWORD`, `COLON`, `CONSTANT`, `.macro ... .endm`, and Forth `: name ( -- ) ... ;` and control-flow structures.
