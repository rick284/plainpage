import type { Block, BlockStyle } from '../model/types';
import type { DocPara, DocRequest } from '../text/link';
import type { Account } from './account';
import { GoogleError } from './client';

/** The parts of Google's reply the app uses. */
interface Element { startIndex?: number; endIndex?: number; textRun?: { content?: string; suggestedInsertionIds?: string[]; suggestedDeletionIds?: string[] } }
interface Structural {
  startIndex?: number; endIndex?: number;
  paragraph?: { elements?: Element[]; paragraphStyle?: { namedStyleType?: string }; bullet?: { listId?: string; nestingLevel?: number } };
}
interface List { listProperties?: { nestingLevels?: { glyphType?: string; glyphSymbol?: string }[] } }
interface Tab { tabProperties?: { tabId?: string; title?: string }; childTabs?: Tab[]; documentTab?: { body?: { content?: Structural[] }; lists?: Record<string, List>; namedRanges?: Record<string, { namedRanges?: { namedRangeId?: string }[] }> } }
interface Reply { title?: string; revisionId?: string; tabs?: Tab[] }

export interface DocTab { id: string; title: string; paras: DocPara[]; /** Someone has suggested changes that are not yet accepted or refused. */ suggested: boolean; /** Unseen marks left by the app's own writes: names, and Google's ids for them. */ marks: { name: string; id: string }[] }
export interface GoogleDoc { title: string; revision: string; tabs: DocTab[] }

export const MARK = 'plainpage-';
const API = 'https://docs.googleapis.com/v1/documents';

function styleOf(p: NonNullable<Structural['paragraph']>, lists: Record<string, List>): Pick<DocPara, 'style' | 'indent' | 'native'> {
  if (p.bullet) {
    const indent = p.bullet.nestingLevel ?? 0, level = lists[p.bullet.listId ?? '']?.listProperties?.nestingLevels?.[indent];
    if (level?.glyphSymbol) return { style: 'bullet', indent };
    if (level?.glyphType && !/UNSPECIFIED|NONE/.test(level.glyphType)) return { style: 'numbered', indent };
    // Google does not say whether a box in its own checklists is ticked.
    return { style: 'checkbox', indent: 0, native: true };
  }
  const named = p.paragraphStyle?.namedStyleType ?? '';
  const style: BlockStyle = named === 'TITLE' || named === 'HEADING_1' ? 'title' : /^HEADING_|^SUBTITLE/.test(named) ? 'heading' : 'body';
  return { style, indent: 0 };
}

/** Tables, pictures and the like are left out, and never touched. */
export function parasOf(content: readonly Structural[], lists: Record<string, List> = {}): DocPara[] {
  return content.flatMap((s, i): DocPara[] => {
    if (!s.paragraph) return [];
    let raw = '';
    const at: number[] = [];
    for (const { startIndex = 0, textRun } of s.paragraph.elements ?? []) {
      for (let k = 0; k < (textRun?.content ?? '').length; k++) {
        const c = textRun!.content![k]!;
        if (c !== '\n') { raw += c; at.push(startIndex + k); }
      }
    }
    const next = content[i + 1], look = styleOf(s.paragraph, lists), box = look.style === 'body' && /^([☐☑]) ?/.exec(raw);
    const said: Pick<Block, 'style'> & { checked?: boolean; text: string } = box ? { style: 'checkbox', checked: box[1] === '☑', text: raw.slice(box[0].length) } : { style: look.style, text: raw };
    return [{ ...look, ...said, raw, at, start: s.startIndex ?? 0, end: s.endIndex ?? 0, last: !next, held: !!next && !next.paragraph }];
  });
}

const tabsOf = (tabs: readonly Tab[]): DocTab[] => tabs.flatMap((t) => [
  ...(t.tabProperties?.tabId ? [{
    id: t.tabProperties.tabId, title: t.tabProperties.title ?? '', paras: parasOf(t.documentTab?.body?.content ?? [], t.documentTab?.lists),
    suggested: (t.documentTab?.body?.content ?? []).some((s) => s.paragraph?.elements?.some((e) => e.textRun?.suggestedInsertionIds?.length || e.textRun?.suggestedDeletionIds?.length)),
    marks: Object.entries(t.documentTab?.namedRanges ?? {}).filter(([name]) => name.startsWith(MARK)).flatMap(([name, r]) => (r.namedRanges ?? []).map((x) => ({ name, id: x.namedRangeId ?? '' }))),
  }] : []),
  ...tabsOf(t.childTabs ?? []),
]);

/** Every request to Google Docs. */
export class Docs {
  constructor(private readonly account: Account) {}

  async #json<T>(url: string, init?: RequestInit): Promise<T> {
    const reply = await this.account.ask('docs', url, init);
    try { return (await reply.json()) as T; } catch { throw new GoogleError('offline'); }
  }

  async read(id: string): Promise<GoogleDoc> {
    const reply = await this.#json<Reply>(`${API}/${encodeURIComponent(id)}?${new URLSearchParams({ includeTabsContent: 'true', suggestionsViewMode: 'SUGGESTIONS_INLINE', fields: 'title,revisionId,tabs' })}`);
    return { title: reply.title ?? '', revision: reply.revisionId ?? '', tabs: tabsOf(reply.tabs ?? []) };
  }

  /** Refused with `docs 400` if the Doc has changed since `revision`. All of it happens, or none. */
  async write(id: string, revision: string, requests: readonly DocRequest[]): Promise<{ replies?: { addDocumentTab?: { tabProperties?: { tabId?: string } } }[] }> {
    return this.#json(`${API}/${encodeURIComponent(id)}:batchUpdate`, {
      method: 'POST', headers: { 'content-type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ requests, writeControl: { requiredRevisionId: revision } }),
    });
  }
}
