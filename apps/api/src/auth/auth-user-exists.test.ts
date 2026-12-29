import { describe, expect, it, vi } from 'vitest';

import { authUserStillExists } from './auth-user-exists';

const url = "https://example.supabase.co";
const secret = "secret";
const userId = "153031a8-7285-4c91-9e6f-c1437a773f7c";

describe("authUserStillExists", () => {
  it("não libera o username quando não dá para consultar o Supabase", async () => {
    await expect(authUserStillExists(undefined, secret, userId)).resolves.toBe(true);
    await expect(authUserStillExists(url, undefined, userId)).resolves.toBe(true);
  });

  it("libera o username só quando o Supabase responde que a conta não existe", async () => {
    const lookup = vi.fn(async () => new Response(null, { status: 404 }));
    await expect(authUserStillExists(url, secret, userId, lookup)).resolves.toBe(false);
    expect(lookup).toHaveBeenCalledOnce();
  });

  it("mantém o username se a conta existe ou a consulta falha", async () => {
    const lookup = vi.fn(async () => new Response(null, { status: 200 }));
    await expect(authUserStillExists(url, secret, userId, lookup)).resolves.toBe(true);

    lookup.mockRejectedValueOnce(new Error("rede"));
    await expect(authUserStillExists(url, secret, userId, lookup)).resolves.toBe(true);

    lookup.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(authUserStillExists(url, secret, userId, lookup)).resolves.toBe(true);
  });
});
