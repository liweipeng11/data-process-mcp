import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { stdin as input, stdout as output } from "node:process";
import { createInterface } from "node:readline/promises";

const DEFAULT_SERVER_URL = process.env.MCP_SERVER_URL || "http://localhost:3000/mcp";

type ToolArguments = Record<string, unknown>;

function parseToolArguments(raw?: string): ToolArguments {
  if (!raw) {
    return {};
  }

  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("工具参数必须是 JSON 对象，例如 {\"message\":\"hello\"}");
  }

  return parsed as ToolArguments;
}

function printHelp(): void {
  console.log("\n可用命令:");
  console.log("  help                         查看帮助");
  console.log("  tools                        列出所有工具");
  console.log("  ping                         测试与 MCP 服务端的连通性");
  console.log("  call <工具名> <JSON参数>     调用指定工具");
  console.log("  exit                         退出客户端");
  console.log('\n示例: call match_openapi_interfaces {"match_json":"{}","openapi_doc":"{}"}');
}

function printToolCallResult(result: unknown): void {
  console.log("\n工具返回结果:");

  if (!result || typeof result !== "object") {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if ("content" in result && Array.isArray(result.content)) {
    if (result.content.length === 0) {
      console.log("  <empty>");
      return;
    }

    for (const item of result.content) {
      if (item.type === "text" && typeof item.text === "string") {
        console.log(item.text);
      } else {
        console.log(JSON.stringify(item, null, 2));
      }
    }
    return;
  }

  if ("toolResult" in result) {
    console.log(JSON.stringify(result.toolResult, null, 2));
    return;
  }

  if ("structuredContent" in result) {
    console.log(JSON.stringify(result.structuredContent, null, 2));
    return;
  }

  if ("isError" in result && result.isError === true) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (Object.keys(result).length === 0) {
    console.log("  <empty>");
    return;
  }

  console.log(JSON.stringify(result, null, 2));
}

async function listTools(client: Client): Promise<void> {
  const result = await client.listTools();

  console.log("\n服务端工具列表:");
  if (result.tools.length === 0) {
    console.log("  当前没有可用工具");
    return;
  }

  for (const tool of result.tools) {
    console.log(`  - ${tool.name}: ${tool.description || "无描述"}`);
  }
}

async function callTool(client: Client, toolName: string, rawArguments?: string): Promise<void> {
  const args = parseToolArguments(rawArguments);
  const result = await client.callTool({
    name: toolName,
    arguments: args,
  });

  printToolCallResult(result);
}

async function runInteractiveMode(client: Client): Promise<void> {
  const readline = createInterface({ input, output });

  printHelp();
  await listTools(client);

  while (true) {
    const line = (await readline.question("\nmcp-client> ")).trim();

    if (!line) {
      continue;
    }

    if (line === "exit" || line === "quit") {
      readline.close();
      return;
    }

    if (line === "help") {
      printHelp();
      continue;
    }

    if (line === "tools") {
      await listTools(client);
      continue;
    }

    if (line === "ping") {
      const result = await client.ping();
      console.log("\nPing 成功:");
      console.log(JSON.stringify(result, null, 2));
      continue;
    }

    if (line.startsWith("call ")) {
      const match = line.match(/^call\s+(\S+)(?:\s+([\s\S]+))?$/);
      if (!match) {
        console.log('命令格式错误，示例: call match_openapi_interfaces {"match_json":"{}","openapi_doc":"{}"}');
        continue;
      }

      const [, toolName, rawArguments] = match;

      try {
        await callTool(client, toolName, rawArguments);
      } catch (error) {
        console.error("调用工具失败:", error);
      }
      continue;
    }

    console.log("未知命令，输入 help 查看可用命令");
  }
}

async function main(): Promise<void> {
  const cliArgs = process.argv.slice(2);
  let serverUrl = DEFAULT_SERVER_URL;

  if (cliArgs[0]?.startsWith("http://") || cliArgs[0]?.startsWith("https://")) {
    serverUrl = cliArgs.shift() as string;
  }

  const mode = cliArgs[0] || "interactive";
  const client = new Client({
    name: "icbc-mcp-test-client",
    version: "1.0.0",
  });

  client.onerror = (error) => {
    console.error("客户端错误:", error);
  };

  const transport = new StreamableHTTPClientTransport(new URL(serverUrl));

  try {
    console.log(`正在连接 MCP 服务端: ${serverUrl}`);
    await client.connect(transport);

    const serverVersion = client.getServerVersion();
    if (serverVersion) {
      console.log(`已连接到服务端: ${serverVersion.name}@${serverVersion.version}`);
    } else {
      console.log("已连接到服务端");
    }

    if (mode === "list") {
      await listTools(client);
      return;
    }

    if (mode === "call") {
      const toolName = cliArgs[1];
      const rawArguments = cliArgs[2];

      if (!toolName) {
        throw new Error('缺少工具名，用法: npm run client -- call match_openapi_interfaces "{\\"match_json\\":\\"{\\}\\",\\"openapi_doc\\":\\"{\\}\\"}"');
      }

      await callTool(client, toolName, rawArguments);
      return;
    }

    await runInteractiveMode(client);
  } finally {
    await transport.close();
  }
}

main().catch((error) => {
  console.error("MCP 客户端运行失败:", error);
  process.exit(1);
});
