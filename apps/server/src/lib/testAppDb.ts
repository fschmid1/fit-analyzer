import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Side-effect import for tests of modules bound to the shared `db` singleton:
 * points DB_PATH at a fresh temp file. Import it before anything that loads
 * db.ts.
 */
process.env.DB_PATH = join(
	mkdtempSync(join(tmpdir(), "fit-analyzer-test-")),
	"test.db",
);
