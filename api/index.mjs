// Vercel Serverless 入口：复用 server/index.mjs 的同一 HTTP 处理器（零依赖）。
// 注意：Serverless 实例内存不共享，POI 缓存/限流/日预算为单实例口径；
// 正式演示优先 Render/Railway 等常驻 Node 服务（见 render.yaml），Vercel 为备选。
import { createAppServer, prewarmStatic } from '../server/index.mjs';
const server = createAppServer();
// 冷启动实例先把热文件读进缓存并预压缩，首个请求少等一段。
setImmediate(() => { prewarmStatic().catch(() => {}); });
export default function handler(req, res) {
  server.emit('request', req, res);
}
