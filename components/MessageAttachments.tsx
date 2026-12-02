"use client";

import { useState } from "react";
import { AudioLines, ChevronRight, FileText } from "lucide-react";
import type { Attachment } from "@/lib/types";
import { estimateTokens, formatBytes } from "@/lib/client/attachments";

/** Stored recordings are streamed from the server (only to their owner). */
function audioUrl(a: Attachment): string | undefined {
  return a.fileId ? `/api/files/${a.fileId}` : undefined;
}

function ImageAttachment({ a }: { a: Attachment }) {
  const [big, setBig] = useState(false);
  return (
    <button type="button" onClick={() => setBig((b) => !b)} title={`${a.name} — click to ${big ? "shrink" : "enlarge"}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- data: URL stored with the message */}
      <img
        src={a.dataUrl}
        alt={a.name}
        className={`rounded-xl border border-line object-cover ${big ? "max-h-[70vh] max-w-full" : "max-h-48 max-w-64"}`}
      />
    </button>
  );
}

function TextAttachment({ a }: { a: Attachment }) {
  const isAudio = a.kind === "audio";
  const url = isAudio ? audioUrl(a) : undefined;
  return (
    <div className="w-full max-w-md overflow-hidden rounded-xl border border-line bg-surface text-sm">
      <div className="flex items-center gap-2.5 px-3 py-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent">
          {isAudio ? <AudioLines size={15} /> : <FileText size={15} />}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium" title={a.name}>
          {a.name}
        </span>
        <span className="shrink-0 text-xs text-muted">
          {formatBytes(a.size)}
          {!isAudio && ` · ~${estimateTokens(a.text ?? "").toLocaleString()} tokens${a.truncated ? ", truncated" : ""}`}
        </span>
      </div>
      {url && <audio controls src={url} className="h-9 w-full px-2 pb-2" />}
      <details className="group border-t border-line">
        <summary className="flex cursor-pointer list-none items-center gap-1 px-3 py-1.5 text-xs text-muted select-none hover:text-fg">
          <ChevronRight size={12} className="transition-transform group-open:rotate-90" />
          {isAudio ? "Transcript" : "Extracted text"}
        </summary>
        <pre className="max-h-64 overflow-auto px-3 pb-2 font-sans text-xs leading-5 whitespace-pre-wrap text-muted">
          {a.text}
        </pre>
      </details>
    </div>
  );
}

export function MessageAttachments({ attachments }: { attachments: Attachment[] }) {
  const images = attachments.filter((a) => a.kind === "image" && a.dataUrl);
  const others = attachments.filter((a) => a.kind !== "image");
  return (
    <div className="flex max-w-[85%] flex-col items-end gap-2">
      {images.length > 0 && (
        <div className="flex flex-wrap justify-end gap-2">
          {images.map((a) => (
            <ImageAttachment key={a.id} a={a} />
          ))}
        </div>
      )}
      {others.map((a) => (
        <TextAttachment key={a.id} a={a} />
      ))}
    </div>
  );
}
