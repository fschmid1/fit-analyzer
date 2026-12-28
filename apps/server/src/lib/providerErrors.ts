/** No complete response arrived: DNS, connection, TLS or a broken body. */
export class NetworkError extends Error {
	constructor(cause: unknown) {
		super(cause instanceof Error ? cause.message : String(cause), { cause });
		this.name = "NetworkError";
	}
}

/** Mark a failing `fetch` or body read as a {@link NetworkError}. */
export async function overNetwork<T>(operation: Promise<T>): Promise<T> {
	try {
		return await operation;
	} catch (err) {
		throw new NetworkError(err);
	}
}

/** An HTTP error response from a provider. */
export class ProviderHttpError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

/** Whether the same request may succeed later: network, rate limit, outage. */
export function isTransientProviderError(err: unknown): boolean {
	if (err instanceof NetworkError) return true;
	return (
		err instanceof ProviderHttpError &&
		(err.status === 429 || err.status >= 500)
	);
}
