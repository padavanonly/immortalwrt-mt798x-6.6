#!/usr/bin/env python3
"""MT7988 NPU (TOPS) Xtensa Firmware Code-Cave Builder (Clang-21 multi-section pipeline).

Compiles C handlers for Xtensa windowed ISA using:
  1. clang --target=xtensa -O2 -ffreestanding -fno-builtin -fno-pic -fno-jump-tables ... -S
  2. llvm-mc --triple=xtensa --mattr=+windowed,+density,+timers1,+prid,+dcache,+rvector --filetype=obj

Supports:
  - Cached .literal*/.text*/.mod_rodata* in safe L2SRAM windows:
      * mgmt:    0x4E10A000..0x4E12BFFF (136 KiB)
      * offload: 0x4E10C000..0x4E113FFF (32 KiB)
  - Hardware-uncached shared .mod_state strictly at physical L2SRAM aliases:
      * mgmt:    0x0922C000..0x0922FFFF (16 KiB, outside mem_test 0x09235F80+)
      * offload: 0x09814000..0x09817FFF (16 KiB, outside RX rings 0x09818000+ & mem_test)
  - Strict enforcement: no unpinned .data/.bss/.rodata, no .mod_state reloc into 0x4E10xxxx,
    DRAM0 payload length invariant, no movsp, section-by-section disassembly checks,
    R_XTENSA_32 and R_XTENSA_SLOT0_OP (l32r op0=1, callx op0=5, j op0=6), optional
    3-byte non-FLIX RX pre-dispatch call8 hook at 0x4e105e9e (exact 65 bb 00 check).
"""

from __future__ import annotations

import argparse
import dataclasses
import os
import pathlib
import re
import struct
import subprocess
import tempfile
import zlib
from typing import Dict, List, Optional, Tuple

from elftools.elf.elffile import ELFFile

NPU_FW_MAGIC = 0x53504F54  # "TOPS" LE
NPU_FW_HDR_VER = 1
NPU_FW_HDR_LEN = 48
NPU_FW_MOD_FLAGS = 0x4D31  # "M1" tag ignored by stock valid_hdr(), checked by mtk_npu
NPU_PART_HDR_LEN = 16
NPU_NUM_PARTS = 4
PAYLOAD_ALIGNMENT = 32
L2SRAM_BASE_VA = 0x4E100000

PART_TYPE_IRAM0 = 0
PART_TYPE_DRAM0 = 1
PART_TYPE_L2SRAM = 2
PART_TYPE_METADATA = 3

R_XTENSA_32 = 1
R_XTENSA_SLOT0_OP = 20

HDR_STRUCT = struct.Struct("<IBBHIHHQIBBBBIIII")
PART_STRUCT = struct.Struct("<BBHIII")

XTENSA_MATTR = "+windowed,+density,+timers1,+prid,+dcache,+rvector"
PREFCTL_RSR_BYTES = b"\x20\x28\x03"
MEMCTL_RSR_BYTES = b"\x20\x61\x03"


@dataclasses.dataclass(frozen=True)
class RoleSpec:
    role_name: str
    role_id: int
    cave_va: int
    cave_max_end_va: int
    state_pa: int
    state_max_end_pa: int
    l2_phys_base: int
    logger_end_va: int
    dram0_ptr_off: int
    max_dram0_len: int
    orig_handler_va: int
    rx_hook_l2_off: Optional[int]
    rx_hook_orig_bytes: Optional[bytes]
    default_src: str


ROLE_SPECS: Dict[str, RoleSpec] = {
    "mgmt": RoleSpec(
        role_name="mgmt",
        role_id=0,
        cave_va=0x4E10A000,
        cave_max_end_va=0x4E12C000,
        state_pa=0x0922C000,
        state_max_end_pa=0x09230000,
        l2_phys_base=0x09200000,
        logger_end_va=0x4E1096B0,
        dram0_ptr_off=0x16CC - 0x8B0,  # cmd_id=4 MISC
        max_dram0_len=0x1074,
        orig_handler_va=0x4E106750,
        rx_hook_l2_off=None,
        rx_hook_orig_bytes=None,
        default_src="cave_mgmt.c",
    ),
    "offload": RoleSpec(
        role_name="offload",
        role_id=1,
        cave_va=0x4E10C000,
        cave_max_end_va=0x4E114000,
        state_pa=0x09814000,
        state_max_end_pa=0x09818000,
        l2_phys_base=0x09800000,
        logger_end_va=0x4E10B5D0,
        dram0_ptr_off=0x17B4 - 0x930,  # cmd_id=4 MISC
        max_dram0_len=0x1068,
        orig_handler_va=0x4E108254,
        rx_hook_l2_off=0x5E9E,
        rx_hook_orig_bytes=b"\x65\xbb\x00",  # call8 0x4e106a54 (net_recv)
        default_src="cave_offload.c",
    ),
}


