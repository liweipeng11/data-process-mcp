import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

/**
 * 注册所有 MCP 工具到服务器实例
 * 每个工具都是一个可供 MCP 客户端调用的功能单元
 */
export function registerTools(server: McpServer): void {
  // ============================================================
  // 工具 1: match_openapi_interfaces
  // 根据接口匹配 JSON 中的 interface 列表，从 OpenAPI 文档中检索对应接口定义
  // ============================================================
  server.registerTool(
    "match_openapi_interfaces",
    {
      title: "OpenAPI 接口匹配器",
      description:
        "递归查找 JSON 中所有 _metadata.interface 数组，每个接口项格式为 '请求方式 请求地址'（如 'post /old/operation'），根据请求方式和地址去 OpenAPI 文档中匹配对应的接口定义。",
      inputSchema: {
        match_json: z
          .string()
          .describe(
            "匹配结果 JSON 字符串。递归查找所有 _metadata.interface 数组，每个接口项格式为 'METHOD PATH'（如 'post /old/operation'）"
          ),
        openapi_doc: z
          .string()
          .describe("OpenAPI 规范文档的 JSON 字符串，包含 paths 定义"),
      },
    },
    async ({ match_json, openapi_doc }) => {
      // --------------- 解析两个 JSON 入参 ---------------
      let matchData: unknown;
      let openapiData: Record<string, unknown>;

      try {
        matchData = JSON.parse(match_json);
      } catch {
        return {
          content: [
            {
              type: "text",
              text: "参数 match_json 不是合法的 JSON 字符串，请检查后重试。",
            },
          ],
        };
      }

      try {
        openapiData = JSON.parse(openapi_doc);
      } catch {
        return {
          content: [
            {
              type: "text",
              text: "参数 openapi_doc 不是合法的 OpenAPI JSON 字符串，请检查后重试。",
            },
          ],
        };
      }

      // --------------- 递归查找所有 _metadata.interface ---------------
      const allInterfaces: string[] = [];

      function findMetadataInterfaces(obj: unknown): void {
        if (!obj || typeof obj !== "object") return;

        const record = obj as Record<string, unknown>;

        // 如果当前对象有 _metadata 字段
        if (record._metadata && typeof record._metadata === "object") {
          const metadata = record._metadata as Record<string, unknown>;
          if (metadata.interface && Array.isArray(metadata.interface)) {
            for (const item of metadata.interface) {
              if (typeof item === "string" && item.trim()) {
                allInterfaces.push(item.trim());
              }
            }
          }
        }

        // 递归遍历所有属性
        for (const value of Object.values(record)) {
          findMetadataInterfaces(value);
        }
      }

      findMetadataInterfaces(matchData);

      if (allInterfaces.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: "未在 JSON 中找到任何 _metadata.interface 数组，请确认输入格式。",
            },
          ],
        };
      }

      // --------------- 解析接口项格式 ---------------
      interface ParsedInterface {
        original: string;
        method: string; // 小写，如 "post"
        path: string;   // 如 "/old/operation"
        valid: boolean;
      }

      const parsedInterfaces: ParsedInterface[] = [];

      for (const item of allInterfaces) {
        const parts = item.split(/\s+/);
        if (parts.length >= 2) {
          const method = parts[0].toLowerCase();
          // 合并剩余部分作为 path（支持 path 中包含空格的情况）
          const path = parts.slice(1).join(" ").trim();
          parsedInterfaces.push({
            original: item,
            method,
            path,
            valid: true,
          });
        } else {
          parsedInterfaces.push({
            original: item,
            method: "",
            path: "",
            valid: false,
          });
        }
      }

      // --------------- 提取 OpenAPI paths ---------------
      const paths = (openapiData.paths as Record<string, unknown>) ?? {};
      if (Object.keys(paths).length === 0) {
        return {
          content: [
            {
              type: "text",
              text: "OpenAPI 文档中未找到 paths 定义，无法进行匹配。",
            },
          ],
        };
      }

      // --------------- 构建 path → method → operation 索引 ---------------
      const pathMethodIndex: Record<
        string,
        Record<string, Record<string, unknown>>
      > = {};

      for (const [path, pathItem] of Object.entries(paths)) {
        const methods = pathItem as Record<string, unknown>;
        const methodMap: Record<string, Record<string, unknown>> = {};

        for (const [method, operation] of Object.entries(methods)) {
          const lowerMethod = method.toLowerCase();
          if (
            !["get", "post", "put", "delete", "patch", "options", "head"].includes(
              lowerMethod
            )
          ) {
            continue;
          }
          methodMap[lowerMethod] = operation as Record<string, unknown>;
        }

        if (Object.keys(methodMap).length > 0) {
          pathMethodIndex[path] = methodMap;
        }
      }

      // --------------- 执行匹配 ---------------
      interface MatchResult {
        original: string;
        method: string;
        path: string;
        valid: boolean;
        matched: boolean;
        candidates: {
          path: string;
          method: string;
          operationId?: string;
          summary?: string;
          description?: string;
          parameters?: unknown;
          requestBody?: unknown;
          responses?: unknown;
        }[];
      }

      const results: MatchResult[] = [];

      for (const parsed of parsedInterfaces) {
        const candidates: MatchResult["candidates"] = [];

        if (parsed.valid) {
          const { method, path } = parsed;

          // 策略1: 精确匹配 path + method
          if (pathMethodIndex[path] && pathMethodIndex[path][method]) {
            const operation = pathMethodIndex[path][method];
            candidates.push({
              path,
              method,
              operationId: typeof operation.operationId === "string" ? operation.operationId : undefined,
              summary: typeof operation.summary === "string" ? operation.summary : undefined,
              description: typeof operation.description === "string" ? operation.description : undefined,
              parameters: operation.parameters,
              requestBody: operation.requestBody,
              responses: operation.responses,
            });
          }

          // 策略2: 如果 path 以 / 开头但没找到，尝试路径标准化（去除末尾 /）
          if (candidates.length === 0 && path.startsWith("/")) {
            const normalizedPath = path.endsWith("/") ? path.slice(0, -1) : path;
            if (normalizedPath !== path && pathMethodIndex[normalizedPath] && pathMethodIndex[normalizedPath][method]) {
              const operation = pathMethodIndex[normalizedPath][method];
              candidates.push({
                path: normalizedPath,
                method,
                operationId: typeof operation.operationId === "string" ? operation.operationId : undefined,
                summary: typeof operation.summary === "string" ? operation.summary : undefined,
                description: typeof operation.description === "string" ? operation.description : undefined,
                parameters: operation.parameters,
                requestBody: operation.requestBody,
                responses: operation.responses,
              });
            }
          }

          // 策略3: 模糊匹配 path（部分匹配）
          if (candidates.length === 0) {
            for (const [apiPath, methodMap] of Object.entries(pathMethodIndex)) {
              if (apiPath.includes(path) || path.includes(apiPath)) {
                if (methodMap[method]) {
                  const operation = methodMap[method];
                  candidates.push({
                    path: apiPath,
                    method,
                    operationId: typeof operation.operationId === "string" ? operation.operationId : undefined,
                    summary: typeof operation.summary === "string" ? operation.summary : undefined,
                    description: typeof operation.description === "string" ? operation.description : undefined,
                    parameters: operation.parameters,
                    requestBody: operation.requestBody,
                    responses: operation.responses,
                  });
                }
              }
            }
          }
        }

        results.push({
          ...parsed,
          matched: candidates.length > 0,
          candidates,
        });
      }

      // --------------- 汇总统计 ---------------
      const validInterfaces = parsedInterfaces.filter((p) => p.valid);
      const matchedCount = results.filter((r) => r.matched).length;
      const invalidCount = parsedInterfaces.filter((p) => !p.valid).length;

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                summary: {
                  total_found: allInterfaces.length,
                  total_valid: validInterfaces.length,
                  total_invalid: invalidCount,
                  matched: matchedCount,
                  unmatched: validInterfaces.length - matchedCount,
                  invalid_items: parsedInterfaces
                    .filter((p) => !p.valid)
                    .map((p) => p.original),
                },
                results,
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );
}
