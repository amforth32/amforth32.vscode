const vscode = require('vscode');
const path = require('path');

// Static help data feeds hover and completion providers; grammar-based syntax
// highlighting lives separately under syntaxes/.
const arm = {
  adc: ['Add with carry', 'Adds the operand and carry flag to the destination. Updates condition flags when the S suffix is present.'],
  add: ['Add', 'Adds the operands and writes the result to the destination register.'],
  adr: ['Form PC-relative address', 'Calculates a PC-relative address and places it in a register.'],
  and: ['Bitwise AND', 'Writes the bitwise AND of the operands to the destination register.'],
  asr: ['Arithmetic shift right', 'Shifts the value right while preserving its sign bit.'],
  b: ['Branch', 'Branches to a label. Conditional forms include BEQ, BNE, BCS/BHS, BCC/BLO, BMI, BPL, BVS, BVC, BHI, BLS, BGE, BLT, BGT and BLE.'],
  bfc: ['Bit-field clear', 'Clears a specified bit-field in a register (Thumb-2).'],
  bfi: ['Bit-field insert', 'Inserts low-order bits from a source register into a bit-field (Thumb-2).'],
  bic: ['Bit clear', 'Writes Rn AND NOT Operand2 to the destination register.'],
  bkpt: ['Breakpoint', 'Requests entry to the debug state with an optional immediate value.'],
  bl: ['Branch with link', 'Calls a subroutine: branches to the target and stores the return address in LR.'],
  blx: ['Branch with link and exchange', 'Calls a subroutine and exchanges instruction-set state where supported. Cortex-M executes Thumb instructions only.'],
  bx: ['Branch and exchange', 'Branches to the address in a register. On Cortex-M, bit 0 selects Thumb state and must be set for code addresses.'],
  cbz: ['Compare and branch if zero', 'Branches to a forward label when a register is zero (Thumb).'],
  cbnz: ['Compare and branch if nonzero', 'Branches to a forward label when a register is nonzero (Thumb).'],
  clz: ['Count leading zeros', 'Counts leading zero bits in a register and writes the count to the destination.'],
  cmn: ['Compare negative', 'Adds operands and updates flags without storing the result.'],
  cmp: ['Compare', 'Subtracts operands for flag-setting purposes without storing the result.'],
  cpsid: ['Disable interrupts', 'Masks configurable interrupts (PRIMASK) when used as `cpsid i`. Privileged instruction.'],
  cpsie: ['Enable interrupts', 'Clears PRIMASK when used as `cpsie i`. Privileged instruction.'],
  dmb: ['Data memory barrier', 'Ensures explicit memory accesses before the barrier are observed before accesses after it.'],
  dsb: ['Data synchronization barrier', 'Waits for prior explicit memory accesses to complete before execution continues.'],
  isb: ['Instruction synchronization barrier', 'Flushes the instruction pipeline so subsequent instructions use updated execution context.'],
  eor: ['Exclusive OR', 'Writes the bitwise XOR of the operands to the destination register.'],
  it: ['If-Then', 'Sets the condition for one to four following Thumb instructions. The mask suffix controls then/else slots (for example, ITE EQ).'],
  ldm: ['Load multiple', 'Loads a register list from consecutive memory words. Common aliases include LDMIA and POP.'],
  ldr: ['Load register', 'Loads a word from memory, or a literal/address with assembler pseudo forms such as `ldr r0, =symbol`.'],
  ldrb: ['Load byte', 'Loads an unsigned byte from memory and zero-extends it.'],
  ldrh: ['Load halfword', 'Loads an unsigned 16-bit halfword and zero-extends it.'],
  ldrsb: ['Load signed byte', 'Loads a byte and sign-extends it to 32 bits.'],
  ldrsh: ['Load signed halfword', 'Loads a 16-bit halfword and sign-extends it to 32 bits.'],
  lsl: ['Logical shift left', 'Shifts bits left, filling low bits with zero.'],
  lsr: ['Logical shift right', 'Shifts bits right, filling high bits with zero.'],
  mrs: ['Move from special register', 'Copies a special register such as APSR, IPSR, MSP or PSP to a general-purpose register.'],
  msr: ['Move to special register', 'Writes a general-purpose register to a writable special register. Privilege and mask rules apply.'],
  mla: ['Multiply-accumulate', 'Multiplies two registers and adds a third register to the product.'],
  mls: ['Multiply-subtract', 'Subtracts a product from an accumulator register.'],
  mov: ['Move', 'Copies an operand to a register. Immediate and register forms are available.'],
  movt: ['Move top', 'Writes an immediate value to bits 31:16, preserving bits 15:0 (Thumb-2).'],
  movw: ['Move wide', 'Writes a 16-bit immediate to bits 15:0 and clears bits 31:16 (Thumb-2).'],
  mul: ['Multiply', 'Multiplies two registers and writes the low 32 bits of the product.'],
  mvn: ['Move NOT', 'Writes the bitwise complement of the operand to the destination.'],
  nop: ['No operation', 'Performs no architectural operation.'],
  orr: ['Bitwise OR', 'Writes the bitwise OR of the operands to the destination register.'],
  pkhbt: ['Pack halfwords, bottom', 'Combines the bottom halfword of one register with the top halfword of another (Thumb-2).'],
  pop: ['Pop registers', 'Loads a register list from the stack and advances SP.'],
  push: ['Push registers', 'Decrements SP and stores a register list on the stack.'],
  rev: ['Reverse bytes', 'Reverses byte order in a 32-bit register.'],
  rev16: ['Reverse bytes in halfwords', 'Reverses byte order independently in each halfword.'],
  revsh: ['Reverse and sign-extend halfword', 'Reverses bytes in the low halfword and sign-extends the result.'],
  ror: ['Rotate right', 'Rotates operand bits right; bits shifted out at the low end re-enter at the high end.'],
  rsb: ['Reverse subtract', 'Subtracts Rn from the second operand and writes the result.'],
  sbc: ['Subtract with carry', 'Subtracts an operand and the inverted carry/borrow contribution.'],
  sbfx: ['Signed bit-field extract', 'Extracts a bit-field and sign-extends it (Thumb-2).'],
  sdiv: ['Signed divide', 'Divides a signed 32-bit numerator by a signed 32-bit denominator (Thumb-2).'],
  sev: ['Send event', 'Signals an event to event-waiting processors.'],
  stm: ['Store multiple', 'Stores a register list to consecutive memory words. Common aliases include STMIA and PUSH.'],
  str: ['Store register', 'Stores a word from a register to memory.'],
  strb: ['Store byte', 'Stores the low 8 bits of a register to memory.'],
  strh: ['Store halfword', 'Stores the low 16 bits of a register to memory.'],
  sub: ['Subtract', 'Subtracts the second operand from the first and writes the result.'],
  svc: ['Supervisor call', 'Raises a synchronous exception with an 8-bit service number. Often written SVC or SWI.'],
  sxtb: ['Sign-extend byte', 'Sign-extends the low byte of a register to 32 bits.'],
  sxth: ['Sign-extend halfword', 'Sign-extends the low halfword of a register to 32 bits.'],
  tbb: ['Table branch byte', 'Uses a byte table indexed by Rn to perform a PC-relative branch (Thumb-2).'],
  tbh: ['Table branch halfword', 'Uses a halfword table indexed by Rn to perform a PC-relative branch (Thumb-2).'],
  tst: ['Test bits', 'ANDs operands and updates flags without storing the result.'],
  udiv: ['Unsigned divide', 'Divides an unsigned 32-bit numerator by an unsigned 32-bit denominator (Thumb-2).'],
  ubfx: ['Unsigned bit-field extract', 'Extracts a bit-field and zero-extends it (Thumb-2).'],
  uxtb: ['Zero-extend byte', 'Keeps the low byte and clears all higher bits.'],
  uxth: ['Zero-extend halfword', 'Keeps the low halfword and clears all higher bits.'],
  wfe: ['Wait for event', 'Enters a low-power wait state until an event occurs.'],
  wfi: ['Wait for interrupt', 'Enters a low-power wait state until an interrupt occurs.'],
  yield: ['Yield hint', 'Hints that the current thread can yield to another execution context.']
};

