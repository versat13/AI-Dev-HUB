// AIサービスの画面から「入力欄」「送信ボタン」「回答」を探す。
// まず各サイトで分かっている場所を試し、見つからなければ画面の形から推定する（サイトの作りが変わっても動き続けるように）。
// DOM だけに依存する純粋な関数にして、テスト用の見本ページでも同じように動くようにする。

export const KNOWN = {
  composer: [
    '#prompt-textarea', // ChatGPT
    'div.ProseMirror[contenteditable="true"]', // Claude
    'rich-textarea .ql-editor', // Gemini
    'div[contenteditable="true"][role="textbox"]',
  ],
  send: [
    'button[data-testid="send-button"]', // ChatGPT
    'button[aria-label="Send message"]', // Claude
    'button[aria-label="プロンプトを送信"]',
    'button[aria-label="送信"]',
    'button[aria-label="Send prompt"]', // Gemini
    'button[data-testid="chat-submit"]', // Grok
    'button.send-button',
  ],
  assistant: [
    '[data-message-author-role="assistant"]', // ChatGPT（旧）
    '[data-code-block-source] code', // ChatGPT（コードブロックが pre ではなく div > code で出る）
    '.font-claude-response, [data-testid="assistant-message"]', // Claude
    'model-response, message-content', // Gemini
    '.streamdown-chat-md, .response-content-markdown', // Grok
  ],
};

function visible(el: Element): boolean {
  const r = el.getBoundingClientRect();
  const st = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
}

function editable(el: Element): boolean {
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  return (el as HTMLElement).isContentEditable;
}

/** 段落を横並びに描画するエディタでも、区切りを復元して全文を照合する。 */
export function matchesPrompt(el: HTMLElement, prompt: string): boolean {
  const normalize = (s: string) => s.replace(/\s+/g, ' ').trim();
  const expected = normalize(prompt);
  if (!expected) return false;
  if (el instanceof HTMLTextAreaElement) return normalize(el.value) === expected;
  if (normalize(el.innerText || el.textContent || '') === expected) return true;
  if (!el.matches('.ProseMirror, .ql-editor')) return false;
  const lines = Array.from(el.childNodes, n => n.textContent || '');
  return normalize(lines.join('\n')) === expected;
}

/** 入力欄: 分かっている場所 → なければ「画面の下のほうにある、いちばん大きな書き込める欄」 */
export function findComposer(doc: Document = document, extra?: string): HTMLElement | null {
  for (const sel of [...(extra?.trim() ? [extra.trim()] : []), ...KNOWN.composer]) {
    let el: Element | null = null;
    try {
      el = doc.querySelector(sel);
    } catch {
      continue; // セレクタの書き間違い
    }
    if (el && visible(el) && editable(el)) return el as HTMLElement;
  }
  const cands = [...doc.querySelectorAll('textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"]')].filter(
    (el) => visible(el) && editable(el),
  );
  const vh = doc.defaultView?.innerHeight || 800;
  let best: HTMLElement | null = null;
  let score = -1;
  for (const el of cands) {
    const r = el.getBoundingClientRect();
    const s = Math.min(r.width * Math.max(r.height, 24), 400_000) * (r.top > vh * 0.4 ? 2 : 1);
    if (s > score) [best, score] = [el as HTMLElement, s];
  }
  return best;
}

/** 入力欄に文字を入れる。テキスト欄は値を直接、編集可能な欄は「貼り付け」と同じ方法で入れる */
export function fillComposer(el: HTMLElement, text: string): boolean {
  el.focus();
  if (el instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value === text;
  }
  const doc = el.ownerDocument;
  const sel = doc.getSelection();
  sel?.selectAllChildren(el);
  // ProseMirror/Quill は段落の改行を変換する。入力後に別方式で追記しない。
  const normalized = (s:string) => s.replace(/\s+/g,' ').trim();
  const value = () => normalized(el.innerText || el.textContent || '');
  if (value()) return value() === normalized(text);
  if (el.matches('.ProseMirror, .ql-editor')) {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    const event = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    if (!el.dispatchEvent(event) || value()) return value() === normalized(text);
  }
  let inserted = false;
  try {
    inserted = doc.execCommand('insertText', false, text);
  } catch { /* 非対応の編集欄 */ }
  if (!inserted && !value() && !el.matches('.ProseMirror, .ql-editor')) {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }
  return value() === normalized(text);
}

