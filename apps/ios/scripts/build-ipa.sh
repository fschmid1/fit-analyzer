#!/usr/bin/env bash
# Builds build/FitAnalyzer.ipa for Sideloadly, without an Apple account.
#
# The archive is built with code signing disabled. The bundles then get an
# ad-hoc signature, which carries no identity but does carry the entitlements:
# without it the .ipa would not say that the app wants HealthKit and a shared
# Keychain group, and a re-signing tool could not know to request them.
#
# BUILD_NUMBER replaces the build number of project.yml. CI sets it, so that
# every release has a higher one.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v xcodegen >/dev/null; then
	echo "XcodeGen is missing. Install it with: brew install xcodegen" >&2
	exit 1
fi

archive=build/FitAnalyzer.xcarchive
payload=build/Payload
ipa=build/FitAnalyzer.ipa
rm -rf "$archive" "$payload" "$ipa"

xcodegen generate --quiet
xcodebuild archive -quiet \
	-project FitAnalyzer.xcodeproj \
	-scheme FitAnalyzer \
	-configuration Release \
	-destination "generic/platform=iOS" \
	-archivePath "$archive" \
	${BUILD_NUMBER:+CURRENT_PROJECT_VERSION="$BUILD_NUMBER"} \
	CODE_SIGNING_ALLOWED=NO

mkdir -p "$payload"
cp -R "$archive/Products/Applications/FitAnalyzer.app" "$payload/"
app="$payload/FitAnalyzer.app"

# An ad-hoc signature has no team to put in front of the Keychain groups.
sign() {
	sed 's/\$(AppIdentifierPrefix)//' "$1" >build/ad-hoc.entitlements
	codesign --force --sign - --entitlements build/ad-hoc.entitlements "$2"
}
# Inside out: the app's signature covers the extension.
sign Widgets/Widgets.entitlements "$app/PlugIns/Widgets.appex"
sign FitAnalyzer/FitAnalyzer.entitlements "$app"
codesign --verify --deep --strict "$app"

(cd build && zip -qry FitAnalyzer.ipa Payload)
rm -rf "$payload"
echo "Built $PWD/$ipa"
