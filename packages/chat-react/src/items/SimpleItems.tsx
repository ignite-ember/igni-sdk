"use client";
/** The transcript rows that are one line of text. Copied from igni-app
 *  (`chatItems/SimpleItems.tsx`). */

import { CategoryIcon } from "../Icons.js";
import type { ErrorItem, InfoItem } from "../model.js";

/** A notice from igni, one line in the conversation. */
export function InfoLine({ item }: { item: InfoItem }) {
  return <div className="msg-info">{item.text}</div>;
}

/** A failure, softly: the mark that says it went wrong and the words that say what. */
export function ErrorLine({ item }: { item: ErrorItem }) {
  return (
    <div className="msg-error error-line">
      <span className="error-line-glyph" aria-hidden="true">
        <CategoryIcon category="failed" size={12} />
      </span>
      <span className="error-line-text">{item.text}</span>
    </div>
  );
}
