import { useMemo, useRef, type MouseEvent, type ReactNode } from "react";
import { useT } from "@/i18n/store";
import { openExternalHttpUrl, isTauriShell } from "./openExternalHttpUrl";
import {
  parseAssistantMarkdownStable,
  type Inline,
  type MarkdownBlock,
  type MarkdownParseCache,
  type TableAlign,
} from "./safeMarkdown";

/**
 * Assistant reply (saved message and the live stream) as markdown.
 * Model text is untrusted. Elements come from the parser; this file does not
 * parse or write HTML. External links open in a new tab with a safe rel on the
 * web; in the Tauri webview they open in the system browser via the shell plugin.
 * The column stays at most 68ch, including code, which wraps inside it.
 */
const EXTERNAL_REL = "noopener noreferrer";

function inlineText(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      if (node.type === "text" || node.type === "code") return node.text;
      if (node.type === "break") return " ";
      if (node.type === "link" || node.type === "strong" || node.type === "em") return inlineText(node.children);
      return "";
    })
    .join("");
}

function linkHost(href: string): string | null {
  try {
    return new URL(href).hostname.replace(/\.$/, "").toLowerCase() || null;
  } catch {
    return null;
  }
}

function labelShowsHost(label: string, host: string): boolean {
  const normalized = label.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
  return normalized === host || normalized === `www.${host}` || host === `www.${normalized}`;
}

function alignStyle(align: TableAlign): { textAlign: "left" | "center" | "right" } | undefined {
  if (align === "left" || align === "center" || align === "right") return { textAlign: align };
  return undefined;
}

function renderInlines(
  nodes: Inline[],
  key: string,
  opts: { hostHint: (host: string) => string; opensExternally: boolean },
): ReactNode[] {
  const out: ReactNode[] = [];
  nodes.forEach((node, index) => {
    const id = `${key}.${index}`;
    if (node.type === "text") {
      if (node.text) out.push(node.text);
      return;
    }
    if (node.type === "break") {
      out.push(<br key={id} />);
      return;
    }
    if (node.type === "code") {
      out.push(
        <code key={id} className="t-code">
          {node.text}
        </code>,
      );
      return;
    }
    if (node.type === "strong") {
      out.push(<strong key={id}>{renderInlines(node.children, id, opts)}</strong>);
      return;
    }
    if (node.type === "em") {
      out.push(<em key={id}>{renderInlines(node.children, id, opts)}</em>);
      return;
    }
    const children = renderInlines(node.children, id, opts);
    const body = children.length > 0 ? children : node.href;
    // Scheme was checked in the parser. Check again at the element so a bad
    // href cannot become an anchor even if a caller builds a node by hand.
    if (!node.href.startsWith("https://") && !node.href.startsWith("http://")) {
      out.push(<span key={id}>{body}</span>);
      return;
    }
    const host = linkHost(node.href);
    const label = inlineText(node.children);
    const showHost = Boolean(host && !labelShowsHost(label, host));
    const title = showHost && host ? opts.hostHint(host) : undefined;
    const onClick = opts.opensExternally
      ? (event: MouseEvent<HTMLAnchorElement>) => {
          event.preventDefault();
          void openExternalHttpUrl(node.href);
        }
      : undefined;
    out.push(
      <span key={id} className="inline">
        <a
          href={node.href}
          target="_blank"
          rel={EXTERNAL_REL}
          title={title}
          aria-description={title}
          onClick={onClick}
          className="text-signal-text underline underline-offset-2"
        >
          {body}
        </a>
        {showHost && host ? (
          <span data-md-link-host className="ms-1 text-[0.85em] text-ink-dim">
            ({host})
          </span>
        ) : null}
      </span>,
    );
  });
  return out;
}

function renderBlock(
  block: MarkdownBlock,
  index: number,
  opts: { hostHint: (host: string) => string; tableLabel: string; opensExternally: boolean },
): ReactNode {
  const key = `b${index}`;
  if (block.type === "code") {
    return (
      <pre key={key} className="t-code min-w-0 max-w-full whitespace-pre-wrap wrap-anywhere rounded-control bg-sub-200 p-2">
        <code>{block.text}</code>
      </pre>
    );
  }
  if (block.type === "list") {
    const items = block.items.map((item, itemIndex) => (
      <li key={itemIndex}>{renderInlines(item, `${key}.${itemIndex}`, opts)}</li>
    ));
    if (block.ordered) {
      return (
        <ol key={key} className="m-0 list-decimal pl-5" start={block.start === 1 ? undefined : block.start}>
          {items}
        </ol>
      );
    }
    return (
      <ul key={key} className="m-0 list-disc pl-5">
        {items}
      </ul>
    );
  }
  if (block.type === "table") {
    return (
      <div
        key={key}
        data-md-table
        role="region"
        aria-label={opts.tableLabel}
        className="min-w-0 max-w-full overflow-x-auto"
      >
        <table className="w-max min-w-full border-collapse text-left text-ink-dim">
          <thead>
            <tr className="border-b border-border-1 bg-sub-200">
              {block.header.map((cell, cellIndex) => (
                <th
                  key={cellIndex}
                  scope="col"
                  style={alignStyle(block.alignments[cellIndex] ?? null)}
                  className="px-2 py-1 font-medium"
                >
                  {renderInlines(cell, `${key}.h${cellIndex}`, opts)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, rowIndex) => (
              <tr key={rowIndex} className="border-b border-border-1">
                {row.map((cell, cellIndex) => (
                  <td
                    key={cellIndex}
                    style={alignStyle(block.alignments[cellIndex] ?? null)}
                    className="px-2 py-1"
                  >
                    {renderInlines(cell, `${key}.r${rowIndex}.${cellIndex}`, opts)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <p key={key} className={block.type === "heading" ? "m-0 font-medium" : "m-0"}>
      {renderInlines(block.children, key, opts)}
    </p>
  );
}

export function AssistantMarkdown({ text }: { text: string }) {
  const t = useT();
  const cacheRef = useRef<MarkdownParseCache | null>(null);
  const opensExternally = isTauriShell();
  const blocks = useMemo(() => {
    const next = parseAssistantMarkdownStable(text, cacheRef.current);
    cacheRef.current = next;
    return next.blocks;
  }, [text]);
  const opts = useMemo(
    () => ({
      hostHint: (host: string) => t("chat.markdown.linkHost", { host }),
      tableLabel: t("chat.markdown.table"),
      opensExternally,
    }),
    [t, opensExternally],
  );
  if (blocks.length === 0) return null;
  return (
    <div className="flex min-w-0 max-w-[68ch] flex-col gap-2 text-reading wrap-anywhere text-ink-dim">
      {blocks.map((block, index) => renderBlock(block, index, opts))}
    </div>
  );
}
