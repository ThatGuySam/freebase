import type { Request, RequestHandler } from 'express';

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
