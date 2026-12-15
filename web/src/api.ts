export interface Link {
  code: string;
  url: string;
  createdAt: string;
  clicks: number;
  shortUrl: string;
}

export interface Bucket {
  label: string;
  clicks: number;
}

export interface Stats {
  code: string;
  url: string;
  totalClicks: number;
  range: { from: string; to: string; days: number };
  daily: { date: string; clicks: number }[];
  device: Bucket[];
  browser: Bucket[];
  os: Bucket[];
  referrer: Bucket[];
  country: Bucket[];
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Small typed client: every call sends the Cognito access token as a Bearer token. */
export function createApi(baseUrl: string, getToken: () => string | undefined) {
  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${getToken() ?? ""}`,
        ...init.headers,
      },
    });
    if (res.status === 204) return undefined as T;
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`);
    return body as T;
  }

  return {
    listLinks: () => request<{ links: Link[] }>("/links").then((r) => r.links),
    createLink: (url: string, alias?: string) =>
      request<Link>("/links", { method: "POST", body: JSON.stringify({ url, alias: alias || undefined }) }),
    deleteLink: (code: string) => request<void>(`/links/${encodeURIComponent(code)}`, { method: "DELETE" }),
    stats: (code: string, days: number) =>
      request<Stats>(`/links/${encodeURIComponent(code)}/stats?days=${days}`),
  };
}

export type Api = ReturnType<typeof createApi>;

/** Public read-only demo: no token, only the demo endpoints. Writes are disabled. */
export function createDemoApi(baseUrl: string): Api {
  const get = async <T,>(path: string): Promise<T> => {
    const res = await fetch(`${baseUrl}${path}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message = res.status === 429 ? "The demo is busy, try again in a few seconds" : body.error;
      throw new ApiError(res.status, message ?? `Request failed (${res.status})`);
    }
    return body as T;
  };
  const readOnly = () => Promise.reject(new ApiError(403, "The demo is read-only"));
  return {
    listLinks: () => get<{ links: Link[] }>("/demo/links").then((r) => r.links),
    createLink: readOnly,
    deleteLink: readOnly,
    stats: (code: string, days: number) =>
      get<Stats>(`/demo/links/${encodeURIComponent(code)}/stats?days=${days}`),
  };
}
