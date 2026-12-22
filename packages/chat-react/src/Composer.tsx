"use client";
/**
 * Where the person writes: the text, the files attached to it, and Send — or
 * Stop while a run is going. Enter sends, Shift+Enter starts a new line, Esc
 * stops (unless the host turned Stop off). The host's own controls go
 * before and after the text (`start`, `end`). The minimal part of igni-app's composer (`composer/ComposerBar.tsx`,
 * `useAttachments.ts`), less slash commands, mentions and permission modes.
 */

import { useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactNode } from "react";

import { useChatFeatures } from "./features.js";
import { FileTypeIcon } from "./FileTypeIcon.js";
import { ArrowUpIcon, CloseIcon, StopIcon } from "./Icons.js";
import type { Attachment } from "./model.js";
import { Button } from "./page/Button.js";

/** What the composer sends, stops and attaches with, and the host's own controls in it. */
export interface ComposerProps {
  /** A run is going: Stop shows in place of Send. */
  running: boolean;
  /** Sends the text and the files attached to it. */
  onSend: (text: string, attachments: Attachment[]) => void;
  /** Stops the run going. */
  onStop: () => void;
  /** Stores a file in the thread; leave it out for a composer without attachments. */
  onUpload?: (file: File) => Promise<Attachment>;
  /** The text shown while the composer is empty; "Ask anything" by default. */
  placeholder?: string;
  /** The host's own controls left of the text, after the attach button. */
  start?: ReactNode;
  /** The host's own controls right of the text, before Send. */
  end?: ReactNode;
  /** A row under the text, such as the mode switcher. */
  footer?: ReactNode;
}

/** Where the person writes: the text, attached files, and Send or Stop. */
export function Composer({ running, onSend, onStop, onUpload, placeholder = "Ask anything", start, end, footer }: ComposerProps) {
  const features = useChatFeatures();
  const upload = features.attachments ? onUpload : undefined;
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(0);
  const [failed, setFailed] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const canSend = !running && uploading === 0 && (text.trim() !== "" || attachments.length > 0);

  const send = () => {
    if (!canSend) return;
    onSend(text.trim(), attachments);
    setText("");
    setAttachments([]);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    } else if (e.key === "Escape" && running && features.stop) {
      e.preventDefault();
      onStop();
    }
  };

  const onFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (!upload) return;
    setFailed("");
    for (const file of files) {
      setUploading((n) => n + 1);
      try {
        const stored = await upload(file);
        setAttachments((list) => [...list, stored]);
      } catch (error) {
        setFailed(`${file.name} could not be attached: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  return (
    <div className="composer">
      {attachments.length > 0 && (
        <div className="composer-attachments">
          {attachments.map((file) => (
            <span key={file.path} className="composer-attachment">
              <FileTypeIcon name={file.name} />
              <span>{file.name}</span>
              <Button
                variant="icon"
                size="sm"
                label={`Remove ${file.name}`}
                onClick={() => setAttachments((list) => list.filter((f) => f.path !== file.path))}
              >
                <CloseIcon size={10} />
              </Button>
            </span>
          ))}
        </div>
      )}
      {failed && (
        <div className="composer-error" role="alert">
          {failed}
        </div>
      )}
      <div className="composer-bar">
        {upload && (
          <>
            <input ref={fileInput} type="file" multiple hidden onChange={onFiles} data-testid="composer-file" />
            <Button variant="icon" className="composer-attach" label="Attach files" busy={uploading > 0} onClick={() => fileInput.current?.click()}>
              +
            </Button>
          </>
        )}
        {start}
        <textarea
          className="composer-input"
          rows={1}
          value={text}
          placeholder={placeholder}
          aria-label="Message"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {end}
        {running && features.stop ? (
          <Button variant="primary" className="composer-send" label="Stop" onClick={onStop}>
            <StopIcon />
          </Button>
        ) : (
          <Button variant="primary" className="composer-send" label="Send" disabled={!canSend} onClick={send}>
            <ArrowUpIcon />
          </Button>
        )}
      </div>
      {footer && <div className="composer-footer">{footer}</div>}
    </div>
  );
}
