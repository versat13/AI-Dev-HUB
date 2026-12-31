import { describe, expect, it } from 'vitest';
import { AI_SERVICES, getServices } from './ai';
import { fallbackModel, generateGemini, otherModels, callGemini, geminiKeyLooksWrong, listGeminiModels } from './ai-run';

const reply = (body: unknown, ok = true, status = 200) => (async () => ({ ok, status, json: async () => body }) as Response) as unknown as typeof fetch;

describe('Gemini API', () => {
  it('回答の文章を取り出す。キーはヘッダーで送り、URLには入れない', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const f = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '## Headline\n' }, { text: 'こんにちは' }] } }] }) } as Response;
    }) as unknown as typeof fetch;
    expect(await callGemini('p', 'gemini-2.5-flash', 'KEY123', f)).toBe('## Headline\nこんにちは');
    expect(seen!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
    expect(seen!.url).not.toContain('KEY123');
    expect((seen!.init.headers as Record<string, string>)['x-goog-api-key']).toBe('KEY123');
    expect(JSON.parse(seen!.init.body as string).contents[0].parts[0].text).toBe('p');
  });

  it('失敗はステータスだけを伝え、キーは含めない。空の回答も失敗', async () => {
    await expect(callGemini('p', 'm', 'SECRET', reply({}, false, 429))).rejects.toThrow('HTTP 429');
    await expect(callGemini('p', 'm', 'SECRET', reply({ candidates: [] }))).rejects.toThrow('empty');
    await expect(callGemini('p', 'm', 'SECRET', reply({ error: { message: 'API key not valid' } }, false, 400))).rejects.toThrow('HTTP 400');
    await callGemini('p', 'm', 'SECRET', reply({}, false, 400)).catch((e: Error) => expect(e.message).not.toContain('SECRET'));
  });
});

describe('Gemini モデル一覧', () => {
  it('generateContent に対応したものだけ、models/ を除いて返す', async () => {
    const body = { models: [{ name: 'models/gemini-3.8', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed-1', supportedGenerationMethods: ['embedContent'] }] };
    expect(await listGeminiModels(' K ', reply(body))).toEqual(['gemini-3.8']);
    await expect(listGeminiModels('K', reply({}, false, 403))).rejects.toThrow('HTTP 403');
  });
});

describe('Gemini APIキーの形', () => {
  it('空白・改行を含む、または極端に短いものだけ疑う', () => {
    expect(geminiKeyLooksWrong('')).toBe(false);
    expect(geminiKeyLooksWrong('AIzaSyA_abcdefghijklmnopqrstuvwxyz0123')).toBe(false);
    expect(geminiKeyLooksWrong('AQ.Ab8RN6JbtpVGyspKjwTRDxC4m_7teLvUZ')).toBe(false);
    expect(geminiKeyLooksWrong('AIza abc def ghijklmnopqrstuvwxyz')).toBe(true);
    expect(geminiKeyLooksWrong('abc')).toBe(true);
  });
  it('認証拒否時もキーをURLに移さず、再送もエラー本文の転記もしない', async () => {
    const urls:string[]=[];
    const f:typeof fetch=async url=>{
      urls.push(String(url));
      return Response.json({error:{message:'SECRET',details:[{reason:'API_KEY_INVALID'}]}},{status:401});
    };
    await expect(callGemini('p','models/test','SECRET',f)).rejects.toThrow(/^HTTP 401 API_KEY_INVALID$/);
    await expect(listGeminiModels('SECRET',f)).rejects.toThrow(/^HTTP 401 API_KEY_INVALID$/);
    expect(urls).toHaveLength(2);
    expect(urls.join()).not.toContain('SECRET');
    expect(urls[0]).toContain('/models/test:generateContent');
  });
  it('503なら一度だけ同じ内容で再試行し、長いRetry-Afterは尊重する',async()=>{
    const calls:string[]=[];
    const f:typeof fetch=async (_,init)=>{
      if(init?.method==='GET') return Response.json({models:[]});
      calls.push(String(init?.body));
      if(calls.length===1) return new Response(null,{status:503,headers:{'Retry-After':'1'}});
      return Response.json({candidates:[{content:{parts:[{text:'OK'}]}}]});
    };
    expect(await callGemini('test','m','k',f)).toBe('OK');
    expect(calls).toEqual([calls[0],calls[0]]);
    let n=0;
    await expect(callGemini('test','m','k',async()=>{
      n++; return new Response(null,{status:503,headers:{'Retry-After':'60'}});
    })).rejects.toThrow('HTTP 503');
    expect(n).toBe(1);
  });
  it('未完了やブロックを成功扱いせず、本文だけ取り出す',async()=>{
    const content={parts:[{thought:true,text:'hidden'},{text:'ok'}]};
    await expect(callGemini('p','m','k',reply({candidates:[{content,finishReason:'MAX_TOKENS'}]}))).rejects.toThrow('api-partial');
    await expect(callGemini('p','m','k',reply({promptFeedback:{blockReason:'SAFETY'}}))).rejects.toThrow('api-blocked');
    expect(await callGemini('p','m','k',reply({candidates:[{content,finishReason:'STOP'}]}))).toBe('ok');
  });
});

describe('AIサービスの設定', () => {
  it('未設定なら標準のもの。標準が消えていれば補い、自作は標準の後ろに残す', () => {
    expect(getServices(null).map((s) => s.id)).toEqual(['chatgpt', 'claude', 'gemini', 'grok', 'perplexity']);
    const custom = { id: 'custom-1', name: 'X', url: 'https://x.example/', builtIn: false, autoSend: false, closeOnDone: true };
    const list = getServices([custom, { ...AI_SERVICES[0]!, name: 'GPT' }]);
    expect(list.map((s) => s.id)).toEqual(['chatgpt', 'claude', 'gemini', 'grok', 'perplexity', 'custom-1']);
    expect(list.find((s) => s.id === 'chatgpt')!.name).toBe('GPT');
  });
});

it('候補は現在のモデル、画像、音声、重複を除く',()=>{
  expect(otherModels(['gemini-a','gemini-b','gemini-b','gemini-b-tts','gemini-b-image','other'],'models/gemini-a')).toEqual(['gemini-b']);
});
it('壊れた応答は本文を露出せず再送しない',async()=>{
  let calls=0;
  await expect(callGemini('p','m','k',async()=>{calls++;return new Response('private');})).rejects.toThrow(/^api-network$/);
  expect(calls).toBe(1);
});

it('503で別のFlashに1回だけ切り替え、実際のモデル名を返す',async()=>{
  const urls:string[]=[];
  const result=await generateGemini('sample','gemini-3.8-flash','key',async(url,init)=>{
    urls.push(String(url));
    if(urls.length===1)return new Response(null,{status:503,headers:{'Retry-After':'1'}});
    if(init?.method==='GET'){
      expect(init.body).toBeUndefined();
      return Response.json({models:[{name:'models/gemini-2.5-flash',supportedGenerationMethods:['generateContent']}]});
    }
    return Response.json({candidates:[{content:{parts:[{text:'OK'}]}}]});
  });
  expect(urls).toHaveLength(3);
  expect(urls[2]).toContain('/gemini-2.5-flash:generateContent');
  expect(result).toEqual({text:'OK',model:'gemini-2.5-flash'});
});
it('FlashからPro、画像、プレビューには自動変更しない',()=>{
  expect(fallbackModel(['gemini-3-pro','gemini-3-flash-image','gemini-3-flash-preview'],'gemini-2.5-flash')).toBeUndefined();
});
