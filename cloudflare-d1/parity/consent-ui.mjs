// Staging-only presentation. The server still validates the owner, Origin,
// browser-bound transaction, callback, scope and PKCE in oauth.mjs.
const esc = value => String(value).replace(/[&<>"']/g, c => '&#'+c.charCodeAt(0)+';');
const nonce = () => crypto.randomUUID().replaceAll('-', '');
const destinationLabel = url => ({'chatgpt.com':'ChatGPT','agent.meta.ai':'Muse'}[url.hostname] ?? url.hostname);
const style = `
:root{color-scheme:light dark;font:16px/1.55 system-ui,sans-serif}
body{margin:0;padding:24px 16px;display:grid;place-items:start center}
main{width:min(100%,460px);box-sizing:border-box;padding:24px;border:1px solid #8886;border-radius:20px}
h1{font-size:1.55rem;line-height:1.3;margin-top:0}
small,.hint{opacity:.8} label{display:block;font-weight:600;margin-top:20px}
input{box-sizing:border-box;width:100%;font-size:16px;padding:12px;margin:8px 0 16px;border:1px solid #888;border-radius:8px}
button{font:inherit;padding:12px 16px;border-radius:8px;border:1px solid #888;min-height:48px;cursor:pointer}
button[value=approve]{background:#087e5a;color:#fff;border-color:#087e5a;width:100%;font-weight:700}
button[value=deny]{background:transparent;color:inherit;margin-top:8px}
form[aria-busy=true] button{pointer-events:none;opacity:.65}
#status{min-height:3em;margin-top:12px;color:inherit;font-weight:600}
`;
export function consentDocument(details, handle, redirect, serviceName, accessDescription) {
  const n = nonce();
  const destination = esc(destinationLabel(new URL(redirect)));
  const html = `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect to ${esc(serviceName)}</title><style nonce="${n}">${style}</style>
<main><h1>Statewave D1 接続の承認</h1><small>${esc(serviceName)} / experimental staging</small>
<p>接続元: <bdi>${esc(details.clientName)}</bdi><br>戻り先: <strong>${esc(new URL(redirect).hostname)}</strong><br><small>${esc(redirect)}</small></p>
<p>許可すると <code>memory:access</code> の範囲内で検証用の記憶を読み書きできます。実データは接続しないでください。</p>
<p class="hint">${esc(accessDescription)}. Access may be refreshed for up to 30 days.</p>
<form id="consent" method="post" action="/authorize" aria-busy="false">
<input type="hidden" name="handle" value="${esc(handle)}">
<label for="owner">Owner approval secret（32文字の承認パスワード）</label>
<input id="owner" name="owner" type="password" maxlength="512" autocomplete="off" autocapitalize="off" spellcheck="false">
<button type="submit" name="decision" value="approve">Allow access / 承認する</button>
<button type="submit" name="decision" value="deny">Deny / 拒否する</button>
<p id="status" role="status" aria-live="polite">承認ボタンを1回押すと${destination}に戻ります。</p></form>
<script nonce="${n}">
const form = document.getElementById('consent');
const status = document.getElementById('status');
let submitting = false;
form.addEventListener('submit', event => {
  if (submitting) { event.preventDefault(); return; }
  submitting = true;
  form.setAttribute('aria-busy','true');
  for (const button of form.querySelectorAll('button')) button.setAttribute('aria-disabled','true');
  // Keep the submitter enabled so the native POST includes decision correctly.
  status.textContent = '処理中… ${destination}に戻るまでお待ちください。もう一度押さないでください。';
});
</script></main></html>`;
  return {html, policy: `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' ${new URL(redirect).origin}; style-src 'nonce-${n}'; script-src 'nonce-${n}'`};
}
// A 303 after a form POST can be blocked by a browser's form-action CSP.
// Deliver a same-origin result page and navigate from it instead. The only
// destination is the previously allowlisted callback returned by the provider.
export function consentApproved(redirectTo, headers) {
  const n=nonce();
  const url=new URL(redirectTo);
  const destination=esc(destinationLabel(url));
  headers.set('Content-Type','text/html; charset=utf-8');
  headers.set('Cache-Control','no-store');
  headers.set('Referrer-Policy','no-referrer');
  headers.set('Content-Security-Policy',`default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; style-src 'nonce-${n}'; script-src 'nonce-${n}'`);
  headers.delete('Location');
  return new Response(`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>承認完了 | Statewave D1</title><style nonce="${n}">${style}</style><main><h1>承認を受け付けました</h1><p>${destination}に戻っています。画面が切り替わらない場合は、下のリンクを1回押してください。</p><p><a id="callback" href="${esc(url.href)}" rel="noreferrer">${destination}に戻る</a></p><p>接続の完了は${destination}側で確認してください。</p></main><script nonce="${n}">location.replace(document.getElementById('callback').href);</script></html>`,{status:200,headers});
}
const labels = {
  'owner-secret': ['承認パスワードが一致しません','設定したパスワードを確認し、ChatGPTの接続画面からやり直してください。'],
  'origin': ['正しい接続元を確認できません','同じブラウザのChatGPTから改めて接続してください。'],
  'browser-binding': ['ブラウザの承認セッションが一致しません','同じブラウザで最初から接続し、Cookieが使える状態で承認してください。'],
  'consent-used-or-expired': ['承認リクエストが期限切れ、または使用済みです','二度押しや期限切れが考えられます。まずChatGPTの接続状態を確認し、未接続なら接続画面から再試行してください。'],
  'request-invalid': ['認証リクエストを確認できません','ChatGPTの接続画面からやり直してください。'],
  'callback-invalid': ['接続先・権限設定が一致しません','再試行せず、開発者にこの画面のエラーコードを伝えてください。'],
  'owner-not-configured': ['承認パスワードが未設定です','開発者に設定を確認してもらってください。']
};
export function classifyConsentError(error) {
  // Do not expose provider diagnostics, cookies, handles, redirect state or secrets.
  switch (error?.description) {
    case 'This authorization was not started in this browser; start again':
    case 'This authorization belongs to a different browser session; start again':
      return 'browser-binding';
    case 'This authorization expired or was already used; start again':
      return 'consent-used-or-expired';
    default:
      return 'request-invalid';
  }
}
export function consentError(status, code) {
  const n=nonce();
  const [heading, message]=labels[code]??labels['request-invalid'];
  return new Response(`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>接続未完了 | Statewave D1</title><style nonce="${n}">${style}</style><main><h1>${esc(heading)}</h1><p>${esc(message)}</p><p><small>エラーコード: ${esc(code)}</small></p><p>このページで承認が完了したことは確認できていません。</p></main></html>`, {status,headers:{
    'Cache-Control':'no-store','Content-Type':'text/html; charset=utf-8','Referrer-Policy':'strict-origin','X-Frame-Options':'DENY',
    'Content-Security-Policy':`default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; style-src 'nonce-${n}'`
  }});
}
