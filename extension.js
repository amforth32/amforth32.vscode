const fs = require('fs');
const path = require('path');
const vscode = require('vscode');

// =============================================================================
// Architecture Reference Data & Instruction Resolution
// =============================================================================
// Architecture instruction, register, CSR, condition, operand, and directive
// tables are loaded at runtime from data/*.txt (authoritative sources:
// doc/arm-cortex-m-refcard.html and doc/rv32im-refcard.html) and feed hover,
// completion, and signature help providers; grammar-based syntax highlighting
// lives separately under syntaxes/.

/**
 * Reads an INI-style `[section]` data file from `data/*.txt`, ignoring blank
 * lines and `#` comments, and splits each row on `||` into trimmed columns
 * grouped by lowercased section name.
 */
function parseSectionFile(filePath) {
  const sections = {};
  let current = null;
  const text = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const sectionMatch = line.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      current = sectionMatch[1].trim().toLowerCase();
      if (!sections[current]) sections[current] = [];
      continue;
    }
    if (!current) continue;
    sections[current].push(line.split(/\s*\|\|\s*/).map(part => part.trim()));
  }
  return sections;
}

/**
 * Expands a compact mnemonic template from a reference table (such as `{S}`,
 * DSP `<p>` prefixes, `{B|T}` choices, optional suffixes, and special ARM
 * forms like `IT`, `B<c>`, `VCVT`, and `.f32` VFP forms) into all concrete
 * lowercase lookup keys and whether the instruction accepts an `S` flag suffix.
 */
function expandMnemonicPattern(head, dspPrefixes) {
  let supportsS = false;
  let pattern = head;
  if (pattern.includes('{S}')) {
    supportsS = true;
    pattern = pattern.replace(/\{S\}/g, '');
  }
  // Special-case ARM mnemonics whose suffix grammar is handled dynamically in resolveInstruction.
  if (/^IT\{/i.test(pattern)) return { keys: ['it'], supportsS: false };
  if (/^B<c>$/i.test(pattern)) return { keys: ['b<c>'], supportsS: false };
  if (/^VCVT\{R\}\./i.test(pattern)) return { keys: ['vcvt', 'vcvtr'], supportsS: false };

  // Combinatorially expand DSP `<p>` prefixes, `{A|B}` alternations, and optional `{X}` suffixes.
  let variants = [pattern];
  if (pattern.includes('<p>')) {
    variants = variants.flatMap(v => dspPrefixes.map(prefix => v.replace('<p>', prefix.toUpperCase())));
  }
  // Expand `{B|T}` choice groups and single-letter optional suffixes like `{X}`, `{R}`, `{E}`.
  while (variants.some(v => /\{[^}]+\}/.test(v))) {
    variants = variants.flatMap(v => {
      const m = v.match(/\{([^}]+)\}/);
      if (!m) return [v];
      const options = m[1].includes('|') ? m[1].split('|') : ['', m[1]];
      return options.map(opt => v.slice(0, m.index) + opt + v.slice(m.index + m[0].length));
    });
  }

  // Normalize keys to lowercase and also index `.f32` VFP forms by their bare root.
  const keys = new Set();
  for (const variant of variants) {
    const lower = variant.toLowerCase();
    keys.add(lower);
    // Allow ARM VFP `.f32` instructions to resolve both with and without `.f32`.
    if (lower.endsWith('.f32')) keys.add(lower.slice(0, -4));
  }
  return { keys: [...keys], supportsS };
}

/**
 * Builds a lowercase hover lookup map covering both AmForth logical register
 * aliases (e.g. `TOS`, `DSP`) and the underlying native register names they
 * map to (e.g. `r0`, `s3`), along with each register's VM role description.
 */
function makeForthRegisterHoverMap(forthRegisters, forthRegisterRoles) {
  const hovers = {};
  for (const [name, native] of Object.entries(forthRegisters)) {
    const role = forthRegisterRoles[name === 'DEBUG' ? 'DBG' : name];
    hovers[name.toLowerCase()] = { name, native, role, isAlias: true };
    const nativeRegisters = native.match(/\b(?:r\d+|s\d+|x\d+|sp)\b/g) || [];
    for (const register of nativeRegisters) {
      const key = register.toLowerCase();
      if (!hovers[key]) hovers[key] = { name, native, role, isAlias: false };
    }
  }
  return hovers;
}

/**
 * Loads one architecture's reference table (`arm.txt` or `riscv.txt`), merges
 * shared Forth register roles and directives from `common`, and builds the
 * instruction index, completion list, register/CSR maps, operand docs, and
 * (for ARM) precompiled condition/suffix regexes.
 */
function loadArchitectureData(architecture, filename, common) {
  const sections = parseSectionFile(path.join(__dirname, 'data', filename));
  const summary = (sections.meta || []).find(([k]) => k === 'summary')?.[1] || '';

  const dspPrefixes = (sections['dsp-prefixes'] || []).map(([prefix]) => prefix.toLowerCase());
  const conditions = new Map((sections.conditions || []).map(([code, meaning]) => [code.toLowerCase(), { code: code.toLowerCase(), meaning }]));
  const aliases = new Map((sections.aliases || []).map(([alias, target]) => [alias.toLowerCase(), target.toLowerCase()]));

  // Parse instruction rows into syntax forms, index each expanded mnemonic key,
  // and collect concrete names for mnemonic autocompletion.
  const instructions = new Map();
  const completionNames = new Set();
  for (const row of sections.instructions || []) {
    const [syntax, expr = '—', desc = '', flags = '—', notes = ''] = row;
    if (!syntax) continue;
    const spaceIdx = syntax.indexOf(' ');
    const head = spaceIdx >= 0 ? syntax.slice(0, spaceIdx) : syntax;
    const operands = spaceIdx >= 0 ? syntax.slice(spaceIdx + 1).trim() : '';
    const form = { syntax, head, operands, expr, desc, flags, notes };
    const { keys, supportsS } = expandMnemonicPattern(head, dspPrefixes);
    for (const key of keys) {
      let entry = instructions.get(key);
      if (!entry) {
        entry = { key, forms: [], supportsS: false };
        instructions.set(key, entry);
      }
      entry.forms.push(form);
      if (supportsS) entry.supportsS = true;
      if (key !== 'b<c>') {
        // Keep `.f32` forms for completion rather than bare VFP roots unless the root has non-.f32 forms.
        if (!head.toLowerCase().endsWith('.f32') || key.endsWith('.f32')) completionNames.add(key);
        if (supportsS) completionNames.add(`${key}s`);
      }
    }
  }
  for (const alias of aliases.keys()) completionNames.add(alias);
  // Add ARM conditional branches (`beq`, `bne`, ...) and `it[t|e]{1,3}` block variants to completions.
  if (architecture === 'ARM') {
    for (const code of conditions.keys()) completionNames.add(`b${code}`);
    for (const length of [1, 2, 3]) {
      for (let i = 0; i < (1 << length); i += 1) {
        const mask = i.toString(2).padStart(length, '0').replace(/0/g, 't').replace(/1/g, 'e');
        completionNames.add(`it${mask}`);
      }
    }
  }

  // Assemble register, special-register, CSR, directive, and operand metadata tables.
  const forthRegisters = Object.fromEntries(sections['forth-registers'] || []);
  const forthRegisterHovers = makeForthRegisterHoverMap(forthRegisters, common.forthRegisterRoles);

  const specialRegisters = new Map((sections['special-registers'] || []).map(([name, desc]) => [name.toLowerCase(), { name, description: desc }]));
  const csrs = new Map((sections.csrs || []).map(([name, address, desc]) => [name.toLowerCase(), { name, address, description: desc }]));
  const csrsByAddress = new Map();
  for (const csr of csrs.values()) {
    const parsed = parseInt(csr.address, 16);
    if (!Number.isNaN(parsed) && !csrsByAddress.has(parsed)) csrsByAddress.set(parsed, csr);
  }

  const registers = [
    ...(sections.registers || []).map(([name, desc]) => [name, desc]),
    ...Object.entries(forthRegisters).map(([name, native]) => [name, common.forthRegisterRoles[name === 'DEBUG' ? 'DBG' : name], native]),
    ...(sections['special-registers'] || []).map(([name, desc]) => [name, desc]),
    ...(sections.csrs || []).map(([name, address, desc]) => [name, `${desc} (${address})`])
  ];

  const directives = { ...common.directives };
  for (const [name, format, description] of sections.directives || []) {
    if (name) directives[name.toLowerCase()] = [format, description];
  }

  const operands = new Map((sections.operands || []).map(([token, desc]) => [token, desc]));

  // Precompile ARM condition-code and flag-suffix regexes for fast instruction lookup.
  const condPattern = [...conditions.keys()].join('|');
  const armRegexes = condPattern ? {
    branchCond: new RegExp(`^b(${condPattern})$`),
    condSuffix: new RegExp(`^(.+?)(${condPattern})$`),
    flagCondSuffix: new RegExp(`^(.+?)s(${condPattern})?$`),
    vfpCond: new RegExp(`^(v[a-z0-9]+)(${condPattern})(\\.f32)?$`)
  } : null;

  return {
    architecture,
    summary,
    instructions,
    aliases,
    conditions,
    completionNames: [...completionNames].sort((a, b) => a.localeCompare(b)),
    forthRegisters,
    forthRegisterHovers,
    forthRegisterRoles: common.forthRegisterRoles,
    specialRegisters,
    csrs,
    csrsByAddress,
    registers,
    directives,
    operands,
    armRegexes
  };
}

/**
 * Loads shared definitions from `data/common.txt` and builds the runtime
 * architecture data bundles for both ARM and RISC-V.
 */
function loadAssemblyData() {
  const commonSections = parseSectionFile(path.join(__dirname, 'data', 'common.txt'));
  const common = {
    forthRegisterRoles: Object.fromEntries(commonSections['forth-register-roles'] || []),
    directives: Object.fromEntries((commonSections.directives || []).map(([name, format, desc]) => [name.toLowerCase(), [format, desc]]))
  };
  return {
    ARM: loadArchitectureData('ARM', 'arm.txt', common),
    'RISC-V': loadArchitectureData('RISC-V', 'riscv.txt', common)
  };
}

/**
 * Resolves a typed assembly mnemonic token to its instruction table entry and,
 * for conditional ARM forms, the matched condition code metadata.
 * Handles direct names, aliases, ARM `.w`/`.n` width qualifiers, `b<c>`,
 * `it[te]{1,3}`, `vcvt[r].*`, VFP conditional suffixes, and `S` flag suffixes.
 */
function resolveInstruction(archData, rawToken) {
  const lower = rawToken.toLowerCase();
  const lookup = key => {
    const direct = archData.instructions.get(key);
    if (direct) return direct;
    const aliasTarget = archData.aliases.get(key);
    return aliasTarget ? archData.instructions.get(aliasTarget) : undefined;
  };

  // RISC-V mnemonics do not use dynamic condition/width suffixes.
  if (archData.architecture !== 'ARM') {
    const entry = lookup(lower);
    return entry ? { entry } : undefined;
  }

  // Strip optional Thumb-2 `.w`/`.n` width qualifiers and try an exact match first.
  const clean = lower.replace(/\.(?:w|n)$/, '');
  const exact = lookup(clean);
  if (exact) return { entry: exact };

  // Fall back to ARM dynamic forms: conditional branch, IT block, VCVT type suffixes,
  // conditional VFP instructions, general `<op><cond>`, and `<op>s[<cond>]`.
  const rx = archData.armRegexes;
  if (rx) {
    const branch = clean.match(rx.branchCond);
    if (branch) {
      const entry = archData.instructions.get('b<c>');
      if (entry) return { entry, condition: archData.conditions.get(branch[1]) };
    }
  }
  if (/^it[te]{1,3}$/.test(clean)) {
    const entry = archData.instructions.get('it');
    if (entry) return { entry };
  }
  const vcvt = clean.match(/^vcvt(r?)\.[a-z0-9.]+$/);
  if (vcvt) {
    const entry = archData.instructions.get(vcvt[1] ? 'vcvtr' : 'vcvt');
    if (entry) return { entry };
  }
  if (rx) {
    const vfp = clean.match(rx.vfpCond);
    if (vfp) {
      const entry = lookup(`${vfp[1]}${vfp[3] || ''}`) || lookup(vfp[1]);
      if (entry) return { entry, condition: archData.conditions.get(vfp[2]) };
    }
    const condMatch = clean.match(rx.condSuffix);
    if (condMatch) {
      const entry = lookup(condMatch[1]);
      if (entry) return { entry, condition: archData.conditions.get(condMatch[2]) };
    }
    const flagMatch = clean.match(rx.flagCondSuffix);
    if (flagMatch) {
      const entry = lookup(flagMatch[1]);
      if (entry && entry.supportsS) {
        return { entry, condition: flagMatch[2] ? archData.conditions.get(flagMatch[2]) : undefined };
      }
    }
  }
  return undefined;
}

// =============================================================================
// Assembly Hover Provider
// =============================================================================

/**
 * Creates a VS Code HoverProvider for ARM or RISC-V assembly that displays
 * reference documentation for directives, Forth register aliases/mappings,
 * special registers, RISC-V CSRs, and instructions.
 */
function makeProvider(archData) {
  const { architecture, directives, forthRegisterHovers, specialRegisters, csrs, csrsByAddress, conditions, summary } = archData;
  const metaLabel = architecture === 'ARM' ? 'Flags' : 'Format';
  const rvCsrOps = new Set(['csrr', 'csrw', 'csrs', 'csrc', 'csrrw', 'csrrs', 'csrrc', 'csrrwi', 'csrrsi', 'csrrci', 'csr']);
  // Assembly hover resolution is ordered: directives, Forth register aliases,
  // special registers / CSRs (by name or numeric address on CSR lines), ARM IT
  // condition operands, then architecture instructions (including ARM suffix
  // variants and IT-block condition details).
  return {
    provideHover(document, position) {
      const range = document.getWordRangeAtPosition(position, /\.?[A-Za-z0-9_][A-Za-z0-9_.]*/);
      if (!range) return;
      const rawToken = document.getText(range).toLowerCase();

      // Check non-instruction tables first (directives, Forth registers, special registers, CSRs).
      const directive = directives[rawToken];
      if (directive) {
        const [format, description] = directive;
        const markdown = new vscode.MarkdownString();
        markdown.appendMarkdown(`**${rawToken}** · ${architecture} assembler directive\n\n\`${format}\`\n\n${description}`);
        markdown.isTrusted = false;
        return new vscode.Hover(markdown, range);
      }

      const forthRegister = forthRegisterHovers[rawToken];
      if (forthRegister) {
        const markdown = new vscode.MarkdownString();
        if (forthRegister.isAlias) {
          markdown.appendMarkdown(`**${forthRegister.name}** · AmForth ${architecture} register\n\nMaps to \`${forthRegister.native}\`.\n\n${forthRegister.role}`);
        } else {
          markdown.appendMarkdown(`**${rawToken.toUpperCase()}** · AmForth ${architecture} register\n\nForth alias: \`${forthRegister.name}\`\n\n${forthRegister.role}`);
        }
        markdown.isTrusted = false;
        return new vscode.Hover(markdown, range);
      }

      const specReg = specialRegisters.get(rawToken);
      if (specReg) {
        const markdown = new vscode.MarkdownString();
        markdown.appendMarkdown(`**${specReg.name.toUpperCase()}** · ARM Cortex-M special register\n\n${specReg.description}`);
        markdown.isTrusted = false;
        return new vscode.Hover(markdown, range);
      }

      const csr = csrs.get(rawToken);
      if (csr) {
        const markdown = new vscode.MarkdownString();
        markdown.appendMarkdown(`**${csr.name}** (\`${csr.address}\`) · RISC-V CSR\n\n${csr.description}`);
        markdown.isTrusted = false;
        return new vscode.Hover(markdown, range);
      }

      const lineText = document.lineAt(position.line).text;

      // RISC-V numeric CSR address on CSR instruction or `CSR <addr>, <name>` lines (e.g. `csrr a0, 0x300`).
      if (architecture === 'RISC-V' && csrsByAddress && /^(?:0x[0-9a-f]+|\d+)$/i.test(rawToken)) {
        let head = lineText.slice(0, range.start.character).trimStart();
        let lbl;
        while ((lbl = head.match(/^(?:[A-Za-z_.$][\w.$]*|\d+):[ \t]*/))) head = head.slice(lbl[0].length);
        const opMatch = head.match(/^([A-Za-z_][A-Za-z0-9_]*)\s/);
        if (opMatch && rvCsrOps.has(opMatch[1].toLowerCase())) {
          const addrNum = rawToken.startsWith('0x') ? parseInt(rawToken.slice(2), 16) : parseInt(rawToken, 10);
          const csrByAddr = csrsByAddress.get(addrNum);
          if (csrByAddr) {
            const markdown = new vscode.MarkdownString();
            markdown.appendMarkdown(`**${csrByAddr.name}** (\`${csrByAddr.address}\`) · RISC-V CSR\n\n${csrByAddr.description}`);
            markdown.isTrusted = false;
            return new vscode.Hover(markdown, range);
          }
        }
      }

      // ARM condition-code operand immediately after an `IT[TE]{0,3}` instruction (e.g. `itte hi`).
      if (architecture === 'ARM' && conditions.has(rawToken)) {
        let before = lineText.slice(0, range.start.character).trimStart();
        let lbl;
        while ((lbl = before.match(/^(?:[A-Za-z_.$][\w.$]*|\d+):[ \t]*/))) before = before.slice(lbl[0].length);
        if (/^it[te]{0,3}[ \t]+$/i.test(before)) {
          const cond = conditions.get(rawToken);
          const markdown = new vscode.MarkdownString();
          markdown.appendMarkdown(`**Condition \`${cond.code.toUpperCase()}\`** · ARM condition code\n\n${cond.meaning}`);
          markdown.isTrusted = false;
          return new vscode.Hover(markdown, range);
        }
      }

      // Otherwise resolve as an instruction and render either a compact single-form
      // summary or a bulleted list of all matching instruction forms.
      const resolved = resolveInstruction(archData, rawToken);
      if (!resolved) return;
      const { entry, condition } = resolved;
      const md = new vscode.MarkdownString();
      md.appendMarkdown(`**${entry.forms[0].desc}**  \n\`${rawToken.toUpperCase()}\` · ${architecture}`);
      if (condition) {
        md.appendMarkdown(`\n\n**Condition \`${condition.code.toUpperCase()}\`**: ${condition.meaning}`);
      } else if (architecture === 'ARM' && /^it[te]{0,3}$/.test(rawToken)) {
        const afterIt = lineText.slice(range.end.character).match(/^[ \t]+([A-Za-z]{2})\b/);
        const itCond = afterIt ? conditions.get(afterIt[1].toLowerCase()) : undefined;
        const condName = itCond ? itCond.code.toUpperCase() : '<cond>';
        const steps = ['t', ...rawToken.slice(2).split('')].map((slot, idx) =>
          `${idx + 1}: ${slot === 't' ? `Then (\`${condName}\`)` : `Else (\`!${condName}\`)`}`
        );
        md.appendMarkdown(`\n\n**Block predicates**: ${steps.join(' · ')}`);
        if (itCond) {
          md.appendMarkdown(`\n\n**Condition \`${itCond.code.toUpperCase()}\`**: ${itCond.meaning}`);
        }
      }
      if (entry.forms.length === 1) {
        const form = entry.forms[0];
        md.appendMarkdown(`\n\n\`${form.syntax}\``);
        if (form.expr && form.expr !== '—') md.appendMarkdown(` — \`${form.expr}\``);
        const meta = [];
        if (form.flags && form.flags !== '—') meta.push(`${metaLabel}: \`${form.flags}\``);
        if (form.notes) meta.push(form.notes);
        if (meta.length) md.appendMarkdown(`\n\n${meta.join(' · ')}`);
      } else {
        md.appendMarkdown('\n');
        for (const form of entry.forms) {
          const exprPart = form.expr && form.expr !== '—' ? ` — \`${form.expr}\`` : '';
          const meta = [form.desc];
          if (form.flags && form.flags !== '—') meta.push(`${metaLabel}: \`${form.flags}\``);
          if (form.notes) meta.push(form.notes);
          md.appendMarkdown(`\n- \`${form.syntax}\`${exprPart}  \n  ${meta.join(' · ')}`);
        }
      }
      if (summary) md.appendMarkdown(`\n\n*${summary}*`);
      md.isTrusted = false;
      return new vscode.Hover(md, range);
    }
  };
}

// =============================================================================
// Workspace Artifacts: Forth Dictionary (amforth.toc) & Symbol Table (amforth.sym)
// =============================================================================

/**
 * Parses a generated `amforth.toc` dictionary listing into a Map keyed by
 * lowercased Forth word name. Each entry captures the word, assembler symbol,
 * definition type, resolved source `Location`, stack-effect signature, and
 * description; duplicate word entries retain the most complete documentation.
 */
