import { Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { registerTools } from "./tools.js";

/**
 * MCP Streamable HTTP 服务器（无状态模式）
 *
 * 无状态模式（Stateless）的特点：
 * - 每个 HTTP 请求创建独立的 McpServer + Transport 对
 * - 请求处理完毕后立即关闭，不保留会话状态
 * - 适合简单的 API 式 MCP 服务，无需维护客户端 session
 *
 * 端点设计：
 * - POST /mcp  : 接收 JSON-RPC 请求（initialize、tools/list、tools/call 等）
 * - GET  /mcp  : 返回 405，无状态模式下不支持 SSE
 * - GET  /health : 健康检查
 * - DELETE /mcp : 返回 405
 */

/**
 * 工厂函数：每次调用创建一个全新的 McpServer 实例
 * 无状态模式下每个请求都需要独立的 server 实例
 */
function createMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: "icbc-mcp-demo",
      version: "1.0.0",
    },
    {
      capabilities: {
        tools: {}, // 声明支持工具能力
      },
    }
  );

  registerTools(server);
  return server;
}

export async function createServer(port: number = 3000) {
  // 使用官方 createMcpExpressApp 创建 Express 应用（已内置 JSON 解析等）
  const app = createMcpExpressApp();

  // 健康检查端点
  app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok", server: "icbc-mcp-demo", version: "1.0.0" });
  });

  // -------------------------------------------------------
  // POST /mcp —— 核心端点
  //
  //    每次请求创建新的 server + transport 对，处理完即销毁，
  //    避免 "Already connected" 冲突。
  //
  //    客户端使用流程：
  //    1) POST /mcp 发送 initialize 请求
  //    2) POST /mcp 发送 notifications/initialized
  //    3) POST /mcp 发送 tools/list 获取工具列表
  //    4) POST /mcp 发送 tools/call 调用具体工具
  // -------------------------------------------------------
  app.post("/mcp", async (req: Request, res: Response) => {
    const server = createMcpServer();
    try {
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined, // 无状态模式：不生成 session ID
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);

      // 请求结束后清理资源
      res.on("close", () => {
        transport.close();
        server.close();
      });
    } catch (error) {
      console.error("[MCP] 处理请求失败:", error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: "Internal server error",
          },
          id: null,
        });
      }
    }
  });

  // GET /mcp —— 无状态模式下不支持 SSE，返回 405
  app.get("/mcp", (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method not allowed. Use POST for stateless Streamable HTTP.",
      },
      id: null,
    });
  });

  // DELETE /mcp —— 无状态模式下无 session 可清理，返回 405
  app.delete("/mcp", (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method not allowed.",
      },
      id: null,
    });
  });

  // -------------------------------------------------------
  // 启动服务器
  // -------------------------------------------------------
  return new Promise<void>((resolve) => {
    app.listen(port, "0.0.0.0", () => {
      console.log(`\n========================================`);
      console.log(`  ICBC MCP Demo Server (Stateless)`);
      console.log(`  Transport: Streamable HTTP`);
      console.log(`  Endpoint:   http://0.0.0.0:${port}/mcp`);
      console.log(`  Health:     http://0.0.0.0:${port}/health`);
      console.log(`========================================\n`);
      resolve();
    });
  });
}
