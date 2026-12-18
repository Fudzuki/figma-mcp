import type { ProgressData } from "../../shared/protocol.ts";

export interface CommandContext {
  /** 要求の ID（進捗通知に使う） */
  id: string;
  progress(data: ProgressData): void;
  /** batch や execute_code から別のコマンドを呼ぶ */
  run(command: string, params: Record<string, unknown>): Promise<unknown>;
}

export type Handler = (params: Record<string, unknown>, ctx: CommandContext) => Promise<unknown> | unknown;
