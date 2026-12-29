// A pretend Google Docs, answering the same requests the app makes. Places are counted as Google counts them.
import type { Answer, Asked } from './fakeDrive';

/** Kept with the new line that ends the paragraph, as Google does: when that goes, so does this. */
interface Look { style: string; list: { preset: string; level: number; id: string } | null }
/** One place in the Doc. `other` is something that is not a letter, such as a picture. */
interface Unit { c: string; look?: Look; bold?: boolean; other?: boolean; /** Names of ranges that cover it. */ marks?: { name: string; id: string }[] }
export interface FakeTab { id: string; title: string; units: Unit[]; suggested?: boolean }
interface Doc { id: string; title: string; revision: number; tabs: FakeTab[] }

const json = (body: unknown, status = 200): Answer => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const bad = (message: string) => json({ error: { code: 400, message } }, 400);
const plain = (): Look => ({ style: 'NORMAL_TEXT', list: null });
class Refused extends Error {}
type Range = { startIndex: number; endIndex: number; tabId: string };

export class FakeDocs {
  docs = new Map<string, Doc>();
  #n = 0;
  writes = 0;
  /** Runs just before a write is looked at, as another person might. */
  meanwhile: (() => void) | null = null;

  add(id: string, title: string, tabs: FakeTab[] = [{ id: 't.0', title: 'Tab 1', units: [{ c: '\n', look: plain() }] }]): Doc {
    const doc = { id, title, revision: 1, tabs };
    this.docs.set(id, doc);
    return doc;
  }

  // What a person does in the Doc.

  /** The paragraphs of a tab, as words with a sign for their kind. */
  lines(id: string, title = 'Plainpage'): string[] {
    const tab = this.docs.get(id)!.tabs.find((t) => t.title === title)!;
    return paragraphs(tab).slice(0, -1).map(({ text, look }) => (look.list ? `${look.list.preset.startsWith('N') ? '1.' : '*'}${'>'.repeat(look.list.level)} ` : look.style === 'NORMAL_TEXT' ? '' : `${look.style} `) + text);
  }
  edit(id: string, change: (tab: FakeTab) => void, title = 'Plainpage'): void {
    const doc = this.docs.get(id)!;
    change(doc.tabs.find((t) => t.title === title)!);
    doc.revision++;
  }
  /** Changes the words of one paragraph, or takes it out with null. */
  retype(id: string, at: number, text: string | null): void {
    this.edit(id, (tab) => {
      const { from, to, look } = paragraphs(tab)[at]!;
      tab.units.splice(from, to - from, ...(text === null ? [] : [...split(text), { c: '\n', look }]));
    });
  }
  type(id: string, before: number, text: string, look: Partial<Look> = {}, title = 'Plainpage'): void {
    this.edit(id, (tab) => { const { from } = paragraphs(tab)[before]!; tab.units.splice(from, 0, ...split(text), { c: '\n', look: { ...plain(), ...look } }); }, title);
  }

