#!/usr/bin/env bash
# Runs the package tests on the Mac and the app tests in a simulator.
#
#   scripts/test.sh                 packages, then the app on "iPhone 17"
#   scripts/test.sh "iPhone Air"    another simulator
#   scripts/test.sh --packages      packages only
set -euo pipefail
cd "$(dirname "$0")/.."

# The packages depend on each other; separate build folders let them run at once.
pids=()
for package in Packages/*/; do
	swift test --quiet --package-path "$package" &
	pids+=($!)
done
failed=0
for pid in "${pids[@]}"; do wait "$pid" || failed=1; done
[ "$failed" = 0 ] || { echo "Package tests failed" >&2; exit 1; }

simulator=${1:-iPhone 17}
[ "$simulator" = "--packages" ] && exit 0

xcodegen generate --quiet
xcodebuild test -quiet \
	-project FitAnalyzer.xcodeproj \
	-scheme FitAnalyzer \
	-destination "platform=iOS Simulator,name=$simulator" \
	-derivedDataPath build/DerivedData
