// Collect a whole Discord thread from the open tab.
// Run it with the Chrome javascript tool on the thread's page. Discord keeps
// only the messages near the screen in the page, so this scrolls to the top,
// then down, and keeps every message it sees. The result is stored in
// window.__wrp; it returns a short summary. Read the text with
// window.__wrp.chunks[i] — the tool cuts long results at about 1,000
// characters, so chunks are 800 characters each.

await (async () => {
const scroller = [...document.querySelectorAll('[class*="scroller"]')].find((e) =>
  e.querySelector('li[id^="chat-messages"]'),
);
if (!scroller) return 'NO_MESSAGES: the thread is not open or has not loaded yet';
{
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const seen = new Map();
  const ghRe = /github\.com\/([\w.-]+\/[\w.-]+)\/(pull|issues)\/(\d+)/;
  const grab = () =>
    document.querySelectorAll('li[id^="chat-messages"]').forEach((li) => {
      const id = li.id.split('-').pop();
      const author = li.querySelector('[id^="message-username"]')?.innerText?.split('\n')[0]?.replace(/\s*\[.*$/, '').replace(/,\s*$/, '').trim() || null;
      const time = li.querySelector('time')?.getAttribute('datetime')?.slice(0, 16) || '';
      const contentEl = li.querySelector('[id^="message-content"]');
      let text = (contentEl?.innerText ?? li.innerText)
        .replace(/\s*\n+\s*/g, ' | ')
        .replace(/(\|\s*,\s*)+\|/g, '|')
        .replace(/\s*\(edited\)/g, '')
        .trim();
      const links = new Set();
      li.querySelectorAll('a[href]').forEach((a) => {
        const m = a.href.match(ghRe);
        if (m) links.add(`${m[1] === 'worca-org/worca' ? '' : m[1]}${m[2] === 'pull' ? 'pr' : 'issue'}#${m[3]}`);
      });
      for (const m of text.matchAll(new RegExp(ghRe, 'g'))) text = text.replace(m[0], '');
      text = text.replace(/https?:\/\/(\s|\||$)/g, '$1');
      seen.set(id, { id, author, time, text, links: [...links] });
    });

  let stable = 0;
  let firstId = null;
  for (let i = 0; i < 60 && stable < 4; i++) {
    scroller.scrollTop = 0;
    await sleep(600);
    grab();
    const f = document.querySelector('li[id^="chat-messages"]')?.id;
    stable = f === firstId ? stable + 1 : 0;
    firstId = f;
  }
  let last = -1;
  for (let i = 0; i < 400 && scroller.scrollTop !== last; i++) {
    last = scroller.scrollTop;
    scroller.scrollTop += Math.floor(scroller.clientHeight * 0.7);
    await sleep(350);
    grab();
  }

  const msgs = [...seen.values()].sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
  let carry = null;
  for (const m of msgs) m.author = m.author || carry, (carry = m.author);
  const title = (document.title.match(/"(.+)"/) || [])[1] || document.title;
  const lines = msgs.map(
    (m, i) => `[${i}] ${m.time} ${m.author}: ${m.text}${m.links.length ? ` LINKS: ${m.links.join(' ')}` : ''}`,
  );
  const all = `THREAD: ${title}\n${lines.join('\n')}`;
  const chunks = [];
  for (let i = 0; i < all.length; i += 800) chunks.push(all.slice(i, i + 800));
  const links = [...new Set(msgs.flatMap((m) => m.links))];
  window.__wrp = { title, msgs, chunks, links };
  return JSON.stringify({ title, messages: msgs.length, chunks: chunks.length, links });
}
})();
