# Writing page

Juan's quiet place to write drafts: headings and lists; in Write mode only his text (the controls fade while he types); in Edit mode a live reading grade, Hemingway-style marks plus his own voice marks, a "Check my voice" button that asks Claude, drafts synced between computer and phone, and Copy for Notion. It is a private Claude artifact, slug `855dc661-6611-48f4-ab79-fa62ef6d2229` (https://claude.ai/artifact/HUBWMJRSv1xS3Hot6dj9ng), declaring `db`, `user`, `sample` and `desktop`. Spec: `docs/superpowers/specs/2026-12-04-writing-page-design.md`.

To change it: `npm install`, edit `src/`, then `npm test && npm run build`. Republish `dist/index.html` as `index.html` and `dist/app.js` as `app.js` with the artifacts tool `publish_files` (slug above, base_version from `get_artifact`). The capability declaration carries over on a republish; drafts live under `data/users/<id>/` in the artifact's db, so they survive republishes.
