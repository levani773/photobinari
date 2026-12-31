import serverless from 'serverless-http';
import { createApiApp } from '../../server.ts';

type ServerlessHandler = ReturnType<typeof serverless>;

let cachedHandlerPromise: Promise<ServerlessHandler> | null = null;

function getHandler(): Promise<ServerlessHandler> {
  if (!cachedHandlerPromise) {
    cachedHandlerPromise = createApiApp().then((app) =>
      serverless(app, {
        binary: ['image/*', 'application/octet-stream'],
        request(req: { url?: string }) {
          if (typeof req.url === 'string' && req.url.startsWith('/.netlify/functions/api')) {
            const stripped = req.url.slice('/.netlify/functions/api'.length);
            req.url = stripped.startsWith('/') ? stripped : `/${stripped}`;
          }
        },
      })
    );
  }
  return cachedHandlerPromise;
}

export async function handler(event: unknown, context: unknown) {
  const fn = await getHandler();
  return fn(event as never, context as never);
}
