#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

PKG_DIR = Path(__file__).resolve().parent.parent
SCRIPT = PKG_DIR / "files" / "mtk-qos"
RENDER_UC = PKG_DIR / "files" / "render-nft.uc"


class FakeSysEnv:
    def __init__(self, tmp: Path):
        self.root = tmp
        self.bin_dir = tmp / "bin"
        self.uci_dir = tmp / "etc_config"
        self.initd_dir = tmp / "etc_initd"
        self.qdma_dir = tmp / "qdma"
        self.hnat_dir = tmp / "hnat"
        self.pce_dir = tmp / "pce"
        self.ppe_status = tmp / "mtk_flow_multitier"
        self.dt_compat = tmp / "dt_compatible"
        self.sys_net = tmp / "sys_net"
        self.sys_mod = tmp / "sys_mod"
        self.run_dir = tmp / "run"
        self.leases = tmp / "dhcp.leases"
        self.arp = tmp / "arp"
        self.logs = tmp / "logs"
        self.queue_reads = self.logs / "queue_reads.log"

        for d in [
            self.bin_dir,
            self.uci_dir,
            self.initd_dir,
            self.qdma_dir,
            self.hnat_dir,
            self.pce_dir,
            self.sys_net,
            self.sys_mod,
            self.run_dir,
            self.logs,
        ]:
            d.mkdir(parents=True, exist_ok=True)

        self.leases.write_text("1700000000 aa:bb:cc:dd:ee:02 192.168.59.66 nas *\n")
        self.arp.write_text(
            "IP address       HW type     Flags       HW address            Mask     Device\n"
            "192.168.59.88    0x1         0x2         aa:bb:cc:dd:ee:03     *        br-lan\n"
        )
        (self.sys_net / "br-lan").mkdir(exist_ok=True)
        (self.sys_net / "eth0").mkdir(exist_ok=True)
        (self.sys_net / "eth1").mkdir(exist_ok=True)
        (self.sys_net / "wwan0_1").mkdir(exist_ok=True)
        (self.sys_mod / "nft_connlimit").mkdir(exist_ok=True)
        (self.sys_mod / "mtk_wed").mkdir(exist_ok=True)

        for sch in (2, 3):
            (self.qdma_dir / f"qdma_sch{sch}").write_text(
                "EN\tScheduling\tMAX\tQueue#\n0\tWRR\t\t0\t\n"
            )
        for q in range(64):
            (self.qdma_dir / f"qdma_txq{q}").write_text(
                "scheduler: 0\npacket count: 0\npacket drop: 0\n"
            )
        for fname, content in {
            "hook_toggle": "enabled\n",
            "qos_toggle": "0\n",
            "sqm_toggle": "enabled=0 dpi=1 ul_eqos=1..13 ul_sqm=16..31 dl_eqos=33..47 dl_sqm=48..63 qos_toggle=0 ul=0 dl=0\n",
            "qos_dpi": "enabled=1 realtime_pkts=10 fair_pkts=20 video_pkts=5 p2p_pkts=2 eqos_flows=1\n",
            "qos_ack_prio": "1\n",
            "hnat_setting": "11 30\n",
            "all_entry": "state=BIND\nstate=BIND\nstate=UNBIND\n",
        }.items():
            (self.hnat_dir / fname).write_text(content)
        self.ppe_status.write_text("tier1_ppe_bind 2\ntier1_ppe_total 4096\n")
        (self.pce_dir / "cls_entry").write_text("")

        self.uci_kv = {
            "mtk_qos.global.enabled": "1",
            "mtk_qos.global.sqm_enabled": "1",
            "mtk_qos.global.eqos_enabled": "1",
            "mtk_qos.global.dpi_enabled": "1",
            "mtk_qos.global.pce_enabled": "1",
            "turboacc.config.fastpath_mh_eth_hnat_bind_rate": "5",
            "mtk_qos.global.wan_mode": "auto",
            "mtk_qos.global.interface": "auto",
            "mtk_qos.global.download_kbps": "300000",
            "mtk_qos.global.upload_kbps": "50000",
            "mtk_qos.global.scheduler": "wrr",
            "mtk_qos.global.overhead": "8",
            "mtk_qos.global.realtime_pct": "25",
            "mtk_qos.global.video_pct": "45",
            "mtk_qos.global.p2p_pct": "15",
            "mtk_qos.global.ack_prio": "1",
            "mtk_qos.global.cake_diffserv": "diffserv4",
            "mtk_qos.global.cake_ack_filter": "1",
        }
        self.routes = "default via 192.168.1.1 dev eth1 metric 10\n"
        self.install_shims()

    def sync_uci(self):
        (self.logs / "uci.json").write_text(json.dumps(self.uci_kv))
        (self.logs / "routes.txt").write_text(self.routes)

    def install_shims(self):
        uci_sh = f"""#!/usr/bin/env python3
import json, sys
kv = json.loads(open({str(self.logs / 'uci.json')!r}).read())
args = sys.argv[1:]
while args and args[0] in ('-q', '-c'):
    args = args[2:] if args[0] == '-c' else args[1:]
if len(args) >= 2 and args[0] == 'get':
    val = kv.get(args[1])
    if val is None:
        sys.exit(1)
    print(val)
elif len(args) >= 2 and args[0] == 'show':
    pref = args[1] + '.'
    secs = sorted({{k.split('.')[1] for k in kv if k.startswith(pref) and k.split('.')[1].startswith('dev')}})
    for s in secs:
        print(f"{{args[1]}}.{{s}}=device")
elif len(args) == 0:
    sys.exit(1)
"""
        ip_sh = f"""#!/usr/bin/env python3
import json, pathlib, shutil, sys

args = sys.argv[1:]
logs = pathlib.Path({str(self.logs)!r})
sys_net = pathlib.Path({str(self.sys_net)!r})
state_path = logs / "tc_state.json"

with (logs / "ip.log").open("a") as f:
    f.write(" ".join(args) + "\\n")
with (logs / "tc_ip.log").open("a") as f:
    f.write("ip " + " ".join(args) + "\\n")

fail_once = logs / "tc_fail_once"
if fail_once.exists():
    pat = fail_once.read_text().strip()
    if pat and pat in ("ip " + " ".join(args)):
        fail_once.unlink()
        sys.exit(1)

def load_state():
    if state_path.exists():
        return json.loads(state_path.read_text())
    return {{"devs": {{}}}}

def save_state(st):
    state_path.write_text(json.dumps(st, indent=2))

cmd = " ".join(args)
if "route show default" in cmd:
    sys.stdout.write((logs / "routes.txt").read_text())
elif len(args) >= 2 and args[0] == "link" and args[1] == "add":
    dev = None
    if "name" in args:
        idx = args.index("name")
        if idx + 1 < len(args):
            dev = args[idx + 1]
    elif len(args) >= 3:
        dev = args[2]
    if not dev:
        sys.exit(1)
    if (sys_net / dev).exists():
        sys.stderr.write("RTNETLINK answers: File exists\\n")
        sys.exit(2)
    (sys_net / dev).mkdir(parents=True, exist_ok=True)
    st = load_state()
    st["devs"].setdefault(dev, {{"root": None, "ingress": False, "filters": [], "next_h": 1}})
    save_state(st)
elif len(args) >= 4 and args[0] == "link" and args[1] == "set" and args[2] == "dev":
    dev = args[3]
    if not (sys_net / dev).exists():
        sys.stderr.write(f'Cannot find device "{{dev}}"\\n')
        sys.exit(1)
elif len(args) >= 4 and args[0] == "link" and args[1] == "del" and args[2] == "dev":
    dev = args[3]
    if not (sys_net / dev).exists():
        sys.stderr.write(f'Cannot find device "{{dev}}"\\n')
        sys.exit(1)
    shutil.rmtree(sys_net / dev, ignore_errors=True)
    st = load_state()
    st["devs"].pop(dev, None)
    save_state(st)
"""
        tc_sh = f"""#!/usr/bin/env python3
import json, pathlib, sys

args = sys.argv[1:]
logs = pathlib.Path({str(self.logs)!r})
sys_net = pathlib.Path({str(self.sys_net)!r})
state_path = logs / "tc_state.json"

with (logs / "tc.log").open("a") as f:
    f.write(" ".join(args) + "\\n")
with (logs / "tc_ip.log").open("a") as f:
    f.write("tc " + " ".join(args) + "\\n")

def load_state():
    if state_path.exists():
        return json.loads(state_path.read_text())
    return {{"devs": {{}}}}

def save_state(st):
    state_path.write_text(json.dumps(st, indent=2))

def dev_of(toks):
    if "dev" in toks:
        idx = toks.index("dev")
        if idx + 1 < len(toks):
            return toks[idx + 1]
    return ""

is_show = len(args) >= 2 and args[1] == "show"
fail_once = logs / "tc_fail_once"
if not is_show and fail_once.exists():
    pat = fail_once.read_text().strip()
    if pat and pat in ("tc " + " ".join(args)):
        fail_once.unlink()
        sys.exit(1)

st = load_state()
dev = dev_of(args)
if not dev or not (sys_net / dev).exists():
    sys.stderr.write(f'Cannot find device "{{dev}}"\\n')
    sys.exit(1)

d = st["devs"].setdefault(dev, {{"root": None, "ingress": False, "filters": [], "next_h": 1}})
obj = args[0] if args else ""
act = args[1] if len(args) > 1 else ""

if obj == "qdisc" and act == "show":
    if d.get("root"):
        r = d["root"]
        print(f"qdisc {{r['kind']}} 8001: root refcnt 2 {{r.get('args', '')}}".strip())
    else:
        print("qdisc fq_codel 0: root refcnt 2 limit 10240p flows 1024")
    if d.get("ingress"):
        print("qdisc ingress ffff: parent ffff:fff1 ----------------")
elif obj == "qdisc" and act == "add":
    if "ingress" in args:
        if d.get("ingress"):
            sys.stderr.write("RTNETLINK answers: File exists\\n")
            sys.exit(2)
        d["ingress"] = True
        save_state(st)
elif obj == "qdisc" and act == "replace":
    if "root" in args:
        ridx = args.index("root")
        kind = args[ridx + 1]
        rest = " ".join(args[ridx + 2:])
        d["root"] = {{"kind": kind, "args": rest}}
        save_state(st)
elif obj == "qdisc" and act == "del":
    if "root" in args:
        if not d.get("root"):
            sys.stderr.write("RTNETLINK answers: No such file or directory\\n")
            sys.exit(2)
        d["root"] = None
        save_state(st)
    elif "ingress" in args:
        if not d.get("ingress"):
            sys.stderr.write("RTNETLINK answers: Invalid argument\\n")
            sys.exit(2)
        d["ingress"] = False
        d["filters"] = []
        save_state(st)
elif obj == "filter" and act == "show":
    if not d.get("ingress"):
        sys.exit(0)
    for flt in d.get("filters", []):
        print(f"filter protocol {{flt['proto']}} pref {{flt['pref']}} {{flt['kind']}} chain 0")
        id_kw = "fh" if flt["kind"] == "u32" else "handle"
        print(f"filter protocol {{flt['proto']}} pref {{flt['pref']}} {{flt['kind']}} chain 0 {{id_kw}} {{flt['handle']}}")
        if flt.get("action"):
            print(f"\\taction order 1: {{flt['action']}}")
elif obj == "filter" and act == "add":
    if not d.get("ingress"):
        sys.stderr.write("RTNETLINK answers: Invalid argument\\n")
        sys.exit(2)
    proto = "all"
    pref = "49152"
    handle = None
    kind = "matchall"
    i = args.index("parent") + 2 if "parent" in args else 4
    while i < len(args):
        tok = args[i]
        if tok in ("protocol", "proto") and i + 1 < len(args):
            proto = args[i + 1]; i += 2
        elif tok in ("pref", "prio") and i + 1 < len(args):
            pref = args[i + 1]; i += 2
        elif tok == "handle" and i + 1 < len(args):
            handle = args[i + 1]; i += 2
        elif tok == "action":
            break
        else:
            kind = tok
            i += 1
            break
    if "handle" in args[i:] and handle is None:
        hidx = args.index("handle", i)
        if hidx + 1 < len(args):
            handle = args[hidx + 1]
    if handle is None:
        nh = int(d.get("next_h", 1))
        handle = f"0x{{nh:x}}"
        d["next_h"] = nh + 1
    action_str = ""
    if "mirred" in args and "dev" in args[args.index("mirred"):]:
        m_idx = args.index("mirred")
        d_idx = args.index("dev", m_idx)
        target = args[d_idx + 1]
        action_str = f"mirred (Egress Redirect to device {{target}}) stolen"
    d["filters"].append({{"proto": proto, "pref": pref, "kind": kind, "handle": handle, "action": action_str}})
    save_state(st)
elif obj == "filter" and act == "del":
    if not d.get("ingress"):
        sys.exit(2)
    proto = None; pref = None; handle = None; kind = None
    i = args.index("parent") + 2 if "parent" in args else 4
    while i < len(args):
        tok = args[i]
        if tok in ("protocol", "proto") and i + 1 < len(args):
            proto = args[i + 1]; i += 2
        elif tok in ("pref", "prio") and i + 1 < len(args):
            pref = args[i + 1]; i += 2
        elif tok == "handle" and i + 1 < len(args):
            handle = args[i + 1]; i += 2
        else:
            kind = tok; i += 1
    old = d.get("filters", [])
    kept = []
    removed = False
    for flt in old:
        match = (
            (proto is None or flt["proto"] == proto)
            and (pref is None or flt["pref"] == pref)
            and (handle is None or flt["handle"] == handle)
            and (kind is None or flt["kind"] == kind)
        )
        if match and not removed:
            removed = True
        elif match and handle is None:
            removed = True
        else:
            kept.append(flt)
    if not removed:
        sys.stderr.write("RTNETLINK answers: No such file or directory\\n")
        sys.exit(2)
    d["filters"] = kept
    save_state(st)
"""
        rec_sh = lambda name: f"""#!/bin/sh
printf '%s\\n' "$*" >> {str(self.logs / (name + '.log'))!r}
"""
        nft_sh = f"""#!/bin/sh
printf '%s\\n' "$*" >> {str(self.logs / 'nft.log')!r}
[ -f {str(self.logs / 'nft_fail')!r} ] && exit 1
exit 0
"""
        awk_sh = f"""#!/bin/sh
kind="other"
for arg do
  case "$arg" in
    {str(self.qdma_dir)}/qdma_txq*)
      printf '%s\\n' "$arg" >> {str(self.queue_reads)!r}
      kind="queue"
      ;;
  esac
done
printf '%s\\n' "$kind" >> {str(self.logs / 'awk_calls.log')!r}
exec /usr/bin/awk "$@"
"""
        ucode_sh = f"""#!/usr/bin/env python3
import json, pathlib, re, sys
args = sys.argv[1:]
kv = json.loads(open({str(self.logs / 'uci.json')!r}).read())
opts = {{}}
i = 1
while i < len(args):
    if args[i].startswith('--') and i + 1 < len(args):
        opts[args[i][2:]] = args[i + 1]
        i += 2
    else:
        i += 1
wan_devs = [x.strip() for x in opts.get('wan-devs', 'eth1').split(',') if x.strip()]
lan_devs = [x.strip() for x in opts.get('lan-devs', 'br-lan').split(',') if x.strip()]
wan_expr = '{{ ' + ', '.join(f'"{{d}}"' for d in wan_devs) + ' }}' if len(wan_devs) > 1 else f'"{{wan_devs[0]}}"'
lan_expr = '{{ ' + ', '.join(f'"{{d}}"' for d in lan_devs) + ' }}' if len(lan_devs) > 1 else f'"{{lan_devs[0]}}"'
lines = [
    'table inet mtk_qos',
    'delete table inet mtk_qos',
    'table inet mtk_qos {{',
    '\\tchain forward {{',
    '\\t\\ttype filter hook forward priority mangle; policy accept;',
    f'\\t\\toifname {{wan_expr}} tcp flags syn / syn,rst tcp option maxseg size set rt mtu',
    f'\\t\\tiifname {{wan_expr}} tcp flags syn / syn,rst tcp option maxseg size set rt mtu',
]
slots = []
if kv.get('mtk_qos.global.enabled') == '1' and kv.get('mtk_qos.global.eqos_enabled', '1') != '0':
    leases = {{}}
    for line in pathlib.Path(opts['leases']).read_text().splitlines():
        p = line.split()
        if len(p) >= 3:
            leases[p[1].lower()] = p[2]
    min_slot = max(1, min(13, int(opts.get('eqos-min-slot', '5') or 5)))
    dev_ids = sorted({{k.split('.')[1] for k in kv if k.startswith('mtk_qos.dev')}})
    slot = min_slot
    for did in dev_ids:
        if slot > 13:
            break
        if kv.get(f'mtk_qos.{{did}}.enabled', '1') == '0':
            continue
        ip = kv.get(f'mtk_qos.{{did}}.ip', '')
        mac = kv.get(f'mtk_qos.{{did}}.mac', '').lower()
        if not ip and mac in leases:
            ip = leases[mac]
        ul = int(kv.get(f'mtk_qos.{{did}}.upload_kbps', '0') or 0)
        dl = int(kv.get(f'mtk_qos.{{did}}.download_kbps', '0') or 0)
        mc = int(kv.get(f'mtk_qos.{{did}}.max_conn', '0') or 0)
        if not (ip or mac):
            continue
        comment = (kv.get(f'mtk_qos.{{did}}.comment', '') or '').replace('|', ' ')
        slots.append(f"{{slot}}|{{ul}}|{{dl}}|{{mc}}|{{ip}}|{{mac}}|{{comment}}")
        ul_tag = f'0x{{0x04000000 | (slot << 20):x}}'
        dl_tag = f'0x{{0x04000000 | ((32 + slot) << 20):x}}'
        if mc > 0 and opts.get('with-connlimit') == '1' and ip:
            lines.append(f'\\t\\toifname {{wan_expr}} ip saddr {{ip}} ct state new ct count over {{mc}} counter drop')
        if ul > 0 and ip:
            lines.append(f'\\t\\tiifname {{lan_expr}} oifname {{wan_expr}} ip saddr {{ip}} meta mark set meta mark & 0xf80fffff | {{ul_tag}}')
        if ul > 0 and mac:
            lines.append(f'\\t\\tiifname {{lan_expr}} oifname {{wan_expr}} ether saddr {{mac}} meta mark set meta mark & 0xf80fffff | {{ul_tag}}')
        if dl > 0 and ip:
            lines.append(f'\\t\\tiifname {{wan_expr}} oifname {{lan_expr}} ip daddr {{ip}} meta mark set meta mark & 0xf80fffff | {{dl_tag}}')
        slot += 1
lines.extend(['\\t}}', '}}'])
pathlib.Path(opts['out-nft']).write_text('\\n'.join(lines) + '\\n')
pathlib.Path(opts['out-slots']).write_text(('\\n'.join(slots) + '\\n') if slots else '')
"""
        scripts = {
            "uci": uci_sh,
            "ip": ip_sh,
            "tc": tc_sh,
            "nft": nft_sh,
            "sysctl": rec_sh("sysctl"),
            "modprobe": rec_sh("modprobe"),
            "ubus": "#!/bin/sh\necho '{}'\n",
            "logger": "#!/bin/sh\nexit 0\n",
            "ucode": ucode_sh,
            "awk": awk_sh,
        }
        for name, body in scripts.items():
            p = self.bin_dir / name
            p.write_text(body)
            p.chmod(0o755)

    def run(self, cmd="start"):
        self.sync_uci()
        env = os.environ.copy()
        env["PATH"] = f"{self.bin_dir}:/usr/bin:/bin:/sbin:/usr/sbin"
        env["MTK_QOS_UCI_BIN"] = str(self.bin_dir / "uci")
        env["MTK_QOS_TC_BIN"] = str(self.bin_dir / "tc")
        env["MTK_QOS_NFT_BIN"] = str(self.bin_dir / "nft")
        env["MTK_QOS_UBUS_BIN"] = str(self.bin_dir / "ubus")
        env["MTK_QOS_IP_BIN"] = str(self.bin_dir / "ip")
        env["MTK_QOS_SYSCTL_BIN"] = str(self.bin_dir / "sysctl")
        env["MTK_QOS_MODPROBE_BIN"] = str(self.bin_dir / "modprobe")
        env["MTK_QOS_UCODE_BIN"] = str(self.bin_dir / "ucode")
        env["MTK_QOS_RENDER_UC"] = str(RENDER_UC)
        env["MTK_QOS_UCI_DIR"] = str(self.uci_dir)
        env["MTK_QOS_INITD_DIR"] = str(self.initd_dir)
        env["MTK_QOS_LEASES_FILE"] = str(self.leases)
        env["MTK_QOS_ARP_FILE"] = str(self.arp)
        env["MTK_QOS_QDMA_DIR"] = str(self.qdma_dir)
        env["MTK_QOS_HNAT_DIR"] = str(self.hnat_dir)
        env["MTK_QOS_PCE_DIR"] = str(self.pce_dir)
        env["MTK_QOS_PPE_STATUS"] = str(self.ppe_status)
        env["MTK_QOS_DT_COMPAT"] = str(self.dt_compat)
        env["MTK_QOS_SYS_NET"] = str(self.sys_net)
        env["MTK_QOS_SYS_MOD"] = str(self.sys_mod)
        env["MTK_QOS_RUN_DIR"] = str(self.run_dir)
        return subprocess.run(
            ["/bin/sh", str(SCRIPT), cmd],
            env=env,
            capture_output=True,
            text=True,
        )


