// npm run build 後に node e2e/chrome.mjs。ローカルの模擬AIだけを使う。
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const root = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(root, '.out');
fs.mkdirSync(out, {recursive:true});
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scrapai-check-'));
const ext = path.join(tmp, 'build');
fs.cpSync(path.join(root, '../dist/chrome-mv3'), ext, { recursive: true });
const file = path.join(ext, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(file));
assert(!manifest.host_permissions);
// openPopup はツールバーを押した時の activeTab を付与しないため、テスト用コピーで localhost に限定して許可。
manifest.host_permissions = ['http://127.0.0.1/*'];
fs.writeFileSync(file, JSON.stringify(manifest));
const sends = [];
const article = '<title>街路樹の調査報告</title><article><h1>街路樹の調査報告</h1><p>' +
  '公園の樹冠と路面温度を毎日観察し、緑陰の違いを記録した。'.repeat(30) + '</p></article>';
const mock = `<title>Local fixture</title><div id="messages"></div>
  <div contenteditable="true" id="editor" style="width:500px;min-height:90px;white-space:pre-wrap"></div>
  <button aria-label="Send" onclick="submitText()">Send</button>
  <script>function submitText(){
    const text=editor.innerText; editor.innerText='';
    fetch('/sent',{method:'POST',body:text});
    setTimeout(()=>{
      const answer=document.createElement('pre');
      answer.innerText=['## Headline','緑陰の観測結果','## Key points','- 緑地の温度差を比較','## Usefulness','報告用','## Source URLs',location.origin,'## Classification','Type: Explainer','Topics: 暑熱対策'].join('\\n');
      messages.appendChild(answer);
    },400)
  }</script>`;
