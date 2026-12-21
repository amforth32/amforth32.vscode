# TextMate syntax categories and styling

This extension uses TextMate grammars to break Forth, ARM assembly, and RISC-V assembly source into syntax scopes. A scope is a dotted name attached to a matched token or region. Themes use these names to decide how tokens look. The grammars classify text; they do not set colors themselves.

## Grammars and scope names

The grammar registrations are in `package.json` and point to the files in `syntaxes/`:

| Language | Root scope | Grammar |
| --- | --- | --- |
| Forth | `source.amforth.forth` | `syntaxes/forth.tmLanguage.json` |
| ARM Assembly | `source.amforth.arm` | `syntaxes/arm.tmLanguage.json` |
| RISC-V Assembly | `source.amforth.riscv` | `syntaxes/riscv.tmLanguage.json` |

The root scope applies throughout a document. Rules in each grammar add more specific scopes to matching text. Common TextMate scope families in these grammars include:

| Category | Example scopes | Used for |
| --- | --- | --- |
| Comments | `comment.line.forth`, `comment.block.forth`, `comment.line.double-slash`, `comment.block` | Forth whitespace-separated `\`, `\#`, and `( ... )` comments; assembly line and block comments. RISC-V recognizes `#` line comments anywhere on a line, while ARM recognizes `#` line comments when `#` is the first non-whitespace character on the line. |
| Strings and characters | `string.quoted.double.forth`, `string.quoted.double.assembly`, `constant.character.forth`, `constant.character.escape` | Quoted text, Forth string prefixes, character literals, and escaped characters. |
| Numbers and constants | `constant.numeric.forth`, `constant.numeric.hex`, `constant.numeric.binary`, `constant.numeric.decimal`, `constant.language.forth`, `constant.language.assembly` | Numeric forms, Forth booleans, and assembly words such as `true`, `false`, and `null`. |
| Instructions and directives | `keyword.instruction.arm`, `keyword.instruction.riscv`, `keyword.directive.assembly` | Architecture-specific opcodes and assembler directives or control directives. |
| Registers | `variable.language.register.assembly` | ARM, RISC-V, and recognized system-register names. |
| Labels and names | `entity.name.label.assembly`, `entity.name.function.forth`, `variable.other.assembly` | Assembly labels, Forth definition names, and general assembly symbols. |
| Forth control and words | `keyword.control.forth`, `keyword.other.forth`, `keyword.other.directive.forth` | Forth control-flow/compilation words, common Forth words and attributes, and include or vocabulary directives. |
| Forth declarations | `storage.type.forth`, `constant.other.forth`, `variable.other.forth` | Defining words and names introduced by `constant`, `value`, and related declarations. |
| AmForth assembler-symbol syntax | `keyword.control.transpile.forth`, `constant.other.assembler-symbol.forth`, `keyword.other.transpile.forth` | Parts of the Forth `symbol ... [execute]` form, used by the transpilation syntax. |
| AmForth assembler pass-through | `meta.passthrough.forth`, `punctuation.definition.passthrough.begin.forth`, `punctuation.definition.passthrough.end.forth`, `comment.block.passthrough.forth` | Whitespace-separated `{ ... }` and `{{ ... }}` pass-through blocks in Forth, treated as uniform comment-like blocks rather than Forth code. |

Some rules also assign `meta.*` scopes to larger constructs, such as a Forth definition or declaration. These describe the surrounding syntactic construct and can serve as broader selectors; the more specific capture scopes identify the individual words inside it.

The two assembly grammars share the general categories, but keep instruction names architecture-specific. Their matching order is listed in each grammar's top-level `patterns`. TextMate tries those patterns in order at a position, so ordering matters when categories could overlap. For example, comments and strings are handled before general symbols, preventing their contents from being treated as ordinary names.

## How VS Code chooses a style

VS Code combines the active color theme with user and extension token-color customizations. TextMate rules match scope selectors. A selector can name one scope, or a scope path: for example, `source.amforth.forth keyword.control.forth` means a token with `keyword.control.forth` under the Forth grammar. A more specific selector generally wins over a broad selector; when rules are equally specific, later matching rules can take precedence.

This extension contributes default `editor.tokenColorCustomizations.textMateRules` in the `contributes.configurationDefaults` section of `package.json`. Those defaults give Forth categories explicit colors and font styles. The assembly grammars define their scopes but do not currently add matching color rules there, so assembly tokens normally receive colors from the active theme's generic TextMate rules. A theme may color a generic family such as `keyword`, `comment`, or `constant` even if it has no rule for an extension-specific full scope.