function parseForthToc(contents, tocUri) {
  const words = new Map();
  const lines = contents.split(/\r?\n/);
  for (let lineNumber = 0; lineNumber < lines.length; lineNumber += 1) {
    const originalLine = lines[lineNumber];
    const escapedDef = originalLine.match(/^\s*([A-Za-z_]+)\s+"((?:\\.|[^"\\\s])*)"/);
    const quotedDef = escapedDef || originalLine.match(/^\s*([A-Za-z_]+)\s+"([^"]*)"/);
    const unquotedDef = !quotedDef
      ? originalLine.match(/^\s*(NONAME|HEADLESS|NO(?:CODE|COLON|IMMED|CON|VAR|DVAR|NVAR|VAL|PVAL|DATA))\s+([A-Za-z_.$][\w.$]*)/i)
      : undefined;
    const definition = quotedDef || unquotedDef;
    if (!definition) continue;

    // Extract optional trailing `@ path:line[:column]` source location and resolve it
    // against the workspace folder so F12 navigation opens the original source file.
    let line = originalLine;
    const sourceMarker = line.lastIndexOf(' @ ');
    let location;
    if (sourceMarker >= 0) {
      const locationText = line.slice(sourceMarker + 3).trim();
      line = line.slice(0, sourceMarker);
      // TOC rows end with `@ path:line[:column]`. Convert VS Code's 1-based
      // line and column values to the 0-based Position expected by the API.
      const match = locationText.match(/^(.*):(\d+)(?::(\d+))?$/);
      if (match && tocUri) {
        // Generated TOCs live under build/, but their source paths are
        // firmware-root-relative (for example `rv/words/plus.s:3`). Resolve
        // against the workspace folder so navigation lands on the source.
        const workspaceFolder = vscode.workspace.getWorkspaceFolder(tocUri);
        const sourcePath = path.isAbsolute(match[1])
          ? match[1]
          : path.resolve(workspaceFolder?.uri.fsPath || path.dirname(tocUri.fsPath), match[1]);
        location = new vscode.Location(
          vscode.Uri.file(sourcePath),
          new vscode.Position(Math.max(0, Number(match[2]) - 1), Math.max(0, Number(match[3] || 1) - 1))
        );
      }
    }

    const type = definition[1].toUpperCase();
    const rawWord = quotedDef ? definition[2] : '';
    const word = quotedDef ? (escapedDef ? unescapeAsmString(rawWord) : rawWord) : '';

    // Parse inline `/* ... */`, `# ...`, `// ...`, `; ...`, or `@ ...` comments
    // after the word/symbol token into an optional `( ... )` stack-effect
    // signature plus trailing prose description.
    const afterHead = line.slice(definition[0].length);
    const blockComment = afterHead.match(/\/\*\s*(.*?)\s*\*\//);
    const lineComment = blockComment ? undefined : afterHead.match(/\s(?:#|\/\/|;|@)\s*(.*)$/);
    const comment = blockComment ? blockComment[1].trim() : lineComment ? lineComment[1].trim() : '';
    const signatureMatch = comment.match(/^((?:\([^)]*\)\s*)+)(.*)$/);
    const signature = signatureMatch ? signatureMatch[1].trim() : '';
    const description = signatureMatch ? signatureMatch[2].trim() : comment;

    // Extract the assembler symbol after the quoted Forth word (or directly from
    // an unquoted headless definition) so punctuation words like `,` or `c,` do
    // not confuse the comma separator.
    let symbol;
    if (unquotedDef) {
      symbol = unquotedDef[2];
    } else {
      const afterWord = afterHead
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(?:\/\/|;|\s#|\s@).*$/, '');
      symbol = afterWord.match(/^\s*,\s*([^\s,@;]+)/)?.[1]
        || afterWord.match(/^\s+([A-Za-z_.$][\w.$]*)/)?.[1];
    }

    const isHeadless = !word;
    if (isHeadless && !symbol) continue;

    let tocLocation;
    if (tocUri) {
      if (quotedDef && rawWord) {
        const wordCol = originalLine.indexOf(`"${rawWord}"`);
        tocLocation = new vscode.Location(
          tocUri,
          wordCol >= 0
            ? new vscode.Range(lineNumber, wordCol + 1, lineNumber, wordCol + 1 + rawWord.length)
            : new vscode.Position(lineNumber, 0)
        );
      } else if (symbol) {
        const symCol = originalLine.indexOf(symbol, definition[1].length);
        tocLocation = new vscode.Location(
          tocUri,
          symCol >= 0
            ? new vscode.Range(lineNumber, symCol, lineNumber, symCol + symbol.length)
            : new vscode.Position(lineNumber, 0)
        );
      }
    }

    const entry = { word, symbol, isHeadless, location, tocLocation, tocUri, type, signature, description };
    const key = isHeadless ? `\0${symbol.toLowerCase()}` : word.toLowerCase();
    const previous = words.get(key);
    const completeness = value => Number(!!value.signature) + Number(!!value.description);
    if (!previous || completeness(entry) > completeness(previous)) words.set(key, entry);
  }
  return words;
}

/**
 * Parses GNU `objdump --syms` (or `nm`) output from `amforth.sym` into a Map
 * keyed by lowercased symbol name (excluding section symbols starting with
 * `.`), storing address, flags, section, and size for each symbol. Supports
 * blank flag columns, multi-letter flags (e.g. `df`), visibility annotations
 * (`.hidden`, `.internal`, `.protected`), and trailing whitespace.
 */
function parseAmforthSymbols(contents, symUri) {
  const symbols = new Map();
  for (const line of contents.split(/\r?\n/)) {
    // GNU objdump --syms: address, optional flags, section, size, optional visibility, name.
    const match = line.match(/^(0[xX])?([0-9a-fA-F]+)[ \t]+(?:([lgu!wCWIidDfFO]+(?:[ \t]+[lgu!wCWIidDfFO]+)*)[ \t]+)?(\S+)[ \t]+(0[xX])?([0-9a-fA-F]+)[ \t]+(?:\.(?:hidden|internal|protected)[ \t]+)?(\S+)[ \t]*$/);
    if (match) {
      const [, addressPrefix, addressValue, rawFlags, section, sizePrefix, sizeValue, name] = match;
      if (name.startsWith('.')) continue;
      const flags = rawFlags ? rawFlags.replace(/[ \t]+/g, ' ') : '';
      const address = `${addressPrefix || ''}${addressValue}`;
      const size = `${sizePrefix || ''}${sizeValue}`;
      symbols.set(name.toLowerCase(), { name, address, flags, section, size, symUri });
      continue;
    }
    // Fallback for GNU nm 3-column output: address, type, name.
    const nmMatch = line.match(/^(0[xX])?([0-9a-fA-F]+)[ \t]+([A-Za-z?])[ \t]+(\S+)[ \t]*$/);
    if (nmMatch) {
      const [, addressPrefix, addressValue, type, name] = nmMatch;
      if (name.startsWith('.')) continue;
      const address = `${addressPrefix || ''}${addressValue}`;
      symbols.set(name.toLowerCase(), { name, address, flags: type, section: '—', size: '0x0', symUri });
    }
  }
  return symbols;
}

/**
 * Creates a cached, file-watcher-backed provider for generated `amforth.sym`
 * symbol tables. Prefers the nearest ancestor `build/amforth.sym` (or
 * `amforth.sym`) within the workspace and falls back to workspace symbol files
 * (preferring the active architecture) for shared sources such as `core/words/`.
 */
function makeSymbolProvider(context) {
  const symGlob = '**/[aA][mM][fF][oO][rR][tT][hH].[sS][yY][mM]';
  const cachedSymbols = new Map();
  const loading = new Map();
  const nearestSymCache = new Map();
  let allSymFilesCache;
  let allSymFilesLoading;
  let symListVersion = 0;
  const invalidate = (uri, invalidateFileList = false) => {
    if (uri) {
      cachedSymbols.delete(uri.fsPath);
      loading.delete(uri.fsPath);
    }
    if (invalidateFileList) {
      allSymFilesCache = undefined;
      allSymFilesLoading = undefined;
      symListVersion += 1;
    }
    nearestSymCache.clear();
  };
  const watcher = vscode.workspace.createFileSystemWatcher(symGlob);
  watcher.onDidCreate(uri => invalidate(uri, true));
  watcher.onDidChange(uri => invalidate(uri, false));
  watcher.onDidDelete(uri => invalidate(uri, true));
  context.subscriptions.push(watcher);

  /** Loads, parses, and caches one `amforth.sym` file, sharing in-flight reads. */
  async function loadSymFile(uri) {
    const key = uri.fsPath;
    if (cachedSymbols.has(key)) return cachedSymbols.get(key);
    if (!loading.has(key)) {
      loading.set(key, vscode.workspace.fs.readFile(uri)
        .then(bytes => {
          const symbols = parseAmforthSymbols(Buffer.from(bytes).toString('utf8'), uri);
          cachedSymbols.set(key, symbols);
          return symbols;
        })
        .catch(() => new Map())
        .finally(() => loading.delete(key)));
    }
    return loading.get(key);
  }

  /** Returns all workspace `amforth.sym` URIs (sorted and cached). */
  async function getAllSymFiles() {
    if (allSymFilesCache) return allSymFilesCache;
    if (!allSymFilesLoading) {
      const loadVersion = symListVersion;
      allSymFilesLoading = vscode.workspace.findFiles(symGlob, '**/{.git,node_modules}/**')
        .then(found => {
          const sorted = found.sort((a, b) => a.fsPath.localeCompare(b.fsPath));
          if (symListVersion === loadVersion) allSymFilesCache = sorted;
          return sorted;
        })
        .catch(() => [])
        .finally(() => {
          if (symListVersion === loadVersion) allSymFilesLoading = undefined;
        });
    }
    return allSymFilesLoading;
  }

  /** Ranks `amforth.sym` URIs to prefer the document's architecture when falling back. */
  function orderSymFilesForDocument(files, document) {
    const lang = document?.languageId;
    const ownArch = lang === 'amforth-arm-asm' ? '/arm/' : lang === 'amforth-rv-asm' ? '/rv/' : '';
    if (!ownArch || files.length <= 1) return files;
    return [...files].sort((a, b) => {
      const aMatch = a.fsPath.replace(/\\/g, '/').toLowerCase().includes(ownArch) ? 0 : 1;
      const bMatch = b.fsPath.replace(/\\/g, '/').toLowerCase().includes(ownArch) ? 0 : 1;
      return aMatch - bMatch || a.fsPath.localeCompare(b.fsPath);
    });
  }

  /**
   * Walks upward from `document`'s directory (bounded by the workspace folder)
   * for `build/amforth.sym` or `amforth.sym`, falling back to workspace symbol
   * files for shared sources outside any build tree.
   */
  async function findNearestSymbolsFile(document) {
    if (!document?.uri || document.uri.scheme !== 'file') return undefined;
    const startDirectory = path.dirname(document.uri.fsPath);
    const cacheKey = `${startDirectory}\0${document.languageId || ''}`;
    if (nearestSymCache.has(cacheKey)) return nearestSymCache.get(cacheKey) || undefined;
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
    const boundary = workspaceFolder?.uri.fsPath;
    let directory = startDirectory;
    const visitedDirectories = [];
    while (true) {
      visitedDirectories.push(directory);
      for (const relativePath of ['build/amforth.sym', 'build/amforth.SYM', 'amforth.sym', 'amforth.SYM']) {
        const candidate = vscode.Uri.file(path.join(directory, relativePath));
        try {
          await vscode.workspace.fs.stat(candidate);
          for (const visited of visitedDirectories) {
            nearestSymCache.set(`${visited}\0${document.languageId || ''}`, candidate);
          }
          return candidate;
        } catch { /* Keep walking toward the workspace root. */ }
      }
      if (directory === boundary) break;
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
    const ordered = orderSymFilesForDocument(await getAllSymFiles(), document);
    const fallbackUri = ordered[0] || null;
    for (const visited of visitedDirectories) {
      nearestSymCache.set(`${visited}\0${document.languageId || ''}`, fallbackUri);
    }
    return fallbackUri || undefined;
  }

  /** Returns the parsed symbol Map for `document`'s nearest (or fallback) symbol file. */
  async function getSymbols(document) {
    const uri = await findNearestSymbolsFile(document);
    if (!uri) return new Map();
    return loadSymFile(uri);
  }

  /** Looks up one symbol in the nearest `amforth.sym`, falling back to other workspace symbol files on a miss. */
  async function findSymbolEntry(document, token) {
    const key = token.toLowerCase();
    const primaryUri = await findNearestSymbolsFile(document);
    if (primaryUri) {
      const primary = await loadSymFile(primaryUri);
      const hit = primary.get(key);
      if (hit) return hit;
    }
    const allFiles = orderSymFilesForDocument(await getAllSymFiles(), document);
    for (const uri of allFiles) {
      if (primaryUri && uri.fsPath === primaryUri.fsPath) continue;
      const hit = (await loadSymFile(uri)).get(key);
      if (hit) return hit;
    }
    return undefined;
  }

  return {
    async provideHover(document, position) {
      const range = document.getWordRangeAtPosition(position, /[A-Za-z_.$][\w.$]*/);
      if (!range) return;
      const entry = await findSymbolEntry(document, document.getText(range));
      if (!entry) return;
      const markdown = new vscode.MarkdownString();
      markdown.appendMarkdown(`**${entry.name}** · AmForth symbol`);
      const details = [
        `Address: ${entry.address.startsWith('0x') || entry.address.startsWith('0X') ? entry.address : `0x${entry.address}`}`,
        `Section: ${entry.section}`,
        `Size: ${entry.size.startsWith('0x') || entry.size.startsWith('0X') ? entry.size : `0x${entry.size}`}`
      ];
      if (entry.flags) details.push(`Flags: ${entry.flags}`);
      markdown.appendCodeblock(details.join('\n'), 'text');
      if (entry.symUri) {
        const rel = vscode.workspace.asRelativePath(entry.symUri, false);
        markdown.appendMarkdown(`\n\nSource: \`${rel}\``);
      }
      markdown.isTrusted = false;
      return new vscode.Hover(markdown, range);
    },
    getSymbols,
    findSymbolEntry
  };
}

/**
 * Creates a cached, file-watcher-backed provider powered by workspace
 * `amforth.toc` dictionary files. Supplies go-to-definition (F12), hover, and
 * completion for Forth words, generated assembly labels (`XT_*`, `VE_*`,
 * `PFA_*`), and transpiler `symbol <name>` references.
 */
function makeForthProvider(context, symbolProvider) {
  // Prefer the nearest generated TOC so board-specific files use their own
  // dictionary. If a shared source has no ancestor build directory, fall back
  // to one workspace TOC below; its shared-word locations are still useful.
  const tocGlob = '**/[aA][mM][fF][oO][rR][tT][hH].[tT][oO][cC]';
  // Cache layout:
  // - cachedWords: TOC fsPath -> parsed word Map, reused by hover/completion/F12.
  // - loading: TOC fsPath -> in-flight read/parse Promise, shared by concurrent requests.
  // - nearestTocCache: source directory -> nearest TOC URI; the workspace-root
  //   entry also stores the shared-source fallback URI (or its in-flight search).
  // - lookupCache: parsed word Map -> alias-name index used by hover and F12.
  const cachedWords = new Map();
  const loading = new Map();
  const nearestTocCache = new Map();
  const lookupCache = new WeakMap();
  let allTocFilesCache;
  let allTocFilesLoading;
  let tocListVersion = 0;
  const invalidate = (uri, invalidateFileList = false) => {
    if (uri) {
      // Drop both a completed parse and an in-flight parse for the changed TOC.
      cachedWords.delete(uri.fsPath);
      loading.delete(uri.fsPath);
    }
    if (invalidateFileList) {
      allTocFilesCache = undefined;
      allTocFilesLoading = undefined;
      tocListVersion += 1;
    }
    // A newly created/deleted TOC can change which file is nearest for many
    // directories, so invalidate path decisions and the shared fallback too.
    nearestTocCache.clear();
  };
  const watcher = vscode.workspace.createFileSystemWatcher(tocGlob);
  watcher.onDidCreate(uri => invalidate(uri, true));
  watcher.onDidChange(uri => invalidate(uri, false));
  watcher.onDidDelete(uri => invalidate(uri, true));
  context.subscriptions.push(watcher);

  /** Loads, parses, and caches one `amforth.toc` file, sharing in-flight reads. */
  async function loadTocFile(uri) {
    const key = uri.fsPath;
    if (cachedWords.has(key)) return cachedWords.get(key);
    if (!loading.has(key)) {
      loading.set(key, vscode.workspace.fs.readFile(uri)
        .then(bytes => {
          const words = parseForthToc(Buffer.from(bytes).toString('utf8'), uri);
          cachedWords.set(key, words);
          return words;
        })
        .catch(() => new Map())
        .finally(() => loading.delete(key)));
    }
    return loading.get(key);
  }

  /** Loads, parses, and caches the word Map for `document`'s nearest `amforth.toc`. */
  async function getWords(document) {
    const uri = await findNearestTocFile(document);
    if (!uri) return new Map();
    return loadTocFile(uri);
  }

  /** Returns parsed word Maps for all workspace `amforth.toc` files. */
  async function getAllTocs() {
    let files = allTocFilesCache;
    if (!files) {
      if (!allTocFilesLoading) {
        const loadVersion = tocListVersion;
        allTocFilesLoading = vscode.workspace.findFiles(tocGlob, '**/{.git,node_modules}/**')
          .then(found => {
            const sorted = found.sort((a, b) => a.fsPath.localeCompare(b.fsPath));
            if (tocListVersion === loadVersion) allTocFilesCache = sorted;
            return sorted;
          })
          .catch(() => [])
          .finally(() => {
            if (tocListVersion === loadVersion) allTocFilesLoading = undefined;
          });
      }
      files = await allTocFilesLoading;
    }
    return Promise.all(files.map(async uri => ({ uri, words: await loadTocFile(uri) })));
  }

  /**
   * Finds the most relevant `amforth.toc` for `document` by walking upward to
   * the workspace root for `build/amforth.toc` or `amforth.toc`, falling back
   * to a workspace-wide search for shared sources outside any build tree.
   */
  async function findNearestTocFile(document) {
    if (!document.uri || document.uri.scheme !== 'file') return undefined;
    const startDirectory = path.dirname(document.uri.fsPath);
    if (nearestTocCache.has(startDirectory)) return nearestTocCache.get(startDirectory) || undefined;
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
    // Do not walk above this workspace: an unrelated parent project may have
    // its own TOC and must not override the firmware tree being edited.
    const boundary = workspaceFolder?.uri.fsPath;
    let directory = startDirectory;
    const visitedDirectories = [];
    while (true) {
      visitedDirectories.push(directory);
      // In current builds the TOC sits in this directory's build/ folder.
      // Also accept a TOC directly beside the source tree for older layouts.
      for (const relativePath of ['build/amforth.toc', 'build/amforth.TOC', 'amforth.toc', 'amforth.TOC']) {
        const candidate = vscode.Uri.file(path.join(directory, relativePath));
        try {
          await vscode.workspace.fs.stat(candidate);
          // Every directory visited so far has this same nearest match. The
          // watcher clears these cached answers if a TOC later changes.
          for (const visited of visitedDirectories) nearestTocCache.set(visited, candidate);
          return candidate;
        } catch { /* Try the next supported TOC location. */ }
      }
      if (directory === boundary) break;
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
    // Shared sources have no ancestor build. Store the fallback search under
    // the workspace root in the same cache, then associate each visited source
    // directory with the selected TOC so later requests avoid another search.
    const fallbackKey = boundary || path.parse(startDirectory).root;
    let fallback = nearestTocCache.get(fallbackKey);
    if (!nearestTocCache.has(fallbackKey)) {
      fallback = vscode.workspace.findFiles(tocGlob, '**/{.git,node_modules}/**')
        .then(files => files.sort((a, b) => a.fsPath.localeCompare(b.fsPath))[0] || null)
        .catch(() => null);
      nearestTocCache.set(fallbackKey, fallback);
    }
    const fallbackUri = await fallback;
    // A TOC watcher may have cleared this in-flight result while findFiles ran.
    if (nearestTocCache.get(fallbackKey) === fallback) {
      nearestTocCache.set(fallbackKey, fallbackUri);
      for (const visited of visitedDirectories) nearestTocCache.set(visited, fallbackUri);
    }
    return fallbackUri || undefined;
  }

  /** Expands a TOC entry into its word, base symbol, and generated `XT_`/`VE_`/`PFA_`/`_` label aliases. */
  function namesForEntry(entry) {
    const names = [entry.word, entry.symbol].filter(Boolean);
    // TOCs record the base symbol (for example PLUS), while source files refer
    // to generated labels such as XT_PLUS. Treat all generated forms as aliases
    // for the same word so Forth and assembler navigation share one location.
    for (const name of [...names]) {
      const base = name.replace(/^(?:XT|VE|PFA)_|^_/i, '');
      if (base) names.push(`XT_${base}`, `VE_${base}`, `PFA_${base}`, `_${base}`);
    }
    return names;
  }

  /** Builds or retrieves a cached reverse index mapping words and generated labels to TOC entries. */
  function getLookupIndex(words) {
    let index = lookupCache.get(words);
    if (!index) {
      // Build a reverse index once per parsed TOC. Hover, F12, and workspace
      // search can then find either the word or any generated label directly.
      index = new Map();
      for (const entry of words.values()) {
        for (const name of namesForEntry(entry)) {
          if (!index.has(name.toLowerCase())) index.set(name.toLowerCase(), entry);
        }
      }
      lookupCache.set(words, index);
    }
    return index;
  }

  /**
   * Resolves a Forth word or generated assembler label against the document's
   * nearest `amforth.toc`, falling back across other cached workspace TOCs on
   * a miss so shared sources (e.g. `core/words/*.s`) resolve words built in
   * any target configuration.
   */
  async function findTocEntry(document, token) {
    const key = token.toLowerCase();
    const primaryWords = await getWords(document);
    if (primaryWords.size > 0) {
      const hit = primaryWords.get(key) || getLookupIndex(primaryWords).get(key);
      if (hit) return hit;
    }
    const allTocs = await getAllTocs();
    for (const toc of allTocs) {
      if (toc.words === primaryWords || toc.words.size === 0) continue;
      const hit = toc.words.get(key) || getLookupIndex(toc.words).get(key);
      if (hit) return hit;
    }
    return undefined;
  }

  /** Appends a workspace-relative `Source: path:line` footer to hover markdown when available. */
  function appendTocLocation(markdown, entry) {
    if (!entry?.location) return;
    const { uri, range } = entry.location;
    const workspaceFolder = entry.tocUri
      ? vscode.workspace.getWorkspaceFolder(entry.tocUri)
      : vscode.workspace.getWorkspaceFolder(uri);
    const basePath = workspaceFolder?.uri.fsPath || (entry.tocUri ? path.dirname(entry.tocUri.fsPath) : path.dirname(uri.fsPath));
    const relativePath = path.relative(basePath, uri.fsPath);
    markdown.appendMarkdown(`\n\nSource: \`${relativePath}:${range.start.line + 1}\``);
  }

  /**
   * Resolves a Forth token at `position` against live buffer definitions first
   * (when `document` is a Forth file) and then `amforth.toc` (preferring the
   * nearest TOC and falling back to other workspace TOCs on a miss). Uses
   * assembly identifier boundaries in `.s`/`.inc` files so comma-separated
   * `.word XT_A, XT_B` entries resolve cleanly.
   */
  async function resolveForthTokenAt(document, position) {
    const isForthDoc = document.languageId === 'amforth-forth';
    const localDefs = isForthDoc ? parseForthDocument(document).definitions : undefined;
    const lookup = async token => {
      if (localDefs) {
        const local = selectActiveLocalDef(localDefs.get(token.toLowerCase()), position);
        if (local) return local;
      }
      return findTocEntry(document, token);
    };

    const fullRange = document.getWordRangeAtPosition(position, isForthDoc ? /\S+/ : /[A-Za-z_.$][\w.$]*/);
    if (!fullRange) return undefined;
    let range = fullRange;
    let entry = await lookup(document.getText(fullRange));

    if (!entry && isForthDoc) {
      const innerRange = document.getWordRangeAtPosition(position, /[^\s()[\]{}"'`]+/);
      if (innerRange && !innerRange.isEqual(fullRange)) {
        const innerEntry = await lookup(document.getText(innerRange));
        if (innerEntry) {
          range = innerRange;
          entry = innerEntry;
        }
      }
    }

    return entry ? { range, entry } : undefined;
  }

  return {
    async provideDefinition(document, position) {
      const resolved = await resolveForthTokenAt(document, position);
      const location = resolved?.entry?.location || resolved?.entry?.tocLocation;
      if (!location) return undefined;
      return [{
        originSelectionRange: resolved.range,
        targetUri: location.uri,
        targetRange: location.range,
        targetSelectionRange: location.range
      }];
    },
    async provideHover(document, position) {
      // After Forth's `symbol` transpiler keyword, resolve the token against amforth.sym first.
      const symRange = document.getWordRangeAtPosition(position, /[^\s()[\]{}"'`]+/);
      if (symRange) {
        const beforeToken = document.lineAt(symRange.start.line).text.slice(0, symRange.start.character);
        if (/(?:^|\s)symbol\s+$/i.test(beforeToken)) {
          const entry = await symbolProvider.findSymbolEntry(document, document.getText(symRange));
          if (entry) {
            const markdown = new vscode.MarkdownString();
            markdown.appendMarkdown(`**${entry.name}** · AmForth assembler symbol`);
            const details = [
              `Address: ${entry.address.startsWith('0x') || entry.address.startsWith('0X') ? entry.address : `0x${entry.address}`}`,
              `Section: ${entry.section}`,
              `Size: ${entry.size.startsWith('0x') || entry.size.startsWith('0X') ? entry.size : `0x${entry.size}`}`
            ];
            if (entry.flags) details.push(`Flags: ${entry.flags}`);
            markdown.appendCodeblock(details.join('\n'), 'text');
            markdown.appendMarkdown('\n\nResolved for transpilation by `symbol`.');
            appendTocLocation(markdown, await findTocEntry(document, entry.name));
            markdown.isTrusted = false;
            return new vscode.Hover(markdown, symRange);
          }
        }
      }
      // Otherwise look up the token in live buffer definitions (for Forth files) or amforth.toc.
      const resolved = await resolveForthTokenAt(document, position);
      if (!resolved) return;
      const { range, entry } = resolved;
      const markdown = new vscode.MarkdownString();
      if (entry.isLocalBuffer) {
        markdown.appendMarkdown(`**${entry.word}** · \`${entry.definingWord}\` *(current file)*`);
      } else if (entry.isHeadless) {
        markdown.appendMarkdown(`**${entry.symbol}** · ${entry.type}`);
      } else {
        markdown.appendMarkdown(`**${entry.word}**`);
      }
      if (entry.signature) markdown.appendMarkdown(`  \n\`${entry.signature}\``);
      if (entry.description) markdown.appendMarkdown(`\n\n${entry.description}`);
      appendTocLocation(markdown, entry);
      markdown.isTrusted = false;
      return new vscode.Hover(markdown, range);
    },
    async provideCompletionItems(document, position) {
      const line = document.lineAt(position.line).text;
      const beforeCursor = line.slice(0, position.character);
      // Offer assembler symbols immediately after Forth's `symbol` transpiler directive.
      const symbolContext = beforeCursor.match(/(?:^|\s)symbol\s+([A-Za-z_.$][\w.$]*)?$/i);
      if (symbolContext) {
        const prefix = symbolContext[1] || '';
        const range = prefix
          ? new vscode.Range(position.line, position.character - prefix.length, position.line, position.character)
          : new vscode.Range(position, position);
        const lowerPrefix = prefix.toLowerCase();
        return [...(await symbolProvider.getSymbols(document)).values()]
          .filter(entry => {
            const name = entry.name.toLowerCase();
            return name.startsWith(lowerPrefix) || (name.startsWith('xt_') && name.slice(3).startsWith(lowerPrefix));
          })
          .sort((a, b) => a.name.localeCompare(b.name))
          .map(entry => {
            const item = new vscode.CompletionItem(entry.name, vscode.CompletionItemKind.Constant);
            item.filterText = `${entry.name} ${entry.name.replace(/^XT_/i, '')}`;
            item.range = range;
            item.detail = `${entry.section} · ${entry.address.startsWith('0x') ? entry.address : `0x${entry.address}`}`;
            item.documentation = 'AmForth assembler symbol used during transpilation.';
            return item;
          });
      }
      // Otherwise merge live definitions in the current Forth buffer with `amforth.toc`
      // words so newly-added definitions complete immediately before rebuilding the TOC.
      const range = document.getWordRangeAtPosition(position, /[^\s()[\]{}"'`]+/);
      const prefix = range
        ? document.getText(new vscode.Range(range.start, position)).toLowerCase()
        : '';
      const merged = new Map(await getWords(document));
      if (document.languageId === 'amforth-forth') {
        const { definitions } = parseForthDocument(document);
        for (const [key, list] of definitions.entries()) {
          if (list.length === 1 && list[0].location.range.contains(position)) continue;
          const local = selectActiveLocalDef(list, position);
          const existing = merged.get(key);
          merged.set(key, {
            ...local,
            signature: local.signature || existing?.signature || '',
            description: local.description || existing?.description || ''
          });
        }
      }
      const entries = [...merged.values()]
        .filter(entry => !entry.isHeadless && entry.word.toLowerCase().startsWith(prefix))
        .sort((a, b) => a.word.localeCompare(b.word));
      return entries.map(entry => {
        let kind = vscode.CompletionItemKind.Function;
        if (/^(?:ENV_|2)?CONSTANT$/.test(entry.type)) kind = vscode.CompletionItemKind.Constant;
        else if (/^(?:D|N|2)?VARIABLE$|^(?:D|2|P)?VALUE$|^USER$|^CREATE$|^BUFFER$|^FIELD$/.test(entry.type)) kind = vscode.CompletionItemKind.Variable;
        else if (/^(?:CODE|COLON)?ALIAS$/.test(entry.type)) kind = vscode.CompletionItemKind.Reference;
        const item = new vscode.CompletionItem(entry.word, kind);
        item.filterText = entry.word;
        item.range = range || new vscode.Range(position, position);
        if (entry.signature) item.detail = entry.signature;
        else if (entry.isLocalBuffer) item.detail = entry.definingWord;
        if (entry.description) item.documentation = entry.description;
        else if (entry.isLocalBuffer) item.documentation = `Defined on line ${entry.line + 1} of current file.`;
        return item;
      });
    },
    findTocEntry,
    getAllTocs,
    findNearestTocFile
  };
}

// =============================================================================
// Assembly Completion Provider
// =============================================================================

/**
 * Creates a context-aware CompletionItemProvider for ARM or RISC-V assembly.
 * Suggests instructions and directives at the mnemonic position, and switches
 * to local labels + symbols (for branch targets) or registers + symbols once
 * operands begin.
 */
function makeAssemblyCompletionProvider(archData, symbolProvider) {
  // The mnemonic position offers instructions/directives. Once operands begin,
  // offer registers or branch labels/symbols based on the mnemonic and commas.
  const { architecture, completionNames, registers, directives, conditions } = archData;
  const armBranchLabels = new Set(['b', 'bl', ...[...conditions.keys()].map(c => `b${c}`)]);
  const branchOps = architecture === 'ARM'
    ? new Set([...armBranchLabels, 'blx', 'cbz', 'cbnz'])
    : new Set(['j', 'jal', 'call', 'tail', 'beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu', 'beqz', 'bnez', 'blez', 'bgez', 'bltz', 'bgtz', 'ble', 'bgt', 'bleu', 'bgtu']);

  return {
    async provideCompletionItems(document, position) {
      // Analyze the current line prefix to skip comments and determine whether the
      // cursor is in the leading mnemonic position or inside the operand list.
      const line = document.lineAt(position.line).text;
      const beforeCursor = line.slice(0, position.character);
      if (/^\s*(?:#|\/\/|@|;)/.test(beforeCursor)) return [];
      const currentWord = beforeCursor.match(/[A-Za-z_.$][\w.$]*$/);
      const prefix = currentWord ? currentWord[0] : '';
      const replaceRange = currentWord
        ? new vscode.Range(position.line, position.character - prefix.length, position.line, position.character)
        : new vscode.Range(position, position);
      let trimmed = beforeCursor.trimStart();
      let labelPrefix;
      while ((labelPrefix = trimmed.match(/^(?:[A-Za-z_.$][\w.$]*|\d+):[ \t]*/))) {
        trimmed = trimmed.slice(labelPrefix[0].length);
      }
      const firstToken = trimmed.match(/^([A-Za-z_.][\w.]*)/);
      const mnemonic = firstToken ? firstToken[1].toLowerCase() : '';
      const hasOperandArea = !!firstToken && /^\s/.test(trimmed.slice(firstToken[0].length));

      const items = [];
      const add = (label, kind, detail, documentation, insertText) => {
        if (!label.toLowerCase().startsWith(prefix.toLowerCase())) return;
        const item = new vscode.CompletionItem(label, kind);
        item.filterText = label;
        item.range = replaceRange;
        if (insertText) item.insertText = insertText;
        if (detail) item.detail = detail;
        if (documentation) item.documentation = documentation;
        items.push(item);
      };
      const addSymbol = entry => {
        const name = entry.name.toLowerCase();
        const prefixLower = prefix.toLowerCase();
        if (!name.startsWith(prefixLower) && !(name.startsWith('xt_') && name.slice(3).startsWith(prefixLower))) return;
        const item = new vscode.CompletionItem(entry.name, vscode.CompletionItemKind.Constant);
        item.filterText = `${entry.name} ${entry.name.replace(/^XT_/i, '')}`;
        item.range = replaceRange;
        item.detail = `${entry.section} · ${entry.address.startsWith('0x') ? entry.address : `0x${entry.address}`}`;
        item.documentation = 'AmForth symbol';
        items.push(item);
      };

      // Operand position: determine whether this operand expects a branch label
      // (based on mnemonic and comma count) or a general register/symbol operand,
      // merging live local labels and `.equ`/`.set`/`=`/ARM `.req` definitions
      // before `amforth.sym` is rebuilt.
      if (hasOperandArea) {
        const commaCount = (trimmed.match(/,/g) || []).length;
        const isBranchTarget = branchOps.has(mnemonic) && (
          (architecture === 'ARM' && armBranchLabels.has(mnemonic) && commaCount === 0) ||
          (architecture === 'ARM' && ['cbz', 'cbnz'].includes(mnemonic) && commaCount >= 1) ||
          (architecture === 'RISC-V' && ['j', 'tail'].includes(mnemonic) && commaCount === 0) ||
          (architecture === 'RISC-V' && ['jal', 'call'].includes(mnemonic) && commaCount <= 1) ||
          (architecture === 'RISC-V' && ['beqz', 'bnez', 'blez', 'bgez', 'bltz', 'bgtz'].includes(mnemonic) && commaCount >= 1) ||
          (architecture === 'RISC-V' && ['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu', 'ble', 'bgt', 'bleu', 'bgtu'].includes(mnemonic) && commaCount >= 2)
        );
        const localDefs = parseAssemblyLocalDefinitions(document, architecture);
        const scopeId = localDefs.lineMacroScope[position.line] ?? -1;
        const seenLocal = new Set();

        const addLocalLabels = () => {
          for (const [labelName, defs] of localDefs.namedLabels.entries()) {
            const visible = filterScopedAssemblyDefs(defs, scopeId);
            if (visible.length === 0) continue;
            if (visible.length === 1 && visible[0].range.contains(position)) continue;
            seenLocal.add(labelName.toLowerCase());
            add(labelName, vscode.CompletionItemKind.Reference, 'Label', `Defined on line ${visible[0].line + 1} of current file.`);
          }
        };
        const addLocalConstants = includeReq => {
          for (const [constName, defs] of localDefs.constants.entries()) {
            const visible = filterScopedAssemblyDefs(defs, scopeId);
            if (visible.length === 0) continue;
            if (visible.length === 1 && visible[0].range.contains(position)) continue;
            const entry = selectActiveLocalDef(visible, position);
            if (!includeReq && entry.directive === '.req') continue;
            seenLocal.add(constName.toLowerCase());
            const kind = entry.directive === '.req'
              ? vscode.CompletionItemKind.Variable
              : vscode.CompletionItemKind.Constant;
            const detail = entry.directive === '.req'
              ? `.req ${entry.expr} (local)`
              : entry.expr ? `${entry.directive} = ${entry.expr} (local)` : `${entry.directive} (local)`;
            const doc = entry.description || `Defined on line ${entry.line + 1} of current file.`;
            add(constName, kind, detail, doc);
          }
        };

        if (isBranchTarget) {
          addLocalLabels();
          addLocalConstants(false);
          for (const entry of (await symbolProvider.getSymbols(document)).values()) {
            if (!seenLocal.has(entry.name.toLowerCase())) addSymbol(entry);
          }
        } else {
          for (const [name, description, native] of registers) {
            const registerText = architecture === 'RISC-V' && native ? native.split(' ')[0] : undefined;
            add(name, vscode.CompletionItemKind.Variable, native ? `AmForth register → ${native}` : 'Register', description, registerText);
          }
          addLocalConstants(true);
          addLocalLabels();
          for (const entry of (await symbolProvider.getSymbols(document)).values()) {
            if (!seenLocal.has(entry.name.toLowerCase())) addSymbol(entry);
          }
        }
        return items;
      }

      // Mnemonic position: suggest all expanded instructions and assembler directives.
      for (const name of completionNames) {
        const resolved = resolveInstruction(archData, name);
        const primary = resolved?.entry.forms[0];
        const detail = primary?.syntax || '';
        const docParts = [];
        if (primary?.desc) docParts.push(primary.desc);
        if (resolved?.condition) docParts.push(`Condition ${resolved.condition.code.toUpperCase()}: ${resolved.condition.meaning}`);
        if (primary?.notes) docParts.push(primary.notes);
        add(name, vscode.CompletionItemKind.Function, detail, docParts.join(' — ') || 'Assembly instruction.');
      }
      for (const [directive, [format, description]] of Object.entries(directives)) {
        add(directive, vscode.CompletionItemKind.Keyword, format, description);
      }
      return items;
    }
  };
}

// =============================================================================
// Workspace Assembler Macro Provider
// =============================================================================

/**
 * Parses `.macro` declarations from one `macros.inc` file, capturing each
 * macro's name, argument list, inline or preceding-line doc comment, and exact
 * `vscode.Location`.
 */
function parseMacrosFile(text, uri) {
  const entries = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^\s*\.macro\s+([A-Za-z_.$][\w.$]*)(.*)$/i);
    if (!match) continue;
    const name = match[1];
    const args = match[2].replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?:\/\/|#|@|;)\s*.*$/, '').trim();
    let description = lines[i].match(/(?:\/\/|#|@|;)\s*(.*)$/)?.[1]?.trim()
      || lines[i].match(/\/\*\s*(.*?)\s*\*\//)?.[1]?.trim()
      || '';
    if (!description) {
      for (let j = i - 1; j >= 0 && j >= i - 3; j -= 1) {
        const comment = lines[j].match(/^\s*(?:\/\/|#|@|;)\s*(.*)$/);
        if (comment && comment[1].trim()) { description = comment[1].trim(); break; }
        if (lines[j].trim()) break;
      }
    }
    const macroKeywordIdx = lines[i].search(/\.macro\b/i);
    const nameCol = lines[i].indexOf(name, macroKeywordIdx + 6);
    const location = new vscode.Location(
      uri,
      new vscode.Range(i, Math.max(0, nameCol), i, Math.max(0, nameCol) + name.length)
    );
    entries.push({ name, args, description, source: uri.fsPath, uri, line: i, location });
  }
  return entries;
}

/**
 * Watches workspace `macros.inc` files once and caches their parsed `.macro`
 * declarations for sharing across architecture-specific macro providers and
 * workspace symbol search.
 */
function makeMacroStore(context) {
  const glob = '**/macros.inc';
  let cache;
  let pending;
  let version = 0;
  const invalidate = () => {
    cache = undefined;
    pending = undefined;
    version += 1;
  };
  const watcher = vscode.workspace.createFileSystemWatcher(glob);
  watcher.onDidCreate(invalidate);
  watcher.onDidChange(invalidate);
  watcher.onDidDelete(invalidate);
  context.subscriptions.push(watcher);

  async function getAllMacroFiles() {
    if (cache) return cache;
    if (!pending) {
      const loadVersion = version;
      pending = (async () => {
        const files = await vscode.workspace.findFiles(glob, '**/{.git,node_modules}/**');
        const parsed = await Promise.all(
          files
            .sort((a, b) => a.fsPath.localeCompare(b.fsPath))
            .map(async uri => {
              try {
                const text = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
                return { uri, entries: parseMacrosFile(text, uri) };
              } catch {
                // A source file may disappear while the workspace is changing.
                return { uri, entries: [] };
              }
            })
        );
        if (version === loadVersion) cache = parsed;
        return parsed;
      })().finally(() => {
        if (version === loadVersion) pending = undefined;
      });
    }
    return pending;
  }

  return {
    getAllMacroFiles,
    getVersion: () => version
  };
}

/**
 * Filters cached workspace `macros.inc` declarations for `architecture` and
 * provides hover, completion, semantic token highlighting, and `getMacros()`
 * for signature help and document outline.
 */
function makeMacroProvider(macroStore, architecture) {
  // Workspace macros power completion, hover, signature help, and semantic
  // highlighting. Keep architecture-specific files out of the other
  // architecture's macro set.
  let cache;
  let cacheVersion = -1;

  /**
   * Builds the per-architecture macro Map from the shared `macroStore`,
   * preferring architecture-specific overrides over `core/macros.inc`.
   */
  async function getMacros() {
    const currentVersion = macroStore.getVersion();
    if (cache && cacheVersion === currentVersion) return cache;
    const files = await macroStore.getAllMacroFiles();
    const result = new Map();
    for (const { uri, entries } of files) {
      const filePath = uri.fsPath.replace(/\\/g, '/').toLowerCase();
      if ((filePath.includes('/arm/') && architecture !== 'ARM') || (filePath.includes('/rv/') && architecture !== 'RISC-V')) continue;
      for (const entry of entries) {
        const key = entry.name.toLowerCase();
        if (!result.has(key) || /\/core\/macros\.inc$/i.test(result.get(key).source)) result.set(key, entry);
      }
    }
    if (macroStore.getVersion() === currentVersion) {
      cache = result;
      cacheVersion = currentVersion;
    }
    return result;
  }

  /**
   * Returns the effective macro Map for `document`, overlaying any `.macro`
   * definitions parsed from the live assembly buffer on top of workspace
   * `macros.inc` entries.
   */
  async function getMacrosForDocument(document) {
    const workspaceMacros = await getMacros();
    if (!document) return workspaceMacros;
    const { localMacros } = parseAssemblyLocalDefinitions(document, architecture);
    if (localMacros.size === 0) return workspaceMacros;
    const merged = new Map(workspaceMacros);
    for (const [key, list] of localMacros.entries()) {
      if (list.length > 0) merged.set(key, list[list.length - 1]);
    }
    return merged;
  }

  const legend = new vscode.SemanticTokensLegend(['function']);
  /** Masks comments and literals in `range`, then emits `function` semantic tokens for known macro names. */
  function tokens(document, range) {
    return getMacrosForDocument(document).then(macros => {
      const builder = new vscode.SemanticTokensBuilder(legend);
      const source = document.getText(range);
      const masked = source.replace(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:#|\/\/|;|@)[^\r\n]*/g, match => match.replace(/[^\r\n]/g, ' '));
      const names = [...macros.keys()].map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
      if (!names) return builder.build();
      const pattern = new RegExp(`\\b(?:${names})\\b`, 'gi');
      for (const match of masked.matchAll(pattern)) {
        const start = document.positionAt(document.offsetAt(range.start) + match.index);
        const end = document.positionAt(document.offsetAt(start) + match[0].length);
        builder.push(new vscode.Range(start, end), 'function');
      }
      return builder.build();
    });
  }

  return {
    provideHover: async (document, position) => {
      const range = document.getWordRangeAtPosition(position, /[A-Za-z_.$][\w.$]*/);
      if (!range) return;
      const entry = (await getMacrosForDocument(document)).get(document.getText(range).toLowerCase());
      if (!entry) return;
      const md = new vscode.MarkdownString(entry.isLocalBuffer ? `**${entry.name}** · Local assembly macro` : `**${entry.name}** · AmForth macro`);
      md.appendCodeblock(`.macro ${entry.name}${entry.args ? ` ${entry.args}` : ''}`, architecture === 'ARM' ? 'arm' : 'riscv');
      if (entry.description) md.appendMarkdown(entry.description);
      if (entry.isLocalBuffer) md.appendMarkdown(`${entry.description ? '\n\n' : ''}Defined on line ${entry.line + 1}.`);
      md.isTrusted = false;
      return new vscode.Hover(md, range);
    },
    provideCompletionItems: async (document, position) => {
      const line = document.lineAt(position.line).text.slice(0, position.character);
      if (/^\s*(?:#|\/\/|@|;)/.test(line)) return [];
      const match = line.match(/[A-Za-z_.$][\w.$]*$/);
      const prefix = match ? match[0] : '';
      const range = match ? new vscode.Range(position.line, position.character - prefix.length, position.line, position.character) : new vscode.Range(position, position);
      const macros = await getMacrosForDocument(document);
      return [...macros.values()]
        .filter(entry => {
          if (entry.isLocalBuffer && entry.range?.contains(position)) return false;
          return entry.name.toLowerCase().startsWith(prefix.toLowerCase());
        })
        .map(entry => {
          const item = new vscode.CompletionItem(entry.name, vscode.CompletionItemKind.Function);
          item.range = range;
          item.filterText = entry.name;
          item.detail = `.macro ${entry.name}${entry.args ? ` ${entry.args}` : ''}`;
          if (entry.description) item.documentation = entry.description;
          else if (entry.isLocalBuffer) item.documentation = `Local macro (line ${entry.line + 1}).`;
          return item;
        });
    },
    provideDocumentSemanticTokens: document => tokens(document, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length))),
    provideDocumentRangeSemanticTokens: (document, range) => tokens(document, range),
    getMacros,
    getMacrosForDocument
  };
}

// =============================================================================
// Assembly Signature Help
// =============================================================================

/**
 * Converts an assembler directive's format string (e.g. `.section name, flags`)
 * into a `SignatureInformation` with parameter highlight ranges and a `variadic`
 * flag for `...` parameters, handling comma-separated lists, `.macro`, and
 * single-argument directives.
 */
function buildDirectiveSignature(format, description) {
  const headMatch = format.match(/^(\S+)(\s+)([\s\S]+)$/);
  if (!headMatch) {
    return { signature: new vscode.SignatureInformation(format, description), variadic: false };
  }
  const bodyOffset = headMatch[1].length + headMatch[2].length;
  const body = headMatch[3];
  const parameters = [];
  let variadic = false;

  // Split parameter highlights on commas when present; otherwise special-case `.macro`
  // (name followed by args) or treat the entire operand body as one parameter.
  if (body.includes(',')) {
    let partStart = 0;
    for (let i = 0; i <= body.length; i += 1) {
      if (i === body.length || body[i] === ',') {
        let start = partStart;
        let end = i;
        while (start < end && /[\s[\]]/.test(body[start])) start += 1;
        while (end > start && /[\s[\]]/.test(body[end - 1])) end -= 1;
        if (end > start) {
          const text = body.slice(start, end);
          if (text.endsWith('...')) variadic = true;
          parameters.push(new vscode.ParameterInformation([bodyOffset + start, bodyOffset + end]));
        }
        partStart = i + 1;
      }
    }
  } else if (headMatch[1].toLowerCase() === '.macro') {
    const firstSpace = body.search(/\s/);
    if (firstSpace > 0) {
      const restStart = body.slice(firstSpace).search(/\S/);
      parameters.push(new vscode.ParameterInformation([bodyOffset, bodyOffset + firstSpace]));
      if (restStart >= 0) {
        const start = firstSpace + restStart;
        parameters.push(new vscode.ParameterInformation([bodyOffset + start, bodyOffset + body.length]));
        if (body.slice(start).includes('...')) variadic = true;
      }
    } else {
      parameters.push(new vscode.ParameterInformation([bodyOffset, bodyOffset + body.length]));
    }
  } else {
    parameters.push(new vscode.ParameterInformation([bodyOffset, bodyOffset + body.length]));
  }

  const signature = new vscode.SignatureInformation(format, description);
  signature.parameters = parameters;
  return { signature, variadic };
}

/**
 * Splits a GNU Assembler `.macro` parameter list into `[start, end]` character
 * ranges while respecting quoted strings and nested `()`, `[]`, and `{}`.
 * Supports both comma-separated lists and GAS whitespace-separated parameters
 * (merging `=` default values with their parameter name).
 */
function parseMacroParameterRanges(rawArgs) {
  const ranges = [];
  let inDoubleQuote = false;
  let inSingleQuote = false;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  const topLevelCommas = [];

  // First pass: locate commas outside quotes and nested delimiters.
  for (let i = 0; i < rawArgs.length; i += 1) {
    const ch = rawArgs[i];
    if (inDoubleQuote) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === '"') inDoubleQuote = false;
      continue;
    }
    if (inSingleQuote) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === '\'') inSingleQuote = false;
      continue;
    }
    if (ch === '"') { inDoubleQuote = true; continue; }
    if (ch === '\'') { inSingleQuote = true; continue; }
    if (ch === '(') { parenDepth += 1; continue; }
    if (ch === ')' && parenDepth > 0) { parenDepth -= 1; continue; }
    if (ch === '[') { bracketDepth += 1; continue; }
    if (ch === ']' && bracketDepth > 0) { bracketDepth -= 1; continue; }
    if (ch === '{') { braceDepth += 1; continue; }
    if (ch === '}' && braceDepth > 0) { braceDepth -= 1; continue; }
    if (ch === ',' && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      topLevelCommas.push(i);
    }
  }

  if (topLevelCommas.length > 0) {
    // Trim each comma-delimited parameter slice into a [start, end] range.
    let start = 0;
    for (const commaIndex of [...topLevelCommas, rawArgs.length]) {
      let s = start;
      let e = commaIndex;
      while (s < e && /\s/.test(rawArgs[s])) s += 1;
      while (e > s && /\s/.test(rawArgs[e - 1])) e -= 1;
      if (e > s) ranges.push([s, e]);
      start = commaIndex + 1;
    }
  } else {
    // GAS also allows whitespace-separated macro parameters (for example `a b = 0`).
    // Tokenize on top-level whitespace, then merge `=` default-value tokens with the prior parameter.
    const tokens = [];
    inDoubleQuote = false;
    inSingleQuote = false;
    parenDepth = 0;
    bracketDepth = 0;
    braceDepth = 0;
    let tokenStart = -1;
    for (let i = 0; i <= rawArgs.length; i += 1) {
      const ch = i < rawArgs.length ? rawArgs[i] : ' ';
      if (inDoubleQuote) {
        if (ch === '\\') { i += 1; continue; }
        if (ch === '"') inDoubleQuote = false;
        continue;
      }
      if (inSingleQuote) {
        if (ch === '\\') { i += 1; continue; }
        if (ch === '\'') inSingleQuote = false;
        continue;
      }
      if (ch === '"') { if (tokenStart < 0) tokenStart = i; inDoubleQuote = true; continue; }
      if (ch === '\'') { if (tokenStart < 0) tokenStart = i; inSingleQuote = true; continue; }
      if (ch === '(') { if (tokenStart < 0) tokenStart = i; parenDepth += 1; continue; }
      if (ch === ')' && parenDepth > 0) { parenDepth -= 1; continue; }
      if (ch === '[') { if (tokenStart < 0) tokenStart = i; bracketDepth += 1; continue; }
      if (ch === ']' && bracketDepth > 0) { bracketDepth -= 1; continue; }
      if (ch === '{') { if (tokenStart < 0) tokenStart = i; braceDepth += 1; continue; }
      if (ch === '}' && braceDepth > 0) { braceDepth -= 1; continue; }
      if (/\s/.test(ch) && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
        if (tokenStart >= 0) {
          tokens.push([tokenStart, i]);
          tokenStart = -1;
        }
      } else if (tokenStart < 0) {
        tokenStart = i;
      }
    }
    for (const [s, e] of tokens) {
      const text = rawArgs.slice(s, e);
      const prev = ranges[ranges.length - 1];
      if (prev && (text.startsWith('=') || rawArgs.slice(prev[0], prev[1]).endsWith('='))) {
        prev[1] = e;
      } else {
        ranges.push([s, e]);
      }
    }
  }
  return ranges;
}

/**
 * Builds a VS Code `SignatureInformation` and `variadic` flag (true when the
 * final parameter uses GAS `:vararg`) for a workspace `.macro` entry.
 */
function buildMacroSignature(entry) {
  const rawArgs = (entry.args || '').replace(/^\s*,\s*/, '').trim();
  const label = rawArgs ? `${entry.name} ${rawArgs}` : entry.name;
  const doc = new vscode.MarkdownString();
  if (entry.description) doc.appendMarkdown(`${entry.description}\n\n`);
  const sourceLabel = entry.source
    ? vscode.workspace.asRelativePath(entry.source, false)
    : (entry.isLocalBuffer ? 'current buffer' : 'macros.inc');
  doc.appendMarkdown(`*AmForth macro from* \`${sourceLabel}\``);
  doc.isTrusted = false;

  const signature = new vscode.SignatureInformation(label, doc);
  const parameters = [];
  let variadic = false;
  if (rawArgs) {
    const argsOffset = entry.name.length + 1;
    const ranges = parseMacroParameterRanges(rawArgs);
    for (const [s, e] of ranges) {
      parameters.push(new vscode.ParameterInformation([argsOffset + s, argsOffset + e]));
    }
    if (ranges.length > 0) {
      const last = ranges[ranges.length - 1];
      if (/:vararg\b/i.test(rawArgs.slice(last[0], last[1]))) variadic = true;
    }
  }
  signature.parameters = parameters;
  return { signature, variadic };
}

/**
 * Splits an instruction's operand syntax template on top-level commas (outside
 * `[...]` and `(...)`) and strips unmatched optional-syntax braces (`{Rd,}`)
 * while keeping matched braces (`Rn{!}`), returning `[start, end]` offsets
 * shifted by `baseOffset` into the full signature label.
 */
function parseSyntaxParameterRanges(operandsStr, baseOffset) {
  if (!operandsStr) return [];
  const ranges = [];
  let bracketDepth = 0;
  let parenDepth = 0;
  let partStart = 0;

  for (let i = 0; i <= operandsStr.length; i += 1) {
    const ch = operandsStr[i];
    if (i < operandsStr.length) {
      if (ch === '[') { bracketDepth += 1; continue; }
      if (ch === ']' && bracketDepth > 0) { bracketDepth -= 1; continue; }
      if (ch === '(') { parenDepth += 1; continue; }
      if (ch === ')' && parenDepth > 0) { parenDepth -= 1; continue; }
    }
    if (i === operandsStr.length || (ch === ',' && bracketDepth === 0 && parenDepth === 0)) {
      let s = partStart;
      let e = i;
      // Strip whitespace and unmatched optional-syntax braces (`{Rd,}`, `{, <shift>}`)
      // while preserving matched braces like `Rn{!}`.
      let changed = true;
      while (changed && s < e) {
        changed = false;
        while (s < e && /\s/.test(operandsStr[s])) { s += 1; changed = true; }
        while (e > s && /\s/.test(operandsStr[e - 1])) { e -= 1; changed = true; }
        const slice = operandsStr.slice(s, e);
        const opens = (slice.match(/\{/g) || []).length;
        const closes = (slice.match(/\}/g) || []).length;
        if (operandsStr[s] === '}' || (operandsStr[s] === '{' && opens > closes)) {
          s += 1;
          changed = true;
        }
        if (s < e && (operandsStr[e - 1] === '{' || (operandsStr[e - 1] === '}' && closes > opens))) {
          e -= 1;
          changed = true;
        }
      }
      if (e > s) ranges.push([baseOffset + s, baseOffset + e]);
      partStart = i + 1;
    }
  }
  return ranges;
}

/**
 * Looks up documentation for an operand placeholder from the architecture's
 * `[operands]` map, with heuristic fallbacks for ARM bracketed addressing
 * expressions and `#0.0`.
 */
function lookupOperandDoc(operandsMap, paramText) {
  const direct = operandsMap.get(paramText);
  if (direct) return direct;
  if (paramText.startsWith('[')) {
    if (paramText.endsWith('!')) return 'Pre-indexed memory address with write-back (!).';
    if (/^\[Rn\]$/i.test(paramText)) return 'Base register memory address (updated after transfer for post-indexed forms).';
    if (/Rm/i.test(paramText)) return 'Memory address: base register Rn plus index register Rm (with optional shift).';
    if (/^\[SP/i.test(paramText)) return 'SP-relative memory address.';
    return 'Memory address: base register Rn with optional offset.';
  }
  if (paramText === '#0.0') return 'Floating-point zero (+0.0) comparison operand.';
  return undefined;
}

/**
 * Builds one `SignatureInformation` per syntax form of a resolved instruction,
 * attaching operation descriptions, ARM condition notes, and per-parameter
 * operand documentation.
 */
function buildInstructionSignatures(entry, rawToken, archData, condition) {
  const typedUpper = rawToken.toUpperCase();
  const hasDot = rawToken.includes('.');
  return entry.forms.map(form => {
    const displayHead = form.head.includes('.') && !hasDot ? form.head : typedUpper;
    const label = form.operands ? `${displayHead} ${form.operands}` : displayHead;
    const docParts = [form.desc];
    if (form.expr && form.expr !== '—') docParts[0] += ` (\`${form.expr}\`)`;
    if (form.notes) docParts.push(form.notes);
    const md = new vscode.MarkdownString(docParts.join(' — '));
    if (condition) md.appendMarkdown(`\n\nCondition \`${condition.code.toUpperCase()}\`: ${condition.meaning}`);
    md.isTrusted = false;

    const signature = new vscode.SignatureInformation(label, md);
    if (form.operands) {
      const ranges = parseSyntaxParameterRanges(form.operands, displayHead.length + 1);
      signature.parameters = ranges.map(([s, e]) => {
        const paramText = label.slice(s, e);
        return new vscode.ParameterInformation([s, e], lookupOperandDoc(archData.operands, paramText));
      });
    }
    return signature;
  });
}

/**
 * Scans document text preceding `lineNumber` while tracking string literals
 * and architecture-specific line comments to determine whether `lineNumber`
 * begins inside an unclosed C-style block comment.
 */
function isInsidePrecedingBlockComment(document, lineNumber, architecture) {
  if (lineNumber <= 0) return false;
  const textBefore = document.getText(new vscode.Range(new vscode.Position(0, 0), new vscode.Position(lineNumber, 0)));
  if (!textBefore.includes('/*')) return false;
  let inBlock = false;
  let inDoubleQuote = false;
  let inSingleQuote = false;
  let atLineStart = true;

  for (let i = 0; i < textBefore.length; i += 1) {
    const ch = textBefore[i];
    const next = textBefore[i + 1];
    if (ch === '\n' || ch === '\r') {
      inDoubleQuote = false;
      inSingleQuote = false;
      atLineStart = true;
      continue;
    }
    if (inBlock) {
      if (ch === '*' && next === '/') { inBlock = false; i += 1; }
      continue;
    }
    if (inDoubleQuote) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === '"') inDoubleQuote = false;
      continue;
    }
    if (inSingleQuote) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === '\'') inSingleQuote = false;
      continue;
    }
    if (ch === '/' && next === '*') { inBlock = true; i += 1; atLineStart = false; continue; }
    if ((ch === '/' && next === '/') || ch === ';' || ch === '@' || (ch === '#' && (architecture === 'RISC-V' || atLineStart))) {
      while (i + 1 < textBefore.length && textBefore[i + 1] !== '\n' && textBefore[i + 1] !== '\r') i += 1;
      continue;
    }
    if (ch === '"') { inDoubleQuote = true; atLineStart = false; continue; }
    if (ch === '\'') { inSingleQuote = true; atLineStart = false; continue; }
    if (ch !== ' ' && ch !== '\t') atLineStart = false;
  }
  return inBlock;
}

/**
 * Extracts the active assembly call context at `position` for signature help.
 * Returns `undefined` when inside a comment or before operands start; otherwise
 * strips leading labels and returns the head token, operand prefix, top-level
 * comma count (active parameter index), and text of the current operand.
 */
function parseAssemblyCallContext(document, position, architecture) {
  let inBlock = isInsidePrecedingBlockComment(document, position.line, architecture);
  const rawPrefix = document.lineAt(position.line).text.slice(0, position.character);

  // Blank out closed block comments on the current line; bail if cursor is inside one.
  let cleaned = '';
  let inDoubleQuote = false;
  let inSingleQuote = false;
  for (let i = 0; i < rawPrefix.length; i += 1) {
    const ch = rawPrefix[i];
    const next = rawPrefix[i + 1];
    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false;
        cleaned += '  ';
        i += 1;
      } else {
        cleaned += ' ';
      }
      continue;
    }
    if (inDoubleQuote) {
      cleaned += ch;
      if (ch === '\\' && i + 1 < rawPrefix.length) { cleaned += next; i += 1; continue; }
      if (ch === '"') inDoubleQuote = false;
      continue;
    }
    if (inSingleQuote) {
      cleaned += ch;
      if (ch === '\\' && i + 1 < rawPrefix.length) { cleaned += next; i += 1; continue; }
      if (ch === '\'') inSingleQuote = false;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlock = true;
      cleaned += '  ';
      i += 1;
      continue;
    }
    if (ch === '"') inDoubleQuote = true;
    else if (ch === '\'') inSingleQuote = true;
    cleaned += ch;
  }
  if (inBlock) return undefined;

  let rest = cleaned.trimStart();
  if (!rest || /^(?:#|\/\/|@|;)/.test(rest)) return undefined;

  // Strip any leading labels on the same line (e.g., `loop: add r0, r1` or `1: lw s3, 0(s4)`).
  let labelMatch;
  while ((labelMatch = rest.match(/^(?:[A-Za-z_.$][\w.$]*|\d+):[ \t]*/))) {
    rest = rest.slice(labelMatch[0].length);
  }
  if (!rest || /^(?:#|\/\/|@|;)/.test(rest)) return undefined;

  const headMatch = rest.match(/^(\.?[A-Za-z_.$][\w.$]*)([ \t]+)([\s\S]*)$/);
  if (!headMatch) return undefined;

  const token = headMatch[1];
  const tokenLower = token.toLowerCase();
  const operandsPrefix = headMatch[3];
  const allowAtInOperands = tokenLower === '.type' || tokenLower === '.section';

  // Walk the operand text before the cursor to abort on line comments and count
  // top-level commas outside quotes and nested `()`, `[]`, and `{}`.
  let commaCount = 0;
  let lastCommaIndex = -1;
  inDoubleQuote = false;
  inSingleQuote = false;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;

  for (let i = 0; i < operandsPrefix.length; i += 1) {
    const ch = operandsPrefix[i];
    const next = operandsPrefix[i + 1];
    if (inDoubleQuote) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === '"') inDoubleQuote = false;
      continue;
    }
    if (inSingleQuote) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === '\'') inSingleQuote = false;
      continue;
    }
    if ((ch === '/' && next === '/') || ch === ';' || (ch === '#' && architecture === 'RISC-V') || (ch === '@' && !allowAtInOperands)) {
      return undefined;
    }
    if (ch === '"') { inDoubleQuote = true; continue; }
    if (ch === '\'') { inSingleQuote = true; continue; }
    if (ch === '(') { parenDepth += 1; continue; }
    if (ch === ')' && parenDepth > 0) { parenDepth -= 1; continue; }
    if (ch === '[') { bracketDepth += 1; continue; }
    if (ch === ']' && bracketDepth > 0) { bracketDepth -= 1; continue; }
    if (ch === '{') { braceDepth += 1; continue; }
    if (ch === '}' && braceDepth > 0) { braceDepth -= 1; continue; }
    if (ch === ',' && parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      commaCount += 1;
      lastCommaIndex = i;
    }
  }

  const currentOperand = operandsPrefix.slice(lastCommaIndex + 1).trimStart();
  return { token, tokenLower, operandsPrefix, commaCount, currentOperand };
}

/**
 * Selects the best matching signature index for multi-form instructions by
 * matching operand syntax cues (`=`, `#`, `[`), preserving the user's previous
 * selection on retriggers when still valid, or picking the first overload with
 * enough parameters.
 */
function selectActiveSignature(signatures, activeParameter, currentOperand, context) {
  const paramStartsWith = (sig, prefix) => {
    const param = sig.parameters[activeParameter];
    if (!param) return false;
    const text = Array.isArray(param.label) ? sig.label.slice(param.label[0], param.label[1]) : param.label;
    return text.startsWith(prefix);
  };

  for (const cue of ['=', '#', '[']) {
    if (currentOperand.startsWith(cue)) {
      const idx = signatures.findIndex(sig => paramStartsWith(sig, cue));
      if (idx >= 0) return idx;
    }
  }

  if (context?.isRetrigger && context.activeSignatureHelp) {
    const prevIdx = context.activeSignatureHelp.activeSignature;
    const prevSig = context.activeSignatureHelp.signatures?.[prevIdx];
    const matchIdx = prevSig ? signatures.findIndex(sig => sig.label === prevSig.label) : -1;
    if (matchIdx >= 0 && (activeParameter < signatures[matchIdx].parameters.length || signatures[matchIdx].parameters.length === 0)) {
      return matchIdx;
    }
  }

  const fitting = signatures.findIndex(sig => activeParameter < sig.parameters.length);
  return fitting >= 0 ? fitting : 0;
}

/**
 * Creates a VS Code SignatureHelpProvider for ARM or RISC-V assembly.
 * Precomputes directive signatures and resolves directives, workspace macros,
 * and instructions in priority order, clamping the active parameter for
 * variadic signatures.
 */
function makeAssemblySignatureHelpProvider(archData, macroProvider) {
  const { architecture, directives } = archData;
  const directiveSignatures = new Map();
  for (const [name, [format, description]] of Object.entries(directives)) {
    directiveSignatures.set(name, buildDirectiveSignature(format, description));
  }

  return {
    async provideSignatureHelp(document, position, _token, context) {
      const callCtx = parseAssemblyCallContext(document, position, architecture);
      if (!callCtx) return undefined;

      let signatures;
      let variadic = false;
      let activeParameter = callCtx.commaCount;

      // Resolve in order: assembler directives, workspace macros, then CPU instructions.
      const directiveEntry = directiveSignatures.get(callCtx.tokenLower);
      if (directiveEntry) {
        signatures = [directiveEntry.signature];
        variadic = directiveEntry.variadic;
        if (callCtx.tokenLower === '.macro') {
          activeParameter = callCtx.commaCount > 0 || /^\S+\s/.test(callCtx.operandsPrefix.trimStart()) ? 1 : 0;
        }
      } else {
        const macroEntry = (await macroProvider.getMacrosForDocument(document)).get(callCtx.tokenLower);
        if (macroEntry) {
          const built = buildMacroSignature(macroEntry);
          signatures = [built.signature];
          variadic = built.variadic;
        } else {
          const resolved = resolveInstruction(archData, callCtx.token);
          if (!resolved) return undefined;
          signatures = buildInstructionSignatures(resolved.entry, callCtx.token, archData, resolved.condition);
        }
      }

      if (!signatures || signatures.length === 0) return undefined;

      const activeSignature = selectActiveSignature(signatures, activeParameter, callCtx.currentOperand, context);
      const chosen = signatures[activeSignature];
      if (variadic && chosen.parameters.length > 0 && activeParameter >= chosen.parameters.length) {
        activeParameter = chosen.parameters.length - 1;
      }

      const help = new vscode.SignatureHelp();
      help.signatures = signatures;
      help.activeSignature = activeSignature;
      help.activeParameter = activeParameter;
      return help;
    }
  };
}

// =============================================================================
// Document Outline & Breadcrumbs (DocumentSymbolProvider)
// =============================================================================

const FORTH_TOKEN_CONSUMERS = new Set([
  'char', '[char]', "'", "[']", 'postpone', '[compile]', 'to', 'is', 'pp',
  'symbol', 'vaddr', 'see', 'forget', 'show', '[defined]', '[undefined]'
]);
const FORTH_STRING_WORDS = new Set(['s"', 'c"', '."', 'abort"']);
const FORTH_COLON_STARTERS = new Set([':', ':~', ':immed', ':noname']);
const FORTH_COLON_ENDERS = new Set([';', ';i', ';d']);
const FORTH_POST_COLON_MODIFIERS = new Set(['immediate', 'compile-only', 'inline']);

/**
 * Maps top-level AmForth32 Forth defining words (other than `:`, `:~`,
 * `:immed`, and `:noname`) to their VS Code `SymbolKind`, normalized TOC type,
 * and whether they consume a second target word (such as `synonym <new> <old>`
 * and `alias <new> <old>`).
 */
function getForthDefiningWordInfo(wordLower) {
  switch (wordLower) {
    case 'constant':
    case '2constant':
      return { kind: vscode.SymbolKind.Constant, tocType: 'CONSTANT' };
    case 'variable':
    case 'nvariable':
    case '2variable':
    case 'dvariable':
      return { kind: vscode.SymbolKind.Variable, tocType: 'VARIABLE' };
    case 'value':
    case '2value':
    case 'dvalue':
    case 'pvalue':
      return { kind: vscode.SymbolKind.Variable, tocType: 'VALUE' };
    case 'user':
      return { kind: vscode.SymbolKind.Variable, tocType: 'USER' };
    case 'create':
    case '<builds':
      return { kind: vscode.SymbolKind.Variable, tocType: 'CREATE' };
    case 'buffer:':
      return { kind: vscode.SymbolKind.Variable, tocType: 'BUFFER' };
    case 'field:':
      return { kind: vscode.SymbolKind.Variable, tocType: 'FIELD' };
    case 'defer':
      return { kind: vscode.SymbolKind.Function, tocType: 'DEFER' };
    case 'marker':
      return { kind: vscode.SymbolKind.Function, tocType: 'COLON' };
    case 'synonym':
    case 'alias':
      return { kind: vscode.SymbolKind.Function, tocType: 'ALIAS', skipExtraToken: true };
    default:
      return undefined;
  }
}

const forthDocumentCache = new WeakMap();

/**
 * If `text` at `pos` begins a whitespace-separated Forth line comment (`\` or
 * `\#`), returns the offset where the comment body begins; otherwise returns
 * `-1`.
 */
function matchForthLineCommentStart(text, pos) {
  const len = text.length;
  if (pos >= len || text[pos] !== '\\') return -1;
  if (pos > 0 && !/[ \t\r\n]/.test(text[pos - 1])) return -1;
  let end = pos + 1;
  if (end < len && text[end] === '#') end += 1;
  if (end < len && !/[ \t\r\n]/.test(text[end])) return -1;
  return end;
}

/**
 * Splits a Forth line-comment body into an optional leading `( ... -- ... )`
 * stack-effect signature and trailing prose description, ignoring decorative
 * separator lines such as `----` or `====`.
 */
function parseForthCommentText(rawText) {
  const trimmed = rawText.trim();
  if (!trimmed || /^[-=*#~_]+$/.test(trimmed)) return { signature: '', description: '' };
  const sigMatch = trimmed.match(/^((?:\([^)]*--[^)]*\)\s*)+)(.*)$/);
  if (sigMatch) {
    const signature = sigMatch[1].replace(/\s+/g, ' ').trim();
    const rest = sigMatch[2].trim();
    const description = rest && !/^[-=*#~_]+$/.test(rest) ? rest : '';
    return { signature, description };
  }
  return { signature: '', description: trimmed };
}

/**
 * Extracts immediately preceding `\` or `\#` comment lines (up to 6)
 * above `defOffset` in a Forth buffer, stopping at blank lines, non-comments,
 * or horizontal separator bars.
 */
function extractForthPrecedingComment(document, defOffset) {
  const defLine = document.positionAt(defOffset).line;
  const collected = [];
  for (let line = defLine - 1; line >= 0 && line >= defLine - 6; line -= 1) {
    const raw = document.lineAt(line).text.trim();
    if (!raw) break;
    const match = raw.match(/^\\#?(?=\s|$)\s*(.*)$/);
    if (!match) break;
    const content = match[1].trim();
    if (!content || /^[-=*#~_]+$/.test(content)) break;
    collected.unshift(content);
  }
  return collected.join(' ');
}

/**
 * Parses a live `amforth-forth` buffer (cached per `document.version`),
 * returning both `DocumentSymbol[]` for Outline/Breadcrumbs and a `Map` of
 * lowercased word names to live definition entries for completion, hover, and
 * Go to Definition before `amforth.toc` is rebuilt.
 */
function parseForthDocument(document) {
  const cached = forthDocumentCache.get(document);
  if (cached && cached.version === document.version) return cached.result;

  const text = document.getText();
  const len = text.length;
  const symbols = [];
  const definitions = new Map();
  let pos = 0;

  const addDefinition = entry => {
    const key = entry.word.toLowerCase();
    let list = definitions.get(key);
    if (!list) {
      list = [];
      definitions.set(key, list);
    }
    list.push(entry);
  };

  const isWs = ch => ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';
  const isLineBreak = ch => ch === '\r' || ch === '\n';
  const isAtLineStart = offset => offset === 0 || text[offset - 1] === '\n' || text[offset - 1] === '\r';

  const skipHorizontalWs = () => {
    while (pos < len && (text[pos] === ' ' || text[pos] === '\t')) pos += 1;
  };

  const skipAllWs = () => {
    while (pos < len && isWs(text[pos])) pos += 1;
  };

  const skipToEndOfLine = () => {
    while (pos < len && !isLineBreak(text[pos])) pos += 1;
  };

  const readRawWord = () => {
    skipAllWs();
    if (pos >= len) return undefined;
    const start = pos;
    while (pos < len && !isWs(text[pos])) pos += 1;
    return { text: text.slice(start, pos), start, end: pos };
  };

  const skipQuotedString = () => {
    if (pos < len && (text[pos] === ' ' || text[pos] === '\t')) pos += 1;
    while (pos < len && !isLineBreak(text[pos])) {
      if (text[pos] === '"') {
        pos += 1;
        return;
      }
      pos += 1;
    }
  };

  const findStandaloneToken = (token, fromPos) => {
    const tokenLen = token.length;
    let idx = text.indexOf(token, fromPos);
    while (idx >= 0) {
      const beforeOk = idx === 0 || isWs(text[idx - 1]);
      const afterIdx = idx + tokenLen;
      const afterOk = afterIdx >= len || isWs(text[afterIdx]);
      if (beforeOk && afterOk) return idx;
      idx = text.indexOf(token, idx + 1);
    }
    return -1;
  };

  const skipPassthrough = () => {
    const beforeOk = pos === 0 || isWs(text[pos - 1]);
    if (!beforeOk) return false;
    if (text.startsWith('{{', pos) && (pos + 2 >= len || isWs(text[pos + 2]))) {
      const endIdx = findStandaloneToken('}}', pos + 2);
      pos = endIdx >= 0 ? endIdx + 2 : len;
      return true;
    }
    if (text[pos] === '{' && (pos + 1 >= len || isWs(text[pos + 1]))) {
      const endIdx = findStandaloneToken('}', pos + 1);
      pos = endIdx >= 0 ? endIdx + 1 : len;
      return true;
    }
    return false;
  };

  /**
   * Reads stack-effect comments and an optional inline description (`( ... )`,
   * `\ ...`, or `\# ...`) immediately following a definition header.
   * Crossing a newline is allowed only for colon definitions and only when the
   * comment contains `--`.
   */
  const readStackEffect = allowNextLine => {
    const parts = [];
    const proseParts = [];
    let acceptedEnd = pos;
    let crossedNewline = false;

    while (pos < len) {
      const saved = pos;
      skipHorizontalWs();
      if (pos < len && isLineBreak(text[pos])) {
        if (!allowNextLine || parts.length > 0 || proseParts.length > 0 || crossedNewline) {
          pos = saved;
          break;
        }
        while (pos < len && isLineBreak(text[pos])) pos += 1;
        skipHorizontalWs();
        crossedNewline = true;
      }
      // Same-line `\ ...` or `\# ...` comment carrying an optional
      // `( ... -- ... )` stack effect and/or prose description.
      if (!crossedNewline && pos < len && text[pos] === '\\') {
        const commentStart = matchForthLineCommentStart(text, pos);
        if (commentStart >= 0) {
          skipToEndOfLine();
          const parsed = parseForthCommentText(text.slice(commentStart, pos));
          if (parts.length === 0 && parsed.signature) {
            parts.push(parsed.signature);
            acceptedEnd = pos;
          }
          if (parsed.description) proseParts.push(parsed.description);
          break;
        }
      }
      if (pos >= len || text[pos] !== '(' || (pos > 0 && !isWs(text[pos - 1])) || (pos + 1 < len && !isWs(text[pos + 1]))) {
        pos = saved;
        break;
      }
      const closeIdx = text.indexOf(')', pos + 1);
      if (closeIdx < 0) {
        pos = saved;
        break;
      }
      const rawComment = text.slice(pos, closeIdx + 1).replace(/\s+/g, ' ').trim();
      const isStackComment = rawComment.includes('--');
      if (crossedNewline && !isStackComment) {
        pos = saved;
        break;
      }
      if (isStackComment) {
        parts.push(rawComment);
      } else {
        const inner = rawComment.slice(1, -1).trim();
        if (inner && !/^[-=*#~_]+$/.test(inner)) proseParts.push(inner);
      }
      pos = closeIdx + 1;
      acceptedEnd = pos;
    }

    return { detail: parts.join(' '), description: proseParts.join(' '), endOffset: acceptedEnd };
  };

  /**
   * Peeks ahead on the current line from `startOffset` (without moving `pos`)
   * to capture a trailing inline comment (`\`, `\#`, or `( ... )`) that
   * follows allocation or initialization code (such as `9 allot` or `true x !`)
   * or post-colon modifiers (`immediate`), stopping before any subsequent
   * defining word on the same line.
   */
  const peekSameLineTrailingComment = (startOffset, options) => {
    const allowedWords = options?.allowedWords;
    let p = startOffset;
    const trailingStack = [];
    const trailingProse = [];
    const clearTrailing = () => {
      trailingStack.length = 0;
      trailingProse.length = 0;
    };
    const skipLineWs = () => {
      while (p < len && (text[p] === ' ' || text[p] === '\t')) p += 1;
    };
    const readLineWord = () => {
      skipLineWs();
      if (p >= len || isLineBreak(text[p])) return undefined;
      const start = p;
      while (p < len && !isWs(text[p])) p += 1;
      return text.slice(start, p);
    };

    while (p < len && !isLineBreak(text[p])) {
      skipLineWs();
      if (p >= len || isLineBreak(text[p])) break;

      // Skip same-line whitespace-separated `{ ... }` / `{{ ... }}` pass-through blocks; stop if unclosed on this line.
      const beforeBraceOk = p === 0 || isWs(text[p - 1]);
      if (beforeBraceOk && text.startsWith('{{', p) && (p + 2 >= len || isWs(text[p + 2]))) {
        if (allowedWords) break;
        const endIdx = findStandaloneToken('}}', p + 2);
        const lineEnd = text.slice(p).search(/[\r\n]/);
        if (endIdx < 0 || (lineEnd >= 0 && endIdx > p + lineEnd)) return { detail: '', description: '' };
        p = endIdx + 2;
        clearTrailing();
        continue;
      }
      if (beforeBraceOk && text[p] === '{' && (p + 1 >= len || isWs(text[p + 1]))) {
        if (allowedWords) break;
        const endIdx = findStandaloneToken('}', p + 1);
        const lineEnd = text.slice(p).search(/[\r\n]/);
        if (endIdx < 0 || (lineEnd >= 0 && endIdx > p + lineEnd)) return { detail: '', description: '' };
        p = endIdx + 1;
        clearTrailing();
        continue;
      }

      // Line comment (`\` or `\#`) ends the line and supplies the trailing comment.
      if (text[p] === '\\') {
        const commentStart = matchForthLineCommentStart(text, p);
        if (commentStart >= 0) {
          let lineEnd = commentStart;
          while (lineEnd < len && !isLineBreak(text[lineEnd])) lineEnd += 1;
          const parsed = parseForthCommentText(text.slice(commentStart, lineEnd));
          if (trailingStack.length === 0 && parsed.signature) trailingStack.push(parsed.signature);
          if (parsed.description) trailingProse.push(parsed.description);
          break;
        }
      }

      // Same-line `( ... )` comment.
      if (text[p] === '(' && (p === 0 || isWs(text[p - 1])) && (p + 1 >= len || isWs(text[p + 1]))) {
        const closeIdx = text.indexOf(')', p + 1);
        const lineEnd = text.slice(p).search(/[\r\n]/);
        if (closeIdx < 0 || (lineEnd >= 0 && closeIdx > p + lineEnd)) return { detail: '', description: '' };
        const rawComment = text.slice(p, closeIdx + 1).replace(/\s+/g, ' ').trim();
        if (rawComment.includes('--')) {
          trailingStack.push(rawComment);
        } else {
          const inner = rawComment.slice(1, -1).trim();
          if (inner && !/^[-=*#~_]+$/.test(inner)) trailingProse.push(inner);
        }
        p = closeIdx + 1;
        continue;
      }

      const word = readLineWord();
      if (!word) break;
      const lower = word.toLowerCase();

      // Stop before another definition (or disallowed trailing word after `;`) on the same line.
      if (allowedWords) {
        if (!allowedWords.has(lower)) break;
        clearTrailing();
        continue;
      }
      if (FORTH_COLON_STARTERS.has(lower) || getForthDefiningWordInfo(lower)) {
        break;
      }

      // Non-comment code appeared after any earlier `( ... )` comment, so clear it.
      clearTrailing();

      if (FORTH_STRING_WORDS.has(lower)) {
        if (p < len && (text[p] === ' ' || text[p] === '\t')) p += 1;
        while (p < len && !isLineBreak(text[p])) {
          if (text[p] === '"') { p += 1; break; }
          p += 1;
        }
        continue;
      }
      if (/^(?:s|c|abort|\.)?"/i.test(word)) {
        const quoteIdx = word.indexOf('"');
        if (word.indexOf('"', quoteIdx + 1) < 0) {
          if (p < len && (text[p] === ' ' || text[p] === '\t')) p += 1;
          while (p < len && !isLineBreak(text[p])) {
            if (text[p] === '"') { p += 1; break; }
            p += 1;
          }
        }
        continue;
      }
      if (FORTH_TOKEN_CONSUMERS.has(lower)) {
        readLineWord();
      }
    }

    return {
      detail: trailingStack.join(' '),
      description: trailingProse.join(' ')
    };
  };

  let activeColon = null;
  const closeActiveColon = endOffset => {
    if (!activeColon) return;
    const safeEnd = Math.max(endOffset, activeColon.minEndOffset);
    activeColon.symbol.range = new vscode.Range(
      document.positionAt(activeColon.startOffset),
      document.positionAt(safeEnd)
    );
    activeColon = null;
  };

  while (pos < len) {
    skipAllWs();
    if (pos >= len) break;

    // Skip Forth assembler pass-through blocks (`{ ... }` and `{{ ... }}`).
    if (skipPassthrough()) continue;

    // Skip `(` comments (standard whitespace-delimited paren comments).
    if (text[pos] === '(' && (pos === 0 || isWs(text[pos - 1])) && (pos + 1 >= len || isWs(text[pos + 1]))) {
      const closeIdx = text.indexOf(')', pos + 1);
      pos = closeIdx >= 0 ? closeIdx + 1 : len;
      continue;
    }

    // Skip whitespace-separated `\` and `\#` line comments.
    if (matchForthLineCommentStart(text, pos) >= 0) {
      skipToEndOfLine();
      continue;
    }

    const token = readRawWord();
    if (!token) break;
    const lower = token.text.toLowerCase();

    // Skip Forth string literals so `:` or `;` inside strings cannot affect definitions.
    if (FORTH_STRING_WORDS.has(lower)) {
      skipQuotedString();
      if (activeColon) activeColon.lastEndOffset = pos;
      continue;
    }
    if (/^(?:s|c|abort|\.)?"/i.test(token.text)) {
      const quoteIdx = token.text.indexOf('"');
      if (token.text.indexOf('"', quoteIdx + 1) < 0) {
        skipQuotedString();
      }
      if (activeColon) activeColon.lastEndOffset = pos;
      continue;
    }

    // Skip literal next-token arguments (e.g. `[char] ;`, `' :`, `postpone ;`, `symbol XT_FOO`).
    if (FORTH_TOKEN_CONSUMERS.has(lower)) {
      const consumed = readRawWord();
      if (activeColon) activeColon.lastEndOffset = consumed ? consumed.end : token.end;
      continue;
    }

    // Inside a colon definition, watch for `;` / `;i` / `;d` or column-0 recovery on unclosed definitions.
    if (activeColon) {
      if (FORTH_COLON_ENDERS.has(lower)) {
        const finished = activeColon;
        closeActiveColon(token.end);
        if (finished.defEntry && !finished.hasInlineDesc && document.positionAt(token.start).line === finished.startLine) {
          const trailing = peekSameLineTrailingComment(pos, { allowedWords: FORTH_POST_COLON_MODIFIERS });
          if (trailing.description) finished.defEntry.description = trailing.description;
          if (!finished.defEntry.signature && trailing.detail) {
            finished.defEntry.signature = trailing.detail;
            finished.symbol.detail = finished.definingWord === ':'
              ? trailing.detail
              : `${finished.definingWord} · ${trailing.detail}`;
          }
        }
        continue;
      }
      if (FORTH_COLON_STARTERS.has(lower) && isAtLineStart(token.start)) {
        closeActiveColon(activeColon.lastEndOffset);
      } else {
        activeColon.lastEndOffset = token.end;
        continue;
      }
    }

    // Top-level named colon definitions (`:`, `:~`, `:immed`).
    if (lower === ':' || lower === ':~' || lower === ':immed') {
      const nameToken = readRawWord();
      if (!nameToken) break;
      const { detail: stackDetail, description: inlineDesc, endOffset } = readStackEffect(true);
      const minEndOffset = Math.max(nameToken.end, endOffset);
      const detail = lower === ':'
        ? stackDetail
        : stackDetail ? `${lower} · ${stackDetail}` : lower;
      const selectionRange = new vscode.Range(document.positionAt(nameToken.start), document.positionAt(nameToken.end));
      const symbol = new vscode.DocumentSymbol(
        nameToken.text,
        detail,
        vscode.SymbolKind.Function,
        new vscode.Range(document.positionAt(token.start), document.positionAt(minEndOffset)),
        selectionRange
      );
      symbols.push(symbol);
      const defEntry = {
        word: nameToken.text,
        type: lower === ':immed' ? 'IMMED' : 'COLON',
        definingWord: lower,
        signature: stackDetail,
        description: inlineDesc || extractForthPrecedingComment(document, token.start),
        location: new vscode.Location(document.uri, selectionRange),
        line: selectionRange.start.line,
        isLocalBuffer: true
      };
      addDefinition(defEntry);
      activeColon = {
        symbol,
        defEntry,
        definingWord: lower,
        startOffset: token.start,
        startLine: selectionRange.start.line,
        hasInlineDesc: !!inlineDesc,
        minEndOffset,
        lastEndOffset: minEndOffset
      };
      continue;
    }

    if (lower === ':noname') {
      const { detail, endOffset } = readStackEffect(true);
      const minEndOffset = Math.max(token.end, endOffset);
      const symbol = new vscode.DocumentSymbol(
        token.text,
        detail,
        vscode.SymbolKind.Function,
        new vscode.Range(document.positionAt(token.start), document.positionAt(minEndOffset)),
        new vscode.Range(document.positionAt(token.start), document.positionAt(token.end))
      );
      symbols.push(symbol);
      activeColon = { symbol, startOffset: token.start, minEndOffset, lastEndOffset: minEndOffset };
      continue;
    }

    // Top-level defining words (`constant`, `2constant`, `variable`, `nvariable`, `2variable`, `dvariable`,
    // `value`, `2value`, `dvalue`, `pvalue`, `user`, `create`, `<builds`, `buffer:`, `field:`, `defer`,
    // `marker`, `synonym`, `alias`).
    const defInfo = getForthDefiningWordInfo(lower);
    if (defInfo) {
      const nameToken = readRawWord();
      if (!nameToken) break;
      let endOffset = nameToken.end;
      let extraToken;
      if (defInfo.skipExtraToken) {
        extraToken = readRawWord();
        if (extraToken) endOffset = extraToken.end;
      }
      const stack = readStackEffect(false);
      let detail = stack.detail;
      let inlineDesc = stack.description;
      if (!inlineDesc) {
        const trailing = peekSameLineTrailingComment(pos);
        if (!detail && trailing.detail) detail = trailing.detail;
        if (trailing.description) inlineDesc = trailing.description;
      }
      if (stack.endOffset > endOffset) endOffset = stack.endOffset;
      const selectionRange = new vscode.Range(document.positionAt(nameToken.start), document.positionAt(nameToken.end));
      const symbol = new vscode.DocumentSymbol(
        nameToken.text,
        detail || lower,
        defInfo.kind,
        new vscode.Range(document.positionAt(token.start), document.positionAt(endOffset)),
        selectionRange
      );
      symbols.push(symbol);
      let description = inlineDesc || extractForthPrecedingComment(document, token.start);
      if (!description && extraToken) {
        description = `${lower === 'synonym' ? 'Synonym' : 'Alias'} for \`${extraToken.text}\`.`;
      }
      addDefinition({
        word: nameToken.text,
        type: defInfo.tocType,
        definingWord: lower,
        signature: detail,
        description,
        location: new vscode.Location(document.uri, selectionRange),
        line: selectionRange.start.line,
        isLocalBuffer: true
      });
    }
  }

  if (activeColon) closeActiveColon(activeColon.lastEndOffset);
  const result = { symbols, definitions };
  forthDocumentCache.set(document, { version: document.version, result });
  return result;
}

/**
 * Selects the active live local definition for `position`: if a symbol is
 * redefined in the same file, chooses the last definition at or before
 * `position.line` (falling back to the first definition).
 */
function selectActiveLocalDef(entries, position) {
  if (!entries || entries.length === 0) return undefined;
  if (entries.length === 1 || !position) return entries[0];
  let chosen;
  for (const entry of entries) {
    if (entry.line <= position.line) chosen = entry;
    else break;
  }
  return chosen || entries[0];
}

/**
 * Creates a VS Code DocumentSymbolProvider for `amforth-forth` files powered
 * by the shared live Forth buffer parser.
 */
function makeForthDocumentSymbolProvider() {
  return {
    provideDocumentSymbols(document) {
      return parseForthDocument(document).symbols;
    }
  };
}

// AmForth32 dictionary macros from core/macros.inc, arm/macros.inc, rv/macros.inc, and amforth.toc.
const ASSEMBLY_CONSTANT_MACROS = new Set([
  'CONSTANT', 'NOCON', 'ENV_CONSTANT', 'ARM_CONSTANT'
]);
const ASSEMBLY_VARIABLE_MACROS = new Set([
  'VARIABLE', 'NOVAR', 'DVARIABLE', 'NODVAR', 'NVARIABLE', 'NONVAR',
  'USER', 'UVAR', 'VALUE', 'NOVAL', 'PVALUE', 'NOPVAL'
]);
const ASSEMBLY_SINGLE_LINE_DICT_MACROS = new Set([
  ...ASSEMBLY_CONSTANT_MACROS,
  ...ASSEMBLY_VARIABLE_MACROS,
  'DEFER', 'UDEFER', 'CODEALIAS', 'COLONALIAS'
]);
const ASSEMBLY_BLOCK_DICT_MACROS = new Set([
  'CODEWORD', 'NOCODE', 'COLON', 'NOCOLON', 'IMMED', 'NOIMMED',
  'NONAME', 'HEADLESS', 'ENVIRONMENT', 'ARM_COLON', 'DATA', 'NODATA'
]);
const ASSEMBLY_DATA_BLOCK_MACROS = new Set(['DATA', 'NODATA']);
const ASSEMBLY_NON_DICT_MACROS = new Set(['STRING', 'END']);

/** Decodes GNU assembler string escapes (`\xHH`, `\OOO`, `\\`, `\"`) for display in symbol outlines. */
function unescapeAsmString(raw) {
  return raw
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\([0-7]{3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)))
    .replace(/\\(.)/g, '$1');
}

/**
 * Strips block (`/* ... *\/`) and line (`//`, `;`, `@`, `#`) comments from one
 * assembly source line while preserving string literals and exact character
 * offsets (comment characters are replaced with spaces). Returns the masked
 * code line, extracted comment text, and updated `inBlockComment` state.
 */
function stripAssemblyLineComments(line, inBlockComment, architecture) {
  let code = '';
  const comments = [];
  let blockText = '';
  let inBlock = inBlockComment;
  let inDoubleQuote = false;
  let inSingleQuote = false;
  let atLineStart = true;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1];
    if (inBlock) {
      if (ch === '*' && next === '/') {
        if (blockText.trim()) comments.push(blockText.trim());
        blockText = '';
        inBlock = false;
        code += '  ';
        i += 1;
      } else {
        blockText += ch;
        code += ' ';
      }
      continue;
    }
    if (inDoubleQuote) {
      code += ch;
      if (ch === '\\' && i + 1 < line.length) { code += next; i += 1; continue; }
      if (ch === '"') inDoubleQuote = false;
      continue;
    }
    if (inSingleQuote) {
      code += ch;
      if (ch === '\\' && i + 1 < line.length) { code += next; i += 1; continue; }
      if (ch === '\'') inSingleQuote = false;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlock = true;
      blockText = '';
      code += '  ';
      i += 1;
      atLineStart = false;
      continue;
    }
    const isHashComment = ch === '#' && (
      architecture === 'RISC-V' ||
      atLineStart ||
      (i > 0 && /\s/.test(line[i - 1]) && (i + 1 >= line.length || /\s/.test(next)))
    );
    if ((ch === '/' && next === '/') || ch === ';' || ch === '@' || isHashComment) {
      const commentStart = ch === '/' ? i + 2 : i + 1;
      const tail = line.slice(commentStart).trim();
      if (tail) comments.push(tail);
      code += ' '.repeat(line.length - i);
      break;
    }
    if (ch === '"') { inDoubleQuote = true; atLineStart = false; code += ch; continue; }
    if (ch === '\'') { inSingleQuote = true; atLineStart = false; code += ch; continue; }
    if (ch !== ' ' && ch !== '\t') atLineStart = false;
    code += ch;
  }

  if (inBlock && blockText.trim()) comments.push(blockText.trim());
  return { code, comment: comments.join(' '), inBlockComment: inBlock };
}

/** Extracts a Forth stack-effect signature such as `( n1 n2 -- n3 )` from an assembly comment. */
function extractAssemblyStackEffect(commentText) {
  if (!commentText) return '';
  const trimmed = commentText.trim();
  const leading = trimmed.match(/^((?:\([^)]*\)\s*)+)/);
  if (leading) return leading[1].replace(/\s+/g, ' ').trim();
  const inline = trimmed.match(/\([^)]*--[^)]*\)/);
  return inline ? inline[0].replace(/\s+/g, ' ').trim() : '';
}

/** Maps an AmForth32 assembly dictionary macro name to its VS Code `SymbolKind`. */
function symbolKindForAssemblyMacro(macroUpper) {
  if (ASSEMBLY_CONSTANT_MACROS.has(macroUpper)) return vscode.SymbolKind.Constant;
  if (ASSEMBLY_VARIABLE_MACROS.has(macroUpper) || ASSEMBLY_DATA_BLOCK_MACROS.has(macroUpper)) {
    return vscode.SymbolKind.Variable;
  }
  return vscode.SymbolKind.Function;
}

/**
 * Creates a VS Code DocumentSymbolProvider for ARM or RISC-V assembly files.
 * Lists `.macro ... .endm` definitions, `.equ`/`.eqv`/`.set`/`=`/ARM `.req`
 * constants, AmForth32 dictionary macros (`CODEWORD`, `NOCODE`, `COLON`,
 * `NOCOLON`, `IMMED`, `NOIMMED`, `NONAME`, `HEADLESS`, `ENVIRONMENT`,
 * `ARM_COLON`, `DATA`, `NODATA`, `CONSTANT`, `NOCON`, `ENV_CONSTANT`,
 * `ARM_CONSTANT`, `VARIABLE`, `NOVAR`, `DVARIABLE`, `NODVAR`, `NVARIABLE`,
 * `NONVAR`, `USER`, `UVAR`, `VALUE`, `NOVAL`, `PVALUE`, `NOPVAL`, `DEFER`,
 * `UDEFER`, `CODEALIAS`, `COLONALIAS`, and RISC-V `CSR`), and named assembly
 * labels (nesting inner labels inside dictionary macro blocks and local `.L`
 * labels inside top-level labels).
 */
function makeAssemblyDocumentSymbolProvider(architecture, macroProvider) {
  return {
    async provideDocumentSymbols(document) {
      const workspaceMacros = await macroProvider.getMacrosForDocument(document);
      const symbols = [];
      let inBlockComment = false;
      let activeMacro = null;
      let activeDictBlock = null;
      let activeLabel = null;
      let lastNonEmptyPos = new vscode.Position(0, 0);

      const extendRange = (symbol, endPos) => {
        if (endPos && endPos.isAfter(symbol.range.end)) {
          symbol.range = new vscode.Range(symbol.range.start, endPos);
        }
      };

      const closeChildLabel = container => {
        if (!container || !container.activeChildLabel) return;
        extendRange(container.activeChildLabel, container.lastCodePos);
        container.activeChildLabel = null;
      };

      const closeActiveLabel = () => {
        if (!activeLabel) return;
        closeChildLabel(activeLabel);
        extendRange(activeLabel.symbol, activeLabel.lastCodePos);
        activeLabel = null;
      };

      const closeActiveDictBlock = explicitEndPos => {
        if (!activeDictBlock) return;
        closeChildLabel(activeDictBlock);
        extendRange(activeDictBlock.symbol, explicitEndPos || activeDictBlock.lastCodePos);
        activeDictBlock = null;
      };

      for (let lineNumber = 0; lineNumber < document.lineCount; lineNumber += 1) {
        const rawLine = document.lineAt(lineNumber).text;
        const stripped = stripAssemblyLineComments(rawLine, inBlockComment, architecture);
        inBlockComment = stripped.inBlockComment;
        const { code, comment } = stripped;
        const trimmedRight = code.trimEnd();
        const trimmed = trimmedRight.trimStart();
        if (!trimmed) continue;

        const lineEndPos = new vscode.Position(lineNumber, trimmedRight.length);
        lastNonEmptyPos = lineEndPos;

        // Track `.macro ... .endm` boundaries (including nested `.macro` blocks)
        // without surfacing template labels or macro calls from the macro body.
        if (activeMacro) {
          if (/^\.macro\b/i.test(trimmed)) {
            activeMacro.depth += 1;
          } else if (/^\.endm\b/i.test(trimmed)) {
            activeMacro.depth -= 1;
            if (activeMacro.depth === 0) {
              extendRange(activeMacro.symbol, lineEndPos);
              activeMacro = null;
            }
          }
          continue;
        }

        // `.macro name [params...]` definition.
        const macroDef = trimmedRight.match(/^([ \t]*)(\.macro)[ \t]+([A-Za-z_.$][\w.$]*)(.*)$/i);
        if (macroDef) {
          closeActiveLabel();
          closeActiveDictBlock();
          const macroStartCol = macroDef[1].length;
          const nameStartCol = trimmedRight.indexOf(macroDef[3], macroStartCol + macroDef[2].length);
          const name = macroDef[3];
          const args = macroDef[4].replace(/^\s*,\s*/, '').trim();
          const symbol = new vscode.DocumentSymbol(
            name,
            args ? `.macro ${args}` : '.macro',
            vscode.SymbolKind.Function,
            new vscode.Range(lineNumber, macroStartCol, lineNumber, trimmedRight.length),
            new vscode.Range(lineNumber, nameStartCol, lineNumber, nameStartCol + name.length)
          );
          symbols.push(symbol);
          activeMacro = { symbol, depth: 1 };
          continue;
        }

        // Consume any leading labels on this line (e.g. `loop: add r0, r1` or `1: mov r0, #0`).
        let pos = trimmedRight.length - trimmed.length;
        while (pos < trimmedRight.length) {
          const labelMatch = trimmedRight.slice(pos).match(/^([A-Za-z_.$][\w.$]*|\d+):/);
          if (!labelMatch) break;
          const labelName = labelMatch[1];
          const labelStartCol = pos;
          const labelEndCol = pos + labelName.length;
          const colonEndPos = new vscode.Position(lineNumber, labelEndCol + 1);
          pos = labelEndCol + 1;
          while (pos < trimmedRight.length && (trimmedRight[pos] === ' ' || trimmedRight[pos] === '\t')) pos += 1;

          // Skip anonymous GNU numeric local labels (`1:`, `2:`) in the outline.
          if (/^\d+$/.test(labelName)) continue;

          const labelSymbol = new vscode.DocumentSymbol(
            labelName,
            '',
            vscode.SymbolKind.Key,
            new vscode.Range(new vscode.Position(lineNumber, labelStartCol), colonEndPos),
            new vscode.Range(lineNumber, labelStartCol, lineNumber, labelEndCol)
          );

          if (activeDictBlock) {
            closeChildLabel(activeDictBlock);
            activeDictBlock.symbol.children.push(labelSymbol);
            activeDictBlock.activeChildLabel = labelSymbol;
            activeDictBlock.lastCodePos = colonEndPos;
          } else if (labelName.startsWith('.') && activeLabel) {
            closeChildLabel(activeLabel);
            activeLabel.symbol.children.push(labelSymbol);
            activeLabel.activeChildLabel = labelSymbol;
            activeLabel.lastCodePos = colonEndPos;
          } else {
            closeActiveLabel();
            symbols.push(labelSymbol);
            activeLabel = { symbol: labelSymbol, lastCodePos: colonEndPos, activeChildLabel: null };
          }
        }

        const rest = trimmedRight.slice(pos);
        if (!rest) continue;

        // Section directives close open label or implicit dictionary-macro spans.
        if (/^\.(?:text|data|bss|rodata|section)\b/i.test(rest)) {
          closeActiveLabel();
          closeActiveDictBlock();
          continue;
        }

        // `.equ`, `.eqv`, `.set` constant definitions.
        const equMatch = rest.match(/^(\.?(?:equ|eqv|set))[ \t]+([A-Za-z_.$][\w.$]*)[ \t]*,[ \t]*(.+)$/i);
        if (equMatch) {
          const name = equMatch[2];
          const nameStartCol = pos + rest.indexOf(name, equMatch[1].length);
          const expr = equMatch[3].trim();
          const sym = new vscode.DocumentSymbol(
            name,
            `= ${expr}`,
            vscode.SymbolKind.Constant,
            new vscode.Range(lineNumber, pos, lineNumber, trimmedRight.length),
            new vscode.Range(lineNumber, nameStartCol, lineNumber, nameStartCol + name.length)
          );
          if (activeDictBlock) {
            closeChildLabel(activeDictBlock);
            activeDictBlock.symbol.children.push(sym);
            activeDictBlock.lastCodePos = lineEndPos;
          } else {
            closeActiveLabel();
            symbols.push(sym);
          }
          continue;
        }

        // ARM register alias directive (`NAME .req rN`).
        if (architecture === 'ARM') {
          const reqMatch = rest.match(/^([A-Za-z_.$][\w.$]*)[ \t]+\.req[ \t]+([A-Za-z0-9_]+)\b/i);
          if (reqMatch) {
            const name = reqMatch[1];
            const sym = new vscode.DocumentSymbol(
              name,
              `.req ${reqMatch[2]}`,
              vscode.SymbolKind.Constant,
              new vscode.Range(lineNumber, pos, lineNumber, trimmedRight.length),
              new vscode.Range(lineNumber, pos, lineNumber, pos + name.length)
            );
            if (activeDictBlock) {
              closeChildLabel(activeDictBlock);
              activeDictBlock.symbol.children.push(sym);
              activeDictBlock.lastCodePos = lineEndPos;
            } else {
              closeActiveLabel();
              symbols.push(sym);
            }
            continue;
          }
        }

        // GAS symbol assignment (`NAME = expr`), excluding location-counter updates (`. = ...`).
        const assignMatch = rest.match(/^([A-Za-z_.$][\w.$]*)[ \t]*=[ \t]*([^=].*)$/);
        if (assignMatch && assignMatch[1] !== '.') {
          const name = assignMatch[1];
          const expr = assignMatch[2].trim();
          const sym = new vscode.DocumentSymbol(
            name,
            `= ${expr}`,
            vscode.SymbolKind.Constant,
            new vscode.Range(lineNumber, pos, lineNumber, trimmedRight.length),
            new vscode.Range(lineNumber, pos, lineNumber, pos + name.length)
          );
          if (activeDictBlock) {
            closeChildLabel(activeDictBlock);
            activeDictBlock.symbol.children.push(sym);
            activeDictBlock.lastCodePos = lineEndPos;
          } else {
            closeActiveLabel();
            symbols.push(sym);
          }
          continue;
        }

        // Explicit block-closing AmForth32 `END <Label>` macro.
        if (/^END\b/i.test(rest)) {
          if (activeDictBlock) closeActiveDictBlock(lineEndPos);
          continue;
        }

        // RISC-V `CSR <num>, <name>` word definition macro (`rv/macros.inc`).
        if (architecture === 'RISC-V') {
          const csrMatch = rest.match(/^CSR[ \t]+([^,\s]+)[ \t]*,[ \t]*([A-Za-z_.$][\w.$]*)\b/i);
          if (csrMatch) {
            closeActiveLabel();
            closeActiveDictBlock();
            const csrNum = csrMatch[1].trim();
            const csrName = csrMatch[2];
            const nameStartCol = pos + rest.indexOf(csrName, rest.indexOf(',') + 1);
            const detailParts = ['CSR', csrNum];
            const stackEffect = extractAssemblyStackEffect(comment);
            if (stackEffect) detailParts.push(stackEffect);
            symbols.push(new vscode.DocumentSymbol(
              csrName,
              detailParts.join(' · '),
              vscode.SymbolKind.Function,
              new vscode.Range(lineNumber, pos, lineNumber, trimmedRight.length),
              new vscode.Range(lineNumber, nameStartCol, lineNumber, nameStartCol + csrName.length)
            ));
            continue;
          }
        }

        // AmForth32 dictionary macros with a quoted Forth word name
        // (e.g. `CODEWORD "+", PLUS`, `CODEWORD "><" WORDSWAP`, `IMMED "\x3b", SEMICOLON`).
        const quotedDictMatch = rest.match(/^([A-Za-z_][A-Za-z0-9_]*)[ \t]+"((?:\\.|[^"\\])*)"(?:(?:[ \t]*,[ \t]*|[ \t]+)([^\s,]+))?(?:[ \t]*,[ \t]*(.*))?$/);
        if (quotedDictMatch) {
          const macroName = quotedDictMatch[1];
          const macroUpper = macroName.toUpperCase();
          const macroLower = macroName.toLowerCase();
          const symArg = quotedDictMatch[3]?.trim() || '';
          const isKnownDict = !ASSEMBLY_NON_DICT_MACROS.has(macroUpper) && (
            ASSEMBLY_BLOCK_DICT_MACROS.has(macroUpper)
            || ASSEMBLY_SINGLE_LINE_DICT_MACROS.has(macroUpper)
            || (symArg && workspaceMacros.has(macroLower))
          );
          if (isKnownDict) {
            closeActiveLabel();
            closeActiveDictBlock();
            const rawQuoted = quotedDictMatch[2];
            const wordName = unescapeAsmString(rawQuoted).trim();
            const extraArg = quotedDictMatch[4]?.trim() || '';
            const displayName = wordName || symArg || macroName;

            let selStartCol = pos;
            let selEndCol = pos + macroName.length;
            if (wordName) {
              const quoteStart = rest.indexOf('"', macroName.length);
              selStartCol = pos + quoteStart + 1;
              selEndCol = selStartCol + rawQuoted.length;
            } else if (symArg) {
              const symIdx = rest.indexOf(symArg, macroName.length);
              if (symIdx >= 0) {
                selStartCol = pos + symIdx;
                selEndCol = selStartCol + symArg.length;
              }
            }

            const detailParts = [macroUpper];
            if (wordName && symArg && symArg.toLowerCase() !== wordName.toLowerCase()) {
              detailParts.push(symArg);
            }
            if (extraArg && ASSEMBLY_SINGLE_LINE_DICT_MACROS.has(macroUpper)) {
              detailParts.push(`= ${extraArg}`);
            }
            const stackEffect = extractAssemblyStackEffect(comment);
            if (stackEffect) detailParts.push(stackEffect);

            const dictSymbol = new vscode.DocumentSymbol(
              displayName,
              detailParts.join(' · '),
              symbolKindForAssemblyMacro(macroUpper),
              new vscode.Range(lineNumber, pos, lineNumber, trimmedRight.length),
              new vscode.Range(lineNumber, selStartCol, lineNumber, selEndCol)
            );
            symbols.push(dictSymbol);
            if (!ASSEMBLY_SINGLE_LINE_DICT_MACROS.has(macroUpper)) {
              activeDictBlock = { symbol: dictSymbol, lastCodePos: lineEndPos, activeChildLabel: null };
            }
            continue;
          }
        }

        // Ordinary assembly instruction or directive line extends the active enclosing span.
        if (activeDictBlock) activeDictBlock.lastCodePos = lineEndPos;
        else if (activeLabel) activeLabel.lastCodePos = lineEndPos;
      }

      if (activeMacro) extendRange(activeMacro.symbol, lastNonEmptyPos);
      closeActiveDictBlock();
      closeActiveLabel();
      return symbols;
    }
  };
}

// =============================================================================
// Workspace Symbol Search (WorkspaceSymbolProvider)
// =============================================================================

const MAX_WORKSPACE_SYMBOLS = 500;

/**
 * Scores how well a lowercased candidate string matches a single query term:
 * `0` for exact, `1` for prefix, `2` for substring, `3` for subsequence, or
 * `-1` when it does not match.
 */
function scoreWorkspaceTerm(targetLower, term) {
  if (!term) return 0;
  if (targetLower === term) return 0;
  if (targetLower.startsWith(term)) return 1;
  if (targetLower.includes(term)) return 2;
  let ti = 0;
  for (let i = 0; i < targetLower.length && ti < term.length; i += 1) {
    if (targetLower[i] === term[ti]) ti += 1;
  }
  return ti === term.length ? 3 : -1;
}

/**
 * Matches a symbol name and container description against parsed whitespace-
 * separated query terms. Single-term queries match `name` directly; multi-term
 * queries require every term to match either `name` or `containerName` with at
 * least one term matching `name`.
 */
function scoreWorkspaceSymbol(name, containerName, queryTerms) {
  if (queryTerms.length === 0) return 0;
  const nameLower = name.toLowerCase();
  if (queryTerms.length === 1) return scoreWorkspaceTerm(nameLower, queryTerms[0]);
  const containerLower = containerName.toLowerCase();
  let matchedName = false;
  let worstScore = 0;
  for (const term of queryTerms) {
    const nameScore = scoreWorkspaceTerm(nameLower, term);
    if (nameScore >= 0) {
      matchedName = true;
      if (nameScore > worstScore) worstScore = nameScore;
      continue;
    }
    const containerScore = scoreWorkspaceTerm(containerLower, term);
    if (containerScore < 0) return -1;
    if (containerScore + 1 > worstScore) worstScore = containerScore + 1;
  }
  return matchedName ? worstScore : -1;
}

/** Maps a TOC dictionary entry type (e.g. `CODEWORD`, `CONSTANT`, `VARIABLE`) to a VS Code `SymbolKind`. */
function symbolKindForTocType(typeUpper) {
  if (typeUpper === 'DVALUE') return vscode.SymbolKind.Variable;
  return symbolKindForAssemblyMacro(typeUpper);
}

/**
 * Returns the generated assembler symbol aliases associated with a TOC word
 * (`entry.symbol`, `XT_*`, `PFA_*`, `VE_*`, `_*`), deduplicated and excluding
 * the Forth word name itself.
 */
function associatedSymbolsForTocEntry(entry) {
  const baseSource = entry.symbol || (/^[A-Za-z_.$][\w.$]*$/.test(entry.word) ? entry.word : '');
  if (!baseSource) return [];
  const base = baseSource.replace(/^(?:XT|VE|PFA)_|^_/i, '');
  const seenNames = new Set([entry.word.toLowerCase()]);
  const result = [];
  for (const candidate of [
    entry.symbol,
    base ? `XT_${base}` : '',
    base ? `PFA_${base}` : '',
    base ? `VE_${base}` : '',
    base ? `_${base}` : ''
  ]) {
    if (!candidate) continue;
    const lower = candidate.toLowerCase();
    if (seenNames.has(lower)) continue;
    seenNames.add(lower);
    result.push(candidate);
  }
  return result;
}

/**
 * Creates a VS Code WorkspaceSymbolProvider (`Ctrl+T` / `Cmd+T`) searching
 * workspace definitions with known source locations: Forth dictionary words
 * and their associated assembler symbols (`XT_*`, `PFA_*`, `VE_*`, `_*`) from
 * `amforth.toc` (deduplicated to a single entry per word, preferring the
 * active editor's nearest TOC) plus `.macro` declarations from `macros.inc`.
 */
function makeWorkspaceSymbolProvider(forthProvider, macroStore) {
  const formatRelativePath = uri => {
    const includeFolder = (vscode.workspace.workspaceFolders?.length || 0) > 1;
    return vscode.workspace.asRelativePath(uri, includeFolder);
  };

  return {
    async provideWorkspaceSymbols(query, token) {
      if (token?.isCancellationRequested) return [];
      const trimmedQuery = (query || '').trim();
      const queryTerms = trimmedQuery ? trimmedQuery.toLowerCase().split(/\s+/) : [];

      const activeDoc = vscode.window.activeTextEditor?.document;
      const [tocs, macroFiles, preferredTocUri] = await Promise.all([
        forthProvider.getAllTocs(),
        macroStore.getAllMacroFiles(),
        activeDoc ? forthProvider.findNearestTocFile(activeDoc) : Promise.resolve(undefined)
      ]);
      if (token?.isCancellationRequested) return [];

      const preferredTocPath = preferredTocUri?.fsPath;
      const orderedTocs = preferredTocPath
        ? [...tocs].sort((a, b) => Number(b.uri.fsPath === preferredTocPath) - Number(a.uri.fsPath === preferredTocPath))
        : tocs;

      const activePath = activeDoc?.uri.scheme === 'file'
        ? activeDoc.uri.fsPath.replace(/\\/g, '/').toLowerCase()
        : '';
      const activeArchSegment = activePath.includes('/arm/') ? '/arm/' : activePath.includes('/rv/') ? '/rv/' : '';

      // Deduplicate Forth words across multiple board/architecture TOCs so each
      // word yields a single entry (preferring the active editor's nearest TOC,
      // and upgrading entries that lacked a source `@ path:line` location).
      const uniqueWords = new Map();
      for (const toc of orderedTocs) {
        if (token?.isCancellationRequested) return [];
        const isPreferred = toc.uri.fsPath === preferredTocPath;
        for (const entry of toc.words.values()) {
          const location = entry.location || entry.tocLocation;
          const displayName = entry.word || entry.symbol;
          if (!location || !displayName) continue;
          const key = entry.isHeadless ? `\0${displayName.toLowerCase()}` : displayName.toLowerCase();
          const existing = uniqueWords.get(key);
          if (!existing || (!existing.entry.location && entry.location)) {
            uniqueWords.set(key, { entry, displayName, location, isPreferred: existing ? existing.isPreferred : isPreferred });
          }
        }
      }

      const candidates = [];

      // 1. Forth dictionary words (and their associated assembler symbols when
      //    the query matches an associated symbol rather than the word itself).
      for (const { entry, displayName, location, isPreferred } of uniqueWords.values()) {
        if (token?.isCancellationRequested) return [];
        const containerParts = [];
        if (entry.type) containerParts.push(entry.type);
        if (entry.signature) containerParts.push(entry.signature);
        containerParts.push(formatRelativePath(location.uri));
        const containerName = containerParts.join(' · ');

        const wordScore = scoreWorkspaceSymbol(displayName, containerName, queryTerms);
        if (wordScore >= 0) {
          candidates.push({
            score: wordScore,
            sourcePriority: 0,
            isPreferred,
            name: displayName,
            kind: symbolKindForTocType(entry.type),
            containerName,
            location
          });
          continue;
        }

        if (queryTerms.length === 0) continue;

        // Pick at most one best-matching associated symbol (e.g. `PLUS` or `XT_PLUS`)
        // so each Forth word still produces only a single search result.
        const assocContainer = [displayName, ...containerParts].join(' · ');
        let bestSym;
        let bestScore = Infinity;
        for (const symName of associatedSymbolsForTocEntry(entry)) {
          const symScore = scoreWorkspaceSymbol(symName, assocContainer, queryTerms);
          if (symScore >= 0 && symScore < bestScore) {
            bestScore = symScore;
            bestSym = symName;
            if (bestScore === 0) break;
          }
        }
        if (bestSym) {
          candidates.push({
            score: bestScore,
            sourcePriority: 2,
            isPreferred,
            name: bestSym,
            kind: symbolKindForTocType(entry.type),
            containerName: assocContainer,
            location
          });
        }
      }

      // 2. Assembler macros from workspace `macros.inc` files.
      const seenMacros = new Set();
      for (const { uri, entries } of macroFiles) {
        if (token?.isCancellationRequested) return [];
        const relPath = formatRelativePath(uri);
        const macroPathLower = uri.fsPath.replace(/\\/g, '/').toLowerCase();
        const isPreferred = !!activeArchSegment && macroPathLower.includes(activeArchSegment);
        for (const entry of entries) {
          const location = entry.location;
          if (!location) continue;
          const dedupKey = `${entry.name.toLowerCase()}\0${location.uri.fsPath}\0${location.range.start.line}`;
          if (seenMacros.has(dedupKey)) continue;
          seenMacros.add(dedupKey);

          const rawArgs = (entry.args || '').replace(/^\s*,\s*/, '').trim();
          const containerName = `${rawArgs ? `.macro ${rawArgs}` : '.macro'} · ${relPath}`;

          const score = scoreWorkspaceSymbol(entry.name, containerName, queryTerms);
          if (score < 0) continue;
          candidates.push({
            score,
            sourcePriority: 1,
            isPreferred,
            name: entry.name,
            kind: vscode.SymbolKind.Function,
            containerName,
            location
          });
        }
      }

      candidates.sort((a, b) =>
        a.score - b.score
        || a.sourcePriority - b.sourcePriority
        || Number(b.isPreferred) - Number(a.isPreferred)
        || a.name.localeCompare(b.name)
        || a.containerName.localeCompare(b.containerName)
      );

      return candidates
        .slice(0, MAX_WORKSPACE_SYMBOLS)
        .map(item => new vscode.SymbolInformation(item.name, item.kind, item.containerName, item.location));
    }
  };
}

// =============================================================================
// Assembly Go to Definition & Include Document Links
// =============================================================================

/**
 * Checks whether `character` on a comment-stripped assembly line falls inside
 * a single- or double-quoted string literal.
 */
function isPositionInAssemblyString(codeLine, character) {
  let inDouble = false;
  let inSingle = false;
  for (let i = 0; i < character && i < codeLine.length; i += 1) {
    const ch = codeLine[i];
    if (inDouble) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === '"') inDouble = false;
    } else if (inSingle) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === '\'') inSingle = false;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === '\'') {
      inSingle = true;
    }
  }
  return inDouble || inSingle;
}

/**
 * Extracts a `.include "..."` (or `include "..."`) path and its inner quoted
 * `vscode.Range` from one comment-stripped assembly source line.
 */
function parseAssemblyIncludeOnLine(codeLine, lineNumber) {
  const trimmedRight = codeLine.trimEnd();
  const trimmed = trimmedRight.trimStart();
  if (!trimmed) return undefined;
  let pos = trimmedRight.length - trimmed.length;
  while (pos < trimmedRight.length) {
    const labelMatch = trimmedRight.slice(pos).match(/^(?:[A-Za-z_.$][\w.$]*|\d+):[ \t]*/);
    if (!labelMatch) break;
    pos += labelMatch[0].length;
  }
  const rest = trimmedRight.slice(pos);
  const match = rest.match(/^(\.?include[ \t]+)"([^"\r\n]+)"/i);
  if (!match) return undefined;
  const rawPath = match[2].trim();
  if (!rawPath) return undefined;
  const pathStartCol = pos + match[1].length + 1;
  const pathEndCol = pathStartCol + match[2].length;
  return {
    rawPath,
    range: new vscode.Range(lineNumber, pathStartCol, lineNumber, pathEndCol)
  };
}

/** Returns true if `uri` exists on disk and is a regular file. */
async function isExistingFile(uri) {
  try {
    const stat = await vscode.workspace.fs.stat(uri);
    return (stat.type & vscode.FileType.File) !== 0;
  } catch {
    return false;
  }
}

/** Returns true if `uri` exists on disk and is a directory. */
async function isExistingDirectory(uri) {
  try {
    const stat = await vscode.workspace.fs.stat(uri);
    return (stat.type & vscode.FileType.Directory) !== 0;
  } catch {
    return false;
  }
}

/**
 * Collects existing base search directories for resolving assembly `.include`
 * paths: the document's directory, ancestor directories up to the workspace
 * root, the architecture directory (`arm/` or `rv/`), `core/`, and any
 * existing `build/` subdirectories along that path.
 */
async function collectAssemblySearchDirs(document, architecture) {
  const candidates = [];
  const seen = new Set();
  const addCandidate = dir => {
    if (!dir) return;
    const resolved = path.resolve(dir);
    if (seen.has(resolved)) return;
    seen.add(resolved);
    candidates.push(resolved);
  };

  const archDirName = architecture === 'ARM' ? 'arm' : 'rv';
  const buildDirs = [];
  const isFileDoc = document?.uri?.scheme === 'file';
  const workspaceFolder = document?.uri ? vscode.workspace.getWorkspaceFolder(document.uri) : undefined;
  const rootPath = workspaceFolder?.uri.fsPath;

  if (isFileDoc) {
    const docDir = path.dirname(document.uri.fsPath);
    let dir = docDir;
    while (true) {
      addCandidate(dir);
      buildDirs.push(path.join(dir, 'build'));
      if (rootPath && path.resolve(dir) === path.resolve(rootPath)) break;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      // Outside a workspace folder, stop after stepping above `arm/`, `rv/`, or `core/`.
      if (!rootPath) {
        const base = path.basename(dir).toLowerCase();
        if (base === 'arm' || base === 'rv' || base === 'core') {
          addCandidate(parent);
          addCandidate(path.join(parent, archDirName));
          addCandidate(path.join(parent, 'core'));
          break;
        }
        if (candidates.length >= 4) break;
      }
      dir = parent;
    }
  }

  if (rootPath) {
    addCandidate(path.join(rootPath, archDirName));
    addCandidate(path.join(rootPath, 'core'));
    addCandidate(rootPath);
  }
  for (const buildDir of buildDirs) addCandidate(buildDir);

  const checks = await Promise.all(
    candidates.map(async dir => ((await isExistingDirectory(vscode.Uri.file(dir))) ? dir : undefined))
  );
  return checks.filter(Boolean);
}

/**
 * Resolves a `.include "..."` path relative to `searchDirs`, falling back to a
 * workspace-scoped file search that prefers the document's architecture and
 * `core/` when an include lives in a `-I` subdirectory (such as `arm/mcu/...`).
 */
async function resolveAssemblyInclude(rawPath, document, architecture, searchDirs, cache) {
  if (!rawPath) return undefined;
  if (cache?.has(rawPath)) return cache.get(rawPath) || undefined;

  const remember = uri => {
    if (cache) cache.set(rawPath, uri || null);
    return uri;
  };

  const normalized = rawPath.replace(/\\/g, '/');
  if (path.isAbsolute(rawPath)) {
    const absUri = vscode.Uri.file(rawPath);
    return remember((await isExistingFile(absUri)) ? absUri : undefined);
  }

  for (const dir of searchDirs) {
    const candidate = vscode.Uri.file(path.resolve(dir, normalized));
    if (await isExistingFile(candidate)) return remember(candidate);
  }

  // Fallback for board/MCU `-I` include trees: search inside the workspace folder.
  const workspaceFolder = document?.uri ? vscode.workspace.getWorkspaceFolder(document.uri) : undefined;
  if (!workspaceFolder || normalized.includes('..') || normalized.startsWith('/') || /[*?[\]{}]/.test(normalized)) {
    return remember(undefined);
  }

  let matches;
  try {
    matches = await vscode.workspace.findFiles(
      new vscode.RelativePattern(workspaceFolder, `**/${normalized}`),
      '**/{.git,node_modules}/**',
      20
    );
  } catch {
    return remember(undefined);
  }
  if (!matches || matches.length === 0) return remember(undefined);

  const ownArchSeg = architecture === 'ARM' ? '/arm/' : '/rv/';
  const otherArchSeg = architecture === 'ARM' ? '/rv/' : '/arm/';
  const docDir = document.uri.scheme === 'file' ? path.dirname(document.uri.fsPath) : workspaceFolder.uri.fsPath;
  const archRank = uri => {
    const p = uri.fsPath.replace(/\\/g, '/').toLowerCase();
    if (p.includes(ownArchSeg)) return 0;
    if (p.includes('/core/')) return 1;
    if (!p.includes(otherArchSeg)) return 2;
    return 3;
  };
  const upSteps = uri => {
    const rel = path.relative(docDir, uri.fsPath).replace(/\\/g, '/');
    return (rel.match(/(?:^|\/)\.\.(?=\/|$)/g) || []).length;
  };

  matches.sort((a, b) =>
    archRank(a) - archRank(b)
    || upSteps(a) - upSteps(b)
    || a.fsPath.length - b.fsPath.length
    || a.fsPath.localeCompare(b.fsPath)
  );
  return remember(matches[0]);
}

const assemblyLocalDefsCache = new WeakMap();

/**
 * Extracts a nearby preceding line comment (up to 3 lines above `lineNumber`)
 * in an assembly buffer when no inline comment is present.
 */
function extractAssemblyPrecedingComment(document, lineNumber) {
  for (let j = lineNumber - 1; j >= 0 && j >= lineNumber - 3; j -= 1) {
    const raw = document.lineAt(j).text;
    const comment = raw.match(/^\s*(?:\/\/|#|@|;)\s*(.*)$/);
    if (comment && comment[1].trim()) return comment[1].trim();
    if (raw.trim()) break;
  }
  return '';
}

/**
 * Scans an assembly document (skipping comments and string literals, cached
 * per `document.version`) and indexes live file-local definitions for
 * completion, hover, signature help, semantic tokens, and Go to Definition:
 * - `.macro` definitions (with parameter lists and doc comments) and `.macro ... .endm` scopes
 * - GNU numeric local labels (`1:`, `2:`, ...) with macro scope tracking
 * - Named labels (`loop:`, `.Ldone:`)
 * - `.equ`, `.equiv`, `.eqv`, `.set`, `NAME = expr`, and ARM `NAME .req reg`
 */
function parseAssemblyLocalDefinitions(document, architecture) {
  const cached = assemblyLocalDefsCache.get(document);
  if (cached && cached.version === document.version && cached.architecture === architecture) {
    return cached.result;
  }

  const localMacros = new Map();
  const numericLabels = new Map();
  const namedLabels = new Map();
  const constants = new Map();
  const lineMacroScope = new Array(document.lineCount).fill(-1);

  const addEntry = (map, key, value) => {
    let list = map.get(key);
    if (!list) {
      list = [];
      map.set(key, list);
    }
    list.push(value);
  };

  let inBlockComment = false;
  let activeMacroDepth = 0;
  let currentMacroScopeId = -1;
  let nextMacroScopeId = 0;

  for (let lineNumber = 0; lineNumber < document.lineCount; lineNumber += 1) {
    const rawLine = document.lineAt(lineNumber).text;
    const stripped = stripAssemblyLineComments(rawLine, inBlockComment, architecture);
    inBlockComment = stripped.inBlockComment;
    const trimmedRight = stripped.code.trimEnd();
    const trimmed = trimmedRight.trimStart();

    lineMacroScope[lineNumber] = currentMacroScopeId;
    if (!trimmed) continue;

    // Handle `.macro` / `.endm` nesting and record file-local `.macro` metadata.
    const macroDef = trimmedRight.match(/^([ \t]*)(\.macro)[ \t]+([A-Za-z_.$][\w.$]*)(.*)$/i);
    if (macroDef) {
      const macroStartCol = macroDef[1].length;
      const name = macroDef[3];
      const nameStartCol = trimmedRight.indexOf(name, macroStartCol + macroDef[2].length);
      const args = macroDef[4].trim();
      const description = stripped.comment || extractAssemblyPrecedingComment(document, lineNumber);
      const range = new vscode.Range(lineNumber, nameStartCol, lineNumber, nameStartCol + name.length);
      addEntry(localMacros, name.toLowerCase(), {
        name,
        args,
        description,
        source: document.uri?.fsPath || '',
        uri: document.uri,
        line: lineNumber,
        range,
        location: new vscode.Location(document.uri, range),
        isLocalBuffer: true
      });
      if (activeMacroDepth === 0) {
        currentMacroScopeId = nextMacroScopeId;
        nextMacroScopeId += 1;
      }
      activeMacroDepth += 1;
      lineMacroScope[lineNumber] = currentMacroScopeId;
      continue;
    }
    if (/^\.endm\b/i.test(trimmed)) {
      if (activeMacroDepth > 0) {
        activeMacroDepth -= 1;
        if (activeMacroDepth === 0) currentMacroScopeId = -1;
      }
      continue;
    }

    const scopeId = currentMacroScopeId;
    let pos = trimmedRight.length - trimmed.length;
    while (pos < trimmedRight.length) {
      const labelMatch = trimmedRight.slice(pos).match(/^([A-Za-z_.$][\w.$]*|\d+):/);
      if (!labelMatch) break;
      const labelName = labelMatch[1];
      const startCol = pos;
      const endCol = pos + labelName.length;
      const range = new vscode.Range(lineNumber, startCol, lineNumber, endCol);
      if (/^\d+$/.test(labelName)) {
        addEntry(numericLabels, labelName, { line: lineNumber, startCol, endCol, range, macroScopeId: scopeId });
      } else {
        addEntry(namedLabels, labelName, { name: labelName, line: lineNumber, range, macroScopeId: scopeId });
      }
      pos = endCol + 1;
      while (pos < trimmedRight.length && (trimmedRight[pos] === ' ' || trimmedRight[pos] === '\t')) pos += 1;
    }

    const rest = trimmedRight.slice(pos);
    if (!rest) continue;

    // `.equ`, `.equiv`, `.eqv`, `.set` constant definitions.
    const equMatch = rest.match(/^(\.?(?:equ|equiv|eqv|set))[ \t]+([A-Za-z_.$][\w.$]*)[ \t]*,(.*)$/i);
    if (equMatch) {
      const directive = equMatch[1].startsWith('.') ? equMatch[1].toLowerCase() : `.${equMatch[1].toLowerCase()}`;
      const name = equMatch[2];
      const expr = equMatch[3].trim();
      const nameStartCol = pos + rest.indexOf(name, equMatch[1].length);
      addEntry(constants, name, {
        name,
        directive,
        expr,
        description: stripped.comment || extractAssemblyPrecedingComment(document, lineNumber),
        line: lineNumber,
        range: new vscode.Range(lineNumber, nameStartCol, lineNumber, nameStartCol + name.length),
        macroScopeId: scopeId
      });
      continue;
    }

    // ARM register alias directive (`NAME .req rN`).
    if (architecture === 'ARM') {
      const reqMatch = rest.match(/^([A-Za-z_.$][\w.$]*)[ \t]+\.req(?:[ \t]+([A-Za-z0-9_]+))?\b/i);
      if (reqMatch) {
        const name = reqMatch[1];
        const expr = (reqMatch[2] || '').trim();
        addEntry(constants, name, {
          name,
          directive: '.req',
          expr,
          description: stripped.comment || extractAssemblyPrecedingComment(document, lineNumber),
          line: lineNumber,
          range: new vscode.Range(lineNumber, pos, lineNumber, pos + name.length),
          macroScopeId: scopeId
        });
        continue;
      }
    }

    // GAS symbol assignment (`NAME = expr`), excluding location-counter updates (`. = ...`).
    const assignMatch = rest.match(/^([A-Za-z_.$][\w.$]*)[ \t]*=(?!=)(.*)$/);
    if (assignMatch && assignMatch[1] !== '.') {
      const name = assignMatch[1];
      const expr = assignMatch[2].trim();
      addEntry(constants, name, {
        name,
        directive: '=',
        expr,
        description: stripped.comment || extractAssemblyPrecedingComment(document, lineNumber),
        line: lineNumber,
        range: new vscode.Range(lineNumber, pos, lineNumber, pos + name.length),
        macroScopeId: scopeId
      });
    }
  }

  const result = { localMacros, numericLabels, namedLabels, constants, lineMacroScope };
  assemblyLocalDefsCache.set(document, { version: document.version, architecture, result });
  return result;
}

/**
 * Selects local definition entries visible from `scopeId`: when inside a
 * `.macro`, prefers definitions in that same macro and falls back to top-level
 * definitions; outside a `.macro`, returns only top-level definitions.
 */
function filterScopedAssemblyDefs(entries, scopeId) {
  if (!entries || entries.length === 0) return [];
  if (scopeId >= 0) {
    const inMacro = entries.filter(e => e.macroScopeId === scopeId);
    if (inMacro.length > 0) return inMacro;
  }
  return entries.filter(e => e.macroScopeId === -1);
}

/**
 * Creates a VS Code DefinitionProvider for ARM or RISC-V assembly files.
 * Resolves:
 * - `.include "..."` file targets
 * - `.macro` definitions (file-local and workspace `macros.inc`)
 * - GNU numeric local labels (`1f` / `1b`)
 * - File-local named labels and `.equ`/`.equiv`/`.eqv`/`.set`/`=`/ARM `.req`
 * - Forth dictionary words and generated labels (`XT_*`, `VE_*`, `PFA_*`) from `amforth.toc`
 */
function makeAssemblyDefinitionProvider(architecture, forthProvider, macroProvider) {
  const toLink = (originRange, uri, targetRange) => ({
    originSelectionRange: originRange,
    targetUri: uri,
    targetRange,
    targetSelectionRange: targetRange
  });

  return {
    async provideDefinition(document, position) {
      const inBlockBefore = isInsidePrecedingBlockComment(document, position.line, architecture);
      const rawLine = document.lineAt(position.line).text;
      const stripped = stripAssemblyLineComments(rawLine, inBlockBefore, architecture);

      // 1. `.include "..."` path under cursor opens the included assembly file.
      const includeInfo = parseAssemblyIncludeOnLine(stripped.code, position.line);
      if (includeInfo && includeInfo.range.contains(position)) {
        const searchDirs = await collectAssemblySearchDirs(document, architecture);
        const targetUri = await resolveAssemblyInclude(includeInfo.rawPath, document, architecture, searchDirs);
        if (!targetUri) return undefined;
        const startPos = new vscode.Position(0, 0);
        return [toLink(includeInfo.range, targetUri, new vscode.Range(startPos, startPos))];
      }

      // Skip string literals and comments.
      if (isPositionInAssemblyString(stripped.code, position.character)) return undefined;

      const range = document.getWordRangeAtPosition(position, /[A-Za-z0-9_.$]+/);
      if (!range) return undefined;
      const token = document.getText(range);
      if (stripped.code.slice(range.start.character, range.end.character) !== token) return undefined;
      // Ignore GAS macro parameter substitutions (`\param`).
      if (range.start.character > 0 && stripped.code[range.start.character - 1] === '\\') return undefined;

      // Determine statement position (head vs operand) after stripping any leading labels.
      let prefix = stripped.code.slice(0, range.start.character).trimStart();
      let labelPrefix;
      while ((labelPrefix = prefix.match(/^(?:[A-Za-z_.$][\w.$]*|\d+):[ \t]*/))) {
        prefix = prefix.slice(labelPrefix[0].length);
      }
      const afterToken = stripped.code.slice(range.end.character);
      const isLabelDef = afterToken.startsWith(':');
      const isAssignmentOrReq = /^[ \t]*(?:=(?!=)|\.req\b)/i.test(afterToken);
      const isStatementHead = prefix.length === 0 && !isLabelDef && !isAssignmentOrReq;
      const isMacroDirectiveArg = /^\.(?:macro|purgem)[ \t]+$/i.test(prefix);

      // 2. Macro invocations at statement head (and `.macro`/`.purgem` names):
      //    resolve only against file-local `.macro` and workspace `macros.inc`,
      //    preventing instructions like `bl`, `and`, `or`, or `xor` from jumping
      //    to same-named Forth words in `amforth.toc`.
      if (isStatementHead || isMacroDirectiveArg) {
        const tokenLower = token.toLowerCase();
        const localDefs = parseAssemblyLocalDefinitions(document, architecture);
        const localMacroEntries = localDefs.localMacros.get(tokenLower);
        if (localMacroEntries && localMacroEntries.length > 0) {
          return localMacroEntries.map(entry => toLink(range, document.uri, entry.range));
        }
        const workspaceMacro = (await macroProvider.getMacros()).get(tokenLower);
        if (workspaceMacro?.location) {
          return [toLink(range, workspaceMacro.location.uri, workspaceMacro.location.range)];
        }
        return undefined;
      }

      // 3. GNU numeric local label references (`1f`, `1b`, `2f`, `2b`, ...).
      const numLabelRef = token.match(/^(\d+)([fb])$/);
      if (numLabelRef) {
        const [, digits, direction] = numLabelRef;
        const localDefs = parseAssemblyLocalDefinitions(document, architecture);
        const scopeId = localDefs.lineMacroScope[position.line] ?? -1;
        const candidates = (localDefs.numericLabels.get(digits) || []).filter(entry => entry.macroScopeId === scopeId);
        let match;
        if (direction === 'b') {
          for (let i = candidates.length - 1; i >= 0; i -= 1) {
            const entry = candidates[i];
            if (entry.line < range.start.line || (entry.line === range.start.line && entry.endCol <= range.start.character)) {
              match = entry;
              break;
            }
          }
        } else {
          for (let i = 0; i < candidates.length; i += 1) {
            const entry = candidates[i];
            if (entry.line > range.end.line || (entry.line === range.end.line && entry.startCol >= range.end.character)) {
              match = entry;
              break;
            }
          }
        }
        return match ? [toLink(range, document.uri, match.range)] : undefined;
      }

      if (!/^[A-Za-z_.$][\w.$]*$/.test(token)) return undefined;

      // 4. File-local named labels and `.equ`/`.equiv`/`.eqv`/`.set`/`=`/ARM `.req`.
      const localDefs = parseAssemblyLocalDefinitions(document, architecture);
      const scopeId = localDefs.lineMacroScope[position.line] ?? -1;
      const localLabels = filterScopedAssemblyDefs(localDefs.namedLabels.get(token), scopeId);
      if (localLabels.length > 0) {
        return localLabels.map(entry => toLink(range, document.uri, entry.range));
      }
      const localConstants = filterScopedAssemblyDefs(localDefs.constants.get(token), scopeId);
      if (localConstants.length > 0) {
        return localConstants.map(entry => toLink(range, document.uri, entry.range));
      }

      // 5. Forth dictionary words and generated assembly labels (`XT_*`, `VE_*`, `PFA_*`) via `amforth.toc`.
      const tocEntry = await forthProvider.findTocEntry(document, token);
      const tocLocation = tocEntry?.location || tocEntry?.tocLocation;
      if (tocLocation) {
        return [toLink(range, tocLocation.uri, tocLocation.range)];
      }
      return undefined;
    }
  };
}

/**
 * Creates a VS Code HoverProvider for live `.equ`, `.equiv`, `.eqv`, `.set`,
 * `=`, and ARM `.req` definitions in the current assembly buffer before
 * `amforth.sym` is rebuilt.
 */
function makeAssemblyLocalHoverProvider(architecture) {
  const codeLang = architecture === 'ARM' ? 'arm' : 'riscv';
  return {
    provideHover(document, position) {
      const inBlockBefore = isInsidePrecedingBlockComment(document, position.line, architecture);
      const rawLine = document.lineAt(position.line).text;
      const stripped = stripAssemblyLineComments(rawLine, inBlockBefore, architecture);
      if (isPositionInAssemblyString(stripped.code, position.character)) return undefined;

      const range = document.getWordRangeAtPosition(position, /[A-Za-z_.$][\w.$]*/);
      if (!range) return undefined;
      const token = document.getText(range);
      if (stripped.code.slice(range.start.character, range.end.character) !== token) return undefined;
      if (range.start.character > 0 && stripped.code[range.start.character - 1] === '\\') return undefined;

      const localDefs = parseAssemblyLocalDefinitions(document, architecture);
      const scopeId = localDefs.lineMacroScope[position.line] ?? -1;
      const visible = filterScopedAssemblyDefs(localDefs.constants.get(token), scopeId);
      if (visible.length === 0) return undefined;

      const entry = selectActiveLocalDef(visible, position);
      const md = new vscode.MarkdownString();
      if (entry.directive === '.req') {
        md.appendMarkdown(`**${entry.name}** · Local ARM register alias`);
        md.appendCodeblock(`${entry.name} .req${entry.expr ? ` ${entry.expr}` : ''}`, codeLang);
      } else if (entry.directive === '=') {
        md.appendMarkdown(`**${entry.name}** · Local assembly symbol`);
        md.appendCodeblock(`${entry.name} =${entry.expr ? ` ${entry.expr}` : ''}`, codeLang);
      } else {
        md.appendMarkdown(`**${entry.name}** · Local \`${entry.directive}\` symbol`);
        md.appendCodeblock(`${entry.directive} ${entry.name}${entry.expr ? `, ${entry.expr}` : ''}`, codeLang);
      }
      if (entry.description) md.appendMarkdown(`${entry.description}\n\n`);
      const countNote = visible.length > 1 ? ` (${visible.length} definitions in this file)` : '';
      md.appendMarkdown(`Defined on line ${entry.line + 1}${countNote}.`);
      md.isTrusted = false;
      return new vscode.Hover(md, range);
    }
  };
}

/**
 * Creates a VS Code DocumentLinkProvider for ARM or RISC-V assembly files that
 * turns `.include "..."` paths into clickable links pointing to the resolved
 * include file.
 */
function makeAssemblyDocumentLinkProvider(architecture) {
  return {
    async provideDocumentLinks(document, token) {
      const includes = [];
      let inBlockComment = false;
      for (let lineNumber = 0; lineNumber < document.lineCount; lineNumber += 1) {
        const rawLine = document.lineAt(lineNumber).text;
        const stripped = stripAssemblyLineComments(rawLine, inBlockComment, architecture);
        inBlockComment = stripped.inBlockComment;
        const parsed = parseAssemblyIncludeOnLine(stripped.code, lineNumber);
        if (parsed) includes.push(parsed);
      }
      if (includes.length === 0 || token?.isCancellationRequested) return [];

      const searchDirs = await collectAssemblySearchDirs(document, architecture);
      if (token?.isCancellationRequested) return [];

      const cache = new Map();
      const includeFolder = (vscode.workspace.workspaceFolders?.length || 0) > 1;
      const links = [];
      for (const { rawPath, range } of includes) {
        if (token?.isCancellationRequested) return [];
        const targetUri = await resolveAssemblyInclude(rawPath, document, architecture, searchDirs, cache);
        if (!targetUri) continue;
        const link = new vscode.DocumentLink(range, targetUri);
        link.tooltip = `Open ${vscode.workspace.asRelativePath(targetUri, includeFolder)}`;
        links.push(link);
      }
      return links;
    }
  };
}

// =============================================================================
// Numeric Literal Base Conversion Hover
// =============================================================================

/**
 * Parses an integer literal token into `{ value: BigInt, base: 'hex'|'bin'|'dec' }`.
 * Supports `0x...`, `$...` (hex), `0b...`, `%...` (binary), and signed/unsigned
 * decimal literals (plus Forth `#...` decimal prefix).
 */
function parseNumericLiteral(raw, isForth) {
  if (!raw) return undefined;
  let negative = false;
  let body = raw;

  if (body.startsWith('-')) { negative = true; body = body.slice(1); }
  else if (body.startsWith('+')) { body = body.slice(1); }

  let base;
  let digits;
  if (/^0[xX]([0-9a-fA-F]+)$/.test(body)) {
    base = 'hex';
    digits = body.slice(2);
  } else if (/^\$([+-]?)([0-9a-fA-F]+)$/.test(body)) {
    const m = body.match(/^\$([+-]?)([0-9a-fA-F]+)$/);
    if (m[1] === '-') negative = !negative;
    base = 'hex';
    digits = m[2];
  } else if (/^0[bB]([01]+)$/.test(body)) {
    base = 'bin';
    digits = body.slice(2);
  } else if (isForth && /^%([+-]?)([01]+)$/.test(body)) {
    const m = body.match(/^%([+-]?)([01]+)$/);
    if (m[1] === '-') negative = !negative;
    base = 'bin';
    digits = m[2];
  } else if (isForth && /^#([+-]?)([0-9]+)$/.test(body)) {
    const m = body.match(/^#([+-]?)([0-9]+)$/);
    if (m[1] === '-') negative = !negative;
    base = 'dec';
    digits = m[2];
  } else if (/^[0-9]+$/.test(body)) {
    base = 'dec';
    digits = body;
  } else {
    return undefined;
  }

  try {
    let value;
    if (base === 'hex') value = BigInt(`0x${digits}`);
    else if (base === 'bin') value = BigInt(`0b${digits}`);
    else value = BigInt(digits);
    if (negative && value !== 0n) value = -value;
    return { value, base };
  } catch {
    return undefined;
  }
}

/** Formats a binary digit string padded to a multiple of 4 bits with `_` nibble separators. */
function formatGroupedBinary(binDigits) {
  const paddedLen = Math.max(4, Math.ceil(binDigits.length / 4) * 4);
  const padded = binDigits.padStart(paddedLen, '0');
  return padded.replace(/(.{4})(?=.)/g, '$1_');
}

/** Builds a compact Markdown table displaying hex, decimal, binary, and printable ASCII for `value`. */
function formatNumericHoverMarkdown(rawText, value, isForth) {
  const rows = [];
  if (value >= 0n) {
    const hexDigits = value.toString(16).toUpperCase();
    const hexVal = isForth ? `\`0x${hexDigits}\` (\`$${hexDigits}\`)` : `\`0x${hexDigits}\``;
    rows.push(`| Hex | ${hexVal} |`);

    if (value >= 0x80000000n && value <= 0xFFFFFFFFn) {
      const s32 = value - 0x100000000n;
      rows.push(`| Dec | \`${value.toString(10)}\` (i32: \`${s32.toString(10)}\`) |`);
    } else {
      rows.push(`| Dec | \`${value.toString(10)}\` |`);
    }

    if (value <= 0xFFFFFFFFFFFFFFFFn) {
      rows.push(`| Bin | \`0b${formatGroupedBinary(value.toString(2))}\` |`);
    }

    if (value >= 0x20n && value <= 0x7En) {
      const ch = String.fromCharCode(Number(value));
      let asciiCell;
      if (value === 0x20n) asciiCell = "`' '` (space)";
      else if (ch === '`') asciiCell = "`` '`' ``";
      else if (ch === '|') asciiCell = "`'\\|'`";
      else asciiCell = `\`'${ch}'\``;
      rows.push(`| ASCII | ${asciiCell} |`);
    }
  } else {
    const absVal = -value;
    const absHex = absVal.toString(16).toUpperCase();
    if (value >= -0x80000000n) {
      const u32 = value & 0xFFFFFFFFn;
      const u32Hex = u32.toString(16).toUpperCase().padStart(8, '0');
      rows.push(`| Hex | \`-0x${absHex}\` (u32: \`0x${u32Hex}\`) |`);
      rows.push(`| Dec | \`${value.toString(10)}\` (u32: \`${u32.toString(10)}\`) |`);
      rows.push(`| Bin | \`0b${formatGroupedBinary(u32.toString(2).padStart(32, '0'))}\` (u32) |`);
    } else if (value >= -0x8000000000000000n) {
      const u64 = value & 0xFFFFFFFFFFFFFFFFn;
      const u64Hex = u64.toString(16).toUpperCase().padStart(16, '0');
      rows.push(`| Hex | \`-0x${absHex}\` (u64: \`0x${u64Hex}\`) |`);
      rows.push(`| Dec | \`${value.toString(10)}\` |`);
      rows.push(`| Bin | \`0b${formatGroupedBinary(u64.toString(2).padStart(64, '0'))}\` (u64) |`);
    } else {
      rows.push(`| Hex | \`-0x${absHex}\` |`);
      rows.push(`| Dec | \`${value.toString(10)}\` |`);
    }
  }

  const md = new vscode.MarkdownString();
  md.appendMarkdown(`**\`${rawText}\`** · Numeric literal\n\n| Base | Value |\n| --- | --- |\n${rows.join('\n')}`);
  md.isTrusted = false;
  return md;
}

/**
 * Checks whether `position` in a Forth document falls inside a `( ... )`
 * comment, `\` / `\#` line comment, or `s"`/`."`/`abort"` string literal.
 */
function isForthPositionInCommentOrString(document, position) {
  const targetOffset = document.offsetAt(position);
  const text = document.getText(new vscode.Range(new vscode.Position(0, 0), position));
  const len = text.length;
  let pos = 0;
  const isWs = ch => ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';
  const isLineBreak = ch => ch === '\r' || ch === '\n';

  while (pos < len) {
    while (pos < len && isWs(text[pos])) pos += 1;
    if (pos >= len) break;
    if (text[pos] === '(' && (pos === 0 || isWs(text[pos - 1])) && (pos + 1 >= len || isWs(text[pos + 1]))) {
      const closeIdx = text.indexOf(')', pos + 1);
      if (closeIdx < 0) return true;
      pos = closeIdx + 1;
      continue;
    }
    if (matchForthLineCommentStart(text, pos) >= 0) {
      let end = pos;
      while (end < len && !isLineBreak(text[end])) end += 1;
      if (end >= targetOffset) return true;
      pos = end;
      continue;
    }
    const wordStart = pos;
    while (pos < len && !isWs(text[pos])) pos += 1;
    const wordLower = text.slice(wordStart, pos).toLowerCase();
    if (FORTH_STRING_WORDS.has(wordLower)) {
      if (pos < len && (text[pos] === ' ' || text[pos] === '\t')) pos += 1;
      let closed = false;
      while (pos < len && !isLineBreak(text[pos])) {
        if (text[pos] === '"') { pos += 1; closed = true; break; }
        pos += 1;
      }
      if (!closed) return true;
    }
  }
  return false;
}

/**
 * Finds an assembly integer literal (`0x...`, `$...`, `0b...`, or decimal) at
 * `character` on a comment-stripped assembly line, excluding numeric local
 * labels (`1:`, `1f`, `1b`), identifiers (`r0`, `RAM_TASK0`), and floats (`1.5`).
 */
function findAssemblyNumericAt(codeLine, lineNumber, character) {
  const pattern = /(?:[+-])?(?:0[xX][0-9a-fA-F]+|\$[0-9a-fA-F]+|0[bB][01]+|[0-9]+)/g;
  for (const match of codeLine.matchAll(pattern)) {
    let start = match.index;
    const end = start + match[0].length;
    if (character < start || character > end) continue;

    let raw = match[0];
    // Treat leading `+`/`-` as a binary operator rather than a unary sign when
    // immediately preceded by an operand token (e.g. `FOO-4` -> `4`, not `-4`).
    if ((raw[0] === '+' || raw[0] === '-') && start > 0 && /[A-Za-z0-9_.)\]]/.test(codeLine[start - 1])) {
      start += 1;
      raw = raw.slice(1);
      if (character < start) continue;
    }

    const prevCh = start > 0 ? codeLine[start - 1] : '';
    const nextCh = end < codeLine.length ? codeLine[end] : '';
    if (/[A-Za-z0-9_.]/.test(prevCh) || /[A-Za-z0-9_.]/.test(nextCh)) continue;
    // Skip GNU numeric local label definitions (`1:`, `2:`).
    if (nextCh === ':' && /^[0-9]+$/.test(raw)) continue;

    const parsed = parseNumericLiteral(raw, false);
    if (!parsed) continue;
    return {
      raw,
      value: parsed.value,
      base: parsed.base,
      range: new vscode.Range(lineNumber, start, lineNumber, end)
    };
  }
  return undefined;
}

/**
 * Creates a VS Code HoverProvider that shows hex / dec / bin / printable ASCII
 * conversions when hovering numeric literals in Forth or ARM/RISC-V assembly.
 */
function makeNumericHoverProvider(mode) {
  const isForth = mode === 'Forth';
  return {
    provideHover(document, position) {
      if (isForth) {
        if (isForthPositionInCommentOrString(document, position)) return undefined;
        const range = document.getWordRangeAtPosition(position, /\S+/);
        if (!range) return undefined;
        const beforeToken = document.lineAt(range.start.line).text.slice(0, range.start.character);
        // Skip character literals like `char 5` / `[char] 0` (which evaluate to ASCII codes).
        if (/(?:^|\s)\[?char\]?\s+$/i.test(beforeToken)) return undefined;
        const raw = document.getText(range);
        const parsed = parseNumericLiteral(raw, true);
        if (!parsed) return undefined;
        return new vscode.Hover(formatNumericHoverMarkdown(raw, parsed.value, true), range);
      }

      const inBlockBefore = isInsidePrecedingBlockComment(document, position.line, mode);
      const rawLine = document.lineAt(position.line).text;
      const stripped = stripAssemblyLineComments(rawLine, inBlockBefore, mode);
      if (isPositionInAssemblyString(stripped.code, position.character)) return undefined;

      const found = findAssemblyNumericAt(stripped.code, position.line, position.character);
      if (!found) return undefined;
      return new vscode.Hover(formatNumericHoverMarkdown(found.raw, found.value, false), found.range);
    }
  };
}

// =============================================================================
// Editor Visual Aids: RISC-V Register Inlay Hints & Forth Pass-Through Styling
// =============================================================================

/**
 * Creates a VS Code InlayHintsProvider for RISC-V assembly that annotates
 * native registers assigned to AmForth VM roles (e.g. `s3` -> `/TOS`) with
 * inline `/ALIAS` hints and tooltips, skipping comments and string literals.
 */
function makeRvForthRegisterInlayProvider(rvData) {
  // Native RISC-V registers also used by the Forth engine are annotated with
  // their Forth aliases; strip comments and mask string literals per line so
  // quotes or apostrophes inside comments never swallow subsequent code.
  const aliasesByNativeRegister = {};
  for (const [alias, mappedRegisters] of Object.entries(rvData.forthRegisters)) {
    const nativeRegisters = mappedRegisters.match(/\b(?:s\d+|x\d+)\b/g) || [];
    for (const register of nativeRegisters) {
      const key = register.toLowerCase();
      if (!aliasesByNativeRegister[key]) aliasesByNativeRegister[key] = alias === 'DEBUG' ? 'DBG' : alias;
    }
  }
  const registerKeys = Object.keys(aliasesByNativeRegister).sort((a, b) => b.length - a.length);
  const registerPattern = registerKeys.length
    ? new RegExp(`(?<![\\w.$])(?:${registerKeys.join('|')})(?![\\w.$:])`, 'gi')
    : null;
  const blank = text => ' '.repeat(text.length);

  return {
    provideInlayHints(document, range) {
      if (!registerPattern || document.lineCount === 0) return [];
      const startLine = Math.max(0, range.start.line);
      const endLine = Math.min(document.lineCount - 1, range.end.line);
      let inBlockComment = isInsidePrecedingBlockComment(document, startLine, 'RISC-V');
      const hints = [];
      for (let lineNumber = startLine; lineNumber <= endLine; lineNumber += 1) {
        const stripped = stripAssemblyLineComments(document.lineAt(lineNumber).text, inBlockComment, 'RISC-V');
        inBlockComment = stripped.inBlockComment;
        const codeLine = stripped.code.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, blank);
        for (const match of codeLine.matchAll(registerPattern)) {
          const position = new vscode.Position(lineNumber, match.index + match[0].length);
          const alias = aliasesByNativeRegister[match[0].toLowerCase()];
          const hint = new vscode.InlayHint(position, `/${alias}`, vscode.InlayHintKind.Type);
          hint.paddingLeft = true;
          hint.tooltip = `AmForth Forth register ${alias}: ${rvData.forthRegisterRoles[alias]}`;
          hints.push(hint);
        }
      }
      return hints;
    }
  };
}

/**
 * Registers a text-editor decorator for `amforth-forth` files that applies the
 * `amforth32.passthroughForeground` theme color to `{ ... }` and `{{ ... }}`
 * assembler pass-through blocks while skipping comments, strings, and `char`
 * literals, keeping all visible editors updated as documents open or change.
 */
function registerForthPassthroughDecorator(context) {
  // Style Forth { ... } and {{ ... }} pass-through contents in a uniform
  // subdued color distinct from regular comments.
  const decorationType = vscode.window.createTextEditorDecorationType({
    color: new vscode.ThemeColor('amforth32.passthroughForeground')
  });
  const tokenPattern = /(?<!\S)\\#?(?!\S)[^\r\n]*|(?<!\S)\((?!\S)[^)]*(?:\)|$)|(?:s|c|abort|\.)?"(?:\\.|[^"\\])*"|\bchar\s+\S+|(?<!\S)\{\{(?!\S)([\s\S]*?)(?:(?<!\S)\}\}(?!\S)|$)|(?<!\S)\{(?!\S)([\s\S]*?)(?:(?<!\S)\}(?!\S)|$)/gi;

  const updateEditor = editor => {
    if (!editor) return;
    const { document } = editor;
    if (document.languageId !== 'amforth-forth') {
      editor.setDecorations(decorationType, []);
      return;
    }
    const ranges = [];
    const text = document.getText();
    for (const match of text.matchAll(tokenPattern)) {
      const content = match[1] !== undefined ? match[1] : match[2];
      if (content === undefined || content.length === 0) continue;
      const openLength = match[1] !== undefined ? 2 : 1;
      const start = document.positionAt(match.index + openLength);
      const end = document.positionAt(match.index + openLength + content.length);
      ranges.push(new vscode.Range(start, end));
    }
    editor.setDecorations(decorationType, ranges);
  };

  const updateDocument = document => {
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document === document) updateEditor(editor);
    }
  };

  context.subscriptions.push(
    decorationType,
    vscode.window.onDidChangeVisibleTextEditors(editors => editors.forEach(updateEditor)),
    vscode.workspace.onDidChangeTextDocument(event => updateDocument(event.document)),
    vscode.workspace.onDidOpenTextDocument(updateDocument)
  );
  vscode.window.visibleTextEditors.forEach(updateEditor);
  return { updateDocument };
}

