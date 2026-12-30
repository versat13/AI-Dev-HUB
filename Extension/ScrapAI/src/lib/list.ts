import { db } from './db';
import { domainCounts, filterScraps, normalizeSearch, searchHit, searchTerms, type SearchHit, type ListParams } from './query';
import type { Scrap } from './types';

export interface ListData {
  items: Scrap[];
  hits?: Map<string, SearchHit>;
  domains: { domain: string; count: number }[];
  total: number; // 全件数（アーカイブ含む）
}

/** liveQuery の中で呼ぶ。検索語があるときだけ断片とAI回答のテキストも読み込む */
export async function loadList(p: ListParams): Promise<ListData> {
  const all = await db.scraps.toArray();
  const hits = new Map<string, SearchHit>();
  const terms = searchTerms(p.q);
  if (terms.length) {
    const topics = new Map((await db.categories.toArray()).map(c => [c.id, c.name]));
    const fragText = new Map<string, string>();
    const add = (id: string, text: string) => fragText.set(id, (fragText.get(id) ?? '') + '\n' + text);
    const answers = new Map<string, string>();
    await db.fragments.each((f) => add(f.scrapId, f.text));
    await db.aiAnswers.each((a) => answers.set(a.scrapId, (answers.get(a.scrapId) ?? '') + '\n' + a.raw));
    for (const s of all) if (s.book) add(s.id, [s.book.body, ...s.book.refs.map(r => r.title)].join("\n"));
    const bodies = new Map(fragText);
    answers.forEach((text, id) => add(id, text));
    const items = filterScraps(all, p, fragText, topics);
    for (const s of items) {
      const title = normalizeSearch(s.title);
      const hidden = terms.filter(term => !title.includes(term));
      if (!hidden.length) continue;
      const hit = searchHit('memo', s.memo, hidden)
        ?? searchHit('titleLabel', s.originalTitle ?? '', hidden)
        ?? searchHit('tabBody', bodies.get(s.id) ?? '', hidden)
        ?? searchHit('aiPasteLabel', answers.get(s.id) ?? '', hidden);
      if (hit) hits.set(s.id, hit);
    }
    return { items, hits, domains: domainCounts(all, p.view), total: all.length };
  }
  return {
    items: filterScraps(all, p),
    domains: domainCounts(all, p.view),
    total: all.length,
  };
}
