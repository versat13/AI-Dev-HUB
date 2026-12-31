// 実サービスで取得した回答の再生。モデルやキーへのアクセスは行わない。
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';

const sources=[
  [4,'街路樹観測・速報','架空の青葉通り。8月5日正午、日なたの路面温度は46°C、木陰は32°C。速報の観測地点数は12。'],
  [7,'8月8日訂正','8月5日の観測地点は重複2地点を除き10地点。温度の訂正はない。気温は測っていない。'],
  [9,'意識調査','別日の利用者アンケートで20人中15人が木陰を選んだ。理由は質問していない。']
];
const replies=[
  ['ChatGPT','架空の青葉通りで8月5日正午に行われた観測では、日なたの路面温度が46°Cだったのに対し、木陰では32°Cと、14°Cの差が確認された。[4]\n\n観測地点数は当初12地点と報告されたが、8月8日の訂正で重複する2地点が除外され、10地点となった。[4][7]\n路面温度の観測結果に訂正はなかった。[7]\n\nまた、別の日に実施された利用者アンケートでは、20人中15人（75%）が木陰を選んだ。[9]\n\nただし、気温は測定されていないため、木陰による気温の低下幅は不明である。[7]\nアンケートでは選択理由を尋ねていないため、路面温度の低さと木陰を選んだ理由との関連も不明である。[4][7][9]'],
  ['Gemini','8月5日正午の架空の青葉通りでは、日なたと木陰で路面温度に14°Cの差があった [4]。\n日なたの路面温度は46°C、木陰は32°Cであった [4]。\n温度の数値に関する訂正はない [7]。\n速報時の観測地点数は12とされていた [4]。\nしかし8月8日の訂正により、重複2地点を除いた実際の観測地点数は10地点とされた [7]。\nなお、気温は計測されていない [7]。\n別日に実施された利用者アンケートでは、20人中15人が木陰を選んだ [9]。\nただし、木陰を選んだ理由は質問されておらず、不明である [9]。']
];

export async function replayBook(page,out){
  // 専用プロファイルに架空の資料を用意。番号が飛んだ編集途中のページを再現する。
  await page.evaluate(async sources=>{
    const db=await new Promise(resolve=>{const r=indexedDB.open('scrapai');r.onsuccess=()=>resolve(r.result);});
    const tx=db.transaction('scraps','readwrite');
    const refs=sources.map(([num,title,text])=>({num,title,text,id:'test-'+num,url:'',clipped:false}));
    tx.objectStore('scraps').put({id:'audit',kind:'note',sourceIds:refs.map(r=>r.id),normalizedUrl:'note:audit',url:'',title:'青葉通りの木陰で何が変わったか',domain:'',siteName:'',categoryIds:[],archivedAt:null,stars:null,pinned:false,excerpt:'',memo:'',extractStatus:'ok',aiAnswerCount:0,createdAt:Date.now(),updatedAt:Date.now(),book:{refs,next:10,revision:'test',body:''}});
    await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=reject;});
    db.close();
  },sources);
  await page.goto(page.url().split('#')[0]+'#section=books&scrap=audit');
  await page.reload();
  await page.getByRole('button',{name:/AIでまとめる/}).click();
  await page.locator('.manual summary').click();
  for(const [name,reply] of replies){
    await page.locator('.manual textarea').fill('## '+name+'\n'+reply);
    await page.locator('.manual button').click();
  }
  const body=page.locator('.page-body');
  const draft=await body.inputValue();
  assert(draft.includes('ChatGPT') && draft.includes('Gemini'));
  const gpt=replies[0][1].split('\n\n');
  const gem=replies[1][1].split('\n');
  await body.fill(['架空の観測記録と意識調査を使った検証記事。ChatGPTとGeminiの要約を原文と照合して編集。','## 木陰と日なたの路面温度',gpt[0],gpt[1],gem[5],'## 別日に行った利用者調査',gpt[2],gem[7],'## 検証に使った原文',...sources.map(([num,title,text])=>'> '+title+' ['+num+']　'+text)].join('\n\n'));
  await page.locator('.finish').click();
  await page.getByText('端末に保存済み').waitFor();
  await page.reload();
  await page.locator('.reading').waitFor();
  for (const [num,,text] of sources){
    await page.locator('.citation').filter({hasText:'['+num+']'}).first().click();
    assert.equal(await page.locator('#source-'+num+'[open] pre').innerText(),text);
  }
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'HTMLで保存'}).click();
  const file=path.join(out,'ScrapAI-Aoba.html');
  await (await download).saveAs(file);
  const html=fs.readFileSync(file,'utf8');
  assert(html.includes('14°C') && html.includes('10地点') && html.includes('75%'));
  console.log('PASS 実回答再生 → 編集 → 完成 → 再読込 → 3出典照合 → HTML保存');
}
