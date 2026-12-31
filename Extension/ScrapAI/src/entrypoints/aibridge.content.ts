import { browser } from 'wxt/browser';
import { matchesPrompt, fillComposer, findAnswer, findComposer, findSend } from '@/lib/ai-bridge';

// AIサービス（ChatGPT / Claude / Gemini など）に、ScrapAIから開いたときだけ注入する。
// 1) 入力欄にプロンプトを入れる（設定で自動送信） 2) 画面の右下に「ScrapAIに取り込む」ボタンを出す。
// 取り込んだ回答は背景ページに送って保存する。ページの他の内容は読まない。

interface BridgeCfg {
  sourceLimit?: number; sourceNumbers?: number[];
  prompt: string;
  autoSend: boolean;
  scrapId: string;
  service: string;
  templateId: string;
  expected: string[];
  labels: { capture: string; saved: string; notFound: string; failed: string; filled: string; auto: string; notSent?: string };
  sel?: { composer?: string; send?: string; answer?: string }; // 利用者が指定した場所（空なら自動）
  auto?: boolean; // AIボタン: 送信まで自動で行い、回答が出そろったら取り込む
}

const AUTO_STABLE_MS = 6000; // 回答の文章がこの間変わらなければ「出そろった」とみなす
const AUTO_TIMEOUT_MS = 240_000;

