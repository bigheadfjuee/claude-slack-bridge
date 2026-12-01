import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createQueryFactory, toUserTurn, validateWorkingDirectory } from "../../src/claude/query.js";

describe("validateWorkingDirectory", () => {
  it("accepts an existing directory", () => {
    expect(() => validateWorkingDirectory(tmpdir())).not.toThrow();
  });

  it("rejects missing directories before spawning the SDK", () => {
    const cwd = mkdtempSync(join(tmpdir(), "bridge-cwd-"));
    rmSync(cwd, { recursive: true });
    const prompt = (async function* () { yield toUserTurn("hello"); })();
    expect(() => createQueryFactory()({ prompt, options: { cwd } })).toThrow(
      "Claude working directory does not exist or cannot be accessed",
    );
  });

  it("rejects files as working directories", () => {
    const dir = mkdtempSync(join(tmpdir(), "bridge-cwd-"));
    try {
      const file = join(dir, "file.txt");
      writeFileSync(file, "test");
      expect(() => validateWorkingDirectory(file)).toThrow("is not a directory");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([undefined, null, "", "   "])("rejects invalid cwd %s", (cwd) => {
    expect(() => validateWorkingDirectory(cwd)).toThrow("working directory is required");
  });
});

describe("toUserTurn", () => {
  it("wraps text as a user message the SDK accepts", () => {
    expect(toUserTurn("hello")).toMatchObject({
      type: "user",
      message: { role: "user", content: [{ type: "text", text: "hello" }] },
    });
  });

  it("sets parent_tool_use_id to null for a top-level turn", () => {
    expect(toUserTurn("hi").parent_tool_use_id).toBeNull();
  });
});
