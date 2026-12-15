#!/usr/bin/env bash
# Runs TLC on every configuration: the model must pass, and each mutant must break its property.
# Needs Java and tla2tools.jar (https://github.com/tlaplus/tlaplus/releases); set TLA2TOOLS to its path.
set -euo pipefail
cd "$(dirname "$0")"
jar=${TLA2TOOLS:-$HOME/.local/share/tlaplus/tla2tools.jar}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp Printing.tla Chat.tla Transfer.tla Media.tla Pairing.tla "$work"/
runs=(
	"Printing Printing -"
	"Printing_printers Printing -"
	"Printing_senders Printing -"
	"Bug_eager Printing Agreement"
	"Bug_ghost Printing JobHasFile"
	"Bug_linger Printing OnlyWhileShared"
	"Bug_dead Printing Available"
	"Bug_trust Printing Checked"
	"Chat Chat -"
	"Chat_room Chat -"
	"Chat_nohello Chat NameRight"
	"Chat_rush Chat InOrder"
	"Chat_stale Chat InOrder"
	"Chat_nodedupe Chat InOrder"
	"Chat_noresend Chat Arrives"
	"Chat_linger Chat TypingSeen"
	"Chat_nohold Chat HeldGoes"
	"Transfer Transfer -"
	"Transfer_empty Transfer -"
	"Transfer_room Transfer -"
	"Transfer_mix Transfer NoOdd"
	"Transfer_keep Transfer TakenBack"
	"Transfer_race Transfer NoOdd"
	"Transfer_silent Transfer Settles"
	"Transfer_restart Transfer NoOdd"
	"Media Media -"
	"Media_room Media -"
	"Media_untagged Media NoGhost"
	"Media_stays Media Goes"
	"Media_norejoin Media Shows"
	"Pairing Pairing -"
	"Pairing_one Pairing -"
	"Pairing_reuse Pairing Once"
	"Pairing_late Pairing NotAfter"
)
status=0
for run in "${runs[@]}"; do
	read -r cfg module want <<<"$run"
	[[ $want == - ]] && want=""
	log=$work/$cfg.log
	if java -XX:+UseParallelGC -cp "$jar" tlc2.TLC -workers auto -deadlock \
		-metadir "$work/meta-$cfg" -config "$PWD/$cfg.cfg" "$work/$module.tla" >"$log" 2>&1; then
		got=""
	else
		got=$(grep -oE "(Invariant|Action property|Temporal property) [A-Za-z]+ (is|was) violated|Temporal properties were violated" "$log" | head -1 |
			awk '{print ($1 == "Invariant") ? $2 : ($2 == "properties") ? "temporal" : $3}' || true)
		got=${got:-error}
	fi
	# TLC does not name a violated temporal property; the mutant's configuration checks that one only.
	[[ $got == temporal ]] && got=$want
	if [[ $got == "$want" ]]; then
		echo "ok   $cfg (${got:-passed})" >&2
	else
		echo "FAIL $cfg (got ${got:-passed}, want ${want:-passed})" >&2
		tail -60 "$log" >&2
		status=1
	fi
done
exit "$status"
