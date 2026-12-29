import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const env = createEnv({
	server: {
		PORT: z.coerce.number().default(3001),
		DB_PATH: z.string().default("./data/fit-analyzer.db"),
		OPENROUTER_KEY: z.string().optional(),
		OLLAMA_CLOUD_KEY: z.string().optional(),
		OLLAMA_BASE_URL: z.string().default("https://ollama.com"),
		STRAVA_CLIENT_ID: z.string().optional(),
		STRAVA_CLIENT_SECRET: z.string().optional(),
		STRAVA_REDIRECT_URI: z.string().optional(),
		STRAVA_WEBHOOK_VERIFY_TOKEN: z.string().optional(),
		WAHOO_CLIENT_ID: z.string().optional(),
		WAHOO_CLIENT_SECRET: z.string().optional(),
		WAHOO_REDIRECT_URI: z.string().optional(),
		WAHOO_WEBHOOK_TOKEN: z.string().optional(),
		GOOGLE_CLIENT_ID: z.string().optional(),
		GOOGLE_CLIENT_SECRET: z.string().optional(),
		GOOGLE_REDIRECT_URI: z.string().optional(),
		NTFY_HOST: z.string().optional(),
		NTFY_TOKEN: z.string().optional(),
		APP_BASE_URL: z.string().optional(),
		// Bearer-token access for the iOS app. Off unless both are set.
		OIDC_ISSUER: z.url().optional(),
		OIDC_AUDIENCE: z.string().optional(),
		OIDC_PORT: z.coerce.number().default(3002),
		OW_API_KEY: z.string().optional(),
		OW_BASE_URL: z.string().optional(),
	},
	runtimeEnv: process.env,
	emptyStringAsUndefined: true,
});
