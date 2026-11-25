"use client";

import { memo, useMemo } from "react";
import { code } from "@streamdown/code";
import { math } from "@streamdown/math";
import "katex/dist/katex.min.css";
import { defaultRemarkPlugins, Streamdown, type StreamdownProps } from "streamdown";
import type { Citation } from "@/lib/contracts";

type MarkdownNode = { type: string; value?: string; url?: string; children?: MarkdownNode[] };
const citationPath = "#cognelle-citation-";

function remarkCitations() {
  return function transform(node: MarkdownNode): void {
    if (!node.children || node.type === "link" || node.type === "linkReference" || node.type === "image") return;
    node.children = node.children.flatMap((child): MarkdownNode[] => {
      if (child.type !== "text" || !child.value) {
        transform(child);
        return [child];
      }

      let offset = 0;
      const result: MarkdownNode[] = [];
      for (const match of child.value.matchAll(/\[(\d{1,4})\]/g)) {
        if (match.index > offset) result.push({ type: "text", value: child.value.slice(offset, match.index) });
        result.push({
          type: "link",
          url: `${citationPath}${match[1]}`,
          children: [{ type: "text", value: match[0] }],
        });
        offset = match.index + match[0].length;
      }
      if (!result.length) return [child];
      if (offset < child.value.length) result.push({ type: "text", value: child.value.slice(offset) });
      return result;
    });
  };
}

const plainMarkdownPlugins = Object.values(defaultRemarkPlugins);
const remarkPlugins = [...plainMarkdownPlugins, remarkCitations];
const plugins = { code, math };
const controls = { code: { copy: true, download: false }, table: { copy: true, download: false } };
const urlTransform: StreamdownProps["urlTransform"] = (url, key) => {
  if (key !== "href") return "";
  if (/^#(?:cognelle-citation-\d{1,4}|[a-z0-9_-]+)$/i.test(url) || /^https?:\/\//i.test(url)) return url;
  return "";
};

export const MessageResponse = memo(function MessageResponse({
  text, citations, allowCitations, streaming, selectedChunkId, onSource,
}: {
  text: string;
  citations: Citation[];
  allowCitations: boolean;
  streaming: boolean;
  selectedChunkId?: string;
  onSource: (citation: Citation) => void;
}) {
  const components = useMemo<NonNullable<StreamdownProps["components"]>>(() => ({
    a: ({ href, children }) => {
      const marker = href?.match(/^#(?:user-content-)?cognelle-citation-(\d{1,4})$/);
      if (marker) {
        if (!allowCitations) return <span>{children}</span>;
        const number = Number(marker[1]);
        const citation = citations.find((entry) => entry.number === number);
        if (!citation) return <span className="citation-invalid" title="Unverified source" aria-label={`Unverified source ${number}`}>{children}</span>;
        const available = citation.available;
        return (
          <button className="inline-citation" type="button" title={available ? citation.name : "Source unavailable"}
            aria-pressed={selectedChunkId === citation.chunkId}
            aria-label={`Source ${number}: ${citation.name}${available ? "" : " (unavailable)"}`}
            data-unavailable={!available} onClick={() => onSource(citation)}>
            {number}
          </button>
        );
      }
      if (!href) return <span>{children}</span>;
      return <a href={href} rel="noreferrer noopener" target={href.startsWith("#") ? undefined : "_blank"}>{children}</a>;
    },
    img: ({ alt }) => alt ? <span className="metadata">{alt}</span> : null,
  }), [allowCitations, citations, onSource, selectedChunkId]);

  return <Streamdown className="response-markdown" components={components} plugins={plugins} skipHtml
    isAnimating={streaming} mode="streaming" parseIncompleteMarkdown={streaming}
    remarkPlugins={allowCitations ? remarkPlugins : plainMarkdownPlugins} urlTransform={urlTransform} controls={controls}>{text}</Streamdown>;
});
