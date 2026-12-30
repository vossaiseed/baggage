/** The database and Supabase Auth as the airline handler needs them. SERVER ONLY: `key` is the project's secret key. */

/** @param {{ url: string, key: string, fetch?: typeof fetch }} o */
export function createDb({ url, key, fetch: http = fetch }) {
  const base = url.replace(/\/+$/, '');
  const headers = { apikey: key, 'Content-Type': 'application/json', ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) };
  async function rpc(fn, body = {}) {
    const res = await http(`${base}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`${fn} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res.json();
  }
  return {
    pull: () => rpc('app_pull', { since: 0 }),
    push: (changes) => rpc('app_push', { changes }),
    latest: () => rpc('app_latest'),
    /** The staff account a sign-in token belongs to. `app_metadata` can only be written with the secret key, never by the person. */
    async staffIdOf(token) {
      const res = await http(`${base}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
      if (res.status >= 500) throw new Error(`Supabase Auth answered ${res.status}`);
      if (!res.ok) return null;
      const id = (await res.json())?.app_metadata?.staff_id;
      return typeof id === 'string' && id ? id : null;
    },
  };
}
