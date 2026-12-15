# Context Map

## Contexts

- [Shared](./packages/shared/CONTEXT.md) — cross-app contracts: activity records, cross-training sessions, trainer chat shapes, user settings
- [Server](./apps/server/CONTEXT.md) — Bun HTTP API, SQLite persistence, trainer chat streaming, attachment storage
- [Web](./apps/web/CONTEXT.md) — React/Vite client: FIT parsing, charts, trainer chat UX, attachment capture and viewing

## Relationships

- **Server & Web → Shared**: both apps consume the shared trainer-chat and Training state types; the server owns persistence and streaming, the web owns parsing and UX
- **Web → Server**: attachment bytes flow upload-first (`POST /api/trainer/attachments`), chat messages reference attachments by id over the existing SSE chat flow