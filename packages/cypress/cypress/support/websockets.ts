import WebSocket, { WebSocketServer } from 'ws';

/* eslint-disable @typescript-eslint/no-namespace */
declare global {
  namespace Cypress {
    interface Chainable {
      /**
       * Send data to through websockets to all matching connections.
       */
      wsSend: (
        matcher: string | { pathname: string; searchParams?: URLSearchParams },
        data: string | object,
      ) => void;
    }
  }
}

export const addCommands = (): void => {
  Cypress.Commands.add('wsSendWhenOpen', (url, data) => cy.task('wsSendWhenOpen', { url, data }));
  Cypress.Commands.add('wsSend', (matcher, data) => {
    cy.task('wsSend', { matcher, data });
  });
};

export const setup = (on: Cypress.PluginEvents, config: Cypress.PluginConfigOptions): void => {
  const openSockets = new Map<string, { ws: WebSocket; searchParams: URLSearchParams }[]>();
  on('after:spec', () => {
    openSockets.clear();
  });

  if (config.env.MOCK) {
    const wss = new WebSocketServer({ port: Number(config.env.WS_PORT) });
    wss.on('connection', function connection(ws, req) {
      if (req.url) {
        const { pathname, searchParams } = new URL(req.url, `http://${req.headers.host ?? ''}`);

        if (!openSockets.has(pathname)) {
          openSockets.set(pathname, []);
        }

        openSockets.get(pathname)?.push({ ws, searchParams });

        const close = () => {
          const items = openSockets.get(pathname);
          if (items) {
            const idx = items.findIndex((i) => i.ws === ws);
            items.splice(idx, 1);
          }
        };
        ws.on('close', close);
        ws.on('error', close);
      }
    });
  }

  on('task', {
    wsWaitForClosed: async (url: string) => {
      const { pathname, searchParams } = new URL(url, 'http://localhost');
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const matchingSocket = (openSockets.get(pathname) ?? []).some(
          ({ ws, searchParams: actual }) =>
            ws.readyState === WebSocket.OPEN &&
            Array.from(searchParams).every(([key, value]) => actual.get(key) === value),
        );
        if (!matchingSocket) return null;
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 25);
        });
      }
      throw new Error(`Mock WebSocket remained open for ${url}`);
    },
    wsSendWhenOpen: async ({ url, data }: { url: string; data: string | object }) => {
      const { pathname, searchParams } = new URL(url, 'http://localhost');
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const sockets = (openSockets.get(pathname) ?? []).filter(
          ({ ws, searchParams: actual }) =>
            ws.readyState === WebSocket.OPEN &&
            Array.from(searchParams).every(([key, value]) => actual.get(key) === value),
        );
        if (sockets.length > 0) {
          const payload = typeof data === 'string' ? data : JSON.stringify(data);
          await Promise.all(
            sockets.map(
              ({ ws }) =>
                new Promise<void>((resolve, reject) => {
                  ws.send(payload, (error) => (error ? reject(error) : resolve()));
                }),
            ),
          );
          return null;
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 25);
        });
      }
      throw new Error(`No open mock WebSocket matched ${url}`);
    },
    wsSend: ({
      matcher,
      data,
    }: {
      matcher: string | { pathname: string; searchParams?: URLSearchParams };
      data: string | object;
    }) => {
      let pathname: string;
      let searchParams: URLSearchParams | undefined;

      if (typeof matcher === 'string') {
        const url = new URL(matcher, `http://localhost`);
        pathname = url.pathname;
        searchParams = url.searchParams;
      } else {
        pathname = matcher.pathname;
        searchParams = matcher.searchParams;
      }

      openSockets.get(pathname)?.forEach((i) => {
        let hasAll = true;
        searchParams?.forEach((v, k) => {
          hasAll = hasAll && i.searchParams.get(k) === v;
        });
        // doesn’t recognize the assignment just above
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (hasAll) {
          i.ws.send(typeof data === 'string' ? data : JSON.stringify(data));
        }
      });

      return null;
    },
  });
};