const rv = {
  lui: ['Load upper immediate', 'Places the 20-bit immediate in bits 31:12 and clears bits 11:0. RV32I.'],
  auipc: ['Add upper immediate to PC', 'Adds the U-immediate shifted left 12 to the address of this instruction. RV32I.'],
  jal: ['Jump and link', 'Writes PC+4 to rd and jumps to the PC-relative target. Pseudonym `j` uses x0 as rd. RV32I.'],
  jalr: ['Jump and link register', 'Writes PC+4 to rd and jumps to (rs1+imm) with bit 0 cleared. `ret` and `jr` are aliases. RV32I.'],
  beq: ['Branch if equal', 'Branches to a PC-relative target when rs1 equals rs2. RV32I.'],
  bne: ['Branch if not equal', 'Branches when rs1 differs from rs2. RV32I.'],
  blt: ['Branch if less than', 'Branches when rs1 is less than rs2 using signed comparison. RV32I.'],
  bge: ['Branch if greater or equal', 'Branches when rs1 is greater than or equal to rs2 using signed comparison. RV32I.'],
  bltu: ['Branch if less than, unsigned', 'Branches using an unsigned comparison. RV32I.'],
  bgeu: ['Branch if greater or equal, unsigned', 'Branches using an unsigned comparison. RV32I.'],
  lb: ['Load byte', 'Loads a signed byte from memory at rs1+imm. RV32I.'],
  lh: ['Load halfword', 'Loads a signed 16-bit value from memory at rs1+imm. RV32I.'],
  lw: ['Load word', 'Loads a 32-bit value from memory at rs1+imm. RV32I.'],
  lbu: ['Load byte unsigned', 'Loads a byte and zero-extends it. RV32I.'],
  lhu: ['Load halfword unsigned', 'Loads a halfword and zero-extends it. RV32I.'],
  sb: ['Store byte', 'Stores the low byte of rs2 to memory at rs1+imm. RV32I.'],
  sh: ['Store halfword', 'Stores the low halfword of rs2 to memory at rs1+imm. RV32I.'],
  sw: ['Store word', 'Stores rs2 to memory at rs1+imm. RV32I.'],
  addi: ['Add immediate', 'Adds a sign-extended 12-bit immediate to rs1. `nop`, `li`, `mv` and `addi` aliases use this instruction. RV32I.'],
  slti: ['Set less than immediate', 'Writes 1 if signed rs1 is less than the sign-extended immediate, otherwise 0. RV32I.'],
  sltiu: ['Set less than immediate, unsigned', 'Writes 1 if unsigned rs1 is less than the sign-extended immediate interpreted unsigned. RV32I.'],
  xori: ['XOR immediate', 'XORs rs1 with a sign-extended immediate. RV32I.'],
  ori: ['OR immediate', 'ORs rs1 with a sign-extended immediate. RV32I.'],
  andi: ['AND immediate', 'ANDs rs1 with a sign-extended immediate. RV32I.'],
  slli: ['Shift left logical immediate', 'Shifts rs1 left by the encoded shift amount. RV32I.'],
  srli: ['Shift right logical immediate', 'Shifts rs1 right, filling high bits with zero. RV32I.'],
  srai: ['Shift right arithmetic immediate', 'Shifts rs1 right while replicating its sign bit. RV32I.'],
  add: ['Add', 'Adds rs1 and rs2. RV32I.'],
  sub: ['Subtract', 'Subtracts rs2 from rs1. RV32I.'],
  sll: ['Shift left logical', 'Shifts rs1 left by the low 5 bits of rs2. RV32I.'],
  slt: ['Set less than', 'Writes 1 if signed rs1 is less than rs2, otherwise 0. RV32I.'],
  sltu: ['Set less than, unsigned', 'Writes 1 if unsigned rs1 is less than rs2, otherwise 0. RV32I.'],
  xor: ['Exclusive OR', 'Writes rs1 XOR rs2. RV32I.'],
  srl: ['Shift right logical', 'Shifts rs1 right by the low 5 bits of rs2, filling with zero. RV32I.'],
  sra: ['Shift right arithmetic', 'Shifts rs1 right by the low 5 bits of rs2, replicating the sign bit. RV32I.'],
  or: ['Bitwise OR', 'Writes rs1 OR rs2. RV32I.'],
  and: ['Bitwise AND', 'Writes rs1 AND rs2. RV32I.'],
  fence: ['Memory ordering fence', 'Orders selected memory and I/O operations before and after the fence. RV32I.'],
  fencei: ['Instruction fetch fence', 'Synchronizes instruction fetch with prior stores to code. Zifencei.'],
  ecall: ['Environment call', 'Requests a service from the execution environment and raises an exception. RV32I.'],
  ebreak: ['Breakpoint', 'Raises a breakpoint exception, commonly used by debuggers. RV32I.'],
  m: ['Multiply', 'Low 32 bits of the product. M extension.'],
  mul: ['Multiply', 'Writes the low 32 bits of rs1 × rs2. RV32M.'],
  mulh: ['Multiply high signed × signed', 'Writes the high 32 bits of a signed × signed product. RV32M.'],
  mulhsu: ['Multiply high signed × unsigned', 'Writes the high 32 bits of signed rs1 × unsigned rs2. RV32M.'],
  mulhu: ['Multiply high unsigned', 'Writes the high 32 bits of an unsigned × unsigned product. RV32M.'],
  div: ['Signed divide', 'Divides signed rs1 by signed rs2. RV32M.'],
  divu: ['Unsigned divide', 'Divides unsigned rs1 by unsigned rs2. RV32M.'],
  rem: ['Signed remainder', 'Returns the signed remainder of rs1 divided by rs2. RV32M.'],
  remu: ['Unsigned remainder', 'Returns the unsigned remainder. RV32M.'],
  csrrw: ['Atomic CSR read/write', 'Reads a CSR, writes rs1 to it, and returns the old CSR value in rd. Zicsr.'],
  csrrs: ['Atomic CSR read/set', 'Reads a CSR and sets bits selected by rs1; rs1=x0 performs no write. Zicsr.'],
  csrrc: ['Atomic CSR read/clear', 'Reads a CSR and clears bits selected by rs1; rs1=x0 performs no write. Zicsr.'],
  csrrwi: ['CSR read/write immediate', 'Writes a zero-extended 5-bit immediate to a CSR and returns its old value. Zicsr.'],
  csrrsi: ['CSR read/set immediate', 'Sets CSR bits selected by a 5-bit immediate. Zicsr.'],
  csrrci: ['CSR read/clear immediate', 'Clears CSR bits selected by a 5-bit immediate. Zicsr.'],
  nop: ['No operation', 'Assembler alias for `addi x0, x0, 0`; the architectural effect is no change to visible state.'],
  li: ['Load immediate', 'Loads an immediate value into a register. The assembler may expand this into one or more instructions depending on the value.'],
  la: ['Load address', 'Loads a symbol address. Expansion depends on code model and `.option pic`: commonly `auipc` plus `addi`, or a GOT-relative sequence.'],
  lla: ['Load local address', 'Loads a local symbol address, commonly with an `auipc` plus `addi` PC-relative pair.'],
  lga: ['Load global address', 'Loads a global symbol address through the GOT, commonly using `auipc` plus a load.'],
  mv: ['Move register', 'Copies a register using `addi rd, rs, 0`.'],
  not: ['Bitwise NOT', 'Inverts every bit using `xori rd, rs, -1`.'],
  neg: ['Negate', 'Computes two’s-complement negation using `sub rd, x0, rs`.'],
  seqz: ['Set if equal to zero', 'Writes 1 when rs is zero, otherwise 0; expands to `sltiu rd, rs, 1`.'],
  snez: ['Set if not equal to zero', 'Writes 1 when rs is nonzero, otherwise 0; expands to `sltu rd, x0, rs`.'],
  sltz: ['Set if less than zero', 'Writes 1 when rs is negative, otherwise 0; expands to `slt rd, rs, x0`.'],
  sgtz: ['Set if greater than zero', 'Writes 1 when rs is positive, otherwise 0; expands to `slt rd, x0, rs`.'],
  sgt: ['Set if greater than', 'Compares rs greater than rt by reversing operands: `slt rd, rt, rs`.'],
  j: ['Unconditional jump', 'Assembler alias for `jal x0, label`; jumps without saving a return address.'],
  jr: ['Jump to register', 'Assembler alias for `jalr x0, 0(rs)`; jumps through a register without saving a return address.'],
  ret: ['Return from subroutine', 'Assembler alias for `jalr x0, 0(ra)`; jumps to the return address.'],
  call: ['Call far-away subroutine', 'Pseudo-instruction that expands to an `auipc`/`jalr` pair with a call relocation. The one-operand form saves the return address in `ra`; a two-operand form selects the link register.'],
  tail: ['Tail call far-away subroutine', 'Pseudo-instruction that jumps without saving a return address, usually expanding to `auipc` plus `jalr x0`. The assembler uses a scratch register.'],
  jump: ['Jump to far-away label', 'Pseudo-instruction that expands to `auipc` plus `jalr x0` using the specified scratch register.'],
  beqz: ['Branch if zero', 'Assembler alias for `beq rs, x0, label`.'],
  bnez: ['Branch if nonzero', 'Assembler alias for `bne rs, x0, label`.'],
  blez: ['Branch if less than or equal to zero', 'Assembler alias for `bge x0, rs, label`.'],
  bgez: ['Branch if greater than or equal to zero', 'Assembler alias for `bge rs, x0, label`.'],
  bltz: ['Branch if less than zero', 'Assembler alias for `blt rs, x0, label`.'],
  bgtz: ['Branch if greater than zero', 'Assembler alias for `blt x0, rs, label`.'],
  ble: ['Branch if less than or equal', 'Assembler alias for `bge rt, rs, label`, with operands reversed.'],
  bgt: ['Branch if greater than', 'Assembler alias for `blt rt, rs, label`, with operands reversed.'],
  bleu: ['Branch if less than or equal, unsigned', 'Assembler alias for `bgeu rt, rs, label`, with operands reversed.'],
  bgtu: ['Branch if greater than, unsigned', 'Assembler alias for `bltu rt, rs, label`, with operands reversed.']
};

