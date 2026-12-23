/**
 * What is typed into one shell, sent in order. A host carries each call as a
 * request of its own, and two in flight at once may arrive swapped: one goes
 * out at a time, and what is typed meanwhile follows together in the next.
 */

/** The most one call carries, so a long paste stays under a host's request limit. */
export const INPUT_CHUNK = 16_384;

/** `text` cut after at most `INPUT_CHUNK` characters, never through one character's two halves. */
function cut(text: string): [string, string] {
  if (text.length <= INPUT_CHUNK) return [text, ""];
  const last = text.charCodeAt(INPUT_CHUNK - 1);
  const at = last >= 0xd800 && last <= 0xdbff ? INPUT_CHUNK - 1 : INPUT_CHUNK;
  return [text.slice(0, at), text.slice(at)];
}

/** One shell's keyboard. */
export class TerminalInput {
  private waiting = "";
  private sending = false;

  constructor(
    private readonly send: (data: string) => Promise<void>,
    /** A call failed: what was typed after it is let go, for the shell may not have the keys before it. */
    private readonly onFailed: () => void,
  ) {}

  type(data: string): void {
    this.waiting += data;
    if (!this.sending) void this.flush();
  }

  private async flush(): Promise<void> {
    this.sending = true;
    try {
      while (this.waiting) {
        const [now, rest] = cut(this.waiting);
        this.waiting = rest;
        await this.send(now);
      }
    } catch {
      this.waiting = "";
      this.onFailed();
    } finally {
      this.sending = false;
    }
  }
}