There is one additional coloring path for assembler macros. The extension discovers macro names from workspace `macros.inc` files and emits VS Code semantic tokens of type `function` for those names in assembly documents. Semantic tokens are separate from TextMate scopes and can be styled through theme semantic-token rules or `editor.semanticTokenColorCustomizations`. If a macro's color does not respond to a TextMate rule, inspect its semantic-token style as well.

## Inspecting the current style

In the Extension Development Host (or the VS Code window where the extension is installed), open a source file, then:

1. Place the caret on the token you want to inspect.
2. Open the Command Palette with **View: Command Palette** (`Ctrl+Shift+P` on Windows/Linux, `Cmd+Shift+P` on macOS).
3. Run **Developer: Inspect Editor Tokens and Scopes**.
4. Click the token if the inspector asks you to select one.

The inspector shows the token's TextMate scope stack, including the grammar root and the matching category scopes. For example, an ARM opcode should include `source.amforth.arm` and `keyword.instruction.arm`. It also reports semantic-token information when a semantic provider supplies a token, such as the `function` token used for discovered assembler macros. The inspector's theme information helps identify which rule currently supplies the foreground and font style. Use the exact scope names it reports when writing a TextMate selector; if the token is styled semantically, inspect or change the semantic-token rule instead.

To identify and inspect the active theme itself, run **Preferences: Color Theme** from the Command Palette; the selected entry is the current theme. Theme extensions usually store their rules in a JSON theme file contributed from the extension's `package.json`. To locate installed theme files, run **Developer: Open Extensions Folder**, open the active theme extension's folder, and search its theme JSON for `tokenColors` (TextMate rules) and `semanticTokenColors` (semantic-token rules). Built-in themes are shipped with VS Code rather than installed in the user extensions folder. User and workspace `editor.tokenColorCustomizations` or `editor.semanticTokenColorCustomizations` can override theme rules, so the theme file alone may not explain the final color; use the token inspector to see the applied result.

To check the actual rendered result, keep the inspector open and compare the token in the editor as you switch color themes or temporarily change a rule in User Settings JSON. The selected theme and profile settings affect the final appearance, so this is more reliable than inferring a color from the grammar alone.

## Changing the style

To change the extension's default styling for everyone using it, edit the `textMateRules` array in `package.json`. Add or update a rule using the scope shown by the token inspector. For example:

```json
{
  "scope": "source.amforth.arm keyword.instruction.arm",
  "settings": {
    "foreground": "#569cd6",
    "fontStyle": "bold"
  }
}
```

Use a full selector such as `source.amforth.arm keyword.instruction.arm` to constrain a rule to this extension, or a general selector such as `keyword` to follow the theme's conventions across languages. Supported settings commonly include `foreground`, `background`, and `fontStyle` (`italic`, `bold`, `underline`, or combinations). Keep JSON valid and use scopes actually emitted by the grammar.

To change styling only in your own VS Code profile, use **Preferences: Open User Settings (JSON)** and add a `textMateRules` entry under `editor.tokenColorCustomizations`. For example:

```json
"editor.tokenColorCustomizations": {
  "textMateRules": [
    {
      "scope": "source.amforth.riscv keyword.instruction.riscv",
      "settings": { "foreground": "#dcdcaa", "fontStyle": "bold" }
    }
  ]
}
```

To create or correct a category rather than recolor it, edit the matching rule in `syntaxes/forth.tmLanguage.json`, `syntaxes/arm.tmLanguage.json`, or `syntaxes/riscv.tmLanguage.json`. Update the rule's `name` (or capture names) to assign the intended scope, and adjust its `match`, `begin`, or `end` pattern as needed. Keep ARM and RISC-V instruction scopes distinct, and keep each grammar's `scopeName` consistent with its registration in `package.json`. After changing a grammar, inspect representative tokens in the Extension Development Host to confirm both the match and the resulting scope stack.

For macro names colored as semantic `function` tokens, change the semantic-token styling instead of adding a TextMate rule. The provider and token type are implemented in `extension.js`; user-specific colors can be set under `editor.semanticTokenColorCustomizations`.

Forth `{ ... }` and `{{ ... }}` pass-through contents are given a uniform subdued foreground color distinct from regular comments via the `amforth32.passthroughForeground` theme color declared in `package.json`. You can override it in `workbench.colorCustomizations`:

```json
"workbench.colorCustomizations": {
  "amforth32.passthroughForeground": "#9a9278"
}
```