/** 送信ボタン: 分かっている場所 → なければ入力欄の近くの「送信らしい」ボタン */
export function findSend(composer: HTMLElement, extra?: string): HTMLButtonElement | null {
  const doc = composer.ownerDocument;
  for (const sel of [...(extra?.trim() ? [extra.trim()] : []), ...KNOWN.send]) {
    let b: HTMLButtonElement | null = null;
    try {
      b = doc.querySelector<HTMLButtonElement>(sel);
    } catch {
      continue;
    }
    if (b && visible(b)) return b;
  }
  const label = /send|送信|submit|提出/i;
  let node: HTMLElement | null = composer;
  for (let i = 0; i < 7 && node; i++, node = node.parentElement) {
    const btns = [...node.querySelectorAll<HTMLButtonElement>('button')].filter((b) => visible(b));
    const named = btns.find((b) => label.test(`${b.getAttribute('aria-label') ?? ''} ${b.title} ${b.textContent ?? ''} ${b.getAttribute('data-testid') ?? ''}`));
    if (named) return named;
    const submit = btns.find((b) => b.type === 'submit');
    if (submit) return submit;
  }
  return null;
}

/**
 * 回答を探す。ScrapAIのプロンプトは「回答全体を1つのコードブロックで」と指示しているので、
 * 見出し（## ）を2つ以上含む最後のコードブロックを回答とみなす。プロンプト自身の見本は除く。
 * 見つからなければ、最後のAIの発言の文章を返す。
 */
const MIN_ANSWER_CHARS = 100;

export function findAnswer(doc: Document, prompt: string, extra?: string): string | null {
  const isHeadings = (t: string) => (t.match(/^\s*#{1,3}\s+\S/gm) ?? []).length >= 2;
  // 入力欄や表示で改行・空白が変わっても比べられるように、空白をそろえて比べる
  const squash = (t: string) => t.replace(/\s+/g, ' ').trim();
  const sentPrompt = squash(prompt);
  // コードブロックは pre のほか、ChatGPT のように div[data-code-block-source] > code で出るものもある
  const blocks = [...doc.querySelectorAll('pre, [data-code-block-source], code')].reverse();
  for (const el of blocks) {
    const inner = el.matches('pre, [data-code-block-source]') ? el.querySelector('code') ?? el : el;
    let text = (inner as HTMLElement).innerText ?? inner.textContent ?? '';
    // 行が span で分かれて改行が失われた場合は、見出しの前で改行を補う
    if (!text.includes('\n')) text = text.replace(/\s+(#{1,3} )/g, '\n$1');
    const norm = text.trim();
    if (!norm || !isHeadings(norm)) continue;
    if (sentPrompt.includes(squash(norm).slice(0, 200))) continue; // 送ったプロンプト（またはその中の見本）
    return norm;
  }
  for (const sel of [...(extra?.trim() ? [extra.trim()] : []), ...KNOWN.assistant]) {
    let all: NodeListOf<HTMLElement>;
    try {
      all = doc.querySelectorAll<HTMLElement>(sel);
    } catch {
      continue;
    }
    const last = all[all.length - 1];
    const text = last?.innerText?.trim();
    // 「Grok / 10s 作業しました」のような、考え中の見出しだけの短い表示は回答とみなさない
    if (text && squash(text).length >= MIN_ANSWER_CHARS) return text;
  }
  return null;
}
