"use client";
/**
 * A PDF in the browser's own viewer. Through a blob URL, as some browsers
 * refuse a `data:` one in a frame, and always typed as a PDF: whatever the
 * bytes are, they never run as a page of the host's origin.
 */

import { useEffect, useState, type ReactNode } from "react";

import { blobOf } from "./bytes.js";

/** The frame's props. */
export interface PdfFrameProps {
  /** The PDF, in base64. */
  data: string;
  /** Its name, which is the frame's. */
  title: string;
  /** Shown where the browser shows no PDFs, as on a phone. */
  fallback: ReactNode;
}

/** A PDF, or `fallback` where it cannot be shown. */
export function PdfFrame({ data, title, fallback }: PdfFrameProps) {
  const [url, setUrl] = useState<string | null>("");
  useEffect(() => {
    if (navigator.pdfViewerEnabled === false) return setUrl(null);
    let made = "";
    try {
      made = URL.createObjectURL(blobOf(data, "application/pdf"));
    } catch {
      return setUrl(null);
    }
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [data]);
  if (url === null) return fallback;
  return url ? <iframe className="igni-files-pdf" title={title} src={url} /> : null;
}
