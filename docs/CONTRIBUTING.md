# Contributing

The app uses TypeScript for the Worker and native browser modules for the UI. Each change should update its vocabulary, schema, or documentation when the corresponding contract changes.

```sh
pnpm install
pnpm run typecheck
pnpm run lint
pnpm test
pnpm run seed:local
pnpm run dev
```

The project uses pnpm's lockfile to pin dependency versions. A change to a dependency checks the registry and updates the package manifest and lockfile together. The TypeScript compiler checks Worker code, and ESLint uses the Babel TypeScript parser because the current TypeScript compiler does not ship the JavaScript parser API expected by TypeScript ESLint.

The leak suite exercises public, signed-in, owner, and crawler access. A new record or representation should add a distinct fixture marker at each applicable tier and verify both permitted and denied disclosure. The suite also covers per-user isolation, local JWT verification, D1 transactions, the export schema, workflows, and rendering all registered pages in a DOM.

Screenshots use the public board, fictional seed data, and reduced motion. The files use viewport, theme, style, and view names. Phone views use a 390-pixel viewport, tablet views use a 1024 by 1366 portrait viewport, and desktop views use 1440 pixels. Radar images run from the page top to the end of the radar panel, or start at the panel on phones. The table images start at Entries, and the other images capture the first viewport of each page. Browser checks should cover keyboard navigation, focus that stays clear of the sticky header, reduced motion, print output for a dossier, and text contrast against the composited background in all four theme and style combinations and with each accent preset. Tablet landscape at 1366 by 1024 and wide desktop at 1920 pixels are worth a visual pass as well. The app does not contact a font CDN.

Migrations use numbered, forward-only SQL files. Tests must exercise a migration from an empty database and from a seeded previous version. A contributor can add an adapter to an existing port through its registration hook, with a contract test for its configuration and failure behavior.

## Browser smoke checks

The optional browser test runs against a seeded Worker on loopback with an installed Chromium or Chrome executable. Set `INTEL_TEST_BROWSER` to the executable path and `INTEL_TEST_ORIGIN` to the local Worker origin, then run `pnpm test test/browser.test.ts`. The test checks the interstitial, palette search, dossier navigation, theme changes, and sign-out at phone, split, tablet, and desktop widths.