class MtkQosTests(unittest.TestCase):
    def test_1_wired_wan_simultaneous_4coproc(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.routes = "default via 100.64.0.1 dev eth1 metric 10\n"
            env.uci_kv.update({
                "mtk_qos.dev1.enabled": "1",
                "mtk_qos.dev1.ip": "192.168.59.50",
                "mtk_qos.dev1.upload_kbps": "10000",
                "mtk_qos.dev1.download_kbps": "40000",
                "mtk_qos.dev1.max_conn": "200",
                "mtk_qos.dev1.comment": "host_note",
            })
            res = env.run("start")
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertEqual((env.qdma_dir / "qdma_txq5").read_text().strip(), "2 0 0 1 10000 4 4")
            self.assertEqual((env.qdma_dir / "qdma_txq6").read_text().strip(), "0 0 0 0 0 4 4")
            self.assertEqual((env.qdma_dir / "qdma_txq37").read_text().strip(), "3 0 0 1 40000 4 4")
            j_wired = json.loads(env.run("json").stdout)
            self.assertEqual(j_wired["eqos_slots"][0]["mac"], "")
            self.assertEqual(j_wired["eqos_slots"][0]["comment"], "host_note")
            self.assertEqual((env.hnat_dir / "hnat_setting").read_text().strip(), "11 5")
            self.assertEqual((env.hnat_dir / "sqm_toggle").read_text().strip(), "1")
            self.assertEqual((env.hnat_dir / "qos_toggle").read_text().strip(), "1")
            cls = (env.pce_dir / "cls_entry").read_text().strip()
            self.assertIn("sport 4 4", cls)
            self.assertIn("fport 4", cls)
            tc_log = (env.logs / "tc.log").read_text() if (env.logs / "tc.log").exists() else ""
            self.assertNotIn("cake", tc_log)

    def test_2_5g_wwan_zero_cpu_no_cake(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.routes = "default via 10.18.64.110 dev wwan0_1 metric 12\n"
            env.uci_kv.update({
                "mtk_qos.dev1.enabled": "1",
                "mtk_qos.dev1.mac": "AA:BB:CC:DD:EE:02",
                "mtk_qos.dev1.upload_kbps": "5000",
                "mtk_qos.dev1.download_kbps": "25000",
                "mtk_qos.dev1.max_conn": "150",
            })
            res = env.run("start")
            self.assertEqual(res.returncode, 0, res.stderr)
            nft_txt = (env.run_dir / "mtk_qos.nft").read_text()
            self.assertIn("ip daddr 192.168.59.66 meta mark set meta mark & 0xf80fffff | 0x6500000", nft_txt)
            self.assertIn("meta mark set meta mark & 0xf80fffff | 0x4500000", nft_txt)
            self.assertIn("ct count over 150", nft_txt)
            tc_log = (env.logs / "tc.log").read_text() if (env.logs / "tc.log").exists() else ""
            self.assertNotIn("cake", tc_log)
            j = json.loads(env.run("json").stdout)
            self.assertEqual(j["mode"], "coprocessor_4x")
            self.assertEqual(j["wan_kind"], "cellular_5g")
            self.assertEqual(j["wan_dev"], "wwan0_1")

    def test_3_nft_lan_bypass_and_pppoe_lower_dev(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            (env.sys_net / "pppoe-wan").mkdir(exist_ok=True)
            (env.sys_net / "pppoe-wan" / "lower_eth1").write_text("up\n")
            env.routes = "default dev pppoe-wan metric 5\n"
            env.uci_kv.update({
                "mtk_qos.dev1.enabled": "1",
                "mtk_qos.dev1.ip": "192.168.59.77",
                "mtk_qos.dev1.upload_kbps": "8000",
                "mtk_qos.dev1.download_kbps": "50000",
            })
            res = env.run("start")
            self.assertEqual(res.returncode, 0, res.stderr)
            nft_txt = (env.run_dir / "mtk_qos.nft").read_text()
            self.assertIn("pppoe-wan", nft_txt)
            self.assertIn("eth1", nft_txt)
            self.assertIn("oifname {", nft_txt)
            self.assertIn('iifname "br-lan"', nft_txt)

    def test_4_hook_toggle_0_cake_fallback(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.uci_kv["mtk_qos.global.ack_prio"] = "0"
            (env.hnat_dir / "hook_toggle").write_text("disabled\n")
            env.routes = "default via 10.18.64.110 dev wwan0_1 metric 12\n"
            res = env.run("start")
            self.assertEqual(res.returncode, 0, res.stderr)
            tc_log = (env.logs / "tc.log").read_text()
            self.assertIn("qdisc replace dev wwan0_1 root cake", tc_log)
            self.assertIn("qdisc replace dev ifb4mtkqos root cake", tc_log)
            j = json.loads(env.run("json").stdout)
            self.assertEqual(j["mode"], "cake_fallback")
            self.assertEqual((env.hnat_dir / "qos_ack_prio").read_text().strip(), "1")

    def test_5_stop_full_cleanup_and_rollback(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.uci_kv["mtk_qos.global.ack_prio"] = "0"
            env.uci_kv.update({
                "mtk_qos.dev1.enabled": "1",
                "mtk_qos.dev1.ip": "192.168.59.50",
                "mtk_qos.dev1.upload_kbps": "10000",
                "mtk_qos.dev1.download_kbps": "40000",
            })
            self.assertEqual(env.run("start").returncode, 0)
            res = env.run("stop")
            self.assertEqual(res.returncode, 0, res.stderr)
            self.assertEqual((env.hnat_dir / "sqm_toggle").read_text().strip(), "0")
            self.assertEqual((env.hnat_dir / "qos_toggle").read_text().strip(), "0")
            self.assertEqual((env.hnat_dir / "hnat_setting").read_text().strip(), "11 5")
            self.assertEqual((env.hnat_dir / "qos_ack_prio").read_text().strip(), "1")
            self.assertEqual((env.qdma_dir / "qdma_sch2").read_text().strip(), "0 wrr 1000000")
            self.assertEqual((env.pce_dir / "cls_entry").read_text().strip(), "31")
            nft_log = (env.logs / "nft.log").read_text()
            self.assertIn("delete table inet mtk_qos", nft_log)
            self.assertFalse((env.run_dir / "state").exists())

    def test_6_mt7987_skips_pce_and_prerebuild_guard(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.dt_compat.write_bytes(b"hiveton,h5000m\x00mediatek,mt7987\x00")
            (env.pce_dir / "cls_entry").unlink()
            env.routes = "default via 10.18.64.110 dev wwan0_1 metric 12\n"
            res = env.run("start")
            self.assertEqual(res.returncode, 0, res.stderr)
            modprobe_log = (env.logs / "modprobe.log").read_text() if (env.logs / "modprobe.log").exists() else ""
            self.assertNotIn("pce", modprobe_log)
            j = json.loads(env.run("json").stdout)
            self.assertEqual(j["pce"]["supported"], 0)
            self.assertEqual(j["pce"]["loaded"], 0)
            self.assertEqual((env.hnat_dir / "qos_toggle").read_text().strip(), "1")

            (env.hnat_dir / "qos_dpi").unlink()
            res2 = env.run("start")
            self.assertEqual(res2.returncode, 0, res2.stderr)
            self.assertEqual((env.hnat_dir / "qos_toggle").read_text().strip(), "1 uplink")

    def test_status_uses_cached_tier1_occupancy(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.ppe_status.write_text("tier1_ppe_bind 17\ntier1_ppe_total 1024\n")
            (env.hnat_dir / "all_entry").write_text("state=BIND\n" * 200)

            res = env.run("json")
            self.assertEqual(res.returncode, 0, res.stderr)
            status = json.loads(res.stdout)
            self.assertEqual(status["ppe_bound"], 17)
            self.assertEqual(status["ppe_total"], 1024)

            env.ppe_status.write_text("tier1_ppe_bind 17\n")
            unknown = json.loads(env.run("json").stdout)
            self.assertIsNone(unknown["ppe_bound"])
            self.assertEqual(unknown["ppe_total"], 0)

    def test_json_reads_each_qdma_queue_file_once(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            (env.qdma_dir / "qdma_txq5").write_text(
                "scheduler: 0\npacket count: 41\npacket drop: 3\n"
            )

            res = env.run("json")
            self.assertEqual(res.returncode, 0, res.stderr)
            status = json.loads(res.stdout)
            self.assertEqual(status["queues"]["ul_eqos"], [41, 3])
            queue_reads = env.queue_reads.read_text().splitlines()
            self.assertEqual(len(queue_reads), 62)
            self.assertEqual(len(set(queue_reads)), 62)
            awk_calls = (env.logs / "awk_calls.log").read_text().splitlines()
            self.assertEqual(awk_calls.count("queue"), 1)

    def test_mandatory_hardware_write_failures_are_reported(self):
        for missing in ("qdma_txq6", "hnat_qos_toggle"):
            with self.subTest(missing=missing), tempfile.TemporaryDirectory() as td:
                env = FakeSysEnv(Path(td))
                if missing == "qdma_txq6":
                    (env.qdma_dir / missing).unlink()
                else:
                    (env.hnat_dir / "qos_toggle").unlink()

                res = env.run("start")
                self.assertNotEqual(res.returncode, 0)
                self.assertIn("failed", res.stderr)
                self.assertEqual((env.run_dir / "last_apply").read_text().strip(), "failed")

    def test_failed_apply_is_visible_after_prior_success(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            self.assertEqual(env.run("start").returncode, 0)
            (env.qdma_dir / "qdma_txq6").unlink()

            failed = env.run("reload")
            self.assertNotEqual(failed.returncode, 0)
            status = json.loads(env.run("json").stdout)
            self.assertEqual(status["active"], 1)
            self.assertEqual(status["last_apply"], "failed")

    def test_ack_priority_setting_is_binary_and_optional(self):
        for value in ("0", "1"):
            with self.subTest(value=value), tempfile.TemporaryDirectory() as td:
                env = FakeSysEnv(Path(td))
                env.uci_kv["mtk_qos.global.ack_prio"] = value
                res = env.run("start")
                self.assertEqual(res.returncode, 0, res.stderr)
                self.assertEqual((env.hnat_dir / "qos_ack_prio").read_text().strip(), value)

        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            (env.hnat_dir / "qos_ack_prio").unlink()
            res = env.run("start")
            self.assertEqual(res.returncode, 0, res.stderr)

        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.uci_kv["mtk_qos.global.ack_prio"] = "2"
            res = env.run("start")
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("invalid ack_prio", res.stderr)

    def test_fast_bind_range_and_stop_restore(self):
        # Legacy mtk_qos.global.fast_bind_pkt is ignored; turboacc value is used directly
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.uci_kv["mtk_qos.global.fast_bind_pkt"] = "31"
            env.uci_kv["turboacc.config.fastpath_mh_eth_hnat_bind_rate"] = "18"
            self.assertEqual(env.run("start").returncode, 0)
            self.assertEqual((env.hnat_dir / "hnat_setting").read_text().strip(), "11 18")
            st = json.loads(env.run("json").stdout)
            self.assertEqual(st["fast_bind_pkt"], 18)
            self.assertEqual(env.run("stop").returncode, 0)
            self.assertEqual((env.hnat_dir / "hnat_setting").read_text().strip(), "11 18")

        # Out-of-range or unset turboacc bind rate falls back cleanly to 5 on start and stop
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.uci_kv["turboacc.config.fastpath_mh_eth_hnat_bind_rate"] = "99"
            self.assertEqual(env.run("start").returncode, 0)
            self.assertEqual((env.hnat_dir / "hnat_setting").read_text().strip(), "11 5")
            st = json.loads(env.run("json").stdout)
            self.assertEqual(st["fast_bind_pkt"], 5)
            self.assertEqual(env.run("stop").returncode, 0)
            self.assertEqual((env.hnat_dir / "hnat_setting").read_text().strip(), "11 5")

    def test_sync_noop_lease_update_and_drift_heal(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.uci_kv.update({
                "mtk_qos.dev1.enabled": "1",
                "mtk_qos.dev1.mac": "AA:BB:CC:DD:EE:02",
                "mtk_qos.dev1.upload_kbps": "5000",
                "mtk_qos.dev1.download_kbps": "25000",
            })
            self.assertEqual(env.run("start").returncode, 0)
            # Simulate kernel formatted sqm_toggle readback as exposed by mtk_hnat
            (env.hnat_dir / "sqm_toggle").write_text(
                "enabled=1 dpi=1 ul_eqos=1..13 ul_sqm=16..31 dl_eqos=33..47 dl_sqm=48..63 qos_toggle=1 ul=1 dl=1\n"
            )
            (env.logs / "nft.log").unlink(missing_ok=True)
            (env.hnat_dir / "qos_toggle").write_text("SENTINEL_UNTOUCHED\n")
            (env.qdma_dir / "qdma_sch2").write_text("SENTINEL_SCH2\n")

            # 1. Identical config + WAN + leases + healthy live hardware -> complete no-op
            self.assertEqual(env.run("sync").returncode, 0)
            self.assertFalse((env.logs / "nft.log").exists())
            self.assertEqual((env.hnat_dir / "qos_toggle").read_text().strip(), "SENTINEL_UNTOUCHED")
            self.assertEqual((env.qdma_dir / "qdma_sch2").read_text().strip(), "SENTINEL_SCH2")

            # 2. DHCP lease IP changes -> only nftables table updates; QDMA/qos_toggle stay untouched
            env.leases.write_text("1700000100 aa:bb:cc:dd:ee:02 192.168.59.77 nas *\n")
            self.assertEqual(env.run("sync").returncode, 0)
            self.assertTrue((env.logs / "nft.log").exists())
            self.assertIn("192.168.59.77", (env.run_dir / "mtk_qos.nft").read_text())
            self.assertEqual((env.hnat_dir / "qos_toggle").read_text().strip(), "SENTINEL_UNTOUCHED")
            self.assertEqual((env.qdma_dir / "qdma_sch2").read_text().strip(), "SENTINEL_SCH2")

            # 3. Kernel sqm_toggle drifts (qos_toggle=0) -> full re-apply heals hardware
            (env.hnat_dir / "sqm_toggle").write_text(
                "enabled=1 dpi=1 ul_eqos=1..13 ul_sqm=16..31 dl_eqos=33..47 dl_sqm=48..63 qos_toggle=0 ul=0 dl=0\n"
            )
            self.assertEqual(env.run("sync").returncode, 0)
            self.assertEqual((env.hnat_dir / "qos_toggle").read_text().strip(), "1")
            self.assertEqual((env.qdma_dir / "qdma_sch2").read_text().strip(), "1 wrr 49734")

            # 4. WAN switch (eth1 -> wwan0_1) -> full re-apply updates wan_kind & nft
            env.routes = "default via 10.18.64.110 dev wwan0_1 metric 12\n"
            self.assertEqual(env.run("sync").returncode, 0)
            st = json.loads(env.run("json").stdout)
            self.assertEqual(st["wan_kind"], "cellular_5g")
            self.assertEqual(st["wan_dev"], "wwan0_1")

    def test_dhcp_hotplug_skips_when_no_device_rules(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.sync_uci()
            called = env.logs / "qos_called.log"
            qos_shim = env.bin_dir / "fake-qos"
            qos_shim.write_text(f"#!/bin/sh\necho \"$*\" >> {str(called)!r}\n")
            qos_shim.chmod(0o755)
            hook = PKG_DIR / "files" / "95-mtk-qos.dhcp"
            run_env = os.environ.copy()
            run_env.update({
                "ACTION": "add",
                "MTK_QOS_UCI_BIN": str(env.bin_dir / "uci"),
                "MTK_QOS_UCI_DIR": str(env.uci_dir),
                "MTK_QOS_BIN": str(qos_shim),
            })
            r1 = subprocess.run(["/bin/sh", str(hook)], env=run_env, capture_output=True, text=True)
            self.assertEqual(r1.returncode, 0)
            self.assertFalse(called.exists())

            env.uci_kv["mtk_qos.dev1.enabled"] = "1"
            env.sync_uci()
            r2 = subprocess.run(["/bin/sh", str(hook)], env=run_env, capture_output=True, text=True)
            self.assertEqual(r2.returncode, 0)
            self.assertEqual(called.read_text().strip(), "sync")

    def test_netsys_v2_mt7981_mt7986_rate_ceiling_and_json(self):
        for compat_bytes, exp_soc in (
            (b"mediatek,mt7986a-rfb\x00mediatek,mt7986\x00", "mt7986"),
            (b"mediatek,mt7981b-rfb\x00mediatek,mt7981\x00", "mt7981"),
        ):
            with self.subTest(soc=exp_soc), tempfile.TemporaryDirectory() as td:
                env = FakeSysEnv(Path(td))
                env.dt_compat.write_bytes(compat_bytes)
                (env.pce_dir / "cls_entry").unlink()

                env.uci_kv["mtk_qos.global.download_kbps"] = "2500000"
                env.uci_kv["mtk_qos.global.upload_kbps"] = "2500000"
                env.uci_kv["mtk_qos.global.overhead"] = "0"
                ok_res = env.run("start")
                self.assertEqual(ok_res.returncode, 0, ok_res.stderr)

                st = json.loads(env.run("json").stdout)
                self.assertEqual(st["soc"], exp_soc)
                self.assertEqual(st["netsys_ver"], 2)
                self.assertEqual(st["max_rate_kbps"], 2500000)
                self.assertEqual(st["pce"]["supported"], 0)

                env.uci_kv["mtk_qos.global.download_kbps"] = "3000000"
                bad_global = env.run("start")
                self.assertNotEqual(bad_global.returncode, 0)
                self.assertIn("invalid download_kbps", bad_global.stderr)

                env.uci_kv["mtk_qos.global.download_kbps"] = "0"
                env.uci_kv["mtk_qos.global.upload_kbps"] = "0"
                env.uci_kv.update({
                    "mtk_qos.dev1.enabled": "1",
                    "mtk_qos.dev1.ip": "192.168.59.50",
                    "mtk_qos.dev1.upload_kbps": "3000000",
                })
                bad_host = env.run("start")
                self.assertNotEqual(bad_host.returncode, 0)
                self.assertIn("exceeds platform max 2500000", bad_host.stderr)

    def test_sync_nft_failure_retries_preserving_qdma_sentinels_and_skips_third(self):
        for cake_mode in (False, True):
            with self.subTest(cake_mode=cake_mode), tempfile.TemporaryDirectory() as td:
                env = FakeSysEnv(Path(td))
                if cake_mode:
                    (env.hnat_dir / "hook_toggle").write_text("disabled\n")
                env.uci_kv.update({
                    "mtk_qos.dev1.enabled": "1",
                    "mtk_qos.dev1.mac": "AA:BB:CC:DD:EE:02",
                    "mtk_qos.dev1.upload_kbps": "5000",
                    "mtk_qos.dev1.download_kbps": "25000",
                })
                self.assertEqual(env.run("start").returncode, 0)
                self.assertFalse((env.run_dir / "pending_apply").exists())
                if not cake_mode:
                    (env.hnat_dir / "sqm_toggle").write_text(
                        "enabled=1 dpi=1 ul_eqos=1..13 ul_sqm=16..31 dl_eqos=33..47 dl_sqm=48..63 qos_toggle=1 ul=1 dl=1\n"
                    )
                (env.logs / "nft.log").unlink(missing_ok=True)
                (env.logs / "tc.log").unlink(missing_ok=True)
                (env.hnat_dir / "qos_toggle").write_text("SENTINEL_UNTOUCHED\n")
                (env.qdma_dir / "qdma_sch2").write_text("SENTINEL_SCH2\n")

                # 1. Lease IP changes and first nft -f fails -> official caches stay old, pending_apply=nft
                env.leases.write_text("1700000100 aa:bb:cc:dd:ee:02 192.168.59.77 nas *\n")
                (env.logs / "nft_fail").write_text("1\n")
                r1 = env.run("sync")
                self.assertNotEqual(r1.returncode, 0)
                self.assertEqual((env.run_dir / "last_apply").read_text().strip(), "failed")
                self.assertEqual((env.run_dir / "pending_apply").read_text().strip(), "nft")
                self.assertIn("192.168.59.66", (env.run_dir / "mtk_qos.nft").read_text())
                self.assertNotIn("192.168.59.77", (env.run_dir / "mtk_qos.nft").read_text())
                self.assertIn("192.168.59.66", (env.run_dir / "eqos_slots.tsv").read_text())
                self.assertEqual((env.hnat_dir / "qos_toggle").read_text().strip(), "SENTINEL_UNTOUCHED")
                self.assertEqual((env.qdma_dir / "qdma_sch2").read_text().strip(), "SENTINEL_SCH2")

                # 2. Retry with identical inputs once nft recovers -> succeeds, preserves QDMA/CAKE sentinels
                (env.logs / "nft_fail").unlink()
                (env.logs / "nft.log").unlink(missing_ok=True)
                r2 = env.run("sync")
                self.assertEqual(r2.returncode, 0, r2.stderr)
                self.assertIn("mtk_qos.nft.tmp", (env.logs / "nft.log").read_text())
                self.assertEqual((env.run_dir / "last_apply").read_text().strip(), "success")
                self.assertFalse((env.run_dir / "pending_apply").exists())
                self.assertIn("192.168.59.77", (env.run_dir / "mtk_qos.nft").read_text())
                self.assertIn("192.168.59.77", (env.run_dir / "eqos_slots.tsv").read_text())
                self.assertEqual((env.hnat_dir / "qos_toggle").read_text().strip(), "SENTINEL_UNTOUCHED")
                self.assertEqual((env.qdma_dir / "qdma_sch2").read_text().strip(), "SENTINEL_SCH2")
                if cake_mode:
                    self.assertFalse((env.logs / "tc.log").exists())

                # 3. Third identical and succeeded sync -> skipped
                (env.logs / "nft.log").unlink(missing_ok=True)
                r3 = env.run("sync")
                self.assertEqual(r3.returncode, 0, r3.stderr)
                self.assertFalse((env.logs / "nft.log").exists())
                self.assertEqual((env.hnat_dir / "qos_toggle").read_text().strip(), "SENTINEL_UNTOUCHED")
                self.assertEqual((env.qdma_dir / "qdma_sch2").read_text().strip(), "SENTINEL_SCH2")

    def test_sync_recovers_interrupted_cache_publish_preserving_qdma_sentinels(self):
        # Case A: nft succeeded, only mtk_qos.nft published while eqos_slots.tsv stayed stale
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.uci_kv.update({
                "mtk_qos.dev1.enabled": "1",
                "mtk_qos.dev1.mac": "AA:BB:CC:DD:EE:02",
                "mtk_qos.dev1.upload_kbps": "5000",
                "mtk_qos.dev1.download_kbps": "25000",
            })
            self.assertEqual(env.run("start").returncode, 0)
            (env.hnat_dir / "sqm_toggle").write_text(
                "enabled=1 dpi=1 ul_eqos=1..13 ul_sqm=16..31 dl_eqos=33..47 dl_sqm=48..63 qos_toggle=1 ul=1 dl=1\n"
            )
            env.leases.write_text("1700000100 aa:bb:cc:dd:ee:02 192.168.59.77 nas *\n")
            (env.hnat_dir / "qos_toggle").write_text("SENTINEL_UNTOUCHED\n")
            (env.qdma_dir / "qdma_sch2").write_text("SENTINEL_SCH2\n")
            (env.run_dir / "mtk_qos.nft").write_text(
                (env.run_dir / "mtk_qos.nft").read_text().replace("192.168.59.66", "192.168.59.77")
            )
            (env.run_dir / "pending_apply").write_text("nft\n")
            (env.logs / "nft.log").unlink(missing_ok=True)

            self.assertEqual(env.run("sync").returncode, 0)
            self.assertTrue((env.logs / "nft.log").exists())
            self.assertFalse((env.run_dir / "pending_apply").exists())
            self.assertIn("192.168.59.77", (env.run_dir / "eqos_slots.tsv").read_text())
            self.assertEqual((env.hnat_dir / "qos_toggle").read_text().strip(), "SENTINEL_UNTOUCHED")
            self.assertEqual((env.qdma_dir / "qdma_sch2").read_text().strip(), "SENTINEL_SCH2")

        # Case B: pending_apply=nft remains even though both caches already match target content
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.uci_kv.update({
                "mtk_qos.dev1.enabled": "1",
                "mtk_qos.dev1.mac": "AA:BB:CC:DD:EE:02",
                "mtk_qos.dev1.upload_kbps": "5000",
                "mtk_qos.dev1.download_kbps": "25000",
            })
            self.assertEqual(env.run("start").returncode, 0)
            (env.hnat_dir / "sqm_toggle").write_text(
                "enabled=1 dpi=1 ul_eqos=1..13 ul_sqm=16..31 dl_eqos=33..47 dl_sqm=48..63 qos_toggle=1 ul=1 dl=1\n"
            )
            (env.hnat_dir / "qos_toggle").write_text("SENTINEL_UNTOUCHED\n")
            (env.qdma_dir / "qdma_sch2").write_text("SENTINEL_SCH2\n")
            (env.run_dir / "pending_apply").write_text("nft\n")
            (env.logs / "nft.log").unlink(missing_ok=True)

            self.assertEqual(env.run("sync").returncode, 0)
            self.assertTrue((env.logs / "nft.log").exists())
            self.assertFalse((env.run_dir / "pending_apply").exists())
            self.assertEqual((env.hnat_dir / "qos_toggle").read_text().strip(), "SENTINEL_UNTOUCHED")
            self.assertEqual((env.qdma_dir / "qdma_sch2").read_text().strip(), "SENTINEL_SCH2")

            (env.logs / "nft.log").unlink(missing_ok=True)
            self.assertEqual(env.run("sync").returncode, 0)
            self.assertFalse((env.logs / "nft.log").exists())

    def test_full_apply_failure_after_qdma_write_forces_full_reconcile_on_next_sync(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.uci_kv.update({
                "mtk_qos.dev1.enabled": "1",
                "mtk_qos.dev1.ip": "192.168.59.50",
                "mtk_qos.dev1.upload_kbps": "10000",
                "mtk_qos.dev1.download_kbps": "40000",
            })
            self.assertEqual(env.run("start").returncode, 0)
            (env.hnat_dir / "sqm_toggle").write_text(
                "enabled=1 dpi=1 ul_eqos=1..13 ul_sqm=16..31 dl_eqos=33..47 dl_sqm=48..63 qos_toggle=1 ul=1 dl=1\n"
            )

            # Fail midway through QDMA write (qdma_txq5 written, then qdma_txq37 missing)
            (env.qdma_dir / "qdma_txq37").unlink()
            r_fail = env.run("reload")
            self.assertNotEqual(r_fail.returncode, 0)
            self.assertEqual((env.run_dir / "last_apply").read_text().strip(), "failed")
            self.assertEqual((env.run_dir / "pending_apply").read_text().strip(), "full")
            self.assertEqual((env.qdma_dir / "qdma_txq5").read_text().strip(), "2 0 0 1 10000 4 4")

            # Restore qdma_txq37 and plant sentinel on qdma_txq5; identical sync MUST run full reconcile
            (env.qdma_dir / "qdma_txq37").write_text("scheduler: 0\npacket count: 0\npacket drop: 0\n")
            (env.qdma_dir / "qdma_txq5").write_text("SENTINEL_Q5\n")
            r_heal = env.run("sync")
            self.assertEqual(r_heal.returncode, 0, r_heal.stderr)
            self.assertEqual((env.run_dir / "last_apply").read_text().strip(), "success")
            self.assertFalse((env.run_dir / "pending_apply").exists())
            self.assertEqual((env.qdma_dir / "qdma_txq5").read_text().strip(), "2 0 0 1 10000 4 4")
            self.assertEqual((env.qdma_dir / "qdma_txq37").read_text().strip(), "3 0 0 1 40000 4 4")

            # Third identical sync after full recovery skips cleanly
            (env.hnat_dir / "sqm_toggle").write_text(
                "enabled=1 dpi=1 ul_eqos=1..13 ul_sqm=16..31 dl_eqos=33..47 dl_sqm=48..63 qos_toggle=1 ul=1 dl=1\n"
            )
            (env.hnat_dir / "qos_toggle").write_text("SENTINEL_UNTOUCHED\n")
            (env.qdma_dir / "qdma_sch2").write_text("SENTINEL_SCH2\n")
            (env.logs / "nft.log").unlink(missing_ok=True)
            r_skip = env.run("sync")
            self.assertEqual(r_skip.returncode, 0, r_skip.stderr)
            self.assertFalse((env.logs / "nft.log").exists())
            self.assertEqual((env.hnat_dir / "qos_toggle").read_text().strip(), "SENTINEL_UNTOUCHED")
            self.assertEqual((env.qdma_dir / "qdma_sch2").read_text().strip(), "SENTINEL_SCH2")

    def _seed_tc_state(self, env: FakeSysEnv, devs: dict) -> None:
        state_path = env.logs / "tc_state.json"
        st = json.loads(state_path.read_text()) if state_path.exists() else {"devs": {}}
        for dev, d in devs.items():
            st["devs"][dev] = d
        state_path.write_text(json.dumps(st, indent=2))

    def _read_tc_state(self, env: FakeSysEnv) -> dict:
        return json.loads((env.logs / "tc_state.json").read_text())

    def test_cake_wan_switch_and_switchback_preserves_third_party_and_orders_ifb(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            (env.hnat_dir / "hook_toggle").write_text("disabled\n")
            env.routes = (
                "default via 192.168.1.1 dev eth1 metric 10\n"
                "default via 10.18.64.110 dev wwan0_1 metric 20\n"
            )
            # Pre-install third-party ingress filters on both WANs
            self._seed_tc_state(env, {
                "eth1": {
                    "root": None,
                    "ingress": True,
                    "filters": [
                        {"proto": "ip", "pref": "10", "kind": "u32", "handle": "800::800",
                         "action": "mirred (Egress Redirect to device ifb0) stolen"}
                    ],
                    "next_h": 1,
                },
                "wwan0_1": {
                    "root": None,
                    "ingress": True,
                    "filters": [
                        {"proto": "all", "pref": "50", "kind": "matchall", "handle": "0x2",
                         "action": "mirred (Egress Redirect to device ifb0) stolen"}
                    ],
                    "next_h": 3,
                },
            })

            # 1. Start on primary eth1: IFB root cake must precede eth1 filter add; third-party u32 stays
            r1 = env.run("start")
            self.assertEqual(r1.returncode, 0, r1.stderr)
            ops1 = (env.logs / "tc_ip.log").read_text().splitlines()
            ifb_cake_idx = next(i for i, l in enumerate(ops1) if "tc qdisc replace dev ifb4mtkqos root cake" in l)
            eth1_flt_idx = next(i for i, l in enumerate(ops1) if "tc filter add dev eth1" in l and "pref 49100 handle 0x4d54" in l)
            self.assertLess(ifb_cake_idx, eth1_flt_idx)
            st1 = self._read_tc_state(env)
            self.assertEqual(st1["devs"]["eth1"]["root"]["kind"], "cake")
            self.assertEqual([f["handle"] for f in st1["devs"]["eth1"]["filters"]], ["800::800", "0x4d54"])

            # 2. Switch primary WAN eth1 -> wwan0_1: old eth1 redirect removed BEFORE ip link del ifb4mtkqos
            (env.logs / "tc_ip.log").unlink(missing_ok=True)
            env.routes = (
                "default via 10.18.64.110 dev wwan0_1 metric 5\n"
                "default via 192.168.1.1 dev eth1 metric 20\n"
            )
            r2 = env.run("sync")
            self.assertEqual(r2.returncode, 0, r2.stderr)
            ops2 = (env.logs / "tc_ip.log").read_text().splitlines()
            del_flt_idx = next(i for i, l in enumerate(ops2) if "tc filter del dev eth1" in l and "pref 49100 handle 0x4d54" in l)
            del_ifb_idx = next(i for i, l in enumerate(ops2) if "ip link del dev ifb4mtkqos" in l)
            add_ifb_idx = next(i for i, l in enumerate(ops2) if "tc qdisc replace dev ifb4mtkqos root cake" in l)
            add_wwan_flt_idx = next(i for i, l in enumerate(ops2) if "tc filter add dev wwan0_1" in l and "pref 49100 handle 0x4d54" in l)
            self.assertLess(del_flt_idx, del_ifb_idx)
            self.assertLess(del_ifb_idx, add_ifb_idx)
            self.assertLess(add_ifb_idx, add_wwan_flt_idx)

            st2 = self._read_tc_state(env)
            self.assertIsNone(st2["devs"]["eth1"]["root"])
            self.assertTrue(st2["devs"]["eth1"]["ingress"])
            self.assertEqual([f["handle"] for f in st2["devs"]["eth1"]["filters"]], ["800::800"])
            self.assertEqual(st2["devs"]["wwan0_1"]["root"]["kind"], "cake")
            self.assertEqual([f["handle"] for f in st2["devs"]["wwan0_1"]["filters"]], ["0x2", "0x4d54"])
            self.assertEqual(json.loads(env.run("json").stdout)["wan_dev"], "wwan0_1")

            # 3. Switch back wwan0_1 -> eth1: wwan0_1 redirect removed BEFORE ip link del ifb4mtkqos
            (env.logs / "tc_ip.log").unlink(missing_ok=True)
            env.routes = (
                "default via 192.168.1.1 dev eth1 metric 5\n"
                "default via 10.18.64.110 dev wwan0_1 metric 20\n"
            )
            r3 = env.run("sync")
            self.assertEqual(r3.returncode, 0, r3.stderr)
            ops3 = (env.logs / "tc_ip.log").read_text().splitlines()
            del_wwan_idx = next(i for i, l in enumerate(ops3) if "tc filter del dev wwan0_1" in l and "handle 0x4d54" in l)
            del_ifb_idx3 = next(i for i, l in enumerate(ops3) if "ip link del dev ifb4mtkqos" in l)
            self.assertLess(del_wwan_idx, del_ifb_idx3)
            st3 = self._read_tc_state(env)
            self.assertIsNone(st3["devs"]["wwan0_1"]["root"])
            self.assertEqual([f["handle"] for f in st3["devs"]["wwan0_1"]["filters"]], ["0x2"])
            self.assertEqual([f["handle"] for f in st3["devs"]["eth1"]["filters"]], ["800::800", "0x4d54"])

            # 4. Switch back to 4-coprocessor hardware QoS: eth1 redirect removed BEFORE IFB delete
            (env.logs / "tc_ip.log").unlink(missing_ok=True)
            (env.hnat_dir / "hook_toggle").write_text("enabled\n")
            r4 = env.run("sync")
            self.assertEqual(r4.returncode, 0, r4.stderr)
            ops4 = (env.logs / "tc_ip.log").read_text().splitlines()
            del_eth_idx4 = next(i for i, l in enumerate(ops4) if "tc filter del dev eth1" in l and "handle 0x4d54" in l)
            del_ifb_idx4 = next(i for i, l in enumerate(ops4) if "ip link del dev ifb4mtkqos" in l)
            self.assertLess(del_eth_idx4, del_ifb_idx4)
            st4 = self._read_tc_state(env)
            self.assertEqual([f["handle"] for f in st4["devs"]["eth1"]["filters"]], ["800::800"])
            self.assertFalse((env.sys_net / "ifb4mtkqos").exists())

    def test_cake_legacy_upgrade_recognition_and_conflict_reporting(self):
        # Case A: Upgrade from legacy rule without pref/handle (auto pref 49152 handle 0x1 -> ifb4mtkqos)
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            (env.hnat_dir / "hook_toggle").write_text("disabled\n")
            (env.sys_net / "ifb4mtkqos").mkdir(exist_ok=True)
            self._seed_tc_state(env, {
                "ifb4mtkqos": {"root": {"kind": "cake", "args": "bandwidth 100000kbit"}, "ingress": False, "filters": [], "next_h": 1},
                "eth1": {
                    "root": {"kind": "cake", "args": "bandwidth 20000kbit"},
                    "ingress": True,
                    "filters": [
                        {"proto": "all", "pref": "49152", "kind": "matchall", "handle": "0x1",
                         "action": "mirred (Egress Redirect to device ifb4mtkqos) stolen"},
                        {"proto": "ip", "pref": "10", "kind": "u32", "handle": "800::800",
                         "action": "mirred (Egress Redirect to device ifb0) stolen"},
                    ],
                    "next_h": 2,
                },
            })
            r = env.run("start")
            self.assertEqual(r.returncode, 0, r.stderr)
            ops = (env.logs / "tc_ip.log").read_text().splitlines()
            del_leg_idx = next(i for i, l in enumerate(ops) if "tc filter del dev eth1" in l and "pref 49152 handle 0x1" in l)
            del_ifb_idx = next(i for i, l in enumerate(ops) if "ip link del dev ifb4mtkqos" in l)
            self.assertLess(del_leg_idx, del_ifb_idx)
            st = self._read_tc_state(env)
            self.assertEqual([f["handle"] for f in st["devs"]["eth1"]["filters"]], ["800::800", "0x4d54"])

        # Case B: Ambiguous filter on reserved pref 49100 -> report conflict, keep rules and IFB
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            (env.hnat_dir / "hook_toggle").write_text("disabled\n")
            (env.sys_net / "ifb4mtkqos").mkdir(exist_ok=True)
            self._seed_tc_state(env, {
                "ifb4mtkqos": {"root": {"kind": "cake", "args": ""}, "ingress": False, "filters": [], "next_h": 1},
                "eth1": {
                    "root": None,
                    "ingress": True,
                    "filters": [
                        {"proto": "ip", "pref": "49100", "kind": "flower", "handle": "0x1",
                         "action": "mirred (Egress Redirect to device ifb9) stolen"}
                    ],
                    "next_h": 2,
                },
            })
            r = env.run("start")
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("conflict: ambiguous ingress filter on eth1", r.stderr)
            self.assertTrue((env.sys_net / "ifb4mtkqos").exists())
            st = self._read_tc_state(env)
            self.assertEqual(len(st["devs"]["eth1"]["filters"]), 1)

        # Case C: Untracked new WAN has third-party root htb qdisc -> report conflict, preserve htb
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            (env.hnat_dir / "hook_toggle").write_text("disabled\n")
            env.routes = "default via 10.18.64.110 dev wwan0_1 metric 5\n"
            self._seed_tc_state(env, {
                "wwan0_1": {
                    "root": {"kind": "htb", "args": "r2q 10"},
                    "ingress": False,
                    "filters": [],
                    "next_h": 1,
                },
            })
            r = env.run("start")
            self.assertNotEqual(r.returncode, 0)
            self.assertIn("conflict: existing root qdisc 'htb' on wwan0_1", r.stderr)
            st = self._read_tc_state(env)
            self.assertEqual(st["devs"]["wwan0_1"]["root"]["kind"], "htb")

    def test_cake_mid_install_failure_recovers_on_retry(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            (env.hnat_dir / "hook_toggle").write_text("disabled\n")
            env.routes = "default via 192.168.1.1 dev eth1 metric 10\n"
            self.assertEqual(env.run("start").returncode, 0)

            # Switch to wwan0_1, fail once right when installing wwan0_1 ingress redirect (after IFB setup)
            env.routes = "default via 10.18.64.110 dev wwan0_1 metric 5\n"
            (env.logs / "tc_fail_once").write_text("tc filter add dev wwan0_1\n")
            r_fail = env.run("sync")
            self.assertNotEqual(r_fail.returncode, 0)
            self.assertEqual((env.run_dir / "last_apply").read_text().strip(), "failed")
            self.assertEqual((env.run_dir / "pending_apply").read_text().strip(), "full")
            self.assertIn("wwan0_1", (env.run_dir / "cake_pending").read_text())
            self.assertTrue((env.sys_net / "ifb4mtkqos").exists())

            # Retry with identical inputs -> cleans partial wwan0_1/IFB and converges cleanly
            r_ok = env.run("sync")
            self.assertEqual(r_ok.returncode, 0, r_ok.stderr)
            self.assertEqual((env.run_dir / "last_apply").read_text().strip(), "success")
            self.assertFalse((env.run_dir / "pending_apply").exists())
            self.assertFalse((env.run_dir / "cake_pending").exists())
            st = self._read_tc_state(env)
            self.assertEqual(st["devs"]["wwan0_1"]["root"]["kind"], "cake")
            self.assertEqual([f["handle"] for f in st["devs"]["wwan0_1"]["filters"]], ["0x4d54"])
            self.assertEqual(st["devs"]["ifb4mtkqos"]["root"]["kind"], "cake")
            self.assertEqual(json.loads(env.run("json").stdout)["wan_dev"], "wwan0_1")

    def test_json_single_awk_aggregates_all_ten_groups_and_handles_missing(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            samples = {
                0: (999, 99),
                5: (10, 1),
                13: (20, 2),
                14: (500, 50),
                15: (600, 60),
                16: (30, 3),
                17: (40, 4),
                29: (50, 5),
                30: (60, 6),
                31: (70, 7),
                32: (888, 88),
                33: (11, 1),
                47: (22, 2),
                48: (33, 3),
                49: (44, 4),
                61: (55, 5),
                62: (66, 6),
                63: (77, 7),
            }
            for q, (pkt, drp) in samples.items():
                (env.qdma_dir / f"qdma_txq{q}").write_text(
                    f"scheduler: 0\npacket count: {pkt}\npacket drop: {drp}\n"
                )
            (env.qdma_dir / "qdma_txq6").write_text(
                "scheduler: 0\npacket count: bad\npacket drop: NaN\n"
            )

            res = env.run("json")
            self.assertEqual(res.returncode, 0, res.stderr)
            st = json.loads(res.stdout)
            self.assertEqual(st["queues"], {
                "ul_eqos": [30, 3],
                "ul_rt": [30, 3],
                "ul_fair": [90, 9],
                "ul_video": [60, 6],
                "ul_p2p": [70, 7],
                "dl_eqos": [33, 3],
                "dl_rt": [33, 3],
                "dl_fair": [99, 9],
                "dl_video": [66, 6],
                "dl_p2p": [77, 7],
            })
            awk_calls = (env.logs / "awk_calls.log").read_text().splitlines()
            self.assertEqual(awk_calls.count("queue"), 1)
            self.assertEqual(len(env.queue_reads.read_text().splitlines()), 62)

        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            for q in range(64):
                (env.qdma_dir / f"qdma_txq{q}").unlink()
            res = env.run("json")
            self.assertEqual(res.returncode, 0, res.stderr)
            st = json.loads(res.stdout)
            for key in ("ul_eqos", "ul_rt", "ul_fair", "ul_video", "ul_p2p",
                        "dl_eqos", "dl_rt", "dl_fair", "dl_video", "dl_p2p"):
                self.assertEqual(st["queues"][key], [0, 0])
            awk_calls = (env.logs / "awk_calls.log").read_text().splitlines()
            self.assertEqual(awk_calls.count("queue"), 0)

    def test_stale_eqos_config_without_init_script_does_not_block(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            env.uci_kv["eqos.config.enabled"] = "1"

            # Stale /etc/config/eqos without installed /etc/init.d/eqos must not block
            r_stale = env.run("start")
            self.assertEqual(r_stale.returncode, 0, r_stale.stderr)

            # Once executable /etc/init.d/eqos exists, active eqos must block mtk-qos
            eqos_init = env.initd_dir / "eqos"
            eqos_init.write_text("#!/bin/sh\nexit 0\n")
            eqos_init.chmod(0o755)
            r_active = env.run("start")
            self.assertNotEqual(r_active.returncode, 0)
            self.assertIn("conflict: eqos or mtkhqos is enabled", r_active.stderr)

    def test_eqos_reserves_qid_14_and_15_for_hnat_tops(self):
        with tempfile.TemporaryDirectory() as td:
            env = FakeSysEnv(Path(td))
            for idx in range(1, 13):
                did = f"dev{idx:02d}"
                env.uci_kv[f"mtk_qos.{did}.enabled"] = "1"
                env.uci_kv[f"mtk_qos.{did}.ip"] = f"192.168.59.{100 + idx}"
                env.uci_kv[f"mtk_qos.{did}.upload_kbps"] = str(1000 + idx * 100)
                env.uci_kv[f"mtk_qos.{did}.download_kbps"] = str(2000 + idx * 100)

            (env.qdma_dir / "qdma_txq14").write_text("SENTINEL_Q14\n")
            (env.qdma_dir / "qdma_txq15").write_text("SENTINEL_Q15\n")

            r_start = env.run("start")
            self.assertEqual(r_start.returncode, 0, r_start.stderr)

            slots = (env.run_dir / "eqos_slots.tsv").read_text().splitlines()
            self.assertEqual(len(slots), 9)
            self.assertEqual([int(line.split("|")[0]) for line in slots], list(range(5, 14)))
            self.assertEqual((env.qdma_dir / "qdma_txq14").read_text(), "SENTINEL_Q14\n")
            self.assertEqual((env.qdma_dir / "qdma_txq15").read_text(), "SENTINEL_Q15\n")

            r_stop = env.run("stop")
            self.assertEqual(r_stop.returncode, 0, r_stop.stderr)
            self.assertEqual((env.qdma_dir / "qdma_txq14").read_text(), "SENTINEL_Q14\n")
            self.assertEqual((env.qdma_dir / "qdma_txq15").read_text(), "SENTINEL_Q15\n")


if __name__ == "__main__":
    unittest.main(verbosity=2)
