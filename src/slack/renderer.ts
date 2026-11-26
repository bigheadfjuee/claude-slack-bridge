/**
 * Turn rendering.
 *
 * A Claude turn is not a single string: it is an interleaving of streamed
 * deltas, authoritative text blocks, tool calls and a final result. Slack has
 * exactly one message to show for it (one that gets edited in place), so this
 * module folds that event stream into a single body of text.
 *
 * Slack 只收「總結」：每次工具呼叫都會清掉之前的過程敘述，也不列出工具細節，
 * 所以留下來的只有最後一次工具呼叫之後的文字，也就是 Claude 的最終回答。
 *
 * The subtlety worth naming: when partial messages are enabled the SDK emits
 * the same sentence twice — once as `text_delta`s and once as a complete
 * block. Naively appending both duplicates every paragraph, so a final block
 * *replaces* the live buffer it completes rather than following it.
 */

import type { SessionEvent } from "../types/index.js";
import { toSlackMrkdwn, truncate } from "./formatting.js";

/** 單則 Slack 訊息的字數上限：chat.update 超過約 4000 字會回 msg_too_long，超出的部分由 bridge 續貼新訊息。 */
export const DEFAULT_MAX_CHARS = 3_900;

export interface TurnView {
  /** Slack mrkdwn body. */
  text: string;
  /** How many tool calls the turn made. */
  toolCount: number;
  /** Whether the turn ended in failure. */
  isError: boolean;
}

export class TurnTranscript {
  private readonly committed: string[] = [];
  private live: string | undefined;
  private tools = 0;
  private errored = false;

  apply(event: SessionEvent): void {
    switch (event.type) {
      case "text": {
        if (event.delta) {
          this.live = (this.live ?? "") + event.text;
        } else {
          // The authoritative block supersedes any deltas that streamed it.
          this.live = undefined;
          this.push(event.text);
        }
        break;
      }
      case "tool": {
        // 工具呼叫前的文字只是執行過程的敘述，不是總結，丟掉。
        this.committed.length = 0;
        this.live = undefined;
        this.tools += 1;
        break;
      }
      case "error": {
        this.errored = true;
        this.push(`:warning: ${event.message}`);
        break;
      }
      case "result": {
        if (event.isError) {
          this.errored = true;
          this.push(event.result);
        } else if (event.result !== "") {
          // result 是這回合最終回答的權威版本，直接取代累積的文字。
          this.committed.length = 0;
          this.live = undefined;
          this.push(event.result);
        }
        break;
      }
      default:
        // init / thinking / tool_result carry nothing for the transcript.
        break;
    }
  }

  render(maxChars = DEFAULT_MAX_CHARS): TurnView {
    const body = [...this.committed];
    if (this.live !== undefined && this.live !== "") body.push(this.live);
    return {
      text: truncate(toSlackMrkdwn(body.join("\n\n")), maxChars),
      toolCount: this.tools,
      isError: this.errored,
    };
  }

  private push(text: string): void {
    if (text === "") return;
    this.committed.push(text);
  }
}

/** Fold a complete event list into one view. */
export function renderTurn(events: SessionEvent[], opts: { maxChars?: number } = {}): TurnView {
  const transcript = new TurnTranscript();
  for (const event of events) transcript.apply(event);
  return transcript.render(opts.maxChars ?? DEFAULT_MAX_CHARS);
}
