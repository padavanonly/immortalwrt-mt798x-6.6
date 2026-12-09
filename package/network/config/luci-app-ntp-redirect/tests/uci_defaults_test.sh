#!/bin/sh
# Runs the uci-defaults script against a tiny mock `uci` (flat key=value file).
D=$(cd "$(dirname "$0")/../root/etc/uci-defaults" && pwd)/90-ntp-redirect-family
fail=0
run() { # name expected options...
	n=$1; exp=$2; shift 2
	t=$(mktemp -d); : > $t/db
	[ "$1" = none ] || { echo "firewall.ntp_redirect=redirect" > $t/db
	for o in "$@"; do echo "firewall.ntp_redirect.${o%%=*}=${o#*=}" >> $t/db; done; }
	cat > $t/uci <<'M'
#!/bin/sh
[ "$1" = -q ] && shift
db=$MOCKDB
case $1 in
get) sed -n "s/^$2=//p" $db | head -1;;
show) grep "^$2" $db;;
set) k=${2%%=*}; v=${2#*=}; grep -v "^$k=" $db > $db.n; echo "$k=$v" >> $db.n; mv $db.n $db;;
commit) :;;
esac
M
	chmod +x $t/uci
	MOCKDB=$t/db PATH=$t:$PATH sh $D
	got=$(sed -n 's/^firewall.ntp_redirect.family=//p' $t/db)
	[ "$got" = "$exp" ] && echo "PASS $n" || { echo "FAIL $n got='$got'"; fail=1; }
	rm -rf $t
}
B="name=Redirect NTP requests src=lan proto=udp src_dport=123 dest_port=123 target=DNAT"
set -f
base() { echo "name=Redirect NTP requests"; }
OLDIFS=$IFS
legacy() { run "$@" "name=Redirect NTP requests" src=lan proto=udp src_dport=123 dest_port=123 target=DNAT; }
legacy legacy any
legacy ipv4 ipv4 family=ipv4
legacy disabled "" enabled=0
legacy custom "" src_mac=aa:bb:cc:dd:ee:ff
run none "" none
run othername "" "name=x" src=lan proto=udp src_dport=123 dest_port=123 target=DNAT
exit $fail
