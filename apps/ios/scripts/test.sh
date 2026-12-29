#!/usr/bin/env bash
# Runs the package tests on the Mac and the app tests in a simulator.
#
#   scripts/test.sh                 packages, then the app on "iPhone 17"
#   scripts/test.sh "iPhone Air"    another simulator
#   scripts/test.sh --packages      packages only
set -euo pipefail
cd "$(dirname "$0")/.."

# FitStore depends on FitAPI; separate build folders let both run at once.
swift test --quiet --package-path Packages/FitAPI &
fit_api=$!
swift test --quiet --package-path Packages/FitStore &
fit_store=$!
failed=0
wait "$fit_api" || failed=1
wait "$fit_store" || failed=1
[ "$failed" = 0 ] || { echo "Package tests failed" >&2; exit 1; }

simulator=${1:-iPhone 17}
[ "$simulator" = "--packages" ] && exit 0

xcodegen generate --quiet
xcodebuild test -quiet \
	-project FitAnalyzer.xcodeproj \
	-scheme FitAnalyzer \
	-destination "platform=iOS Simulator,name=$simulator" \
	-derivedDataPath build/DerivedData
