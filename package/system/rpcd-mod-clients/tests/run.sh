#!/bin/sh
# Build and run the host-side flow table capacity test for traffic.c.
# libubox/libubus headers and avl.c are taken from a configured build tree:
#   TOPDIR=/path/to/buildroot sh tests/run.sh
set -e
here=$(cd "$(dirname "$0")" && pwd)
: "${TOPDIR:?set TOPDIR to a configured OpenWrt build tree}"
inc=$(ls -d "$TOPDIR"/staging_dir/target-*/usr/include | head -n1)
ubox=$(ls -d "$TOPDIR"/build_dir/target-*/libubox-* | head -n1)
if [ -n "${OUT:-}" ]; then
	out=$OUT
	remove_out=0
	mkdir -p "$out"
else
	temp_root=${TMPDIR:-/tmp}
	out=$(mktemp -d "$temp_root/rpcd-mod-clients-traffic.XXXXXX")
	remove_out=1
fi
out=$(cd "$out" && pwd)
state_file="$out/traffic-state-$$"
state_define="-DSTATE_FILE=\"$state_file\""
cleanup() {
	rm -f "$state_file" "$state_file.new"
	if [ "$remove_out" -eq 1 ]; then
		rm -rf "$out"
	fi
}
trap cleanup 0
trap 'cleanup; exit 1' HUP INT TERM
cc -std=gnu11 -O1 -g -Wall -Wno-unused-function -ffunction-sections -fdata-sections \
	-D'assert(x)=((void)(x))' "$state_define" \
	-I"$inc" -I"$inc/libubox" \
	-o "$out/traffic_table_test" "$here/traffic_table_test.c" \
	"$ubox/avl.c" "$ubox/avl-cmp.c" -Wl,--gc-sections
for n in 32767 32768 32769; do
	"$out/traffic_table_test" "$n"
done

# discover.c is built against the real libnl-tiny sources; the staging
# netlink/ directory must not be on the include path, it shadows <errno.h>.
nl=$(ls -d "$TOPDIR"/build_dir/target-*/libnl-tiny-* | head -n1)
cc -std=gnu11 -O1 -g -Wall -Wno-unused-function -D'assert(x)=((void)(x))' \
	-I"$here/../src" -I"$inc" -I"$inc/libnl-tiny" -I"$inc/libubox" -I"$nl/include" -I"$nl" \
	-o "$out/neighbor_snapshot_test" "$here/neighbor_snapshot_test.c" \
	"$nl"/attr.c "$nl"/msg.c "$nl"/nl.c "$nl"/socket.c "$nl"/handlers.c "$nl"/error.c \
	"$nl"/cache.c "$nl"/object.c "$nl"/cache_mngt.c \
	"$ubox/avl.c" "$ubox/avl-cmp.c" -Wl,--unresolved-symbols=ignore-all
"$out/neighbor_snapshot_test"
"$out/traffic_table_test" --lifecycle
