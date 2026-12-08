// Live updates. GitHub tells crew the moment something changes in a repo (a webhook from the crew dashboard App),
// and crew tells every open dashboard of that repo "changed". Each page then reads the board itself, with its own
// sign-in, so nobody ever receives anything they can't see on GitHub: the message carries no data at all.
//
// One room per repo (a Durable Object). Its connections hibernate between messages, so an idle room costs nothing,
// and the pages' keep-alive pings are answered without waking it.
import { DurableObject } from 'cloudflare:workers';
import { memo } from './refresh';
import { unseal } from './session';
import { refreshSession } from './auth';

interface RefreshEnv { GITHUB_CLIENT_ID: string; GITHUB_CLIENT_SECRET: string; SESSION_KEY: string }

export class Live extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /** A dashboard joining the room. The worker has already checked the person can see the repo. */
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket.', { status: 426 });
    // A room never needs more than a team's worth of tabs: refuse past that rather than grow without limit.
    if (this.ctx.getWebSockets().length >= 200) return new Response('Too many dashboards open on this repo.', { status: 429 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  /** Something changed on GitHub: tell every open dashboard. */
  async changed(): Promise<number> {
    const all = this.ctx.getWebSockets();
    for (const ws of all) { try { ws.send('changed'); } catch { /* closed while sending: it will reconnect */ } }
    return all.length;
  }

  async webSocketMessage() { /* pages only ping, and pings are answered without waking the room */ }
  async webSocketClose(ws: WebSocket, code: number) { try { ws.close(code === 1005 ? 1000 : code, 'bye'); } catch { /* already closed */ } }
  async webSocketError(ws: WebSocket) { try { ws.close(1011, 'error'); } catch { /* already closed */ } }
}

/** One per GitHub refresh token (named by its hash): every request refreshing that token, from any Worker instance,
 * gets the same new sign-in, so a second tab never spends the single-use token again (refresh.ts). Keeps nothing on
 * disk; the answer lives in memory for two minutes, sealed like the cookie. */
export class Refresher extends DurableObject<RefreshEnv> {
  private once = memo<string | null>();
  async refresh(sealed: string): Promise<string | null> {
    const s = await unseal(this.env.SESSION_KEY, sealed);
    if (!s?.r) return null;
    return this.once('token', () => refreshSession(this.env, s));
  }
}