def align_up(val: int, align: int) -> int:
    return (val + align - 1) & ~(align - 1)


def u32_crc32(data: bytes) -> int:
    return zlib.crc32(data) & 0xFFFFFFFF


class BuildModError(RuntimeError):
    pass


def encode_callx_bytes(kind_n: int, instr_va: int, target_va: int) -> bytes:
    """Encode Xtensa CALL4/8/12 (op0=5, n in {1,2,3}) at 24-bit instruction stream."""
    if kind_n not in (1, 2, 3):
        raise BuildModError(f"Unsupported callx n={kind_n}")
    if (target_va & 0x3) != 0:
        raise BuildModError(f"Unaligned call{kind_n*4} target 0x{target_va:08x}")
    base = (instr_va & ~0x3) + 4
    delta = target_va - base
    if (delta & 0x3) != 0:
        raise BuildModError(f"Unaligned call{kind_n*4} delta {delta}")
    imm18 = delta >> 2
    if not (-(1 << 17) <= imm18 < (1 << 17)):
        raise BuildModError(f"call{kind_n*4} target 0x{target_va:08x} out of range from 0x{instr_va:08x}")
    word24 = ((imm18 & 0x3FFFF) << 6) | (kind_n << 4) | 0x5
    return bytes((word24 & 0xFF, (word24 >> 8) & 0xFF, (word24 >> 16) & 0xFF))


def encode_j_bytes(instr_va: int, target_va: int) -> bytes:
    """Encode Xtensa unconditional J (op0=6, bits[5:4]=0) at 24-bit stream."""
    offset = target_va - (instr_va + 4)
    if not (-(1 << 17) <= offset < (1 << 17)):
        raise BuildModError(f"j target 0x{target_va:08x} out of range from 0x{instr_va:08x}")
    word24 = ((offset & 0x3FFFF) << 6) | 0x6
    return bytes((word24 & 0xFF, (word24 >> 8) & 0xFF, (word24 >> 16) & 0xFF))


def disassemble_check(llvm_mc: str, sec_name: str, code: bytes) -> str:
    verify_bytes = code
    if sec_name == ".text.mod_prefctl":
        cnt = code.count(PREFCTL_RSR_BYTES)
        if cnt != 1:
            raise BuildModError(
                f"{sec_name}: expected exact single RSR a2,40 opcode {PREFCTL_RSR_BYTES.hex()}, found {cnt}"
            )
        verify_bytes = code.replace(PREFCTL_RSR_BYTES, MEMCTL_RSR_BYTES, 1)

    hex_stream = " ".join(f"0x{b:02x}" for b in verify_bytes)
    dis = subprocess.run(
        [llvm_mc, "--triple=xtensa", f"--mattr={XTENSA_MATTR}", "--disassemble"],
        input=hex_stream,
        capture_output=True,
        text=True,
    )
    if dis.returncode != 0 or dis.stderr.strip():
        raise BuildModError(
            f"Disassembly failed in {sec_name}: rc={dis.returncode} stderr={dis.stderr!r}"
        )
    if re.search(r"\bmovsp\b", dis.stdout):
        raise BuildModError(f"Disassembly in {sec_name} unexpectedly contains movsp")
    if sec_name == ".text.entry":
        if "\tentry\t" not in dis.stdout or "\tcallx8\t" not in dis.stdout or "\tretw.n" not in dis.stdout:
            raise BuildModError(f"{sec_name} missing entry/callx8/retw.n:\n{dis.stdout}")
    if sec_name == ".text.mod_prefctl":
        if "\tentry\t" not in dis.stdout or "\trsr\ta2, memctl" not in dis.stdout or "\tretw.n" not in dis.stdout:
            raise BuildModError(f"{sec_name} failed verified PREFCTL pattern:\n{dis.stdout}")
    return dis.stdout


