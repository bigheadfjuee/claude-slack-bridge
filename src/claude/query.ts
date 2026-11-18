/**
 * The one place the Agent SDK is actually touched.
 *
 * Everything else in the codebase depends on the small `QueryLike` interface
 * from `session.ts`, which keeps the SDK — a moving target — behind a single
 * adapter. `buildQueryOptions` and `toUserTurn` are exported separately so the
 * mapping can be unit-tested without spawning an agent.
 */

import { statSync } from "node:fs";
import { getSessionInfo, listSessions, query, type SDKSessionInfo } from "@anthropic-ai/claude-agent-sdk";
import type { SessionCatalog, StoredSessionInfo } from "../types/index.js";
import type {
  ClaudeSessionOptions,
  PermissionHandler,
  QueryLike,
  UserTurn,
} from "./session.js";

/** Map a session spec onto the SDK's options object. */
export function buildQueryOptions(
  spec: ClaudeSessionOptions,
  canUseTool?: PermissionHandler,
): Record<string, unknown> {
  const options: Record<string, unknown> = {
    cwd: spec.cwd,
    permissionMode: spec.permissionMode ?? "default",
    includePartialMessages: true,
  };
  if (spec.model !== undefined) options.model = spec.model;
  if (spec.resume !== undefined) {
    options.resume = spec.resume;
    if (spec.forkSession === true) options.forkSession = true;
  }
  if (spec.extraArgs !== undefined) options.extraArgs = spec.extraArgs;
  if (canUseTool !== undefined) options.canUseTool = canUseTool;
  return options;
}

/** 先檢查工作目錄，避免 SDK 將 cwd 的 ENOENT 誤報為執行檔無法啟動。 */
export function validateWorkingDirectory(cwd: unknown): void {
  if (typeof cwd !== "string" || cwd.trim() === "") {
    throw new Error("Claude working directory is required. Check CLAUDE_SLACK_WORKDIR or /cwd.");
  }
  let stat: ReturnType<typeof statSync>;
  try {
    stat = statSync(cwd);
  } catch (cause) {
    throw new Error(
      `Claude working directory does not exist or cannot be accessed: ${cwd}. Check CLAUDE_SLACK_WORKDIR or /cwd.`,
      { cause },
    );
  }
  if (!stat.isDirectory()) {
    throw new Error(`Claude working directory is not a directory: ${cwd}. Check CLAUDE_SLACK_WORKDIR or /cwd.`);
  }
}

/** Wrap a line of text as a user turn for the SDK's streaming prompt input. */
export function toUserTurn(text: string): UserTurn {
  return {
    type: "user",
    message: { role: "user", content: [{ type: "text", text }] },
    parent_tool_use_id: null,
  };
}

/**
 * The real `queryFn`.
 *
 * The SDK's `query()` returns an object that is both an async iterable of
 * messages and the control surface (interrupt / setPermissionMode / close).
 * We hand back a structurally-typed view of it so `ClaudeSession` never has to
 * import the SDK's own types.
 */
export function createQueryFactory(): (
  params: { prompt: AsyncIterable<UserTurn>; options: Record<string, unknown> },
) => QueryLike {
  return ({ prompt, options }) => {
    validateWorkingDirectory(options.cwd);
    const q = query({
      prompt: prompt as AsyncIterable<never>,
      options: options as never,
    });
    return {
      [Symbol.asyncIterator]: () => q[Symbol.asyncIterator]() as AsyncIterator<unknown>,
      interrupt: () => q.interrupt(),
      setPermissionMode: (mode) => q.setPermissionMode(mode as never),
      setModel: (model) => q.setModel(model as never),
      close: () => q.close(),
    };
  };
}

function toStoredSession(info: SDKSessionInfo): StoredSessionInfo {
  return {
    sessionId: info.sessionId,
    summary: info.customTitle ?? info.summary,
    lastModified: info.lastModified,
    cwd: info.cwd,
    gitBranch: info.gitBranch,
  };
}

/**
 * The real session catalog: the transcripts the CLI and the SDK both write
 * under `~/.claude/projects`, which is what lets either side pick up the other.
 */
export function createSessionCatalog(): SessionCatalog {
  return {
    list: async ({ dir, limit }) =>
      (await listSessions({ ...(dir === undefined ? {} : { dir }), limit })).map(toStoredSession),
    get: async (sessionId) => {
      const info = await getSessionInfo(sessionId);
      return info === undefined ? undefined : toStoredSession(info);
    },
  };
}
