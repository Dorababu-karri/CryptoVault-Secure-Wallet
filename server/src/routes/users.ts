import { Router } from 'express';
import type { Request, Response } from 'express';

export interface DbQueryResultRow {
  id: string;
  wallet_address: string;
  created_at: Date | string;
}

export type DbQueryFn = (
  text: string,
  params?: unknown[]
) => Promise<{ rows: DbQueryResultRow[] }>;

export interface RegisteredUserResponse {
  id: string;
  walletAddress: string;
  createdAt: Date | string;
}

const ETHEREUM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;

const UPSERT_USER_BY_WALLET_SQL = `
INSERT INTO users (wallet_address)
VALUES ($1)
ON CONFLICT (wallet_address)
DO UPDATE SET updated_at = CURRENT_TIMESTAMP
RETURNING id, wallet_address, created_at
`.trim();

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates that the payload is strictly `{ walletAddress }` where `walletAddress`
 * is `0x` followed by 40 hexadecimal characters, returning the lowercase address.
 */
export function parseRegisterWalletPayload(body: unknown):
  | { ok: true; walletAddress: string }
  | { ok: false; error: string } {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'walletAddress') {
    return { ok: false, error: 'Request body must contain only walletAddress.' };
  }

  const rawAddress = body.walletAddress;
  if (typeof rawAddress !== 'string' || !ETHEREUM_ADDRESS_REGEX.test(rawAddress)) {
    return {
      ok: false,
      error: 'walletAddress must be a valid Ethereum address (0x followed by 40 hexadecimal characters).',
    };
  }

  return { ok: true, walletAddress: rawAddress.toLowerCase() };
}

/**
 * Creates the `/api/users` router.
 *
 * Security notice:
 * `POST /api/users/register` records only an unverified public Ethereum address
 * in the `users` table for future non-custodial coordination. It is NOT wallet
 * authentication, does NOT verify private-key ownership, and issues no sessions.
 */
export function createUsersRouter(dbQuery: DbQueryFn): Router {
  const router = Router();

  /**
   * POST /api/users/register
   * Request body:  { "walletAddress": "0x..." }
   * Response 200:  { "id": "<uuid>", "walletAddress": "0x...", "createdAt": "..." }
   * Semantics:     Idempotent public record registration (unverified; not auth).
   */
  router.post('/register', async (req: Request, res: Response) => {
    const parsed = parseRegisterWalletPayload(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    try {
      const result = await dbQuery(UPSERT_USER_BY_WALLET_SQL, [parsed.walletAddress]);
      const row = result.rows[0];
      if (!row) {
        res.status(500).json({ error: 'Failed to register wallet address.' });
        return;
      }

      const responseBody: RegisteredUserResponse = {
        id: row.id,
        walletAddress: row.wallet_address,
        createdAt: row.created_at,
      };

      res.status(200).json(responseBody);
    } catch {
      console.error('Database error during public wallet address registration.');
      res.status(500).json({ error: 'Failed to register wallet address.' });
    }
  });

  return router;
}