def compile_and_relocate_cave(
    src_path: pathlib.Path,
    spec: RoleSpec,
    clang: str = "clang",
    llvm_mc: str = "llvm-mc",
) -> dict:
    """Compile C cave via clang+llvm-mc, validate ISA/relocs, and relocate across cached cave & uncached state."""
    if (spec.cave_va & 0x3) != 0:
        raise BuildModError(f"cave_va 0x{spec.cave_va:08x} is not 4-byte aligned")
    if (spec.state_pa & 0x7F) != 0:
        raise BuildModError(f"state_pa 0x{spec.state_pa:08x} is not 128-byte aligned")
    if spec.cave_va < spec.logger_end_va:
        raise BuildModError(f"cave_va 0x{spec.cave_va:08x} overlaps logger end 0x{spec.logger_end_va:08x}")

    feats = XTENSA_MATTR.split(",")
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = pathlib.Path(tmpdir)
        asm_path = tmp / "cave.s"
        obj_path = tmp / "cave.o"

        clang_cmd = [
            clang,
            "--target=xtensa",
            "-O2",
            "-ffreestanding",
            "-fno-builtin",
            "-fno-pic",
            "-fno-jump-tables",
            "-mcpu=generic",
        ]
        for feat in feats:
            clang_cmd.extend(["-Xclang", "-target-feature", "-Xclang", feat])
        clang_cmd.extend([
            "-Wall",
            "-Werror",
            "-I", str(src_path.parent),
            "-S",
            str(src_path),
            "-o",
            str(asm_path),
        ])

        res1 = subprocess.run(clang_cmd, capture_output=True, text=True)
        if res1.returncode != 0:
            raise BuildModError(f"clang failed for {src_path}:\n{res1.stderr}")

        asm_text = asm_path.read_text()
        if re.search(r"\bmovsp\b", asm_text):
            raise BuildModError(f"Disallowed Xtensa 'movsp' emitted in {src_path.name}")
        if not re.search(r"\bcallx8\b", asm_text):
            raise BuildModError(f"Missing mandatory 'callx8' to original handler 0x{spec.orig_handler_va:08x}")

        mc_cmd = [
            llvm_mc,
            "--triple=xtensa",
            f"--mattr={XTENSA_MATTR}",
            "--filetype=obj",
            str(asm_path),
            "-o",
            str(obj_path),
        ]
        res2 = subprocess.run(mc_cmd, capture_output=True, text=True)
        if res2.returncode != 0:
            raise BuildModError(f"llvm-mc assemble failed:\n{res2.stderr}")

        with obj_path.open("rb") as f:
            elf = ELFFile(f)

            # Enforce strict section whitelist
            lit_secs: List[Tuple[int, object]] = []
            text_secs: List[Tuple[int, object]] = []
            rodata_secs: List[Tuple[int, object]] = []
            state_secs: List[Tuple[int, object]] = []

            for idx, sec in enumerate(elf.iter_sections()):
                sname = sec.name
                sz = sec["sh_size"]
                if sname in (".data", ".bss", ".rodata") or sname.startswith((".data.", ".bss.", ".rodata.")):
                    if sz != 0:
                        raise BuildModError(f"Disallowed non-empty unpinned section {sname} ({sz} B)")
                    continue
                if sz == 0:
                    continue
                if sname == ".literal" or sname.startswith(".literal."):
                    lit_secs.append((idx, sec))
                elif sname == ".text" or sname.startswith(".text."):
                    text_secs.append((idx, sec))
                elif sname == ".mod_rodata" or sname.startswith(".mod_rodata."):
                    rodata_secs.append((idx, sec))
                elif sname == ".mod_state":
                    state_secs.append((idx, sec))
                elif sec["sh_type"] in ("SHT_RELA", "SHT_REL", "SHT_SYMTAB", "SHT_STRTAB", "SHT_NULL") or sname in (".comment", ".note.GNU-stack", ".llvm_addrsig"):
                    continue
                else:
                    raise BuildModError(f"Unexpected non-empty ELF section {sname} ({sz} B)")

            # Order literals (.literal.entry first, then .literal, then rest), then text (.text.entry first)
            lit_secs.sort(key=lambda item: (0 if item[1].name == ".literal.entry" else (1 if item[1].name == ".literal" else 2), item[1].name))
            text_secs.sort(key=lambda item: (0 if item[1].name == ".text.entry" else (1 if item[1].name == ".text.mod_prefctl" else (2 if item[1].name.startswith(".text.mod") else 3)), item[1].name))
            rodata_secs.sort(key=lambda item: item[1].name)

            txt_entry_pair = [item for item in text_secs if item[1].name == ".text.entry"]
            if not txt_entry_pair:
                raise BuildModError("Missing or empty .text.entry section")
            txt_entry_idx = txt_entry_pair[0][0]

            symtab = elf.get_section_by_name(".symtab")
            if symtab is None:
                raise BuildModError("Missing .symtab")

            entry_sym_found = False
            rx_hook_sym: Optional[Tuple[int, int]] = None
            for sym in symtab.iter_symbols():
                if sym.name == "mod_misc_handler":
                    if sym["st_shndx"] != txt_entry_idx or sym["st_value"] != 0:
                        raise BuildModError(
                            f"mod_misc_handler must be at .text.entry+0 (got shndx={sym['st_shndx']}, val=0x{sym['st_value']:x})"
                        )
                    entry_sym_found = True
                elif sym.name == "mod_rx_dispatch":
                    rx_hook_sym = (sym["st_shndx"], sym["st_value"])
            if not entry_sym_found:
                raise BuildModError("Missing mod_misc_handler symbol in .text.entry")

            # Assign VAs sequentially in cached cave: [literals][text][mod_rodata]
            cave_buf = bytearray()
            sec_va_map: Dict[int, int] = {}
            sec_buf_map: Dict[int, bytearray] = {}
            sec_name_map: Dict[int, str] = {}

            def append_cave_sec(idx: int, sec: object) -> None:
                align = max(4, int(sec["sh_addralign"]) or 4)
                padded = align_up(len(cave_buf), align)
                if padded > len(cave_buf):
                    cave_buf.extend(b"\x00" * (padded - len(cave_buf)))
                va = spec.cave_va + len(cave_buf)
                raw_sec = bytearray(sec.data())
                sec_va_map[idx] = va
                sec_buf_map[idx] = raw_sec
                sec_name_map[idx] = sec.name
                cave_buf.extend(b"\x00" * len(raw_sec))  # reserve; write relocated raw_sec after

            for idx, sec in lit_secs:
                append_cave_sec(idx, sec)
            entry_va = spec.cave_va + align_up(len(cave_buf), 4)
            for idx, sec in text_secs:
                append_cave_sec(idx, sec)
            for idx, sec in rodata_secs:
                append_cave_sec(idx, sec)

            if spec.cave_va + len(cave_buf) > spec.cave_max_end_va:
                raise BuildModError(
                    f"Cave overflows upper limit: end=0x{spec.cave_va + len(cave_buf):08x} > 0x{spec.cave_max_end_va:08x}"
                )

            # Map uncached .mod_state strictly at physical alias spec.state_pa
            state_size = 0
            state_idx: Optional[int] = None
            if len(state_secs) > 1:
                raise BuildModError("Multiple .mod_state sections unsupported")
            if state_secs:
                state_idx, ssec = state_secs[0]
                if ssec["sh_type"] != "SHT_NOBITS":
                    sdata = ssec.data()
                    if any(b != 0 for b in sdata):
                        raise BuildModError(".mod_state must be zero-initialized at boot")
                state_size = align_up(int(ssec["sh_size"]), max(128, int(ssec["sh_addralign"]) or 128))
                if spec.state_pa + state_size > spec.state_max_end_pa:
                    raise BuildModError(
                        f".mod_state overflows uncached window: 0x{spec.state_pa + state_size:08x} > 0x{spec.state_max_end_pa:08x}"
                    )
                sec_va_map[state_idx] = spec.state_pa
                sec_name_map[state_idx] = ".mod_state"

            # Apply relocations
            for sec in elf.iter_sections():
                if sec["sh_type"] not in ("SHT_RELA", "SHT_REL"):
                    continue
                target_idx = sec["sh_info"]
                target_sec_name = elf.get_section(target_idx).name
                if target_idx not in sec_buf_map:
                    if sec["sh_size"] == 0:
                        continue
                    raise BuildModError(f"Unsupported relocation section for {target_sec_name}")

                target_buf = sec_buf_map[target_idx]
                target_base_va = sec_va_map[target_idx]
                rel_symtab = elf.get_section(sec["sh_link"])

                for rel in sec.iter_relocations():
                    rtype = rel["r_info_type"]
                    roff = rel["r_offset"]
                    sym = rel_symtab.get_symbol(rel["r_info_sym"])
                    sym_sec = sym["st_shndx"]
                    if not isinstance(sym_sec, int) or sym_sec not in sec_va_map:
                        raise BuildModError(
                            f"External or unsupported symbol relocation sym={sym.name!r} shndx={sym_sec!r} rtype={rtype}"
                        )
                    addend = rel.entry.get("r_addend", 0)
                    sym_target_va = sec_va_map[sym_sec] + sym["st_value"] + addend

                    if sym_sec == state_idx:
                        if not (spec.state_pa <= sym_target_va < spec.state_max_end_pa):
                            raise BuildModError(f".mod_state ref resolved outside uncached window: 0x{sym_target_va:08x}")
                        if (sym_target_va & 0xFF000000) == 0x4E000000:
                            raise BuildModError(f"FORBIDDEN cached 0x4E10xxxx reference to .mod_state: 0x{sym_target_va:08x}")

                    if rtype == R_XTENSA_SLOT0_OP:
                        if sec_name_map[target_idx] != ".text" and not sec_name_map[target_idx].startswith(".text."):
                            raise BuildModError(f"R_XTENSA_SLOT0_OP unexpected in {target_sec_name}")
                        if roff + 3 > len(target_buf):
                            raise BuildModError("R_XTENSA_SLOT0_OP out of bounds")
                        op0 = target_buf[roff] & 0x0F
                        instr_va = target_base_va + roff
                        if op0 == 0x1:  # l32r
                            l32r_base = (instr_va + 3) & ~3
                            diff = sym_target_va - l32r_base
                            if (diff & 0x3) != 0:
                                raise BuildModError(f"Unaligned l32r target 0x{sym_target_va:08x} from base 0x{l32r_base:08x}")
                            delta = diff >> 2
                            if not (-65536 <= delta <= -1):
                                raise BuildModError(f"l32r delta {delta} out of [-65536, -1] range")
                            struct.pack_into("<H", target_buf, roff + 1, delta & 0xFFFF)
                        elif op0 == 0x5:  # call4 / call8 / call12
                            kind_n = (target_buf[roff] >> 4) & 0x3
                            encoded = encode_callx_bytes(kind_n, instr_va, sym_target_va)
                            target_buf[roff : roff + 3] = encoded
                        elif op0 == 0x6 and (target_buf[roff] & 0x30) == 0:  # j
                            target_buf[roff : roff + 3] = encode_j_bytes(instr_va, sym_target_va)
                        else:
                            raise BuildModError(
                                f"Unsupported R_XTENSA_SLOT0_OP op0=0x{op0:x} b0=0x{target_buf[roff]:02x} at {target_sec_name}+0x{roff:x}"
                            )
                    elif rtype == R_XTENSA_32:
                        if roff + 4 > len(target_buf):
                            raise BuildModError("R_XTENSA_32 out of bounds")
                        existing = struct.unpack_from("<I", target_buf, roff)[0]
                        struct.pack_into("<I", target_buf, roff, (existing + sym_target_va) & 0xFFFFFFFF)
                    else:
                        raise BuildModError(f"Disallowed Xtensa relocation type {rtype} at {target_sec_name}+0x{roff:x}")

            # Assemble final contiguous cave_buf from relocated section buffers and verify disassembly per text section
            for idx, buf in sec_buf_map.items():
                va = sec_va_map[idx]
                off = va - spec.cave_va
                cave_buf[off : off + len(buf)] = buf

            for idx, sec in text_secs:
                disassemble_check(llvm_mc, sec.name, bytes(sec_buf_map[idx]))

            rx_hook_va: Optional[int] = None
            if rx_hook_sym is not None:
                shidx, sval = rx_hook_sym
                if shidx not in sec_va_map or (not sec_name_map[shidx].startswith(".text")):
                    raise BuildModError(f"mod_rx_dispatch must live in .text* section (shndx={shidx})")
                rx_hook_va = sec_va_map[shidx] + sval

            return {
                "blob": bytes(cave_buf),
                "entry_va": entry_va,
                "state_size": state_size,
                "rx_hook_va": rx_hook_va,
                "cave_end_va": spec.cave_va + len(cave_buf),
            }