export default defineContentScript({
  matches: ['https://*/*'],
  registration: 'runtime',
  main() {
    const g = globalThis as unknown as { __scrapaiBridge?: BridgeCfg; __scrapaiBridgeOff?: () => void };
    const cfg = g.__scrapaiBridge;
    delete g.__scrapaiBridge;
    if (!cfg) return;
    g.__scrapaiBridgeOff?.();

    // ---- 取り込みボタン ----
    const host = document.createElement('div');
    host.id = 'scrapai-bridge';
    host.style.cssText = 'all:initial;position:fixed;right:20px;bottom:88px;z-index:2147483647';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      .box{font:13px/1.4 system-ui,'Hiragino Sans','Yu Gothic UI',sans-serif;display:flex;flex-direction:column;align-items:flex-end;gap:6px}
      button{all:unset;cursor:pointer;background:#1f2a44;color:#fff;font-weight:700;padding:10px 14px;border-radius:999px;box-shadow:0 6px 20px rgba(15,23,42,.25)}
      button:focus-visible{outline:3px solid #ffc518;outline-offset:2px}
      button.ready{background:linear-gradient(#1f2a44,#1f2a44) padding-box,linear-gradient(90deg,#ffc518,#ffe08a) border-box;border:2px solid transparent}
      button .mark{color:#ffc518;margin-right:6px}
      .note{background:#fff;color:#1f2a44;border:1px solid #e3e6eb;border-radius:8px;padding:6px 10px;max-width:280px}
      .x{background:#fff;color:#5f6980;font-weight:400;padding:2px 8px;box-shadow:none;font-size:12px}
    </style><div class="box"><div class="note" hidden></div><button class="go"><span class="mark">✦</span>${cfg.labels.capture}</button><button class="x" aria-label="close">×</button></div>`;
    const go = root.querySelector<HTMLButtonElement>('.go')!;
    const note = root.querySelector<HTMLDivElement>('.note')!;
    const say = (t: string) => {
      note.textContent = t;
      note.hidden = !t;
    };
    document.documentElement.appendChild(host);

    let baseline = findAnswer(document, cfg.prompt, cfg.sel?.answer);
    let stopped = false;
    let saving = false;
    function freshAnswer() {
      const answer = findAnswer(document, cfg!.prompt, cfg!.sel?.answer);
      return answer === baseline ? null : answer;
    }
    // 回答が出たら、ボタンを目立たせる
    const obs = new MutationObserver(() => go.classList.toggle('ready', !!freshAnswer()));
    obs.observe(document.body, { childList: true, subtree: true });
    const off = () => {
      stopped = true;
      obs.disconnect();
      host.remove();
    };
    g.__scrapaiBridgeOff = off;
    root.querySelector('.x')!.addEventListener('click', off);

    go.addEventListener('click', async () => {
      if (saving) return;
      const raw = freshAnswer();
      if (!raw) return say(cfg.labels.notFound);
      saving = true;
      const res = (await browser.runtime.sendMessage({
        type: 'ai-answer',
        scrapId: cfg.scrapId,
        raw,
        service: cfg.service,
        templateId: cfg.templateId,
        sourceLimit: cfg.sourceLimit, sourceNumbers: cfg.sourceNumbers, expected: cfg.expected,
      })) as { ok: boolean } | undefined;
      saving = false;
      if (res?.ok) {
        stopped = true;
        baseline = raw;
        if (cfg.auto) await job('done');
      }
      say(res?.ok ? cfg.labels.saved : cfg.labels.failed);
    });

    // ---- AIボタン: 回答の文章が変わらなくなったら取り込む。うまくいかなければ失敗を知らせる ----
    const job = (state: 'done' | 'failed', reason?: string) =>
      browser.runtime.sendMessage({ type: 'ai-job', scrapId: cfg.scrapId, state, reason }).catch(() => undefined);
    const fail = async (reason: string) => {
      stopped = true;
      say(reason === 'not-sent' && cfg.labels.notSent ? cfg.labels.notSent : cfg.labels.failed);
      await job('failed', reason);
    };
    // 動いている間は定期的に知らせる（ここが止まったら、ボタンの表示が「処理中」のまま残らないように）
    if (cfg.auto) {
      const beat = setInterval(() => {
        if (stopped || !host.isConnected) return clearInterval(beat);
        void browser.runtime.sendMessage({ type: 'ai-job', scrapId: cfg.scrapId, state: 'running' }).catch(() => undefined);
      }, 8000);
    }
    let watching = false;
    const watch = () => {
      if (watching) return;
      watching = true;
      const started = Date.now();
      let last = '';
      let since = Date.now();
      const tick = async () => {
        const now = Date.now();
        if (stopped) return;
        const cur = freshAnswer() ?? '';
        if (cur !== last) [last, since] = [cur, now];
        const generating = document.querySelector('button[data-testid="stop-button"],button[aria-label="Stop generating"],button[aria-label="生成を停止"]');
        if (cur && !saving && !generating && now - since >= AUTO_STABLE_MS) {
          saving = true;
          const res = (await browser.runtime.sendMessage({
            type: 'ai-answer',
            scrapId: cfg.scrapId,
            raw: cur,
            service: cfg.service,
            templateId: cfg.templateId,
            sourceLimit: cfg.sourceLimit, sourceNumbers: cfg.sourceNumbers, expected: cfg.expected,
            auto: true,
          })) as { ok: boolean } | undefined;
          saving = false;
          stopped = true;
          if (res?.ok) baseline = cur;
          say(res?.ok ? cfg.labels.saved : cfg.labels.failed);
          if (!res?.ok) await job('failed', 'save');
          return;
        }
        if (now - started > AUTO_TIMEOUT_MS) return void fail('timeout');
        setTimeout(tick, 1000);
      };
      setTimeout(tick, 1000);
    };

    // ---- 入力欄にプロンプトを入れる（画面の準備ができるまで最大20秒待つ） ----
    let tries = 0;
    const fill = () => {
      if (stopped) return;
      const locate = () => findComposer(document, cfg.sel?.composer);
      const initial = locate();
      if (!initial) {
        if (++tries < 80) setTimeout(fill, 250);
        else if (cfg.auto) void fail('no-composer');
        return;
      }
      let el = initial;
      fillComposer(el, cfg.prompt);
      say(cfg.auto ? cfg.labels.auto : cfg.labels.filled);
      if (!cfg.autoSend && !cfg.auto) return;
      // 送信直前に全文を再照合。サイト側の応答が遅くても二度押ししない。
      const squash = (t: string) => t.replace(/\s+/g, ' ').trim();
      const value = () => squash(el instanceof HTMLTextAreaElement ? el.value : el.innerText || '');
      const pressEnter = () => {
        for (const type of ['keydown', 'keypress', 'keyup']) {
          el.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        }
      };
      let pressed = false;
      let checks = 0;
      const send = () => {
        if (stopped) return;
        if (pressed && (!el.isConnected || !value() || freshAnswer())) return void (cfg.auto && watch());
        if (++checks > 30) {
          if (cfg.auto) {
            void fail('not-sent');
            if (location.hostname === 'chatgpt.com') say(cfg.labels.notSent + ' (' +
              (pressed ? 'no acknowledgement' : !el.isConnected ? 'editor replaced' :
                matchesPrompt(el, cfg.prompt) ? 'button disabled' : 'text mismatch') + ')');
          }
          return;
        }
        // 初期描画で入力欄が置換される場合がある。再入力せず、現在の欄を検証する。
        if (!pressed) el = locate() ?? el;
        if (!pressed && el.isConnected && matchesPrompt(el, cfg.prompt)) {
          const button = findSend(el, cfg.sel?.send);
          if (button ? !button.disabled && button.getAttribute('aria-disabled') !== 'true' : checks >= 3) {
            baseline = findAnswer(document, cfg.prompt, cfg.sel?.answer);
            pressed = true;
            if (button) button.click();
            else pressEnter();
          }
        }
        setTimeout(send, 500);
      };
      // ChatGPT の初期化直後は送信ボタンが表示されてもイベントがまだ有効でない。
      setTimeout(send, location.hostname === 'chatgpt.com' ? 2200 : 300);
    };
    fill();
  },
});
