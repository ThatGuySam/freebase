import type { Request, RequestHandler } from 'express';
import { AppError } from '../errors/app-error.js';

const AUTOMATION_INVOKE_PATH_PATTERN = /^\/system\/automations\/[^/]+\/?$/i;

export function createAuthMiddleware(resolver?: AuthResolver): RequestHandler {
  return async (req, _res, next) => {
    try {
      if (resolver) {
        req.actor = await resolver.resolveActor(req);
      } else {
        req.actor = createAnonymousActor();
      }
      next();
    } catch (err) {
      if (
        err instanceof AppError &&
        err.code === 'UNAUTHORIZED' &&
        req.method === 'POST' &&
        AUTOMATION_INVOKE_PATH_PATTERN.test(req.path)
      ) {
        req.actor = createAnonymousActor();
        next();
        return;
      }
      next(err);
    }
  };
}

export type UserKind = 'human' | 'ai';

export const ANONYMOUS_ACTOR: RequestActor = {
  userId: null,
  isAdmin: false,
  roleIds: [],
  userKind: null,
};

export function createAnonymousActor(): RequestActor {
  return {
    userId: null,
    isAdmin: false,
    roleIds: [],
    userKind: null,
  };
}

export interface RequestActor {
  userId: string | null;
  isAdmin: boolean;
  roleIds: string[];
  userKind?: UserKind | null;
  triggerDepth?: number;
  triggerChainIds?: readonly string[];
}

export interface AuthResolver {
  resolveActor(req: Request): Promise<RequestActor> | RequestActor;
}

declare module 'http' {
  interface IncomingMessage {
    actor: RequestActor;
    requestId: string;
  }
}
