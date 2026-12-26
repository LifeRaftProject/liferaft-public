#!/bin/bash
# Runs a command and writes down what came of it, so that nobody has to trust a summary.
#
#     tools/dev/evidence.sh FOLDER NAME COMMAND...
#
# All it says goes to FOLDER/NAME.log, and one line to FOLDER/results.tsv: the name, the exit status, when it started and
# ended, what was tested (LIFERAFT_OF, the sum of the source), and the last thing it said. This script ends with the exit
# status of the command.
folder=$1 name=$2
shift 2
mkdir -p "$folder"
# A test that runs again keeps the words of the time before.
if [ -e "$folder/$name.log" ]; then
    mkdir -p "$folder/before"
    mv "$folder/$name.log" "$folder/before/$name-$(date -r "$folder/$name.log" +%H%M%S).log"
fi
began=$(date '+%Y-%m-%d %H:%M:%S %z')
"$@" > "$folder/$name.log" 2>&1 < /dev/null
status=$?
last=$(grep -v '^\s*$' "$folder/$name.log" | tail -n 1 | tr -d '\t\r\0' | cut -c1-200)
# One at a time, or the lines of tests that end in the same moment run into each other.
(
    flock 8
    printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$name" "$status" "$began" "$(date '+%Y-%m-%d %H:%M:%S %z')" "${LIFERAFT_OF:-live}" "$last" >> "$folder/results.tsv"
) 8< "${LIFERAFT_CACHE:-$HOME/.cache/liferaft}"
if [ $status = 0 ]; then echo "  good  $name"; else echo "  BAD   $name: status $status. $last"; fi
exit $status
