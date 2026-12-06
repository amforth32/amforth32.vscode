# amforth32 Forth and ARM/RISC-V Assembly

VS Code extension for Forth and GNU-style assembly used by amforth32 repository.

## Assembler

The extension assigns an assembler language to files whose extensions are listed in `amforth32.defaultAssemblerExtensions`, based on their path: files under an `arm/` directory use ARM, and files under an `rv/` directory use RISC-V. For matching files outside those directories, `amforth32.defaultAssemblerLanguage` selects `arm` or `riscv` (default: `arm`). The assembler extension list defaults to `[".s", ".S", ".inc", ".K", ".k"]`. Include the leading dot in the extension list; matching is case-sensitive.

- ARM source highlights Cortex-M3 Thumb/Thumb-2 instructions; RISC-V highlights RV32I, common RV32M/Zicsr instructions. Both highlight registers, directives, numbers, labels and comments.
- ARM and RISC-V assembly completion suggests supported instructions, assembler directives with syntax and descriptions, registers in operand positions, and labels for branch targets. Hovering over a listed directive shows the same syntax and help.
- AmForth VM register aliases (`FW`, `FIP`, `TOS`, `DSP`, `RSP`, `UP`, `DBG`) show their architecture-specific mapping in hover and operand completions; RISC-V completion inserts the native register name. The Forth register mapping is also displayed as an inlay next to the native register in the RISC-V sources.
- AmForth macros are also collected from workspace macros.inc files and handled as "functions" for highlighting and completion purposes.
- AmForth symbols are collected from the `amforth.sym` files and provide hover help and completion in both assembler operands.
- Hover an assembly instruction for its description, instruction format and addressing modes.
- Use **Go to Definition** (F12 or Ctrl/Cmd-click) on word generated `XT_`, `VE_`, `PFA_`, or `_` symbol to jump to the TOC source location.

## Forth

`amforth32.forthFileExtensions` controls which files use Forth and defaults to `[".f", ".fr", ".frt", ".fth", ".4th", ".forth"]`. Include the leading dot in the extension list; matching is case-sensitive.

- Highlighting for definitions, control words, common core words, strings, numbers and comments.
- Forth word completions use the nearest `build/amforth.toc` file, with a workspace-wide TOC fallback for shared sources; suggestions include the word's stack effect and description.
- Assembler symbols are also allowed in Forth files after the special `symbol` word, so the same `amforth.sym` based symbol set is available there.
- Hover a Forth word to see its stack-effect signature, description, and source location from `amforth.toc`.
- Use **Go to Definition** (F12 or Ctrl/Cmd-click) on a Forth word to jump to the TOC source location.


## Developing

1. Press **F5** to launch an Extension Development Host.
2. Select the amforth32 workspace to work with.

Open a Forth file, type a word prefix or press **Ctrl+Space** to see dictionary completions, and hover a word for TOC help.
In `arm/` or `rv/` assembly, type an instruction prefix, a directive prefix, or an operand to get completions.

## Installing

To package it for installation, run `make vsix`, then install the generated `.vsix` with **Extensions: Install from VSIX...**. No runtime dependency is required.

