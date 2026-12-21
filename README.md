# amforth32 Forth and ARM/RISC-V Assembly

VS Code language support for Forth and GNU-style ARM and RISC-V assembly used by [amforth32](https://github.com/amforth32/amforth32). The extension provides syntax highlighting, completions, signature help, hover help, document outline and breadcrumbs, workspace symbol search, and dictionary navigation; it does not assemble or run source files.


## Languages and file assignment

The extension contributes three language modes: **ARM Assembly**, **RISC-V Assembly**, and **Forth**. It assigns modes to local files when they are opened, including files already open when the extension activates.

Forth files are selected by the `amforth32.forthFileExtensions` setting. The default extensions are `.f`, `.fr`, `.frt`, `.fth`, `.4th`, and `.forth`.

Assembler files are selected by `amforth32.defaultAssemblerExtensions`, which defaults to `.s`, `.S`, `.inc`, `.K`, and `.k`. Files in a path containing an `arm/` or `rv/` directory use that architecture. Other matching files use `amforth32.defaultAssemblerLanguage`, which defaults to `arm`; set it to `riscv` to select RISC-V or `none` to leave the language unchanged. The nearest matching `arm/` or `rv/` path segment takes precedence.

Extension matching is case-sensitive. Include the leading dot in extension settings. For example, add `.asm` to `amforth32.defaultAssemblerExtensions` to assign `.asm` files too.

| Setting | Default | Purpose |
| --- | --- | --- |
| `amforth32.defaultAssemblerLanguage` | `arm` | Fallback architecture for matching assembler files outside `arm/` and `rv/` paths: `arm`, `riscv`, or `none`. |
| `amforth32.defaultAssemblerExtensions` | `[".s", ".S", ".inc", ".K", ".k"]` | Case-sensitive assembler filename suffixes, each including its leading dot. |
| `amforth32.forthFileExtensions` | `[".f", ".fr", ".frt", ".fth", ".4th", ".forth"]` | Case-sensitive Forth filename suffixes, each including its leading dot. |


## Syntax highlighting

ARM highlighting covers Cortex-M3/M4/M4F Thumb and Thumb-2 instructions. RISC-V highlighting covers RV32I and common RV32M/Zicsr instructions. Both grammars recognize registers, directives, numbers, labels, comments, and strings. AmForth macros discovered in the workspace are also highlighted in assembly.

![hilite-arm](doc/img/hilite-arm.png)

Forth highlighting covers definitions, control and core words, strings, numbers, comments, and whitespace-separated `{ ... }` / `{{ ... }}` assembler pass-through blocks (rendered in a uniform subdued color distinct from regular comments, customizable via `amforth32.passthroughForeground`).

![hilite-forth](doc/img/hilite-forth.png)

The language modes provide architecture-appropriate line and block comments, bracket matching, and automatic closing pairs. In RISC-V assembly, inlay hints are enabled by default for `amforth-rv-asm` and annotate native registers used by the Forth engine with their Forth aliases (for example, `s3` is followed by the hint `/TOS`); you can override this with `"[amforth-rv-asm]": { "editor.inlayHints.enabled": ... }` in your settings.

![hilite-rv](doc/img/hilite-rv.png)


## Completions, signature help, and hover help

Forth completion shows the word's stack effect and description when provided; hover shows those details and its source location. Definitions in the currently open Forth buffer (`:`, `:~`, `:immed`, `constant`, `2constant`, `variable`, `nvariable`, `2variable`, `dvariable`, `value`, `2value`, `dvalue`, `pvalue`, `user`, `create`, `<builds`, `buffer:`, `field:`, `defer`, `marker`, `synonym`, and `alias`) are parsed live—along with preceding and same-line `\`, `\#`, and `( ... )` comments, including inline comments after trailing `allot`/initializer code or single-line `;` definitions—for immediate completion, hover, and Go to Definition before rebuilding `amforth.toc`.

![Completion Forth](doc/img/comp-forth.png)


Assembly completions include supported instructions, directives with syntax and descriptions, registers in operand positions, labels for branch targets, and live local `.equ`/`.equiv`/`.eqv`/`.set`/`=`/ARM `.req` symbols and labels from the current file before rebuilding `amforth.sym`. RISC-V completion accepts Forth register aliases and inserts the corresponding native register name. AmForth register aliases (`FW`, `FIP`, `TOS`, `DSP`, `RSP`, `UP`, and `DBG`) show their architecture-specific mapping in hover help and operand completions.

![Completion RISC-V](doc/img/comp-rv.png)

Macros declared in workspace `macros.inc` files—as well as `.macro` definitions in the currently open assembly buffer—are available for assembly completion, signature help, hover help, semantic highlighting, and Go to Definition. Their declaration arguments and nearby comment description are shown when available. Files under `arm/` and `rv/` contribute to the matching architecture's macro set; a macro from `core/macros.inc` can serve as a shared definition.

Signature help triggers in ARM and RISC-V assembly as you type spaces and commas after an instruction, assembler directive, or workspace `.macro` name (such as `CODEWORD`, `COLON`, or `CONSTANT`), displaying operand syntax and highlighting the active parameter.

![Completion macros](doc/img/comp-macro.png)


The extension reads generated workspace data when present:

* Forth dictionary entries come from the nearest `amforth.toc` at or above the source file, without searching above that VS Code workspace folder. Sources with no nearby TOC use the first alphabetically located TOC in the workspace as a fallback. 
* Assembler symbols come from the nearest `amforth.sym` at or above the source file (falling back to workspace symbol files for shared sources such as `core/words/`). They provide hover details and operand completions. In Forth, symbols can be completed and hovered after the special `symbol` word.
* Macros are discovered from `macros.inc` files in the workspace.

Hover shows instruction descriptions and formats (including ARM branch/IT condition flag explanations and RISC-V CSR names, addresses, and bitfields—even for numeric CSR addresses on CSR instructions), directive syntax and help, Forth register mappings, macro declarations and comments, numeric base conversions (hex / dec / bin / printable ASCII) for hex (`0x...`, `$...`), binary (`0b...`, `%...`), and decimal literals, assembler symbol details, or Forth dictionary information as applicable.

![Hover ARM](doc/img/hover-arm.png)


## Document Outline & Breadcrumbs

The VS Code **Outline** view, **Breadcrumbs**, and **Go to Symbol in Editor** (`Ctrl+Shift+O` / `Cmd+Shift+O`) are supported for Forth and ARM/RISC-V assembly files:

* **Forth**: Lists `:`, `:~`, `:immed`, and `:noname` definitions (terminated by `;`, `;i`, or `;d`) as well as top-level `constant`, `variable`, `nvariable`, `value`, `pvalue`, `user`, `create`, `<builds`, `buffer:`, `field:`, `defer`, `marker`, `synonym`, and `alias` declarations, displaying nearby `( ... )` and `\#` / `\` stack-effect comments as symbol detail while ignoring comments, strings, and `{ ... }` / `{{ ... }}` pass-through blocks.
* **Assembly**: Lists `.macro ... .endm` definitions, `.equ`/`.eqv`/`.set`/`=` constants (plus ARM `.req` register aliases), AmForth32 dictionary macros (`CODEWORD`, `NOCODE`, `COLON`, `NOCOLON`, `IMMED`, `NOIMMED`, `NONAME`, `HEADLESS`, `ENVIRONMENT`, `ARM_COLON`, `DATA`, `NODATA`, `CONSTANT`, `NOCON`, `ENV_CONSTANT`, `ARM_CONSTANT`, `VARIABLE`, `NOVAR`, `DVARIABLE`, `NODVAR`, `NVARIABLE`, `NONVAR`, `USER`, `UVAR`, `VALUE`, `NOVAL`, `PVALUE`, `NOPVAL`, `DEFER`, `UDEFER`, `CODEALIAS`, `COLONALIAS`, and RISC-V `CSR`), and named labels (nesting inner labels under their enclosing dictionary macro block and local `.L` labels under top-level labels).


## Workspace Symbol Search

Press **Ctrl+T** / **Cmd+T** (**Go to Symbol in Workspace**) to search across workspace definitions with known source locations:

* **Forth dictionary words & associated symbols** (`amforth.toc`): Matches Forth words (including punctuation words such as `+`, `@`, `c@`, and `>r`) as well as their generated assembler symbols (`XT_`, `PFA_`, `VE_`, `_`, and base symbol name), showing a single deduplicated entry per word (preferring the active editor's nearest `amforth.toc`) with its macro type, stack effect, and source path.
* **Assembler macros** (`macros.inc`): Matches `.macro` definitions across `core/`, `arm/`, and `rv/` macro includes, showing parameters and file paths and jumping directly to each `.macro` declaration.


## Go to Definition & Document Links

Press **F12** or use **Ctrl/Cmd-click** in Forth and ARM/RISC-V assembly files to jump to definitions and open included files:

* **Forth words & dictionary labels**: Resolves Forth words—including punctuation words such as `+`, `@`, `!`, `c@`, `>r`, `0=`, `[']`, and `s"`—as well as generated assembler labels (`XT_`, `VE_`, `PFA_`, and `_` forms) to the source location recorded in `amforth.toc`.
* **Assembler macros**: Jumps from macro invocations (such as `CODEWORD`, `COLON`, `CONSTANT`, or `NEXT`) directly to their `.macro` declaration in the current file or workspace `macros.inc`.
* **File-local assembly labels & constants**: Jumps to named labels (including `.L` local labels), GNU numeric local labels (`1f` / `1b`, respecting `.macro` scopes), and `.equ` / `.equiv` / `.eqv` / `.set` / `=` (plus ARM `.req`) definitions in the current file.
* **Assembly `.include` links**: Turns `.include "..."` paths in ARM and RISC-V assembly files into clickable document links (and F12 targets), resolving relative to the current file, ancestor directories, architecture (`arm/` or `rv/`), `core/`, and workspace include trees.

![Hover Forth](doc/img/hover-forth.png)


## Installing

Run `make vsix` to create `build/amforth-asm-help-<version>.vsix`, then install it in VS Code with **Extensions: Install from VSIX...**. To replace an installed version, package the updated extension and install the new VSIX.

The Makefile uses `npx` and the pinned `@vscode/vsce` 4.1.1 packaging tool (requires Node 22+); packaging may download that tool if it is not cached. You can also run `make install` to package and install with the `code` command, or `make clean` to remove the generated VSIX. Set `CODE` if your VS Code command is named differently (for example, `make install CODE=code-insiders`).


## Developing

1. Open this project in VS Code and press **F5** to launch an Extension Development Host.
2. Open an amforth32 workspace in that host.
3. In a Forth file, type a word prefix or press **Ctrl+Space** to see dictionary completions; hover a word for TOC help. In an `arm/` or `rv/` assembly file, type an instruction, directive, or operand prefix to see completions.
4. Check the **Extension Host** output channel for extension issues.

### Implementation overview

The extension is a small CommonJS VS Code extension with no runtime dependencies. `package.json` declares the three language IDs, associates each with its grammar and editor configuration, and defines the `amforth32` settings. `extension.js` activates the providers and assigns configured local files to language modes. A path containing `arm/` or `rv/` selects the corresponding assembly mode; the settings provide the extension lists and fallback architecture.

Syntax coloring is handled by the TextMate grammars in `syntaxes/`: `arm.tmLanguage.json`, `riscv.tmLanguage.json`, and `forth.tmLanguage.json`. They identify lexical scopes such as instructions, registers, labels, strings, and comments. They do not provide editor intelligence. The matching files in `languages/` define comments, bracket pairs, and auto-closing behavior.

Editor intelligence is registered in `extension.js` as language providers:

* Architecture-specific assembly reference tables are stored as plain-text files under `data/` (`data/common.txt`, `data/arm.txt`, and `data/riscv.txt`), aligned with [arm-cortex-m-refcard.html](doc/arm-cortex-m-refcard.html) and [rv32im-refcard.html](doc/rv32im-refcard.html), and loaded at runtime to power instruction, register, CSR, condition, and directive hover, completion, and signature help.
* Shared Forth dictionary providers merge live definitions parsed from the currently open Forth buffer with `amforth.toc` entries for completion, hover, and definition lookup (including punctuation words). The symbol provider reads generated symbol tables, while architecture-specific assembly providers merge live local `.equ`/`.equiv`/`.eqv`/`.set`/`=`/ARM `.req`, label, and `.macro` definitions with workspace `amforth.sym` and `macros.inc` data for highlighting, completion, signature help, hover, and Go to Definition.
* Assembly definition and document link providers resolve file-local labels (including GNU numeric local labels `1f`/`1b`), `.equ`/`.equiv`/`.eqv`/`.set`/`=`/ARM `.req` constants, local and `macros.inc` macros, `amforth.toc` dictionary entries, and clickable `.include "..."` paths.
* Document symbol providers power the Outline view, Breadcrumbs, and in-editor symbol navigation for Forth definitions and ARM/RISC-V labels, macros, constants, and AmForth dictionary headers.
* A workspace symbol provider (`Ctrl+T` / `Cmd+T`) indexes cached `amforth.toc` words (and their associated assembler symbols) alongside `macros.inc` macro definitions across the workspace.
* An inlay-hint provider annotates RISC-V registers used by the Forth engine. TextMate grammars do static lexical highlighting; macro names are added with semantic tokens at runtime.

Workspace-backed data is cached after reading and watched for create, change, and delete events, so edits to TOCs, symbol files, and macro includes refresh subsequent lookups. Keep architecture-specific behavior in the corresponding provider or grammar, and keep language IDs and manifest paths aligned with files on disk when adding a language feature.

Run `make` to list the available Make targets.

See [TextMate syntax and styling](doc/textmate-syntax-and-styling.md) for grammar scope and theme guidance.