def parse_and_verify_fw(data: bytes) -> Tuple[Tuple[int, ...], list[Tuple[int, ...]], list[bytes]]:
    if len(data) < NPU_FW_HDR_LEN + NPU_NUM_PARTS * NPU_PART_HDR_LEN:
        raise BuildModError("Firmware too small")

    hdr = list(HDR_STRUCT.unpack_from(data, 0))
    (
        magic,
        hdr_ver,
        _api_ver,
        hdr_len,
        hdr_crc,
        _plat_id,
        _flags,
        _git_commit_id,
        _build_ts,
        _role,
        signing_type,
        num_parts,
        part_hdr_len,
        part_hdr_crc,
        payload_len,
        payload_crc,
        sign_body_len,
    ) = hdr

    if magic != NPU_FW_MAGIC:
        raise BuildModError(f"Bad FW magic 0x{magic:08x}")
    if hdr_ver != NPU_FW_HDR_VER:
        raise BuildModError(f"Bad FW hdr_ver {hdr_ver}")
    if hdr_len != NPU_FW_HDR_LEN:
        raise BuildModError(f"Bad FW hdr_len {hdr_len}")
    if num_parts != NPU_NUM_PARTS or part_hdr_len != NPU_PART_HDR_LEN:
        raise BuildModError(f"Unexpected parts={num_parts} part_hdr_len={part_hdr_len}")
    if signing_type != 0 or sign_body_len != len(data):
        raise BuildModError(f"Unsupported signing_type={signing_type} or len mismatch {sign_body_len} vs {len(data)}")

    hdr_zero = bytearray(data[:NPU_FW_HDR_LEN])
    struct.pack_into("<I", hdr_zero, 8, 0)
    if u32_crc32(bytes(hdr_zero)) != hdr_crc:
        raise BuildModError("Input hdr_crc mismatch")

    ph_off = NPU_FW_HDR_LEN
    ph_bytes = data[ph_off : ph_off + num_parts * part_hdr_len]
    if u32_crc32(ph_bytes) != part_hdr_crc:
        raise BuildModError("Input part_hdr_crc mismatch")

    payload_off = ph_off + num_parts * part_hdr_len
    if u32_crc32(data[payload_off : payload_off + payload_len]) != payload_crc:
        raise BuildModError("Input payload_crc mismatch")

    part_hdrs = []
    part_payloads = []
    cur = payload_off
    for i in range(num_parts):
        ph = PART_STRUCT.unpack_from(ph_bytes, i * PART_STRUCT.size)
        pt, _rsv, _pf, sz, _v0, _v1 = ph
        if pt != i:
            raise BuildModError(f"Expected part[{i}] type {i}, got {pt}")
        aligned_sz = align_up(sz, PAYLOAD_ALIGNMENT)
        if cur + aligned_sz > len(data):
            raise BuildModError(f"Part {i} overflows file")
        part_hdrs.append(ph)
        part_payloads.append(data[cur : cur + sz])
        cur += aligned_sz

    if cur - payload_off != payload_len:
        raise BuildModError(f"Payload length accounting mismatch: {cur - payload_off} != {payload_len}")

    return tuple(hdr), part_hdrs, part_payloads