const server = createServer((req, res) => {
  if (req.url === '/sent') {
    let text = '';
    req.setEncoding('utf8').on('data', c => text += c).on('end', () => { sends.push(text); res.end(); });
    return;
  }
  res.setHeader('Content-Type', 'text/html;charset=utf-8');
  res.end(req.url === '/page' ? article : req.url === '/ai' ? mock : '');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = 'http://127.0.0.1:' + server.address().port;
let ctx;
try {
  ctx = await chromium.launchPersistentContext('', {
    channel: 'chrome', headless: true, locale: 'ja-JP', ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', '--lang=ja'],
  });
  const cdp = await ctx.browser().newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: ext });
  console.log('Chrome', ctx.browser().version(), 'ScrapAI', manifest.version);
  const manager = await ctx.newPage();
  const page = ctx.pages()[0];
  await manager.goto('chrome-extension://' + id + '/manager.html');
  await manager.locator('.row-main').nth(2).waitFor();
  await manager.evaluate(url => chrome.storage.local.set({ settings: {
    locale: 'ja', aiButtonService: 'mock', aiTemporaryChat: false,
    aiServices: [{ id:'mock', name:'Local AI', url, builtIn:false, closeOnDone:true, composerSel:'#editor', sendSel:'button', answerSel:'#messages pre' }]
  } }), base + '/ai');
  await manager.reload();
  await page.goto(base + '/page');
  await page.bringToFront();
  const popup = async (sel, mode='text', value) => manager.evaluate(([sel,mode,value]) => {
    const w = chrome.extension.getViews({type:'popup'})[0];
    const el = w?.document.querySelector(sel);
    if (!el) return null;
    if (mode === 'click') el.click();
    if (mode === 'fill') {
      el.value = value;
      el.dispatchEvent(new w.Event('input',{bubbles:true}));
      el.dispatchEvent(new w.Event('change',{bubbles:true}));
    }
    return el.innerText ?? el.value;
  }, [sel,mode,value]);
  const wait = async (sel, text='', timeout=8000) => {
    const end=Date.now()+timeout;
    while(Date.now()<end) {
      const r=await popup(sel);
      if(r!==null && r.includes(text)) return r;
      await manager.waitForTimeout(100);
    }
    throw new Error(sel + ' / ' + text + ': ' + (await popup('body'))?.slice(0,550));
  };
  const open = async () => { await manager.evaluate(()=>chrome.action.openPopup()); await wait('.capture-title','街路樹'); };
  const click = async sel => { await wait(sel); await popup(sel,'click'); };
  await open();
  assert(!(await popup('body')).includes('保存しました'));
  await click('.save-btn');
  await wait('.saved','保存しました');
  console.log('PASS 保存');
  await click('.organize-saved');
  await wait('.topic-search input');
  await popup('.genre-select','fill','research');
  await popup('.topic-search input','fill','緑化RAG');
  await click('.topic-search button');
  await wait('.topic-options','✓ 緑化RAG');
  await popup('.memo','fill','来週の分科会');
  await click('.back');
  await manager.evaluate(()=>chrome.extension.getViews({type:'popup'})[0].close());
  await manager.bringToFront();
  await manager.reload();
  await manager.locator('.row-main').filter({hasText:'街路樹'}).click();
  await manager.locator('.m-detail [role=tab]').last().click();
  const panel = manager.locator('.ai-ask');
  await panel.locator('.ai-preview summary').click();
  await panel.locator('.ai-preview pre').waitFor();
  const optIn = panel.getByRole('checkbox', { name:'自分のメモを含める' });
  assert.equal(await optIn.isChecked(),false);
  assert(!(await panel.locator('pre').textContent()).includes('分科会'));
  await optIn.check();
  assert((await panel.locator('pre').textContent()).includes('分科会'));
  await manager.locator('.m-detail').screenshot({path:path.join(out,'chrome16-memo.png')});
  await manager.locator('.m-detail .back').click();
  console.log('PASS 詳細でメモを選択');
  const search = manager.locator('.m-toolbar .search');
  await search.fill('分科会 樹冠');
  await manager.locator('.row-main').filter({hasText:'街路樹'}).waitFor();
  assert.equal(await manager.locator('.search-hit mark').first().innerText(), '分科会');
  await search.fill('路面温度');
  await manager.getByText('路面温度', {exact:true}).first().waitFor();
  console.log('PASS 分類・メモ・本文・一致箇所の強調');
  const failed=[];
  for(const q of ['緑化RAG','研究・データ','緑化ｒａｇ 分科会 樹冠']){
    await search.fill('存在しない語7002');
    await manager.locator('.m-main .empty').waitFor();
    await search.fill(q);
    await manager.locator('.m-main .row-main').filter({hasText:'街路樹'}).waitFor({timeout:5000}).catch(()=>{});
    const ok=await manager.locator('.row-main').count()===1 && (await manager.locator('.row-main').first().innerText()).includes('街路樹');
    if(!ok) failed.push(q);
    console.log(ok?'PASS':'FAIL',q);
  }
  assert.equal(sends.length,0);
  await page.bringToFront();
  await open();
  await popup('.search','fill','分科会');
  await wait('.browser-list','街路樹');
  await click('.browser-list .ai-run');
  const preview = await wait('.send-review pre','樹冠');
  assert.equal(sends.length,0);
  assert(!preview.includes('分科会'));
  await click('.send-review input');
  await wait('.send-review pre','分科会');
  await click('.send-review input');
  await click('.send-review .primary');
  await wait('.ai-run.done','',30000);
  assert.equal(sends.length,1);
  // Chrome の contenteditable は空行を増やすので、連続する改行だけを正規化する。
  const canonical = text => text.trim().replace(/\n{2,}/g,'\n\n');
  assert.equal(canonical(sends[0]),canonical(preview));
  console.log('PASS 送信前の文面と実際の送信内容が一致');
  await click('.ai-run.done');
  await wait('.answer','緑地の温度差');
  assert.equal(await popup('.send-review'),null);
  console.log('PASS 完了から回答を開く');
  await click('.tabs button:nth-child(2)');
  await click('.topic-proposals .suggest-chip');
  await wait('.topic-options','✓ 暑熱対策');
  await manager.bringToFront();
  await manager.reload();
  await search.fill('暑熱対策 緑化ＲＡＧ 温度差');
  await manager.locator('.row-main').filter({hasText:'緑陰の観測結果'}).waitFor({timeout:5000});
  await search.fill('緑地の温度差');
  await manager.locator('.search-hit mark').filter({hasText:'緑地の温度差'}).first().waitFor();
  assert((await manager.locator('.search-hit').first().innerText()).includes('AIの回答'));
  await manager.locator('.m-main').screenshot({path:path.join(out,'chrome16-search.png')});
  console.log('PASS AI提案の採用・手動分類の保持・回答本文の複合検索');
  assert.deepEqual(failed,[]);
  assert.equal(sends.length,1);
} finally {
  await ctx?.close();
  server.close();
  if (path.dirname(tmp) === os.tmpdir() && path.basename(tmp).startsWith('scrapai-check-')) fs.rmSync(tmp,{recursive:true,force:true});
}