  answer({ method, url, headers, body }: Asked): Answer {
    if (headers['authorization'] !== 'Bearer access') return json({ error: { code: 401 } }, 401);
    const [, id, act] = /\/v1\/documents\/([^/:]+)(:batchUpdate)?$/.exec(new URL(url).pathname) ?? [], doc = this.docs.get(id ?? '');
    if (!doc) return json({ error: { code: 404, message: 'Requested entity was not found.' } }, 404);
    if (method === 'GET' && !act) return json({ title: doc.title, revisionId: `r${doc.revision}`, tabs: doc.tabs.map(shown) });
    const { requests, writeControl } = JSON.parse(new TextDecoder().decode(body)) as { requests: Record<string, never>[]; writeControl: { requiredRevisionId: string } };
    const meanwhile = this.meanwhile;
    this.meanwhile = null;
    meanwhile?.();
    if (writeControl.requiredRevisionId !== `r${doc.revision}`) return bad('The required revision ID does not match the latest revision.');
    if (requests.length === 0) return bad('Must specify at least one request.');
    const tabs = structuredClone(doc.tabs), replies: unknown[] = [];
    try {
      for (const r of requests) replies.push(this.#do(tabs, r));
    } catch (error) {
      if (error instanceof Refused) return bad(error.message);
      throw error;
    }
    doc.tabs = tabs;
    doc.revision++;
    this.writes++;
    return json({ replies });
  }

  #do(tabs: FakeTab[], request: Record<string, any>): unknown {
    const [name, r] = Object.entries(request)[0]! as [string, any];
    if (name === 'addDocumentTab') {
      const id = `t.${++this.#n}`;
      tabs.push({ id, title: r.tabProperties.title, units: [{ c: '\n', look: plain() }] });
      return { addDocumentTab: { tabProperties: { tabId: id, title: r.tabProperties.title } } };
    }
    if (name === 'deleteNamedRange') {
      const all = tabs.flatMap((t) => t.units).filter((u) => u.marks?.some((m) => m.id === r.namedRangeId));
      if (all.length === 0) throw new Refused('deleteNamedRange: no such named range');
      for (const u of all) u.marks = u.marks!.filter((m) => m.id !== r.namedRangeId);
      return {};
    }
    const tab = tabs.find((t) => t.id === (r.range ?? r.location ?? r.tabProperties).tabId);
    if (!tab) throw new Refused(`${name}: no such tab`);
    if (name === 'updateDocumentTabProperties') { tab.title = r.tabProperties.title; return {}; }
    const { units } = tab, last = units.length;
    if (name === 'insertText') {
      const at = r.location.index - 1;
      if (!(at >= 0 && at < last)) throw new Refused(`insertText: index ${r.location.index} must be inside the bounds of an existing paragraph`);
      if (half(units, at)) throw new Refused('insertText: inside a surrogate pair');
      const look = units.slice(at).find((u) => u.look)!.look!, bold = units[at - 1]?.bold ?? units[at]?.bold;
      units.splice(at, 0, ...split((r.text as string).replace(/[\0-\x08\x0c-\x1f\ue000-\uf8ff]/g, '')).map((u) => ({ ...u, ...(bold ? { bold } : {}), ...(u.c === '\n' ? { look: structuredClone(look) } : {}) })));
      return {};
    }
    const { startIndex, endIndex } = r.range as Range, from = startIndex - 1, to = endIndex - 1;
    if (!(from >= 0 && to > from && to <= last)) throw new Refused(`${name}: bad range ${startIndex} to ${endIndex}`);
    if (name === 'deleteContentRange') {
      if (to === last) throw new Refused('deleteContentRange: cannot include the newline at the end of the segment');
      if (half(units, from) || half(units, to)) throw new Refused('deleteContentRange: inside a surrogate pair');
      units.splice(from, to - from);
      return {};
    }
    if (name === 'createNamedRange') { const mark = { name: r.name, id: `range-${++this.#n}` }; for (const u of units.slice(from, to)) (u.marks ??= []).push(mark); return { createNamedRange: { namedRangeId: mark.id } }; }
    // The paragraphs the range touches.
    const hit = paragraphs(tab).filter((p) => p.from < to && p.to > from);
    if (name === 'updateParagraphStyle') for (const p of hit) p.look.style = r.paragraphStyle.namedStyleType;
    else if (name === 'deleteParagraphBullets') for (const p of hit) p.look.list = null;
    else if (name === 'updateTextStyle') for (const u of units.slice(from, to)) delete u.bold;
    else if (name === 'createParagraphBullets') {
      const above = paragraphs(tab).filter((p) => p.to <= hit[0]!.from).at(-1)?.look.list;
      const id = above?.preset === r.bulletPreset ? above!.id : `list-${++this.#n}`;
      for (const p of hit.reverse()) {
        const level = /^\t*/.exec(p.text)![0].length;
        p.look.list = { preset: r.bulletPreset, level, id };
        units.splice(p.from, level);
      }
    } else throw new Refused(`Unknown name "${name}"`);
    return {};
  }
}

const split = (text: string): Unit[] => text.split('').map((c) => ({ c }));
const half = (units: Unit[], at: number) => /[\ud800-\udbff]/.test(units[at - 1]?.c ?? '') && /[\udc00-\udfff]/.test(units[at]?.c ?? '');

export function paragraphs(tab: FakeTab): { from: number; to: number; text: string; look: Look }[] {
  const out: { from: number; to: number; text: string; look: Look }[] = [];
  let from = 0;
  tab.units.forEach((u, i) => {
    if (!u.look) return;
    out.push({ from, to: i + 1, text: tab.units.slice(from, i).filter((x) => !x.other).map((x) => x.c).join(''), look: u.look });
    from = i + 1;
  });
  return out;
}

function shown(tab: FakeTab) {
  const lists: Record<string, unknown> = {};
  const content = paragraphs(tab).map(({ from, to, look }) => {
    if (look.list) {
      const { preset, id } = look.list;
      lists[id] = { listProperties: { nestingLevels: Array.from({ length: 9 }, () => (preset.startsWith('N') ? { glyphType: 'DECIMAL' } : /CHECKBOX/.test(preset) ? { glyphType: 'GLYPH_TYPE_UNSPECIFIED' } : { glyphSymbol: '●', glyphType: 'GLYPH_TYPE_UNSPECIFIED' })) } };
    }
    // Runs of letters of one look, with anything else as a piece of its own.
    const elements: Record<string, unknown>[] = [];
    for (let i = from; i < to;) {
      let e = i + 1;
      if (!tab.units[i]!.other) while (e < to && !tab.units[e]!.other && tab.units[e]!.bold === tab.units[i]!.bold) e++;
      elements.push({ startIndex: i + 1, endIndex: e + 1, ...(tab.units[i]!.other ? { inlineObjectElement: { inlineObjectId: 'kix.1' } }
        : { textRun: { content: tab.units.slice(i, e).map((u) => u.c).join(''), ...(tab.suggested ? { suggestedInsertionIds: ['s'] } : {}) } }) });
      i = e;
    }
    return { startIndex: from + 1, endIndex: to + 1, paragraph: { elements, paragraphStyle: { namedStyleType: look.style }, ...(look.list ? { bullet: { listId: look.list.id, ...(look.list.level ? { nestingLevel: look.list.level } : {}) } } : {}) } };
  });
  return { tabProperties: { tabId: tab.id, title: tab.title }, documentTab: { body: { content: [{ endIndex: 1, sectionBreak: {} }, ...content] }, lists, namedRanges: Object.fromEntries(tab.units.flatMap((u) => u.marks ?? []).map(({ name, id }) => [name, { name, namedRanges: [{ namedRangeId: id, name }] }])) } };
}
