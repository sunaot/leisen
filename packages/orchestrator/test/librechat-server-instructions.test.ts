/**
 * リファレンス構成の LibreChat(deploy/compose/librechat/librechat.yaml)の serverInstructions が、
 * Orchestrator が initialize で返す instructions(SERVER_INSTRUCTIONS)と同じ文であることを確かめる。
 *
 * LibreChat v0.8.7 は serverInstructions: true を initialize の instructions に置き換えるのを、起動時に
 * 接続できるサーバーに限る。leisen のサーバーは startup: false で実行時のプレースホルダ
 * ({{LIBRECHAT_OPENID_ACCESS_TOKEN}})を持つため置き換わらず、UI 側の LLM には文字列 "true" が渡る
 * (research_notes/エージェント検索ハーネス設計調査/librechat_ui_prompt.md §2)。そのため設定に文を
 * そのまま書き、SERVER_INSTRUCTIONS を変えたときに設定の直し漏れがあればここで分かるようにする。
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { SERVER_INSTRUCTIONS } from "../src/server/tools.js";

const LIBRECHAT_YAML = fileURLToPath(
  new URL("../../../deploy/compose/librechat/librechat.yaml", import.meta.url),
);

interface LibreChatConfig {
  readonly mcpServers?: Record<string, { readonly serverInstructions?: unknown }>;
}

describe("リファレンス構成の LibreChat の serverInstructions", () => {
  it("leisen の serverInstructions は SERVER_INSTRUCTIONS と同じ文字列(true ではない)", async () => {
    const config = YAML.parse(await readFile(LIBRECHAT_YAML, "utf8")) as LibreChatConfig;
    const value = config.mcpServers?.["leisen"]?.serverInstructions;
    expect(value).not.toBe(true);
    expect(value).toBe(SERVER_INSTRUCTIONS);
  });
});
