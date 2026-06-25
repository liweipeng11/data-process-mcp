/**
 * ICBC MCP Demo — 入口文件
 *
 * 启动一个基于 Streamable HTTP Transport 的 MCP 服务器。
 *
 * 使用方式：
 *   npm run dev    — 开发模式（热重载）
 *   npm run build  — 编译为 JS
 *   npm start      — 生产模式运行
 */

import { createServer } from "./server.js";

const PORT = parseInt(process.env.PORT || "3000", 10);

createServer(PORT).catch((err) => {
  console.error("服务器启动失败:", err);
  process.exit(1);
});