def build_modded_fw(
    spec: RoleSpec,
    in_fw: pathlib.Path,
    out_fw: pathlib.Path,
    src_path: pathlib.Path,
    clang: str = "clang",
    llvm_mc: str = "llvm-mc",
) -> dict:
    raw = in_fw.read_bytes()
    hdr_tuple, part_hdrs, part_payloads = parse_and_verify_fw(raw)
    hdr = list(hdr_tuple)

    if hdr[9] != spec.role_id:
        raise BuildModError(f"Firmware role mismatch: expected {spec.role_id}, got {hdr[9]}")

    if len(part_payloads[PART_TYPE_DRAM0]) > spec.max_dram0_len:
        raise BuildModError(
            f"Stock DRAM0 unexpected length {len(part_payloads[PART_TYPE_DRAM0])} > 0x{spec.max_dram0_len:x}"
        )

    cinfo = compile_and_relocate_cave(src_path=src_path, spec=spec, clang=clang, llvm_mc=llvm_mc)
    cave_blob = cinfo["blob"]
    entry_va = cinfo["entry_va"]
    state_size = cinfo["state_size"]
    rx_hook_va = cinfo["rx_hook_va"]

    # 1. Patch DRAM0 MISC mailbox handler pointer -> entry_va
    dram0 = bytearray(part_payloads[PART_TYPE_DRAM0])
    if len(dram0) > spec.max_dram0_len:
        raise BuildModError("DRAM0 grew past stock boot .bss boundary")
    if spec.dram0_ptr_off < 4 or spec.dram0_ptr_off + 8 > len(dram0):
        raise BuildModError("DRAM0 pointer offset out of bounds")
    core_field = struct.unpack_from("<I", dram0, spec.dram0_ptr_off - 4)[0]
    orig_ptr = struct.unpack_from("<I", dram0, spec.dram0_ptr_off)[0]
    cmd_id_field = struct.unpack_from("<I", dram0, spec.dram0_ptr_off + 4)[0]
    if core_field != 5 or cmd_id_field != 4:
        raise BuildModError(
            f"DRAM0 MISC slot mismatch @0x{spec.dram0_ptr_off:x}: core={core_field} (expected 5), cmd_id={cmd_id_field} (expected 4)"
        )
    if orig_ptr != spec.orig_handler_va:
        raise BuildModError(
            f"DRAM0 MISC ptr @0x{spec.dram0_ptr_off:x} is 0x{orig_ptr:08x}, expected 0x{spec.orig_handler_va:08x}"
        )
    struct.pack_into("<I", dram0, spec.dram0_ptr_off, entry_va)
    part_payloads[PART_TYPE_DRAM0] = bytes(dram0)

    # 2. Extend L2SRAM payload cleanly to cover cached cave AND uncached zero-initialized .mod_state
    l2_orig = part_payloads[PART_TYPE_L2SRAM]
    cave_off = spec.cave_va - L2SRAM_BASE_VA
    if cave_off < len(l2_orig):
        raise BuildModError(
            f"cave_off 0x{cave_off:x} overlaps stock L2SRAM payload size 0x{len(l2_orig):x}"
        )
    cave_end_off = cave_off + len(cave_blob)
    state_off = spec.state_pa - spec.l2_phys_base
    if state_off < cave_end_off:
        raise BuildModError(
            f"Cached cave end (off 0x{cave_end_off:x}) overlaps uncached state window (off 0x{state_off:x})"
        )
    total_l2_need = state_off + state_size if state_size > 0 else cave_end_off
    new_l2 = bytearray(align_up(total_l2_need, PAYLOAD_ALIGNMENT))
    new_l2[: len(l2_orig)] = l2_orig
    new_l2[cave_off : cave_off + len(cave_blob)] = cave_blob
    # Bytes [state_off : state_off + state_size] remain 0x00 so firmware loader zeroes .mod_state at boot.

    # Optional non-FLIX 3-byte RX pre-dispatch hook for offload role
    if rx_hook_va is not None:
        if spec.rx_hook_l2_off is None or spec.rx_hook_orig_bytes is None:
            raise BuildModError(f"mod_rx_dispatch is only supported on offload role (got {spec.role_name})")
        hoff = spec.rx_hook_l2_off
        cur_bytes = bytes(new_l2[hoff : hoff + 3])
        if cur_bytes != spec.rx_hook_orig_bytes:
            raise BuildModError(
                f"RX hook site L2SRAM+0x{hoff:x} mismatch: got {cur_bytes.hex()}, expected {spec.rx_hook_orig_bytes.hex()}"
            )
        patched_call8 = encode_callx_bytes(2, L2SRAM_BASE_VA + hoff, rx_hook_va)
        new_l2[hoff : hoff + 3] = patched_call8
        dis = disassemble_check(llvm_mc, ".rx_hook_site", patched_call8)
        if "\tcall8\t" not in dis:
            raise BuildModError(f"RX hook disassembly check failed: {dis!r}")

    l2_ph = list(part_hdrs[PART_TYPE_L2SRAM])
    l2_ph[3] = len(new_l2)
    part_hdrs[PART_TYPE_L2SRAM] = tuple(l2_ph)
    part_payloads[PART_TYPE_L2SRAM] = bytes(new_l2)

    # 3. Reassemble 32-byte aligned partitions and recompute 3 CRC-32 checksums
    ph_blob = b"".join(PART_STRUCT.pack(*ph) for ph in part_hdrs)
    payload_chunks = []
    for p in part_payloads:
        aligned = align_up(len(p), PAYLOAD_ALIGNMENT)
        payload_chunks.append(p + b"\x00" * (aligned - len(p)) if aligned > len(p) else p)
    payload_blob = b"".join(payload_chunks)

    hdr[6] = NPU_FW_MOD_FLAGS
    hdr[13] = u32_crc32(ph_blob)         # part_hdr_crc
    hdr[14] = len(payload_blob)          # payload_len
    hdr[15] = u32_crc32(payload_blob)    # payload_crc
    hdr[16] = NPU_FW_HDR_LEN + len(ph_blob) + len(payload_blob)  # sign_body_len

    hdr[4] = 0
    hdr[4] = u32_crc32(HDR_STRUCT.pack(*hdr))
    out_bytes = HDR_STRUCT.pack(*hdr) + ph_blob + payload_blob

    parse_and_verify_fw(out_bytes)

    out_fw.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = out_fw.with_suffix(".img.tmp")
    tmp_out.write_bytes(out_bytes)
    os.replace(tmp_out, out_fw)

    return {
        "role": spec.role_name,
        "in_size": len(raw),
        "out_size": len(out_bytes),
        "cave_va": spec.cave_va,
        "entry_va": entry_va,
        "cave_len": len(cave_blob),
        "state_pa": spec.state_pa,
        "state_size": state_size,
        "rx_hook_va": rx_hook_va,
        "hdr_crc": hdr[4],
        "part_hdr_crc": hdr[13],
        "payload_crc": hdr[15],
    }


