// npm run build 後に node e2e/chrome.mjs。ローカルの模擬AIだけを使う。
import { replayBook } from './replay-book.mjs';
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
manifest.host_permissions = ['http://127.0.0.1/*', 'https://generativelanguage.googleapis.com/*'];
fs.writeFileSync(file, JSON.stringify(manifest));
const sends = [];
let stall = false;
const article = '<title>街路樹の調査報告</title><article><h1>街路樹の調査報告</h1><p>' +
  '公園の樹冠と路面温度を毎日観察し、緑陰の違いを記録した。'.repeat(30) + '</p></article>';
const mock = `<title>Local fixture</title><div id="messages"><pre>## Headline\nPrevious reply\n## Output\nMust not be imported</pre></div>
  <div contenteditable="true" id="editor" style="width:500px;min-height:90px;white-space:pre-wrap"></div>
  <button aria-label="Send" onclick="submitText()">Send</button>
  <script>function submitText(){
    const text=editor.innerText; editor.innerText='';
    fetch('/sent',{method:'POST',body:text});
    setTimeout(()=>{
      const answer=document.createElement('pre');
      answer.innerText=['## Headline','緑陰の観測結果','## Key points','- 緑地の温度差を比較','## Usefulness','報告用','## Source URLs',location.origin,'## Classification','Type: Explainer','Topics: 暑熱対策'].join('\\n');
      if (text.includes('partial')) answer.innerText='## 見出し\\nAIの仮題\\n## 出力\\n樹冠による温度差を記録した [1]。\\nこの段落は採用しない。';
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
  res.end(req.url === '/page' ? article : req.url === '/ai' ? (stall ? mock.replace("editor.innerText='';","setTimeout(()=>editor.innerText='',4000);").replace('setTimeout(()=>{','return;setTimeout(()=>{') : mock) : '');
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
  manager.setDefaultTimeout(12000);
  manager.on('pageerror',e=>console.error('pageerror',e.message));
  const find = name=>manager.getByRole('button',{name,exact:true});
  const shot = name=>manager.screenshot({path:path.join(out,'book-'+name+'.png')});
  await find('ホーム').click();
  await find('振り返り →').click();
  await shot('review');
  await manager.locator('.desk-row').filter({hasText:'街路樹'}).click();
  await find('ページにまとめる (1)').click();
  await manager.locator('.new-page').click();
  const title=manager.locator('.page-title'), body=manager.locator('.page-body');
  await title.fill('街路樹と日陰の観察');
  await body.fill('## 来月の観察計画\n\n手書きの結論を残す');
  await manager.locator('.ref summary').first().click();
  await manager.locator('.ref pre').first().evaluate(el=>{
    const range = document.createRange();
    const start=el.textContent.indexOf('公園');
    range.setStart(el.firstChild,start);
    range.setEnd(el.firstChild,el.textContent.indexOf('。',start)+1);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await manager.locator('.ref details button').first().click();
  assert((await body.inputValue()).length<140);
  assert((await body.inputValue()).includes('樹冠'));
  await manager.locator('.picker summary').click();
  await manager.locator('.picker button').first().click();
  await manager.locator('.ref').nth(1).waitFor();
  await manager.locator('.ref').first().getByLabel('下へ').click();
  await manager.locator('.ref').nth(1).filter({hasText:'街路樹'}).waitFor();
  await manager.locator('.picker summary').click();
  await shot('edit');
  console.log('PASS 振り返り・新規作成・引用・資料追加・並べ替え');
  await find('✦ AIでまとめる').click();
  await manager.locator('.book-ai input').first().uncheck();
  await find('送信内容を確認（1件）').click();
  const reviewed=await manager.locator('.book-review pre').innerText();
  assert(reviewed.includes('[1]') && reviewed.includes('樹冠') && !reviewed.includes('分科会') && !reviewed.includes('手書き') && !reviewed.includes('"source": "[2]"'));
  assert.equal(sends.length,1);
  stall=true;
  const send=manager.locator('.send-book');
  await send.click();
  await manager.getByText(/回答待ちです/).waitFor();
  for(let i=0;i<80 && !ctx.pages().some(p=>p.url()===base+'/ai');i++) await manager.waitForTimeout(150);
  const mockTab=ctx.pages().find(p=>p.url()===base+'/ai');
  assert(mockTab);
  await mockTab.waitForFunction(()=>document.querySelector('#editor')?.innerText.includes('partial'));
  for(let i=0;i<60 && sends.length<2;i++) await manager.waitForTimeout(150);
  assert.equal(sends.length,2);
  await mockTab.waitForFunction(()=>document.querySelector('#editor')?.innerText==='');
  await manager.waitForTimeout(8300);
  assert.equal(sends.length,2);
  assert.equal(await manager.locator('.proposal').count(),0);
  console.log('PASS 既存の回答を誤って取り込まない');
  await mockTab.close();
  await manager.getByText(/送信済みの場合/).waitFor();
  console.log('PASS 応答停止・タブを閉じたときの復帰');
  stall=false;
  await find('送信内容を確認（1件）').click();
  await send.click();
  const proposal=manager.locator('.proposal textarea');
  await proposal.waitFor({timeout:30000});
  assert.equal(sends.length,3);
  assert.equal(canonical(sends[2]),canonical(reviewed));
  assert.equal(await title.inputValue(),'街路樹と日陰の観察');
  assert(!(await body.inputValue()).includes('温度差を記録した'));
  await manager.locator('.proposal button').scrollIntoViewIfNeeded();
  await shot('suggestion');
  await proposal.evaluate(el=>{el.focus();el.setSelectionRange(0,el.value.indexOf('。')+1)});
  await manager.locator('.proposal button').click();
  assert((await body.inputValue()).includes('温度差を記録した'));
  assert(!(await body.inputValue()).includes('採用しない'));
  await manager.locator('.manual summary').click();
  await manager.locator('.manual textarea').fill('次回は日陰の面積も調べる。');
  await manager.locator('.manual button').click();
  assert((await body.inputValue()).includes('日陰の面積'));
  assert.equal(sends.length,3);
  await manager.locator('.finish').click();
  await manager.locator('.reading').waitFor();
  await manager.getByText('端末に保存済み').waitFor();
  await manager.reload();
  await manager.locator('.reading').filter({hasText:'手書きの結論'}).waitFor();
  await shot('read');
  await manager.locator('.citation').last().click();
  await manager.locator('#source-1[open]').waitFor();
  const download=manager.waitForEvent('download');
  await find('HTMLで保存').click();
  const html=fs.readFileSync(await (await download).path(),'utf8');
  assert(html.includes('手書きの結論') && html.includes('source-1') && !html.includes('採用しない') && !html.includes('<pre') && !html.includes('<script'));
  console.log('PASS 出典ジャンプ・HTML書き出し');
  await manager.setViewportSize({width:810,height:720});
  await find('編集').click();
  assert(await manager.evaluate(()=>document.querySelector('.m-main').scrollWidth<=document.querySelector('.m-main').clientWidth+1));
  await manager.setViewportSize({width:1280,height:720});
  console.log('PASS 送信範囲・再試行・部分採用・編集保護・再読込');
  await find('← スクラップブック').click();
  await shot('shelf');
  await manager.locator('.desk input[type=search]').fill('手書き');
  await manager.locator('.folio').filter({hasText:'街路樹と日陰'}).waitFor();
  await manager.locator('.m-nav').getByRole('button',{name:/一覧/}).click();
  await search.fill('手書き');
  await manager.locator('.row-main').filter({hasText:'街路樹と日陰'}).waitFor();
  await search.fill('分科会');
  await manager.locator('.row-check').first().check();
  await manager.locator('.to-book').click();
  await manager.locator('.folio').first().click();
  await manager.getByText(/資料を 0 件追加/).waitFor();
  assert.equal(await manager.locator('.workbench > div:not([hidden]) > section.ref').count(),2);
  console.log('PASS 全文検索・既存ページへの追加・重複防止');
  await find('← スクラップブック').click();
  await manager.locator('.new-page').click();
  await title.fill('AIなしでまとめた日誌');
  await body.fill('HTMLに書き出す文字 <script>example</script>');
  await manager.locator('.finish').click();
  await manager.locator('.reading').waitFor();
  assert.equal(await manager.locator('.reading script').count(),0);
  assert.equal(sends.length,3);
  console.log('PASS 手動貼り付け・AIなしでの作成・文字列表示');
  await manager.locator('.m-nav').getByRole('button',{name:'AI連携',exact:true}).click();
  let probes=0;
  await ctx.route('https://generativelanguage.googleapis.com/**',async route=>{
    const request=route.request();
    if(request.method()==='GET') return route.fulfill({json:{models:[{name:'models/gemini-2.5-flash',supportedGenerationMethods:['generateContent']}]}});
    probes++;
    assert(!request.url().includes('key='));
    assert(request.url().endsWith(probes===3?'/models/gemini-2.5-flash:generateContent':'/models/gemini-3.8-flash:generateContent'));
    assert.equal(request.postDataJSON().contents[0].parts[0].text,'Reply with only the word OK.');
    if (probes===2) return route.fulfill({status:503,headers:{'Retry-After':'1'},json:{error:{message:'busy'}}});
    await route.fulfill(probes===1?{status:429,json:{error:{message:'private error'}}}:{json:{candidates:[{finishReason:'STOP',content:{parts:[{text:'OK'}]}}]}});
  });
  await manager.locator('input[type=password]').first().fill('fixture-not-a-real-key-12345');
  await find('生成テスト').click();
  await manager.getByText(/HTTP 429.*利用枠/).waitFor();
  assert.equal(probes,1);
  await find('生成テスト').click();
  await manager.getByText(/生成成功.*gemini-2.5-flash/).waitFor();
  assert.equal(probes,3);
  console.log('PASS 生成診断 (模擬 HTTP 429 → 手動再試行 → 503 → 自動復帰 → OK)');
  await replayBook(manager,out);

} finally {
  await ctx?.close();
  server.close();
  if (path.dirname(tmp) === os.tmpdir() && path.basename(tmp).startsWith('scrapai-check-')) fs.rmSync(tmp,{recursive:true,force:true});
}
