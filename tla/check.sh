#!/usr/bin/env bash
# Runs TLC on every configuration: the model must pass, and each mutant must break its property.
# Needs Java and tla2tools.jar (https://github.com/tlaplus/tlaplus/releases); set TLA2TOOLS to its path.
set -euo pipefail
cd "$(dirname "$0")"
jar=${TLA2TOOLS:-$HOME/.local/share/tlaplus/tla2tools.jar}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp Printing.tla "$work"/
runs=(
	"Printing -"
	"Bug_eager Agreement"
	"Bug_ghost JobHasFile"
	"Bug_linger OnlyWhileShared"
	"Bug_dead Available"
)
status=0
for run in "${runs[@]}"; do
	read -r cfg want <<<"$run"
	[[ $want == - ]] && want=""
	log=$work/$cfg.log
	if java -XX:+UseParallelGC -cp "$jar" tlc2.TLC -workers auto -deadlock \
		-metadir "$work/meta-$cfg" -config "$PWD/$cfg.cfg" "$work/Printing.tla" >"$log" 2>&1; then
		got=""
	else
		got=$(grep -oE "(Invariant|Action property|Temporal property) [A-Za-z]+ (is|was) violated|Temporal properties were violated" "$log" | head -1 |
			awk '{print ($1 == "Invariant") ? $2 : ($2 == "properties") ? "temporal" : $3}')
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
