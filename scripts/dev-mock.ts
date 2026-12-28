/**
 * Starts the local dev stack against a dedicated mock database.
 *
 * - Seeds `data/mock-history.db` with mock rides and cross-training sessions.
 * - Starts the API server on :3001 with DB_PATH pointed at that database.
 * - Starts the Vite client on :5173 (which proxies /api and injects the dev
 *   Authentik headers).
 *
 * Usage:
 *   bun run dev:mock
 *
 * Environment overrides:
 *   MOCK_DB_PATH  Database file to use (default: data/mock-history.db)
 *   MOCK_USER_ID  User id to seed for (default: accounts@festech.de)
 */

import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { MOCK_USER_ID, seedMockHistory } from "./mock-history-data.ts";

const root = resolve(import.meta.dir, "..");
const dbPath = resolve(
	root,
	process.env.MOCK_DB_PATH ?? "data/mock-history.db",
);
const userId = process.env.MOCK_USER_ID ?? MOCK_USER_ID;

mkdirSync(dirname(dbPath), { recursive: true });

// db.ts reads DB_PATH when it is first imported, so set it before the dynamic
// import below. The server child gets the same absolute path in its env.
process.env.DB_PATH = dbPath;
const { db } = await import("../apps/server/src/db.ts");
const counts = seedMockHistory(db, userId);
db.close();

console.log(
	`[mock] Seeded ${counts.rides} rides and ${counts.sessions} cross-training sessions for ${userId}`,
);
console.log(`[mock] Database: ${dbPath}`);

const children: ChildProcess[] = [];
let shuttingDown = false;

function signalChild(child: ChildProcess, signal: NodeJS.Signals): void {
	if (!child.pid || child.killed) return;
	try {
		if (process.platform !== "win32") {
			process.kill(-child.pid, signal);
		} else {
			child.kill(signal);
		}
	} catch {
		// Process already exited.
	}
}

function shutdown(exitCode: number): void {
	if (shuttingDown) return;
	shuttingDown = true;
	process.exitCode = exitCode;

	for (const child of children) {
		signalChild(child, "SIGTERM");
	}

	const deadline = setTimeout(() => {
		for (const child of children) {
			signalChild(child, "SIGKILL");
		}
		process.exit(exitCode);
	}, 1500);
	deadline.unref();
}

function start(
	name: string,
	command: string,
	args: string[],
	cwd: string,
	env: NodeJS.ProcessEnv,
): void {
	const child = spawn(command, args, {
		cwd,
		env,
		stdio: "inherit",
		detached: process.platform !== "win32",
	});
	children.push(child);

	child.on("error", (error) => {
		console.error(`[${name}] Failed to start:`, error);
		shutdown(1);
	});

	child.on("exit", (code, signal) => {
		if (shuttingDown) return;
		console.error(
			`[${name}] Exited ${signal ? `from signal ${signal}` : `with code ${code ?? 1}`}. Stopping dev stack.`,
		);
		shutdown(code ?? 1);
	});
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
process.on("SIGHUP", () => shutdown(0));

start(
	"server",
	process.execPath,
	["--watch", "src/index.ts"],
	resolve(root, "apps/server"),
	{ ...process.env, DB_PATH: dbPath },
);

start("web", process.execPath, ["run", "dev"], resolve(root, "apps/web"), {
	...process.env,
});
