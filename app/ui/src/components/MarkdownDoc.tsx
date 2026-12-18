// Renders a repository Markdown page inside the app. It reads the subset that
// docs/proxy-scripts.md uses: headings, paragraphs, pipe tables, fenced code and
// inline code. Heading level n renders as h(n + 2), under the dialog title. With an idPrefix, a
// level 2 heading carries the id that docSections gives it, so a list can scroll to it.

import type { ReactNode } from "react";

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "code"; text: string }
  | { kind: "table"; head: string[]; rows: string[][] };

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());
}

function parseMarkdown(source: string): Block[] {
  const lines = source.split("\n");
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index]!;
    if (line.trim() === "") {
      index += 1;
    } else if (line.startsWith("```")) {
      const end = lines.findIndex((next, at) => at > index && next.startsWith("```"));
      const stop = end === -1 ? lines.length : end;
      blocks.push({ kind: "code", text: lines.slice(index + 1, stop).join("\n") });
      index = stop + 1;
    } else if (/^#{1,6} /.test(line)) {
      const marks = line.indexOf(" ");
      blocks.push({ kind: "heading", level: marks, text: line.slice(marks + 1).trim() });
      index += 1;
    } else if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (index < lines.length && lines[index]!.startsWith("|")) rows.push(cells(lines[index++]!));
      const [head = [], , ...body] = rows;
      blocks.push({ kind: "table", head, rows: body });
    } else {
      const text: string[] = [];
      while (index < lines.length && lines[index]!.trim() !== "" && !/^(```|#{1,6} |\|)/.test(lines[index]!)) {
        text.push(lines[index++]!.trim());
      }
      blocks.push({ kind: "paragraph", text: text.join(" ") });
    }
  }
  return blocks;
}

// Backticks mark inline code. Odd parts of the split are code.
function inline(text: string): ReactNode[] {
  return text.split("`").map((part, at) => (at % 2 === 1 ? <code key={at}>{part}</code> : part));
}

export interface DocSection {
  id: string;
  text: string;
}

function sectionId(idPrefix: string, text: string): string {
  return `${idPrefix}-${text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
}

// The level 2 headings of a page, in order, with the ids MarkdownDoc gives them.
export function docSections(source: string, idPrefix: string): DocSection[] {
  return parseMarkdown(source).flatMap((block) =>
    block.kind === "heading" && block.level === 2 ? [{ id: sectionId(idPrefix, block.text), text: block.text }] : [],
  );
}

function renderBlock(block: Block, key: number, idPrefix: string | undefined): ReactNode {
  switch (block.kind) {
    case "heading": {
      const Tag = `h${Math.min(block.level + 2, 6)}` as "h3";
      const id = idPrefix !== undefined && block.level === 2 ? sectionId(idPrefix, block.text) : undefined;
      return (
        <Tag key={key} id={id}>
          {inline(block.text)}
        </Tag>
      );
    }
    case "paragraph":
      return <p key={key}>{inline(block.text)}</p>;
    case "code":
      return (
        <pre key={key} className="markdown-code">
          <code>{block.text}</code>
        </pre>
      );
    case "table":
      return (
        <div key={key} className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                {block.head.map((cell, at) => (
                  <th key={at}>{inline(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, at) => (
                <tr key={at}>
                  {row.map((cell, column) => (
                    <td key={column}>{inline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function MarkdownDoc({ source, idPrefix }: { source: string; idPrefix?: string }) {
  return <div className="markdown-doc">{parseMarkdown(source).map((block, key) => renderBlock(block, key, idPrefix))}</div>;
}