def main() -> None:
    ap = argparse.ArgumentParser(description="MT7988 TOPS NPU Xtensa Firmware Code-Cave Builder")
    ap.add_argument("--role", required=True, choices=sorted(ROLE_SPECS.keys()))
    ap.add_argument("--in-fw", required=True, type=pathlib.Path)
    ap.add_argument("--out-fw", required=True, type=pathlib.Path)
    ap.add_argument("--src", type=pathlib.Path, default=None)
    ap.add_argument("--clang", default="clang")
    ap.add_argument("--llvm-mc", default="llvm-mc")
    args = ap.parse_args()

    spec = ROLE_SPECS[args.role]
    src = args.src or (pathlib.Path(__file__).resolve().parent / spec.default_src)
    info = build_modded_fw(
        spec=spec,
        in_fw=args.in_fw,
        out_fw=args.out_fw,
        src_path=src,
        clang=args.clang,
        llvm_mc=args.llvm_mc,
    )
    hook_str = f" rx_hook=0x{info['rx_hook_va']:08x}" if info["rx_hook_va"] is not None else ""
    print(
        f"[npu-fw-mod] {info['role']}: {info['in_size']}B -> {info['out_size']}B "
        f"cave=0x{info['cave_va']:08x} entry=0x{info['entry_va']:08x} len={info['cave_len']}B "
        f"state=0x{info['state_pa']:08x}+{info['state_size']}B{hook_str} "
        f"crc=({info['hdr_crc']:08x},{info['part_hdr_crc']:08x},{info['payload_crc']:08x})"
    )


if __name__ == "__main__":
    main()
