/** The person's own message: its text, and the files it carried. */

import { memo } from "react";

import { FileTypeIcon } from "../FileTypeIcon.js";
import type { UserItem } from "../model.js";

export const UserMessage = memo(function UserMessage({ item }: { item: UserItem }) {
  return (
    <div className="msg-user">
      <div className="msg-user-bubble">
        {item.attachments?.length ? (
          <div className="msg-user-attachments">
            {item.attachments.map((file) => (
              <span key={file.path} className="msg-user-attachment" title={file.path}>
                <FileTypeIcon name={file.name} />
                <span>{file.name}</span>
              </span>
            ))}
          </div>
        ) : null}
        <div className="msg-user-text">{item.text}</div>
      </div>
    </div>
  );
});