// =============================================================================
// Extension Lifecycle & Feature Registration
// =============================================================================

/**
 * Extension activation entry point: loads architecture tables, installs the
 * Forth pass-through decorator, configures automatic language assignment for
 * Forth and assembler files, and registers all hover, completion, definition,
 * signature help, document symbol, workspace symbol, semantic token, and inlay
 * hint providers.
 */
function activate(context) {
  const assemblyData = loadAssemblyData();
  const armData = assemblyData.ARM;
  const rvData = assemblyData['RISC-V'];

  const passthroughDecorator = registerForthPassthroughDecorator(context);

  // File associations are configurable because many assembler files use generic
  // extensions. Map configured Forth extensions to `amforth-forth`, and map
  // configured assembler extensions to ARM or RISC-V based on the nearest
  // `arm/` or `rv/` path segment (taking precedence over the fallback setting).
  const assignDefaultAssemblerLanguage = document => {
    if (document.uri.scheme !== 'file') return;
    const filename = document.uri.fsPath;
    const segments = filename.split(path.sep).filter(Boolean);
    const configuration = vscode.workspace.getConfiguration('amforth32');
    const basename = path.basename(filename);
    const matchesConfiguredExtension = extensions => Array.isArray(extensions) && extensions.some(extension =>
      typeof extension === 'string' && extension.startsWith('.') && !extension.includes('/') && basename.endsWith(extension)
    );
    const forthExtensions = configuration.get('forthFileExtensions', ['.f', '.fr', '.frt', '.fth', '.4th', '.forth']);
    if (matchesConfiguredExtension(forthExtensions)) {
      if (document.languageId !== 'amforth-forth') {
        vscode.languages.setTextDocumentLanguage(document, 'amforth-forth').then(passthroughDecorator.updateDocument, () => { });
      }
      return;
    }

    const assemblerExtensions = configuration.get('defaultAssemblerExtensions', ['.s', '.S', '.inc', '.K', '.k']);
    if (!matchesConfiguredExtension(assemblerExtensions)) return;

    let architecture;
    for (let index = segments.length - 2; index >= 0; index -= 1) {
      if (segments[index] === 'arm' || segments[index] === 'rv') {
        architecture = segments[index];
        break;
      }
    }
    const selected = architecture || configuration.get('defaultAssemblerLanguage', 'none');
    const languageId = selected === 'arm' ? 'amforth-arm-asm' :
      selected === 'rv' || selected === 'riscv' ? 'amforth-rv-asm' : undefined;
    if (languageId && document.languageId !== languageId) {
      vscode.languages.setTextDocumentLanguage(document, languageId);
    }
  };
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(assignDefaultAssemblerLanguage),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('amforth32.defaultAssemblerLanguage') ||
        event.affectsConfiguration('amforth32.defaultAssemblerExtensions') ||
        event.affectsConfiguration('amforth32.forthFileExtensions')) {
        vscode.workspace.textDocuments.forEach(assignDefaultAssemblerLanguage);
      }
    })
  );
  vscode.workspace.textDocuments.forEach(assignDefaultAssemblerLanguage);

  // Share workspace-backed symbol, dictionary, and macro providers across
  // language features, then register architecture-specific completion/help layers.
  const symbolProvider = makeSymbolProvider(context);
  const forthProvider = makeForthProvider(context, symbolProvider);
  const macroStore = makeMacroStore(context);
  const armCompletions = makeAssemblyCompletionProvider(armData, symbolProvider);
  const rvCompletions = makeAssemblyCompletionProvider(rvData, symbolProvider);
  const armMacros = makeMacroProvider(macroStore, 'ARM');
  const rvMacros = makeMacroProvider(macroStore, 'RISC-V');
  const armSignatureHelp = makeAssemblySignatureHelpProvider(armData, armMacros);
  const rvSignatureHelp = makeAssemblySignatureHelpProvider(rvData, rvMacros);
  const forthDocumentSymbols = makeForthDocumentSymbolProvider();
  const armDocumentSymbols = makeAssemblyDocumentSymbolProvider('ARM', armMacros);
  const rvDocumentSymbols = makeAssemblyDocumentSymbolProvider('RISC-V', rvMacros);
  const workspaceSymbols = makeWorkspaceSymbolProvider(forthProvider, macroStore);
  const armDefinitions = makeAssemblyDefinitionProvider('ARM', forthProvider, armMacros);
  const rvDefinitions = makeAssemblyDefinitionProvider('RISC-V', forthProvider, rvMacros);
  const armLocalHover = makeAssemblyLocalHoverProvider('ARM');
  const rvLocalHover = makeAssemblyLocalHoverProvider('RISC-V');
  const forthNumericHover = makeNumericHoverProvider('Forth');
  const armNumericHover = makeNumericHoverProvider('ARM');
  const rvNumericHover = makeNumericHoverProvider('RISC-V');
  const armDocumentLinks = makeAssemblyDocumentLinkProvider('ARM');
  const rvDocumentLinks = makeAssemblyDocumentLinkProvider('RISC-V');
  const signatureHelpMetadata = { triggerCharacters: [' ', '\t', ','], retriggerCharacters: [' ', '\t', ','] };
  context.subscriptions.push(
    vscode.languages.registerWorkspaceSymbolProvider(workspaceSymbols),
    vscode.languages.registerDocumentSymbolProvider('amforth-forth', forthDocumentSymbols),
    vscode.languages.registerDocumentSymbolProvider('amforth-arm-asm', armDocumentSymbols),
    vscode.languages.registerDocumentSymbolProvider('amforth-rv-asm', rvDocumentSymbols),
    vscode.languages.registerDocumentLinkProvider('amforth-arm-asm', armDocumentLinks),
    vscode.languages.registerDocumentLinkProvider('amforth-rv-asm', rvDocumentLinks),
    vscode.languages.registerSignatureHelpProvider('amforth-arm-asm', armSignatureHelp, signatureHelpMetadata),
    vscode.languages.registerSignatureHelpProvider('amforth-rv-asm', rvSignatureHelp, signatureHelpMetadata),
    vscode.languages.registerHoverProvider('amforth-arm-asm', armMacros),
    vscode.languages.registerHoverProvider('amforth-rv-asm', rvMacros),
    vscode.languages.registerCompletionItemProvider('amforth-arm-asm', armMacros, ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'),
    vscode.languages.registerCompletionItemProvider('amforth-rv-asm', rvMacros, ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'),
    vscode.languages.registerDocumentSemanticTokensProvider('amforth-arm-asm', armMacros, new vscode.SemanticTokensLegend(['function'])),
    vscode.languages.registerDocumentSemanticTokensProvider('amforth-rv-asm', rvMacros, new vscode.SemanticTokensLegend(['function'])),
    vscode.languages.registerHoverProvider('amforth-arm-asm', makeProvider(armData)),
    vscode.languages.registerHoverProvider('amforth-rv-asm', makeProvider(rvData)),
    vscode.languages.registerHoverProvider('amforth-arm-asm', armLocalHover),
    vscode.languages.registerHoverProvider('amforth-rv-asm', rvLocalHover),
    vscode.languages.registerHoverProvider('amforth-arm-asm', armNumericHover),
    vscode.languages.registerHoverProvider('amforth-rv-asm', rvNumericHover),
    vscode.languages.registerHoverProvider('amforth-arm-asm', symbolProvider),
    vscode.languages.registerHoverProvider('amforth-rv-asm', symbolProvider),
    vscode.languages.registerHoverProvider('amforth-arm-asm', forthProvider),
    vscode.languages.registerHoverProvider('amforth-rv-asm', forthProvider),
    vscode.languages.registerCompletionItemProvider('amforth-arm-asm', armCompletions, ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_'),
    vscode.languages.registerCompletionItemProvider('amforth-rv-asm', rvCompletions, ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_'),
    vscode.languages.registerCompletionItemProvider('amforth-arm-asm', armCompletions, '.'),
    vscode.languages.registerCompletionItemProvider('amforth-rv-asm', rvCompletions, '.'),
    vscode.languages.registerInlayHintsProvider('amforth-rv-asm', makeRvForthRegisterInlayProvider(rvData)),
    vscode.languages.registerHoverProvider('amforth-forth', forthProvider),
    vscode.languages.registerHoverProvider('amforth-forth', forthNumericHover),
    vscode.languages.registerDefinitionProvider('amforth-forth', forthProvider),
    vscode.languages.registerDefinitionProvider('amforth-arm-asm', armDefinitions),
    vscode.languages.registerDefinitionProvider('amforth-rv-asm', rvDefinitions),
    vscode.languages.registerCompletionItemProvider(
      'amforth-forth',
      forthProvider,
      ' ', ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_',
      '?', '+', '-', '*', '/', '!', '@', '<', '>', '=', '.', '$', '#'
    )
  );
}

function deactivate() { }
module.exports = { activate, deactivate };
