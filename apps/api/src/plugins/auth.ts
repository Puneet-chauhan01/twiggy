import type { FastifyReply, FastifyRequest } from "fastify";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import { apiTokens, users, type Database } from "@twiggy/database";
import { extractBearerToken, hashToken } from "../utils/crypto.js";
import { AppError } from "./error-handler.js";

export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  tokenId: string;
}

declare module "fastify" {
  interface FastifyRequest {
    authUser?: AuthenticatedUser;
  }
}

export function createRequireAuth(db: Database) {
  return async function requireAuth(request: FastifyRequest, _reply: FastifyReply) {
    const rawToken = extractBearerToken(request.headers.authorization);
    if (!rawToken) {
      throw new AppError(401, "UNAUTHORIZED", "Missing or invalid Authorization Bearer token");
    }

    const tokenHash = hashToken(rawToken);
    const now = new Date();

    const rows = await db
      .select({
        tokenId: apiTokens.id,
        userId: users.id,
        email: users.email,
        fullName: users.fullName,
        isActive: users.isActive,
      })
      .from(apiTokens)
      .innerJoin(users, eq(apiTokens.userId, users.id))
      .where(
        and(
          eq(apiTokens.tokenHash, tokenHash),
          isNull(apiTokens.revokedAt),
          or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now))
        )
      )
      .limit(1);

    const record = rows[0];
    if (!record || !record.isActive) {
      throw new AppError(401, "UNAUTHORIZED", "Invalid, expired, or revoked bearer token");
    }

    request.authUser = {
      id: record.userId,
      email: record.email,
      fullName: record.fullName,
      tokenId: record.tokenId,
    };
  };
}
