export type AuthUserLookup = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * `true` quando a conta ainda deve ser tratada como dona do username.
 * Só um 404 do admin do Supabase libera o nome. Sem URL, sem chave, ou se a
 * consulta falhar, o username continua ocupado.
 */
export async function authUserStillExists(
  supabaseUrl: string | undefined,
  secretKey: string | undefined,
  userId: string,
  lookup: AuthUserLookup = fetch,
) {
  if (!supabaseUrl || !secretKey) return true;
  try {
    const response = await lookup(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
      headers: {
        apikey: secretKey,
        Authorization: `Bearer ${secretKey}`,
      },
    });
    return response.status !== 404;
  } catch {
    return true;
  }
}
