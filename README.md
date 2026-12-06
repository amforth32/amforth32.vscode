# amforth32 Forth and ARM/RISC-V Assembly

VS Code extension for Forth and GNU-style assembly used by [amforth32](https://github.com/amforth32/amforth32).

## Assembler

Assembler language is assigned to files whose extensions are listed in `amforth32.defaultAssemblerExtensions`. The assignment is based on their path:

* files under `arm/` directory use ARM, 
* files under `rv/` directory use RISC-V. 
* for other files `amforth32.defaultAssemblerLanguage` selects `arm` or `riscv` (default: `arm`)

The assembler extension list defaults to `[".s", ".S", ".inc", ".K", ".k"]`. Include the leading dot in the extension list; matching is case-sensitive.

AmForth VM register aliases (`FW`, `FIP`, `TOS`, `DSP`, `RSP`, `UP`, `DBG`) show their architecture-specific mapping in hover and operand completions.

AmForth macros are collected from workspace macros.inc files and handled as "functions" for highlighting and completion purposes.

AmForth symbols are collected from the `amforth.sym` files and provide hover help and completion in assembler operands.

## Forth

Forth language is assigned to files whose extensions are listed in`amforth32.forthFileExtensions`. The extension list defaults to `[".f", ".fr", ".frt", ".fth", ".4th", ".forth"]`. Include the leading dot in the extension list; matching is case-sensitive.

Assembler symbols are also allowed in Forth files after the special `symbol` word; same `amforth.sym` based symbol set is available there.


## Syntax highlighting

ARM source highlights Cortex-M3 Thumb/Thumb-2 instructions; RISC-V highlights RV32I, common RV32M/Zicsr instructions. Both highlight registers, directives, numbers, labels and comments.
In the RISC-V sources the Forth register mapping is displayed as an inlay next to the native register.

Forth highlights definitions, control words, common core words, strings, numbers and comments.


## Completion

ARM and RISC-V assembly completion suggests

* supported instructions
* assembler directives with syntax and descriptions
* registers in operand positions
* and labels for branch targets

RISC-V completion inserts the native register name when a Forth register name is typed/selected.

Forth word completions use the nearest `build/amforth.toc` file, shared core files pick the first available TOC; suggestions include the word's stack effect and description.


## Hover Help

Assembler

* instruction shows its description, instruction format and addressing modes.
* forth register shows its mapping and description 
* directive shows the syntax and help.
* macro shows its definition and comment
* ymbol shows its details and source location.

Hover on a Forth word shows its stack-effect signature, description, and source location from `amforth.toc`.

## Go to Definition (F12 or Ctrl/Cmd-click)

Generated word symbols, `XT_`, `VE_`, `PFA_`, or `_` support jumping to the source location provided by the `.toc` file.
Similarly Forth words also support jumping to the TOC source location.


## Installing

To package it for installation, run `make vsix`, then install the generated `.vsix` with **Extensions: Install from VSIX...**. No runtime dependency is required.
To update the extension just reinstall it from an updated vsix file.


## Developing

1. Press **F5** to launch an Extension Development Host.
2. Select the amforth32 workspace to work with.

Open a Forth file, type a word prefix or press **Ctrl+Space** to see dictionary completions, and hover a word for TOC help.
In `arm/` or `rv/` assembly, type an instruction prefix, a directive prefix, or an operand to get completions.

Look at `Extension Host` output for issues.


## References

* [TextMate syntax and styling guide](doc/textmate-syntax-and-styling.md)