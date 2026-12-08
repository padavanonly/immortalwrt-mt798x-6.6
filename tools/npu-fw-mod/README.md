# tools/npu-fw-mod — MT7988 NPU (TOPS) Xtensa Code-Cave Toolchain

Builds modified `tops-mgmt.img` and `tops-offload.img` images from read-only
stock firmware assets without altering the stock binaries in Git.

## Toolchain Pipeline

1. **Stage 1 (`clang --target=xtensa`)**: Compiles `cave_mgmt.c` or
   `cave_offload.c` with `-O2 -ffreestanding -fno-builtin -fno-pic` and
   `+windowed,+density` to Xtensa assembly.
2. **Stage 2 (`llvm-mc --triple=xtensa`)**: Assembles `.s` -> ELF `.o`.
3. **Relocation & ABI Guard (`build_mod_fw.py`)**:
   - Rejects `movsp` (>6 args / dynamic stack growth) and empty/non-empty
     `.data`/`.bss`/`.rodata` sections.
   - Places 4-byte-aligned `.literal` BEFORE `.text.entry` at `cave_va`
     (`0x4e10a000` for `mgmt`, `0x4e10c000` for `offload`), so literals are
     within negative `l32r` range and `entry_va = cave_va + len(.literal)`.
   - Accepts only `R_XTENSA_SLOT0_OP` (`l32r`) and `R_XTENSA_32` relocations.
   - Verifies relocated code via `llvm-mc --disassemble` (`entry`, `callx8`,
     `retw.n`, no `movsp`).
   - Patches `DRAM0` MISC handler pointer (`0x40000e1c` mgmt / `0x40000e84`
     offload, `cmd_id=4`) to `entry_va`, appends code cave to L2SRAM partition, and
     recomputes `part_hdr_crc`, `payload_crc`, and `hdr_crc`.

## MISC Extension Commands (`MBOX_AP2C{M,X}_CMD_MISC`)

- `0x80` (`MOD_PING`): returns `MOD1` (`0x4d4f4431`), ABI+role, `cave_va`, echoed XOR token.
- `0x81` (`MOD_READ32`): aligned 32-bit `memw` bus read of address in `msg2`, returned in `msg3`.
- `0x82` (`MOD_STAT_ECHO`): returns `MOD1`, original handler VA, XOR echo, `mdev`.
- All other commands forward via `callx8` to original handler (`0x4e106750` / `0x4e108254`).
