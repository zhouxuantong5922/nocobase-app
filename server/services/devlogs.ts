import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

export interface DevlogItem {
  readonly date: string;
  readonly fileName: string;
  readonly relativePath: string;
  readonly title: string;
  readonly summary: string;
  readonly requirementCount: number;
  readonly updatedAt: string;
  readonly content: string;
}

const DEVLOG_FILENAME_RE = /^\d{4}-\d{2}-\d{2}\.md$/u;

function resolveDevlogsDir(): string {
  return path.resolve(process.cwd(), 'docs', 'devlogs');
}

function extractTitle(content: string, fallbackDate: string): string {
  const m = content.match(/^#\s+(.+)$/mu);
  return m?.[1]?.trim() || `开发日志 · ${fallbackDate}`;
}

function extractSummary(content: string): string {
  const stageMatch = content.match(/所属阶段\*\*[:：]\s*(.+)$/mu);
  if (stageMatch?.[1]) return stageMatch[1].trim();
  const lines = content
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter(
      (l) =>
        Boolean(l) &&
        !l.startsWith('#') &&
        !l.startsWith('|') &&
        !l.startsWith('---'),
    );
  return (lines[0] ?? '').replaceAll('**', '').slice(0, 140);
}

function countRequirements(content: string): number {
  const matches = content.match(/\|\s*REQ-[A-Za-z0-9-]+\s*\|/gu);
  return matches?.length ?? 0;
}

export async function listDevlogs(query?: {
  readonly q?: string;
}): Promise<readonly DevlogItem[]> {
  const dir = resolveDevlogsDir();
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }

  const matchedFiles = names
    .filter((name) => DEVLOG_FILENAME_RE.test(name))
    .sort((a, b) => b.localeCompare(a));

  const items: DevlogItem[] = [];
  for (const fileName of matchedFiles) {
    const fullPath = path.join(dir, fileName);
    const [content, info] = await Promise.all([
      readFile(fullPath, 'utf8'),
      stat(fullPath),
    ]);
    const date = fileName.slice(0, 10);
    items.push({
      date,
      fileName,
      relativePath: `docs/devlogs/${fileName}`,
      title: extractTitle(content, date),
      summary: extractSummary(content),
      requirementCount: countRequirements(content),
      updatedAt: info.mtime.toISOString(),
      content,
    });
  }

  const kw = query?.q?.trim().toLowerCase() ?? '';
  if (!kw) return items;

  return items.filter(
    (item) =>
      item.date.toLowerCase().includes(kw) ||
      item.title.toLowerCase().includes(kw) ||
      item.summary.toLowerCase().includes(kw) ||
      item.content.toLowerCase().includes(kw),
  );
}
