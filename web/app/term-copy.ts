// Copying from a chat gives what Claude Code selected, however you copy it.
//
// A drag in the chat is Claude Code's own selection: on release it copies the text itself (pbcopy on
// the Mac, plus an OSC 52 request to the terminal). xterm.js knew nothing of it, so a right-click then
// Copy selected the one word under the pointer (xterm's right-click-selects-word) and copied that over
// the full text, so only the first word was copied.
//
// Now the chat keeps the text from Claude Code's OSC 52 request. Right-click no longer selects a word,
// and Copy (menu or Cmd+C) with no selection of xterm's own gives Claude Code's text. Away from the Mac
// (the phone), where pbcopy can't reach, the text also goes to the browser's clipboard.

/** The text in an OSC 52 copy request ("c;<base64>"), or undefined for a query or anything malformed. */
export function osc52Text(data: string): string | undefined {
  const i = data.indexOf(';');
  if (i < 0) return undefined;
  const b64 = data.slice(i + 1);
  if (!b64 || b64 === '?' || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) return undefined;
  try {
    const bin = atob(b64.replace(/\s/g, ''));
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return undefined;
  }
}

interface Term {
  hasSelection(): boolean;
  textarea?: HTMLTextAreaElement;
  element?: HTMLElement;
  parser: { registerOscHandler(ident: number, cb: (data: string) => boolean): unknown };
}

/** Wires the chat's copy to Claude Code's selection. `host` holds the terminal (an ancestor of its textarea). */
export function copyClaudeSelection(term: Term, host: HTMLElement, remote: boolean): void {
  let copied = '';
  term.parser.registerOscHandler(52, (data) => {
    const text = osc52Text(data);
    if (text) {
      copied = text;
      if (remote) navigator.clipboard?.writeText(text).catch(() => {});
    }
    return true;
  });
  // Right-click: offer Claude Code's text to the menu's Copy (xterm has just moved its textarea under the pointer).
  term.element?.addEventListener('contextmenu', () => {
    if (!copied || term.hasSelection() || !term.textarea) return;
    term.textarea.value = copied;
    term.textarea.select();
  });
  // Before xterm's own copy handler, which would copy its (empty) selection.
  host.addEventListener('copy', (e) => {
    if (!copied || term.hasSelection() || !e.clipboardData) return;
    e.clipboardData.setData('text/plain', copied);
    e.preventDefault();
    e.stopPropagation();
  }, true);
}
