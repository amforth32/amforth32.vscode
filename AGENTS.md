# Project guidance

## Scope

This repository is the VS Code language extension for the amforth32 Forth, ARM assembly, and RISC-V assembly sources. Keep changes focused on the extension; the firmware sources live in the sibling `amforth32` repository.

## Project structure

- `extension.js` implements language providers, instruction and directive help, Forth dictionary lookup, symbols, macros, and register hints.
- `syntaxes/*.tmLanguage.json` contains TextMate grammars. `languages/*.configuration.json` configures comments, brackets, and related editor behavior for each language.
- `package.json` declares language IDs, grammar paths, file associations, and extension metadata.
- `README.md` documents user-visible behavior and development/install steps. `Makefile` defines packaging and installation targets.

## Change guidance

- Preserve the language IDs `amforth-arm-asm`, `amforth-rv-asm`, and `amforth-forth`, and keep contributed grammar/configuration paths in sync with files on disk.
- Keep ARM and RISC-V behavior architecture-specific where instruction sets or register mappings differ. Forth lookup data is discovered from workspace `amforth.TOC`, `amforth.sym`, and `macros.inc` files; avoid hard-coding workspace contents.
- When changing user-visible behavior, update the relevant README description. Keep extension dependencies minimal; the extension currently has no runtime dependencies.
- Use the existing CommonJS style in `extension.js` and valid JSON in manifests, language configurations, and grammars.

## Packaging and checks

- `make` lists available targets.
- `make vsix` packages the extension into `build/` using the pinned VS Code packaging tool.
- For interactive development, press F5 in VS Code to launch an Extension Development Host, as described in the README.
- Do not commit generated `.vsix` files or build output; `build/` and `*.vsix` are ignored.
