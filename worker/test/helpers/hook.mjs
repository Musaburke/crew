// Node test helper: lets tests import src/index.ts (extensionless core imports, and the Cloudflare-only module).
export async function resolve(spec, ctx, next) {
  if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject{constructor(c,e){this.ctx=c;this.env=e}}', shortCircuit: true };
  try { return await next(spec, ctx); } catch (e) {
    if (e.code === 'ERR_MODULE_NOT_FOUND' && spec.startsWith('.') && !/\.\w+$/.test(spec)) return next(spec + '.ts', ctx);
    throw e;
  }
}