const forthRegisterRoles = {
  FW: 'Forth working register, current execution token or PFA pointer.',
  FIP: 'Forth instruction pointer, next word to be executed.',
  TOS: 'Top-of-stack value for the data stack.',
  DSP: 'Data stack pointer.',
  RSP: 'Return stack pointer.',
  UP: 'User-area pointer for the current task.',
  DBG: 'Debugger action register (if WANT_DEBUGGER).'
};
const armForthRegisters = {
  FW: 'r9', FIP: 'r10', TOS: 'r7', DSP: 'r8', RSP: 'sp', UP: 'r11', DBG: 'r6', DEBUG: 'r6'
};
const rvForthRegisters = {
  FW: 's1 (x9)', FIP: 's2 (x18)', TOS: 's3 (x19)', DSP: 's4 (x20)',
  RSP: 's5 (x21)', UP: 's6 (x22)', DBG: 's7 (x23)', DEBUG: 's7 (x23)'
};

function makeForthRegisterHoverMap(mapping) {
  const hovers = {};
  for (const [name, native] of Object.entries(mapping)) {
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
const armForthRegisterHovers = makeForthRegisterHoverMap(armForthRegisters);
const rvForthRegisterHovers = makeForthRegisterHoverMap(rvForthRegisters);

function makeProvider(table, architecture, forthRegisters = {}, directives = {}) {
  // Assembly hover resolution is ordered: directives, Forth register aliases,
  // then architecture instructions (including ARM suffix variants).
  return {
    provideHover(document, position) {
      const range = document.getWordRangeAtPosition(position, /\.?[A-Za-z0-9_][A-Za-z0-9_.]*/);
      if (!range) return;
      const rawToken = document.getText(range).toLowerCase();
      const directive = directives[rawToken];
      if (directive) {
        const [format, description] = directive;
        const markdown = new vscode.MarkdownString();
        markdown.appendMarkdown(`**${rawToken}** · ${architecture} assembler directive\n\n\`${format}\`\n\n${description}`);
        markdown.isTrusted = false;
        return new vscode.Hover(markdown, range);
      }
      const token = rawToken.replace(/\./g, '');
      const forthRegister = forthRegisters[token];
      if (forthRegister) {
        const markdown = new vscode.MarkdownString();
        if (forthRegister.isAlias) {
          markdown.appendMarkdown(`**${forthRegister.name}** · AmForth ${architecture} register\n\nMaps to \`${forthRegister.native}\`.\n\n${forthRegister.role}`);
        } else {
          markdown.appendMarkdown(`**${token.toUpperCase()}** · AmForth ${architecture} register\n\nForth alias: \`${forthRegister.name}\`\n\n${forthRegister.role}`);
        }
        markdown.isTrusted = false;
        return new vscode.Hover(markdown, range);
      }
      let info = table[token];
      if (architecture === 'ARM' && !info) {
        const branch = token.match(/^b(eq|ne|cs|hs|cc|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le)$/);
        if (branch) info = table.b;
        if (!info) {
          const base = token.replace(/s(?:(?:eq|ne|cs|hs|cc|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le))?$/, '');
          info = table[base];
        }
      }
      if (!info) return;
      const md = new vscode.MarkdownString();
      md.appendMarkdown(`**${info[0]}**  \n\`${token.toUpperCase()}\` · ${architecture}\n\n${info[1]}`);
      const details = instructionDetails(token, architecture);
      if (details) {
        md.appendMarkdown(`\n\n**Instruction format**  \n\`${details.format}\`\n\n**Addressing modes**  \n${details.addressing}`);
      }
      md.appendMarkdown(architecture === 'ARM' ? '\n\n*Cortex-M3 Thumb/Thumb-2 instruction set.*' : '\n\n*RV32I base, common M/Zicsr instructions, and assembler pseudoinstructions.*');
      md.isTrusted = false;
      return new vscode.Hover(md, range);
    }
  };
}

function instructionDetails(token, architecture) {
  if (architecture === 'ARM') {
    if (/^(ldr|str)(b|h|sb|sh)?$/.test(token)) {
      return {
        format: `${token.toUpperCase()} Rt, [Rn{, offset}]{!}  |  ${token.toUpperCase()} Rt, [Rn], offset`,
        addressing: 'Base register with no offset, immediate offset, or register offset (optionally shifted where supported); pre-index with `!` updates the base before access, post-index updates it after. Thumb encoding and offset limits vary by load/store size.'
      };
    }
    if (/^(ldm|stm|push|pop)$/.test(token)) {
      return {
        format: 'LDM/STM Rn{!}, {register-list}  |  PUSH/POP {register-list}',
        addressing: 'Multiple-register transfer from/to consecutive words; LDM/STM use the base register and optional write-back. PUSH/POP use the stack pointer.'
      };
    }
    if (/^(b|bl|blx|bx|cbz|cbnz)$/.test(token) || /^b(eq|ne|cs|hs|cc|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le)$/.test(token)) {
      return {
        format: 'B{cond} label  |  BL label  |  BX/BLX Rm  |  CBZ/CBNZ Rn, label',
        addressing: 'PC-relative label for B/BL/CBZ/CBNZ; register target for BX/BLX. Branch ranges and condition suffix availability depend on the Thumb encoding.'
      };
    }
    if (/^(adr)$/.test(token)) {
      return { format: 'ADR Rd, label', addressing: 'PC-relative address formed from the aligned program counter and an immediate offset.' };
    }
    if (/^(mrs|msr)$/.test(token)) {
      return { format: 'MRS Rd, special-register  |  MSR special-register, Rn', addressing: 'Register transfer to or from an APSR/IPSR/MSP/PSP-style special register; accepted registers depend on privilege and instruction form.' };
    }
    if (/^(dmb|dsb|isb)$/.test(token)) {
      return { format: `${token.toUpperCase()} [option]`, addressing: 'Optional barrier option; no data-memory addressing mode.' };
    }
    if (/^(svc|bkpt|cpsid|cpsie|it|wfe|wfi|sev|yield|nop)$/.test(token)) {
      return { format: 'Instruction-specific immediate, condition, or no operand', addressing: 'No data-memory addressing mode.' };
    }
    if (/^(bfc|bfi|sbfx|ubfx)$/.test(token)) {
      return { format: 'BFC Rd, #lsb, #width  |  BFI Rd, Rn, #lsb, #width  |  SBFX/UBFX Rd, Rn, #lsb, #width', addressing: 'Register operands with immediate bit position and width; no memory addressing.' };
    }
    if (/^(clz|rev|rev16|revsh|sxtb|sxth)$/.test(token)) {
      return { format: `${token.toUpperCase()} Rd, Rm`, addressing: 'Register operands only; no memory addressing.' };
    }
    if (/^(mla|mls)$/.test(token)) {
      return { format: `${token.toUpperCase()} Rd, Rn, Rm, Ra`, addressing: 'Register operands only; no memory addressing.' };
    }
    if (/^(sdiv|udiv|mul)$/.test(token)) {
      return { format: `${token.toUpperCase()} Rd, Rn, Rm`, addressing: 'Register operands only; no memory addressing.' };
    }
    if (/^(pkhbt)$/.test(token)) {
      return { format: 'PKHBT Rd, Rn, Rm{, LSL #imm}', addressing: 'Register operands with optional immediate shift; no memory addressing.' };
    }
    if (/^(cmp|cmn|tst)$/.test(token)) {
      return { format: `${token.toUpperCase()} Rn, Operand2`, addressing: 'Operand2 is an immediate or a register, optionally shifted (shift forms vary by instruction and encoding); no memory access.' };
    }
    if (/^(adc|add|and|asr|bic|eor|lsl|lsr|mov|mvn|orr|ror|rsb|sbc|sub)$/.test(token)) {
      return { format: `${token.toUpperCase()}{S} Rd, Rn, Operand2  |  ${token.toUpperCase()}{S} Rd, Operand2`, addressing: 'Operand2 can be an immediate or a register, optionally shifted (LSL/LSR/ASR/ROR); exact forms depend on the instruction and Thumb encoding. No memory addressing.' };
    }
  } else {
    if (token === 'li') return { format: 'LI rd, immediate', addressing: 'Immediate operand; the assembler chooses one or more instructions to construct the value.' };
    if (token === 'la') return { format: 'LA rd, symbol', addressing: 'Symbol address. Common non-PIC expansion is PC-relative `auipc` + `addi`; PIC mode may load the address from the GOT.' };
    if (token === 'lla') return { format: 'LLA rd, local-symbol', addressing: 'Local symbol address via a PC-relative `auipc` + `addi` relocation pair.' };
    if (token === 'lga') return { format: 'LGA rd, global-symbol', addressing: 'Global symbol address via the GOT, commonly `auipc` + load; exact expansion is toolchain and code-model dependent.' };
    if (/^(nop|mv|not|neg|seqz|snez|sltz|sgtz)$/.test(token)) {
      const formats = { nop: 'NOP', mv: 'MV rd, rs', not: 'NOT rd, rs', neg: 'NEG rd, rs', seqz: 'SEQZ rd, rs', snez: 'SNEZ rd, rs', sltz: 'SLTZ rd, rs', sgtz: 'SGTZ rd, rs' };
      return { format: formats[token], addressing: 'Register operands only; expands to an RV32I base instruction (no memory addressing).' };
    }
    if (token === 'sgt') return { format: 'SGT rd, rs, rt', addressing: 'Register operands only; expands to `slt rd, rt, rs` with the comparison operands reversed.' };
    if (/^(beqz|bnez|blez|bgez|bltz|bgtz)$/.test(token)) return { format: `${token.toUpperCase()} rs, label`, addressing: 'PC-relative branch target; compares rs with x0. The assembler maps it to a base conditional branch.' };
    if (/^(ble|bgt|bleu|bgtu)$/.test(token)) return { format: `${token.toUpperCase()} rs, rt, label`, addressing: 'PC-relative branch target; expands to the corresponding BLT/BGE (or unsigned) instruction with operands reversed.' };
    if (token === 'j') return { format: 'J label', addressing: 'PC-relative unconditional jump; expands to `jal x0, label` and does not save a return address.' };
    if (token === 'jr') return { format: 'JR rs', addressing: 'Register-indirect jump; expands to `jalr x0, 0(rs)`.' };
    if (token === 'ret') return { format: 'RET', addressing: 'Register-indirect jump through `ra`; expands to `jalr x0, 0(ra)`.' };
    if (token === 'call') return { format: 'CALL symbol  |  CALL rd, symbol', addressing: 'Far PC-relative call using `auipc` + `jalr` and a call relocation. The default link register is `ra`; the two-operand form selects rd.' };
    if (token === 'tail') return { format: 'TAIL symbol', addressing: 'Far PC-relative tail jump using `auipc` + `jalr x0`; the assembler uses a scratch register, commonly `t1`.' };
    if (token === 'jump') return { format: 'JUMP symbol, rt', addressing: 'Far PC-relative jump using `auipc` + `jalr x0`, with rt supplied as the scratch register.' };
    if (/^(lb|lh|lw|lbu|lhu|sb|sh|sw)$/.test(token)) {
      return {
        format: /^(sb|sh|sw)$/.test(token) ? `${token.toUpperCase()} rs2, offset(rs1)` : `${token.toUpperCase()} rd, offset(rs1)`,
        addressing: 'Base register plus signed 12-bit immediate offset. RV32I has no indexed, pre-increment, or post-increment load/store mode.'
      };
    }
    if (/^(beq|bne|blt|bge|bltu|bgeu)$/.test(token)) {
      return { format: `${token.toUpperCase()} rs1, rs2, label`, addressing: 'PC-relative branch target encoded as a signed offset; no data-memory addressing.' };
    }
    if (token === 'jal') return { format: 'JAL rd, label', addressing: 'PC-relative signed offset target; `j label` is the assembler pseudoinstruction with rd=x0.' };
    if (token === 'jalr') return { format: 'JALR rd, offset(rs1)', addressing: 'Register-indirect target: rs1 plus signed 12-bit immediate, with target bit 0 cleared. `ret` and `jr` are aliases.' };
    if (/^(lui|auipc)$/.test(token)) return { format: `${token.toUpperCase()} rd, imm20`, addressing: '20-bit upper immediate; AUIPC adds it to the PC, while LUI places it in the upper bits.' };
    if (/^(csrrw|csrrs|csrrc)$/.test(token)) return { format: `${token.toUpperCase()} rd, csr, rs1`, addressing: 'CSR register form: CSR is addressed by a 12-bit CSR number; rs1 supplies the value or bit mask.' };
    if (/^(csrrwi|csrrsi|csrrci)$/.test(token)) return { format: `${token.toUpperCase()} rd, csr, zimm`, addressing: 'CSR immediate form: CSR is addressed by a 12-bit CSR number; zimm is a 5-bit unsigned immediate.' };
    if (/^(fence|fencei|ecall|ebreak)$/.test(token)) return { format: token === 'fence' ? 'FENCE pred, succ' : token.toUpperCase(), addressing: 'No data-memory addressing operand.' };
    if (/^(addi|slti|sltiu|xori|ori|andi|slli|srli|srai)$/.test(token)) {
      return { format: `${token.toUpperCase()} rd, rs1, imm`, addressing: 'Register plus immediate. Arithmetic immediates are signed 12-bit; shift instructions use an encoded 5-bit shift amount.' };
    }
    if (/^(add|sub|sll|slt|sltu|xor|srl|sra|or|and|mul|mulh|mulhsu|mulhu|div|divu|rem|remu)$/.test(token)) {
      return { format: `${token.toUpperCase()} rd, rs1, rs2`, addressing: 'Register-register operands only; no data-memory addressing.' };
    }
  }
  return undefined;
}

function parseForthToc(contents, tocUri) {
  const words = new Map();
  for (const originalLine of contents.split(/\r?\n/)) {
    const definition = originalLine.match(/^\s*[A-Za-z_]+\s+"([^"]+)"/);
    if (!definition) continue;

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

    const blockComment = line.match(/\/\*\s*(.*?)\s*\*\//);
    const hashComment = blockComment ? undefined : line.match(/\s#\s*(.*)$/);
    const comment = blockComment ? blockComment[1].trim() : hashComment ? hashComment[1].trim() : '';
    const signatureMatch = comment.match(/^((?:\([^)]*\)\s*)+)(.*)$/);
    const signature = signatureMatch ? signatureMatch[1].trim() : '';
    const description = signatureMatch ? signatureMatch[2].trim() : comment;
    const word = definition[1];
    // The symbol is the first field after the word and comma. Match the
    // original row because comments may appear before `@ path:line`.
    const symbol = originalLine.match(/,\s*([^\s,@]+)/)?.[1];
    const entry = { word, symbol, location, tocUri, type: originalLine.match(/^\s*([A-Za-z_]+)/)?.[1]?.toUpperCase() || '', signature, description };
    const key = word.toLowerCase();
    const previous = words.get(key);
    const completeness = value => Number(!!value.signature) + Number(!!value.description);
    if (!previous || completeness(entry) > completeness(previous)) words.set(key, entry);
  }
  return words;
}

function parseAmforthSymbols(contents) {
  const symbols = new Map();
  for (const line of contents.split(/\r?\n/)) {
    // GNU objdump --syms: address, flags, section, size, name.
    const match = line.match(/^(0x)?([0-9a-f]+)\s+(\S+)\s+(\S+)\s+(0x)?([0-9a-f]+)\s+(\S+)$/i);
    if (!match || match[7].startsWith('.')) continue;
    const [, addressPrefix, addressValue, flags, section, sizePrefix, sizeValue, name] = match;
    const address = `${addressPrefix || ''}${addressValue}`;
    const size = `${sizePrefix || ''}${sizeValue}`;
    symbols.set(name.toLowerCase(), { name, address, flags, section, size });
  }
  return symbols;
}

function makeSymbolProvider(context) {
  // Resolve generated symbols relative to each source file, so nested firmware
  // trees can use their nearest build/amforth.sym independently.
  const symGlob = '**/build/amforth.sym';
  const cachedSymbols = new Map();
  const loading = new Map();
  const invalidate = uri => {
    if (!uri) return;
    cachedSymbols.delete(uri.fsPath);
    loading.delete(uri.fsPath);
  };
  const watcher = vscode.workspace.createFileSystemWatcher(symGlob);
  watcher.onDidCreate(invalidate);
  watcher.onDidChange(invalidate);
  watcher.onDidDelete(invalidate);
  context.subscriptions.push(watcher);

  async function findNearestSymbolsFile(document) {
    if (!document.uri || document.uri.scheme !== 'file') return undefined;
    let directory = path.dirname(document.uri.fsPath);
    while (true) {
      const candidate = vscode.Uri.file(path.join(directory, 'build', 'amforth.sym'));
      try {
        await vscode.workspace.fs.stat(candidate);
        return candidate;
      } catch { /* Keep walking toward the workspace root. */ }
      const parent = path.dirname(directory);
      if (parent === directory) return undefined;
      directory = parent;
    }
  }

  async function getSymbols(document) {
    const uri = await findNearestSymbolsFile(document);
    if (!uri) return new Map();
    const key = uri.fsPath;
    if (cachedSymbols.has(key)) return cachedSymbols.get(key);
    if (!loading.has(key)) {
      loading.set(key, vscode.workspace.fs.readFile(uri)
        .then(bytes => {
          const symbols = parseAmforthSymbols(Buffer.from(bytes).toString('utf8'));
          cachedSymbols.set(key, symbols);
          return symbols;
        })
        .catch(() => new Map())
        .finally(() => loading.delete(key)));
    }
    return loading.get(key);
  }

  return {
    async provideHover(document, position) {
      const range = document.getWordRangeAtPosition(position, /[A-Za-z_.$][\w.$]*/);
      if (!range) return;
      const entry = (await getSymbols(document)).get(document.getText(range).toLowerCase());
      if (!entry) return;
      const markdown = new vscode.MarkdownString();
      markdown.appendMarkdown(`**${entry.name}** · AmForth symbol`);
      markdown.appendCodeblock(`Address: ${entry.address.startsWith('0x') ? entry.address : `0x${entry.address}`}\nSection: ${entry.section}\nSize: ${entry.size.startsWith('0x') ? entry.size : `0x${entry.size}`}\nFlags: ${entry.flags}`, 'text');
      markdown.isTrusted = false;
      return new vscode.Hover(markdown, range);
    },
    getSymbols
  };
}

function makeForthProvider(context, symbolProvider) {
  // Prefer the nearest generated TOC so board-specific files use their own
  // dictionary. If a shared source has no ancestor build directory, fall back
  // to one workspace TOC below; its shared-word locations are still useful.
  const tocGlob = '**/amforth.toc';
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
  const invalidate = uri => {
    if (uri) {
      // Drop both a completed parse and an in-flight parse for the changed TOC.
      cachedWords.delete(uri.fsPath);
      loading.delete(uri.fsPath);
    }
    // A newly created/deleted TOC can change which file is nearest for many
    // directories, so invalidate path decisions and the shared fallback too.
    nearestTocCache.clear();
  };
  const watcher = vscode.workspace.createFileSystemWatcher(tocGlob);
  watcher.onDidCreate(invalidate);
  watcher.onDidChange(invalidate);
  watcher.onDidDelete(invalidate);
  context.subscriptions.push(watcher);

  async function getWords(document) {
    const uri = await findNearestTocFile(document);
    if (!uri) return new Map();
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
      for (const relativePath of ['build/amforth.toc', 'amforth.toc']) {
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

  async function findTocEntry(document, token) {
    const words = await getWords(document);
    let index = lookupCache.get(words);
    if (!index) {
      // Build a reverse index once per parsed TOC. Hover and F12 can then find
      // either the word or any generated label by direct map lookup.
      index = new Map();
      for (const entry of words.values()) {
        for (const name of namesForEntry(entry)) {
          if (!index.has(name.toLowerCase())) index.set(name.toLowerCase(), entry);
        }
      }
      lookupCache.set(words, index);
    }
    return index.get(token.toLowerCase());
  }

  function appendTocLocation(markdown, entry) {
    if (!entry?.location) return;
    const { uri, range } = entry.location;
    const workspaceFolder = entry.tocUri && vscode.workspace.getWorkspaceFolder(entry.tocUri);
    const basePath = workspaceFolder?.uri.fsPath || (entry.tocUri ? path.dirname(entry.tocUri.fsPath) : path.dirname(uri.fsPath));
    const relativePath = path.relative(basePath, uri.fsPath);
    markdown.appendMarkdown(`\n\nSource: \`${relativePath}:${range.start.line + 1}\``);
  }

  return {
    async provideDefinition(document, position) {
      const range = document.getWordRangeAtPosition(position, /[A-Za-z_.$][\w.$]*/);
      if (!range) return;
      const token = document.getText(range).toLowerCase();
      const entry = await findTocEntry(document, token);
      return entry?.location;
    },
    async provideHover(document, position) {
      const range = document.getWordRangeAtPosition(position, /[^\s()[\]{}"'`]+/);
      if (!range) return;
      const beforeToken = document.lineAt(range.start.line).text.slice(0, range.start.character);
      if (/(?:^|\s)symbol\s+$/i.test(beforeToken)) {
        const entry = (await symbolProvider.getSymbols(document)).get(document.getText(range).toLowerCase());
        if (entry) {
          const markdown = new vscode.MarkdownString();
          markdown.appendMarkdown(`**${entry.name}** · AmForth assembler symbol`);
          markdown.appendCodeblock(`Address: ${entry.address.startsWith('0x') ? entry.address : `0x${entry.address}`}\nSection: ${entry.section}\nSize: ${entry.size.startsWith('0x') ? entry.size : `0x${entry.size}`}\nFlags: ${entry.flags}`, 'text');
          markdown.appendMarkdown('\n\nResolved for transpilation by `symbol`.');
          appendTocLocation(markdown, await findTocEntry(document, entry.name));
          markdown.isTrusted = false;
          return new vscode.Hover(markdown, range);
        }
      }
      const token = document.getText(range);
      const entry = await findTocEntry(document, token) || (await getWords(document)).get(token.toLowerCase());
      if (!entry) return;
      const markdown = new vscode.MarkdownString();
      markdown.appendMarkdown(`**${entry.word}**`);
      if (entry.signature) markdown.appendMarkdown(`  \n\`${entry.signature}\``);
      if (entry.description) markdown.appendMarkdown(`\n\n${entry.description}`);
      appendTocLocation(markdown, entry);
      markdown.isTrusted = false;
      return new vscode.Hover(markdown, range);
    },
    async provideCompletionItems(document, position) {
      const line = document.lineAt(position.line).text;
      const beforeCursor = line.slice(0, position.character);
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
      const range = document.getWordRangeAtPosition(position, /[^\s()[\]{}"'`]+/);
      const prefix = range
        ? document.getText(new vscode.Range(range.start, position)).toLowerCase()
        : '';
      const entries = [...(await getWords(document)).values()]
        .filter(entry => entry.word.toLowerCase().startsWith(prefix))
        .sort((a, b) => a.word.localeCompare(b.word));
      return entries.map(entry => {
        let kind = vscode.CompletionItemKind.Function;
        if (/^(?:ENV_)?CONSTANT$/.test(entry.type)) kind = vscode.CompletionItemKind.Constant;
        else if (/^(?:D|N)?VARIABLE$|^(?:D)?VALUE$|^USER$/.test(entry.type)) kind = vscode.CompletionItemKind.Variable;
        else if (/^(?:CODE)?ALIAS$/.test(entry.type)) kind = vscode.CompletionItemKind.Reference;
        const item = new vscode.CompletionItem(entry.word, kind);
        item.filterText = entry.word;
        item.range = range || new vscode.Range(position, position);
        if (entry.signature) item.detail = entry.signature;
        if (entry.description) item.documentation = entry.description;
        return item;
      });
    }
  };
}

const armConditions = ['eq', 'ne', 'cs', 'hs', 'cc', 'lo', 'mi', 'pl', 'vs', 'vc', 'hi', 'ls', 'ge', 'lt', 'gt', 'le'];
const armRegisters = [
  ...Array.from({ length: 16 }, (_, index) => [`r${index}`, `General-purpose register R${index}.`]),
  ['sp', 'Stack pointer (R13).'], ['lr', 'Link register (R14).'], ['pc', 'Program counter (R15).'],
  ['ip', 'Intra-procedure-call scratch register (R12).'], ['fp', 'Frame pointer alias.'],
  ['sl', 'Stack limit register alias (R10).'], ['sb', 'Static base register alias (R9).'],
  ...Object.entries(armForthRegisters).map(([name, native]) => [name, forthRegisterRoles[name === 'DEBUG' ? 'DBG' : name], native]),
  ...['apsr', 'ipsr', 'epsr', 'xpsr', 'msp', 'psp', 'primask', 'basepri', 'faultmask', 'control']
    .map(name => [name, 'Cortex-M special-purpose register.'])
];
const rvRegisters = [
  ['zero', 'Hardwired zero (x0).'], ['ra', 'Return address (x1).'], ['sp', 'Stack pointer (x2).'],
  ['gp', 'Global pointer (x3).'], ['tp', 'Thread pointer (x4).'],
  ...Array.from({ length: 7 }, (_, index) => [`t${index}`, `Temporary register x${[5, 6, 7, 28, 29, 30, 31][index]}.`]),
  ...Array.from({ length: 12 }, (_, index) => [`s${index}`, `Saved register x${[8, 9, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27][index]}.`]),
  ...Array.from({ length: 8 }, (_, index) => [`a${index}`, `Argument/return register x${10 + index}.`]),
  ['fp', 'Frame pointer alias for s0 (x8).'],
  ...Object.entries(rvForthRegisters).map(([name, native]) => [name, forthRegisterRoles[name === 'DEBUG' ? 'DBG' : name], native]),
  ...Array.from({ length: 32 }, (_, index) => [`x${index}`, `Integer register x${index}.`])
];
const commonAssemblyDirectives = {
  '.align': ['.align alignment[, fill[, max]]', 'Pad the current section to an alignment boundary; `.align` semantics can vary by target.'],
  '.ascii': ['.ascii "string"[, "string"...]', 'Emit string bytes without adding a terminating NUL.'],
  '.asciz': ['.asciz "string"[, "string"...]', 'Emit NUL-terminated strings.'],
  '.balign': ['.balign bytes[, fill[, max]]', 'Align the location counter to a byte boundary, with optional fill and maximum skip.'],
  '.bss': ['.bss', 'Switch to the BSS section for zero-initialized data.'],
  '.byte': ['.byte expression[, expression...]', 'Emit one byte for each expression.'],
  '.data': ['.data', 'Switch to the data section.'],
  '.equ': ['.equ symbol, expression', 'Define a symbol as an absolute expression (global).'],
  '.eqv': ['.eqv symbol, expression', 'Define a symbol as an absolute expression (local to the file).'],
  '.extern': ['.extern symbol[, symbol...]', 'Declare symbols that are defined in another object file.'],
  '.global': ['.global symbol[, symbol...]', 'Make symbols visible to the linker.'],
  '.globl': ['.globl symbol[, symbol...]', 'Alias for `.global`; make symbols visible to the linker.'],
  '.include': ['.include "filename"', 'Insert another assembly source file at this location.'],
  '.macro': ['.macro name [parameters...]', 'Begin a macro definition; terminate its body with `.endm`.'],
  '.section': ['.section name[, "flags"[, @type]]', 'Switch to or create a named section.'],
  '.set': ['.set symbol, expression', 'Set a symbol to an expression; it may be reassigned.'],
  '.size': ['.size symbol, expression', 'Set the size recorded for a symbol.'],
  '.space': ['.space size[, fill]', 'Advance by a number of bytes, optionally filling them with a value.'],
  '.string': ['.string "string"[, "string"...]', 'Emit strings with a terminating NUL byte.'],
  '.text': ['.text', 'Switch to the text section.'],
  '.type': ['.type symbol, @function|@object', 'Set a symbol’s type in the object symbol table.'],
  '.word': ['.word expression[, expression...]', 'Emit target-sized word values.'],
};
const assemblyDirectives = {
  ARM: {
    ...commonAssemblyDirectives,
    '.end': ['.end', 'Mark the end of the assembly source file.'],
    '.cpu': ['.cpu name', 'Select the target processor for assembly.'],
    '.hword': ['.hword expression[, expression...]', 'Emit 16-bit values.'],
    '.ltorg': ['.ltorg', 'Emit the pending literal pool at the current location.'],
    '.thumb': ['.thumb', 'Assemble subsequent instructions in Thumb mode.'],
    '.thumb_func': ['.thumb_func [symbol]', 'Mark a symbol as a Thumb function entry point.'],
  },
  'RISC-V': {
    ...commonAssemblyDirectives,
    '.2byte': ['.2byte expression[, expression...]', 'Emit 16-bit values.'],
    '.4byte': ['.4byte expression[, expression...]', 'Emit 32-bit values.'],
    '.8byte': ['.8byte expression[, expression...]', 'Emit 64-bit values.'],
    '.attribute': ['.attribute tag, value', 'Record a RISC-V object-file attribute.'],
    '.comm': ['.comm symbol, length[, alignment]', 'Declare a common symbol with the requested size and optional alignment.'],
    '.double': ['.double expression[, expression...]', 'Emit double-precision floating-point values.'],
    '.dword': ['.dword expression[, expression...]', 'Emit 64-bit values.'],
    '.float': ['.float expression[, expression...]', 'Emit single-precision floating-point values.'],
    '.half': ['.half expression[, expression...]', 'Emit 16-bit values.'],
    '.insn': ['.insn format, fields...', 'Encode an instruction from its RISC-V format and fields.'],
    '.long': ['.long expression[, expression...]', 'Emit 32-bit values.'],
    '.option': ['.option option', 'Set a RISC-V assembler option, such as `rvc` or `norvc`.'],
    '.p2align': ['.p2align exponent[, fill[, max]]', 'Align to a boundary of 2 raised to the exponent bytes.'],
    '.quad': ['.quad expression[, expression...]', 'Emit 64-bit values.'],
    '.zero': ['.zero size[, fill]', 'Emit the requested number of zero or fill bytes.'],
  }
};

function getAssemblyInstructionNames(table, architecture) {
  const names = new Set(Object.keys(table).filter(name => name !== 'm'));
  if (architecture === 'ARM') {
    for (const suffix of armConditions) names.add(`b${suffix}`);
    for (const mode of ['ia', 'ib', 'da', 'db']) {
      names.add(`ldm${mode}`);
      names.add(`stm${mode}`);
    }
    for (const base of ['adc', 'add', 'and', 'asr', 'bic', 'eor', 'lsl', 'lsr', 'mov', 'mvn', 'orr', 'ror', 'rsb', 'sbc', 'sub']) {
      names.add(`${base}s`);
    }
    for (const length of [1, 2, 3]) {
      for (const mask of Array.from({ length: 2 ** length }, (_, value) => value.toString(2).padStart(length, '0').replace(/0/g, 't').replace(/1/g, 'e'))) {
        names.add(`it${mask}`);
      }
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

function getAssemblyInstructionInfo(table, architecture, mnemonic) {
  if (table[mnemonic]) return table[mnemonic];
  if (architecture !== 'ARM') return undefined;
  if (/^b(?:eq|ne|cs|hs|cc|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le)$/.test(mnemonic)) return table.b;
  const multiple = mnemonic.match(/^(ldm|stm)(?:ia|ib|da|db)$/);
  if (multiple) return table[multiple[1]];
  const it = mnemonic.match(/^it[te]{1,3}$/);
  if (it) return table.it;
  const flagVariant = mnemonic.match(/^(.+)s$/);
  return flagVariant ? table[flagVariant[1]] : undefined;
}

function makeAssemblyCompletionProvider(table, architecture, symbolProvider) {
  // The mnemonic position offers instructions/directives. Once operands begin,
  // offer registers or branch labels/symbols based on the mnemonic and commas.
  const instructions = getAssemblyInstructionNames(table, architecture);
  const registers = architecture === 'ARM' ? armRegisters : rvRegisters;
  const directives = assemblyDirectives[architecture];
  const branchOps = architecture === 'ARM'
    ? new Set(['b', 'bl', 'blx', 'cbz', 'cbnz', ...armConditions.map(suffix => `b${suffix}`)])
    : new Set(['j', 'jal', 'call', 'tail', 'jump', 'beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu', 'beqz', 'bnez', 'blez', 'bgez', 'bltz', 'bgtz', 'ble', 'bgt', 'bleu', 'bgtu']);

  return {
    async provideCompletionItems(document, position) {
      const line = document.lineAt(position.line).text;
      const beforeCursor = line.slice(0, position.character);
      if (/^\s*(?:#|\/\/|@|;)/.test(beforeCursor)) return [];
      const currentWord = beforeCursor.match(/[A-Za-z_.$][\w.$]*$/);
      const prefix = currentWord ? currentWord[0] : '';
      const replaceRange = currentWord
        ? new vscode.Range(position.line, position.character - prefix.length, position.line, position.character)
        : new vscode.Range(position, position);
      const trimmed = beforeCursor.trimStart();
      const firstToken = trimmed.match(/^([A-Za-z_.][\w.]*)/);
      const mnemonic = firstToken ? firstToken[1].toLowerCase() : '';
      const hasOperandArea = !!firstToken && /^\s/.test(trimmed.slice(firstToken[0].length));

      if (hasOperandArea && prefix.startsWith('.')) return [];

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

      if (hasOperandArea) {
        const commaCount = (trimmed.match(/,/g) || []).length;
        const isBranchTarget = branchOps.has(mnemonic) && (
          (architecture === 'ARM' && ['b', 'bl'].includes(mnemonic) && commaCount === 0) ||
          (architecture === 'ARM' && ['cbz', 'cbnz'].includes(mnemonic) && commaCount >= 1) ||
          (architecture === 'RISC-V' && ['j', 'tail'].includes(mnemonic) && commaCount === 0) ||
          (architecture === 'RISC-V' && ['jal', 'call'].includes(mnemonic) && commaCount <= 1) ||
          (architecture === 'RISC-V' && mnemonic === 'jump' && commaCount === 0) ||
          (architecture === 'RISC-V' && ['beqz', 'bnez', 'blez', 'bgez', 'bltz', 'bgtz'].includes(mnemonic) && commaCount >= 1) ||
          (architecture === 'RISC-V' && ['beq', 'bne', 'blt', 'bge', 'bltu', 'bgeu', 'ble', 'bgt', 'bleu', 'bgtu'].includes(mnemonic) && commaCount >= 2)
        );
        if (isBranchTarget) {
          const labels = new Set();
          for (const match of document.getText().matchAll(/^\s*([A-Za-z_.$][\w.$]*):/gm)) labels.add(match[1]);
          for (const label of labels) add(label, vscode.CompletionItemKind.Reference, 'Label');
          for (const entry of (await symbolProvider.getSymbols(document)).values()) addSymbol(entry);
        } else {
          for (const [name, description, native] of registers) {
            const registerText = architecture === 'RISC-V' && native ? native.split(' ')[0] : undefined;
            add(name, vscode.CompletionItemKind.Variable, native ? `AmForth register → ${native}` : 'Register', description, registerText);
          }
          for (const entry of (await symbolProvider.getSymbols(document)).values()) addSymbol(entry);
        }
        return items;
      }

      for (const name of instructions) {
        const info = getAssemblyInstructionInfo(table, architecture, name);
        const details = instructionDetails(name, architecture);
        add(name, vscode.CompletionItemKind.Function, details?.format || '', info?.[1] || info?.[0] || 'Assembly instruction.');
      }
      for (const [directive, [format, description]] of Object.entries(directives)) {
        add(directive, vscode.CompletionItemKind.Keyword, format, description);
      }
      return items;
    }
  };
}

function makeMacroProvider(context, architecture) {
  // Workspace macros power completion, hover, and semantic highlighting. Keep
  // architecture-specific files out of the other architecture's macro set.
  const glob = '**/macros.inc';
  let cache;
  let pending;
  const invalidate = () => { cache = undefined; pending = undefined; };
  const watcher = vscode.workspace.createFileSystemWatcher(glob);
  watcher.onDidCreate(invalidate);
  watcher.onDidChange(invalidate);
  watcher.onDidDelete(invalidate);
  context.subscriptions.push(watcher);

  async function getMacros() {
    if (cache) return cache;
    if (!pending) pending = (async () => {
      const files = await vscode.workspace.findFiles(glob, '**/{.git,node_modules}/**');
      const result = new Map();
      for (const uri of files.sort((a, b) => a.fsPath.localeCompare(b.fsPath))) {
        const path = uri.fsPath.replace(/\\/g, '/').toLowerCase();
        if ((path.includes('/arm/') && architecture !== 'ARM') || (path.includes('/rv/') && architecture !== 'RISC-V')) continue;
        try {
          const text = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
          const lines = text.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            const match = lines[i].match(/^\s*\.macro\s+([A-Za-z_.$][\w.$]*)(.*)$/i);
            if (!match) continue;
            const name = match[1];
            const args = match[2].replace(/(?:\/\/|#|@|;)\s*.*$/, '').trim();
            let description = lines[i].match(/(?:\/\/|#|@|;)\s*(.*)$/)?.[1]?.trim() || '';
            if (!description) {
              for (let j = i - 1; j >= 0 && j >= i - 3; j--) {
                const comment = lines[j].match(/^\s*(?:\/\/|#|@|;)\s*(.*)$/);
                if (comment && comment[1].trim()) { description = comment[1].trim(); break; }
                if (lines[j].trim()) break;
              }
            }
            const entry = { name, args, description, source: uri.fsPath };
            const key = name.toLowerCase();
            if (!result.has(key) || /\/core\/macros\.inc$/i.test(result.get(key).source)) result.set(key, entry);
          }
        } catch { /* A source file may disappear while the workspace is changing. */ }
      }
      cache = result;
      return cache;
    })().catch(error => { pending = undefined; throw error; });
    return pending;
  }

  const legend = new vscode.SemanticTokensLegend(['function']);
  function tokens(document, range) {
    return getMacros().then(macros => {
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
      const entry = (await getMacros()).get(document.getText(range).toLowerCase());
      if (!entry) return;
      const md = new vscode.MarkdownString(`**${entry.name}** · AmForth macro`);
      md.appendCodeblock(`.macro ${entry.name}${entry.args ? ` ${entry.args}` : ''}`, architecture === 'ARM' ? 'arm' : 'riscv');
      if (entry.description) md.appendMarkdown(entry.description);
      md.isTrusted = false;
      return new vscode.Hover(md, range);
    },
    provideCompletionItems: async (document, position) => {
      const line = document.lineAt(position.line).text.slice(0, position.character);
      if (/^\s*(?:#|\/\/|@|;)/.test(line)) return [];
      const match = line.match(/[A-Za-z_.$][\w.$]*$/);
      const prefix = match ? match[0] : '';
      const range = match ? new vscode.Range(position.line, position.character - prefix.length, position.line, position.character) : new vscode.Range(position, position);
      return [...(await getMacros()).values()].filter(entry => entry.name.toLowerCase().startsWith(prefix.toLowerCase())).map(entry => {
        const item = new vscode.CompletionItem(entry.name, vscode.CompletionItemKind.Function);
        item.range = range;
        item.filterText = entry.name;
        item.detail = `.macro ${entry.name}${entry.args ? ` ${entry.args}` : ''}`;
        if (entry.description) item.documentation = entry.description;
        return item;
      });
    },
    provideDocumentSemanticTokens: document => tokens(document, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length))),
    provideDocumentRangeSemanticTokens: (document, range) => tokens(document, range)
  };
}

function makeRvForthRegisterInlayProvider() {
  // Native RISC-V registers also used by the Forth engine are annotated with
  // their Forth aliases; mask comments and literals before searching the text.
  const aliasesByNativeRegister = {};
  for (const [alias, mappedRegisters] of Object.entries(rvForthRegisters)) {
    const nativeRegisters = mappedRegisters.match(/\b(?:s\d+|x\d+)\b/g) || [];
    for (const register of nativeRegisters) {
      const key = register.toLowerCase();
      if (!aliasesByNativeRegister[key]) aliasesByNativeRegister[key] = alias === 'DEBUG' ? 'DBG' : alias;
    }
  }
  const registerPattern = new RegExp(`\\b(?:${Object.keys(aliasesByNativeRegister).sort((a, b) => b.length - a.length).join('|')})\\b`, 'gi');
  const blank = text => text.replace(/[^\r\n]/g, ' ');

  return {
    provideInlayHints(document, range) {
      const source = document.getText();
      const code = source
        .replace(/\/\*[\s\S]*?\*\//g, blank)
        .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, blank)
        .replace(/(?:#|\/\/|;|@)[^\r\n]*/g, blank);
      const hints = [];
      for (const match of code.matchAll(registerPattern)) {
        const position = document.positionAt(match.index + match[0].length);
        if (position.line < range.start.line || position.line > range.end.line) continue;
        const alias = aliasesByNativeRegister[match[0].toLowerCase()];
        const hint = new vscode.InlayHint(position, `/${alias}`, vscode.InlayHintKind.Type);
        hint.paddingLeft = true;
        hint.tooltip = `AmForth Forth register ${alias}: ${forthRegisterRoles[alias]}`;
        hints.push(hint);
      }
      return hints;
    }
  };
}

function registerForthPassthroughDecorator(context) {
  // Style Forth { ... } and {{ ... }} pass-through contents in a uniform
  // subdued color distinct from regular comments.
  const decorationType = vscode.window.createTextEditorDecorationType({
    color: new vscode.ThemeColor('amforth32.passthroughForeground')
  });
  const tokenPattern = /\\[^\r\n]*|\([^)]*(?:\)|$)|(?:s|c|abort|\.)?"(?:\\.|[^"\\])*"|\bchar\s+\S+|\{\{([\s\S]*?)(?:\}\}|$)|\{([\s\S]*?)(?:\}|$)/gi;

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

function activate(context) {
  const passthroughDecorator = registerForthPassthroughDecorator(context);
  // File associations are configurable because many assembler files use generic
  // extensions. arm/ and rv/ path segments take precedence over the fallback.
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

  // Share workspace-backed symbol and dictionary providers across language
  // features, then register architecture-specific completion/help layers.
  const symbolProvider = makeSymbolProvider(context);
  const forthProvider = makeForthProvider(context, symbolProvider);
  const armCompletions = makeAssemblyCompletionProvider(arm, 'ARM', symbolProvider);
  const rvCompletions = makeAssemblyCompletionProvider(rv, 'RISC-V', symbolProvider);
  const armMacros = makeMacroProvider(context, 'ARM');
  const rvMacros = makeMacroProvider(context, 'RISC-V');
  context.subscriptions.push(
    vscode.languages.registerHoverProvider('amforth-arm-asm', armMacros),
    vscode.languages.registerHoverProvider('amforth-rv-asm', rvMacros),
    vscode.languages.registerCompletionItemProvider('amforth-arm-asm', armMacros, ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'),
    vscode.languages.registerCompletionItemProvider('amforth-rv-asm', rvMacros, ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'),
    vscode.languages.registerDocumentSemanticTokensProvider('amforth-arm-asm', armMacros, new vscode.SemanticTokensLegend(['function'])),
    vscode.languages.registerDocumentSemanticTokensProvider('amforth-rv-asm', rvMacros, new vscode.SemanticTokensLegend(['function'])),
    vscode.languages.registerHoverProvider('amforth-arm-asm', makeProvider(arm, 'ARM', armForthRegisterHovers, assemblyDirectives.ARM)),
    vscode.languages.registerHoverProvider('amforth-rv-asm', makeProvider(rv, 'RISC-V', rvForthRegisterHovers, assemblyDirectives['RISC-V'])),
    vscode.languages.registerHoverProvider('amforth-arm-asm', symbolProvider),
    vscode.languages.registerHoverProvider('amforth-rv-asm', symbolProvider),
    vscode.languages.registerHoverProvider('amforth-arm-asm', forthProvider),
    vscode.languages.registerHoverProvider('amforth-rv-asm', forthProvider),
    vscode.languages.registerCompletionItemProvider('amforth-arm-asm', armCompletions, ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_'),
    vscode.languages.registerCompletionItemProvider('amforth-rv-asm', rvCompletions, ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_'),
    vscode.languages.registerCompletionItemProvider('amforth-arm-asm', armCompletions, '.'),
    vscode.languages.registerCompletionItemProvider('amforth-rv-asm', rvCompletions, '.'),
    vscode.languages.registerInlayHintsProvider('amforth-rv-asm', makeRvForthRegisterInlayProvider()),
    vscode.languages.registerHoverProvider('amforth-forth', forthProvider),
    vscode.languages.registerDefinitionProvider('amforth-forth', forthProvider),
    vscode.languages.registerDefinitionProvider('amforth-arm-asm', forthProvider),
    vscode.languages.registerDefinitionProvider('amforth-rv-asm', forthProvider),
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
