import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { once } from "node:events";
import * as net from "node:net";
import * as path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tsxCli = path.join(
  repoRoot,
  "node_modules",
  "tsx",
  "dist",
  "cli.mjs"
);

function collectOutput(child: ChildProcessWithoutNullStreams) {
  let stdout = "";
  let stderr = "";

  child.stdout.on("data", (chunk: Buffer | string) => {
    stdout += chunk.toString();
  });

  child.stderr.on("data", (chunk: Buffer | string) => {
    stderr += chunk.toString();
  });

  return {
    get stdout() {
      return stdout;
    },
    get stderr() {
      return stderr;
    },
  };
}

async function getAvailablePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("无法获取可用端口")));
        return;
      }

      const { port } = address;
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(port);
      });
    });
  });
}

async function waitForServerReady(port: number): Promise<void> {
  const healthUrl = `http://127.0.0.1:${port}/health`;
  const deadline = Date.now() + 15000;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(healthUrl);
      if (response.ok) {
        return;
      }
    } catch {
      // 服务端尚未就绪，继续轮询
    }

    await delay(250);
  }

  throw new Error(`服务端未在预期时间内启动: ${healthUrl}`);
}

async function startServer(port: number): Promise<{
  process: ChildProcessWithoutNullStreams;
  stdout: string;
  stderr: string;
}> {
  const child = spawn(process.execPath, [tsxCli, "src/index.ts"], {
    cwd: repoRoot,
    env: {
      ...process.env,
      PORT: String(port),
    },
  });

  const output = collectOutput(child);

  try {
    await waitForServerReady(port);
    return {
      process: child,
      stdout: output.stdout,
      stderr: output.stderr,
    };
  } catch (error) {
    child.kill();
    await once(child, "exit").catch(() => undefined);
    throw new Error(
      `启动测试服务端失败。\nstdout:\n${output.stdout}\nstderr:\n${output.stderr}\n原因: ${String(error)}`
    );
  }
}

async function stopProcess(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.killed) {
    return;
  }

  child.kill();
  await once(child, "exit").catch(() => undefined);
}

async function runClientCall(
  port: number,
  toolName: string,
  args: Record<string, unknown>
): Promise<{
  exitCode: number | null;
  stdout: string;
  stderr: string;
}> {
  const child = spawn(
    process.execPath,
    [
      tsxCli,
      "src/client.ts",
      `http://127.0.0.1:${port}/mcp`,
      "call",
      toolName,
      JSON.stringify(args),
    ],
    {
      cwd: repoRoot,
      env: process.env,
    }
  );

  const output = collectOutput(child);
  const [exitCode] = (await once(child, "exit")) as [number | null];

  return {
    exitCode,
    stdout: output.stdout,
    stderr: output.stderr,
  };
}

test("match_openapi_interfaces 通过 client 进行调用并打印结果", async (t) => {
  const port = await getAvailablePort();
  const server = await startServer(port);

  t.after(async () => {
    await stopProcess(server.process);
  });

  const matchJson = {
    items: [
      {
        _metadata: {
          interface: ["POST /orders", "GET /users/", "delete /legacy", "invalid"],
        },
      },
      {
        nested: {
          _metadata: {
            interface: ["get /missing"],
          },
        },
      },
    ],
  };

  const openapiDoc = {
    openapi: "3.0.0",
    paths: {
      "/orders": {
        post: {
          operationId: "createOrder",
          summary: "Create order",
          responses: {
            "200": {
              description: "ok",
            },
          },
        },
      },
      "/users": {
        get: {
          operationId: "listUsers",
          summary: "List users",
          responses: {
            "200": {
              description: "ok",
            },
          },
        },
      },
      "/legacy/resource": {
        delete: {
          operationId: "deleteLegacyResource",
          summary: "Delete legacy resource",
          responses: {
            "204": {
              description: "deleted",
            },
          },
        },
      },
    },
  };

  console.log("组织参数完毕，准备调用 MCP Client...");
  const result = await runClientCall(port, "match_openapi_interfaces", {
    match_json: JSON.stringify(matchJson),
    openapi_doc: JSON.stringify(openapiDoc),
  });

  console.log("\n=== 调用完成 ===");
  console.log("Exit Code:", result.exitCode);
  console.log("\n--- stdout ---\n", result.stdout);
  console.log("\n--- stderr ---\n", result.stderr);
});
