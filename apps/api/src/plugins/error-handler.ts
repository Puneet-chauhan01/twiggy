import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";
import type { ApiErrorResponse } from "@twiggy/shared";

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((error: Error, request: FastifyRequest, reply: FastifyReply) => {
    if (error instanceof ZodError) {
      const payload: ApiErrorResponse = {
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed",
          details: error.flatten(),
          requestId: request.id,
        },
      };
      return reply.status(400).send(payload);
    }

    if (error instanceof AppError) {
      const payload: ApiErrorResponse = {
        error: {
          code: error.code,
          message: error.message,
          details: error.details,
          requestId: request.id,
        },
      };
      return reply.status(error.statusCode).send(payload);
    }

    request.log.error({ err: error }, "Unhandled server error");
    const payload: ApiErrorResponse = {
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "An unexpected error occurred",
        requestId: request.id,
      },
    };
    return reply.status(500).send(payload);
  });

  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    const payload: ApiErrorResponse = {
      error: {
        code: "NOT_FOUND",
        message: `Route ${request.method} ${request.url} not found`,
        requestId: request.id,
      },
    };
    return reply.status(404).send(payload);
  });
}
