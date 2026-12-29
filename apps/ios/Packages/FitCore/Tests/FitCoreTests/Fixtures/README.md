Fixtures the TypeScript tests export; see apps/server/src/iosContract.test.ts.

`toolDisplays.json` and `onboardingPrompts.json` were made once, by hand: the
first holds the answers of the server's tools for a seeded ride (the two plan
tools need a connected calendar and are written out), each with the text that
`renderToolDisplay` of the web app gives for it; the second what
`generatePrompt` returns for two sets of answers.
