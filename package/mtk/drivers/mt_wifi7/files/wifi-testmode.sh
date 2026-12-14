#!/bin/sh

cfg80211_tool() {
	[ -x "/usr/sbin/mwctl" ] && {
		/usr/sbin/mwctl "$@"
		return
	}

	[ -x "/usr/sbin/iwpriv" ] && {
		/usr/sbin/iwpriv "$@"
		return
	}
}

set_testmode_en() {
	[ "$1" = "0" ] && {
		cfg80211_tool ra0 set testmode_en=0
	} || {
		cfg80211_tool ra0 set testmode_en=1
	}

	[ -f /etc/wireless/l1profile.dat ] || return 0

	for idx in 0 1 2 3; do
		option="INDEX${idx}_profile_path"
		profile_list="$(grep -i "^${option}=" /etc/wireless/l1profile.dat | head -n 1 | awk -F'=' '{print $2}' | tr -d ' \r\n')"
		[ -n "$profile_list" ] || continue
		old_ifs="$IFS"
		IFS=';'
		for profile_path in $profile_list; do
			[ -f "$profile_path" ] || continue
			if [ "$1" = "0" ]; then
				sed -i 's/TestModeEn=1/TestModeEn=0/g' "$profile_path"
			else
				sed -i 's/TestModeEn=0/TestModeEn=1/g' "$profile_path"
			fi
		done
		IFS="$old_ifs"
	done
}


if [ "$1" = "1" ]; then
	echo "TestModeEn=1, Test mode"
	set_testmode_en 1
	wifi down
	wifi up
elif [ "$1" = "0" ]; then
	echo "TestModeEn=0, Normal mode"
	set_testmode_en 0
	wifi down
	wifi up
fi

