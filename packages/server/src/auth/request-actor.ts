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

export function createAnonymousActor(): RequestActor {
  return {
    userId: null,
    isAdmin: false,
    roleIds: [],
  };
}

export interface RequestActor {
  userId: string | null;
  isAdmin: boolean;
  roleIds: string[];
}

export interface AuthResolver {
  resolveActor(req: Request): Promise<RequestActor> | RequestActor;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      actor: RequestActor;
      requestId: string;
    }
  }
}
