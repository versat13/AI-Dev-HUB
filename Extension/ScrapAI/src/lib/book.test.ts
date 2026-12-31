import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { db, deleteScraps } from './db';
import { addAiAnswer } from './ai-db';
import { auditCitations, addRefs, bookPrompt, newPage, savePage, withinPeriod } from './book';
import { createNote } from './notes';
import { loadMdItems, scrapMarkdown } from './markdown';
import { DEFAULT_SETTINGS } from './types';

beforeEach(async()=>{for(const table of db.tables) await table.clear();});
async function source(name:string) {
  const {id}=await createNote({title:name,sourceIds:[]});
  await db.scraps.update(id,{kind:undefined,excerpt:name+'の本文',memo:'非公開メモ',url:'https://example.org/'+name});
  return id;
}
it('元資料の削除後も引用・出典・本文は残り、未採用案は書き出さない',async()=>{
  const id=await source('実験');
  const page=await newPage('観察',[id,id],'自分の考察 [1]');
  await deleteScraps([id]);
  await addAiAnswer({scrapId:page,raw:'## 見出し\n仮題\n## 出力\n未採用',expected:['headline','output'],applyToScrap:true});
  const [item]=await loadMdItems([page]);
  expect(item!.scrap.title).toBe('観察');
  expect(item!.scrap.book?.refs.map(r=>r.text)).toEqual(['実験の本文']);
  const md=scrapMarkdown(item!,DEFAULT_SETTINGS.mdExport,'ja');
  expect(md).toContain('自分の考察 [1]');
  expect(md).toContain('https://example.org/実験');
  expect(md).not.toContain('未採用');
});
it('番号を再利用せず、古い版からの保存を拒否する',async()=>{
  const id=await newPage('版',[await source('A')]);
  const original=(await db.scraps.get(id))!.book!;
  const next=await addRefs({...original,refs:[]},[await source('B')]);
  expect(next.refs[0]?.num).toBe(2);
  await savePage(id,'新版',next);
  await expect(savePage(id,'旧版',original)).rejects.toThrow('conflict');
  expect((await db.scraps.get(id))?.title).toBe('新版');
});
it('長文の末尾を知らせ、選択済み資料だけを送る',async()=>{
  const id=await newPage('自分のタイトル',[await source('A'),await source('B')],'秘密');
  const book=(await db.scraps.get(id))!.book!;
  const {prompt,partial}=bookPrompt([{...book.refs[1]!,text:'長'.repeat(18000)+'末尾'}],'要約',true);
  expect(partial).toBe(1);
  expect(prompt).toContain('"source": "[2]"');
  expect(prompt).not.toMatch(/非公開|自分のタイトル|秘密|末尾|Aの本文/);
});
it('週は月曜始まり、指定期間は最終日を含む',async()=>{
  const s=await createNote({sourceIds:[],title:'日曜',now:+new Date(2026,11,27,23,59,59,999)});
  const now=new Date(2026,11,28);
  expect(withinPeriod(s,'previous','','',0,now)).toBe(true);
  expect(withinPeriod(s,'week','','',0,now)).toBe(false);
  expect(withinPeriod(s,'custom','2026-12-26','2026-12-27',0,now)).toBe(true);
});

it('送っていない資料、消えた出典、出典のない行を区別する',()=>{
  expect(auditCitations('訂正 [4][7]。\n調査 [9]。\n未確認\n別資料 [8]。',[4,7,9],[4,7,8]))
    .toEqual({cited:[4,7,9,8],unsupported:[9,8],uncited:1});
});

it('節約時に各出典を均等に制限し、送信範囲と引用番号を維持する',()=>{
  const refs=[2,7,11].map(num=>({id:String(num),num,title:'資料',url:'private',text:'あ'.repeat(2000)+'末尾',clipped:false}));
  const short=bookPrompt(refs,'要約',true,true);
  expect(short.limit).toBe(2000);
  expect(short.partial).toBe(3);
  expect(short.prompt).not.toMatch(/末尾|private/);
  expect(short.prompt).toContain('"source": "[11]"');
  expect(bookPrompt(refs,'要約',true).prompt).toContain('末尾');
});

it('小見出しだけを未引用判定から外す',()=>{
  expect(auditCitations('### 題材\n根拠[2]\n#推測',[2],[2]).uncited).toBe(1);
});
