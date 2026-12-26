export class DashboardReadError extends Error {
  constructor(readonly status: number) {
    super('Dashboard data is unavailable');
  }
}

/** Bounded recovery for read-only dashboard requests when the API is waking up. */
export async function readDashboardJson(url: string, signal: AbortSignal, token?: string): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    try {
      signal.throwIfAborted();
      const response = await fetch(url, {
        headers: token ? { Authorization: 'Bearer ' + token } : undefined,
        cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]),
      });
      if (!response.ok) throw new DashboardReadError(response.status);
      return await response.json();
    } catch (error) {
      if (signal.aborted || attempt > 0 ||
        (error instanceof DashboardReadError && ![502, 503, 504].includes(error.status))) throw error;
      await new Promise(resolve => setTimeout(resolve, 600));
    }
  }
}
