/** Comment threads: post, reply, close and reopen, resolve, delete, undo. */
import { MOD } from './editing.mjs';

export default async function comments(ctx, test) {
  const { page: p, click } = ctx;
  const key = async k => { await p.keyboard.press(k); await p.waitForTimeout(150); };
  const list = () => p.evaluate(() => JSON.parse(JSON.stringify(window.designForge.doc.comments || [])));
  const popover = () => p.evaluate(() => {
    const el = document.getElementById('commentPopupCard');
    return { shown: !!el && el.style.display !== 'none', messages: el?.querySelectorAll('.comment-msg').length || 0, focus: document.activeElement?.id };
  });
  const clear = () => p.evaluate(() => { const app = window.designForge; app.doc.comments = []; app.setTool('select'); app.renderer.render(); });

  await test('C, click, type, Enter posts a thread', async () => {
    await clear();
    await key('c');
    const panel = await p.evaluate(() => !document.getElementById('commentsPanel')?.hidden);
    await click(300, 300);
    const a = await popover();
    await p.keyboard.type('Button looks off'); await key('Enter');
    const c = await list();
    return { ok: panel && a.shown && a.focus === 'commentComposerInput' && c.length === 1 && c[0].messages.length === 1, note: JSON.stringify({ panel, a, n: c.length }) };
  });

  await test('reply, close, reopen, resolve, a reply reopens, undo', async () => {
    await clear();
    await key('c'); await click(300, 300); await p.keyboard.type('First'); await key('Enter');
    await p.keyboard.type('Second line'); await key('Shift+Enter'); await p.keyboard.type('more'); await key('Enter');
    let c = await list();
    const two = c[0].messages.length === 2 && c[0].messages[1].text === 'Second line\nmore';
    await key('Escape');
    const closed = !(await popover()).shown;
    await key('Escape');
    await click(304, 290);
    const reopened = (await popover()).messages === 2;
    await p.click('[data-comment-action="resolve"]'); await p.waitForTimeout(150);
    c = await list();
    const resolved = c[0].resolved;
    await key('c'); await p.check('[data-comments-show-resolved]'); await p.waitForTimeout(100);
    await p.click('[data-open-comment]'); await p.waitForTimeout(150);
    await p.keyboard.type('Reopening'); await key('Enter');
    c = await list();
    const reopenedByReply = !c[0].resolved && c[0].messages.length === 3;
    await key('Escape'); await key(`${MOD}+z`);
    c = await list();
    const undone = c[0].messages.length === 2 && c[0].resolved;
    await key('Escape');
    return { ok: two && closed && reopened && resolved && reopenedByReply && undone, note: JSON.stringify({ two, closed, reopened, resolved, reopenedByReply, undone }) };
  });

  await test('delete a thread and undo', async () => {
    await clear();
    await key('c'); await click(200, 200); await p.keyboard.type('x'); await key('Enter');
    await p.click('[data-comment-action="delete"]'); await p.waitForTimeout(100);
    const a = (await list()).length;
    await key('Escape'); await key('Escape'); await key(`${MOD}+z`);
    const b = (await list()).length;
    return { ok: a === 0 && b === 1, note: `${a} then ${b}` };
  });

  await test('an old single-message comment opens as a thread', async () => {
    await p.evaluate(() => {
      const app = window.designForge;
      app.setTool('select');
      app.doc.comments = [{ id: 'old', x: 100, y: 100, pageId: app.engine.getActivePage().id, author: 'Ann Lee', text: 'Legacy', createdAt: new Date().toISOString(), resolved: false }];
      app.renderer.render();
    });
    await click(104, 92);
    const a = await popover();
    const text = await p.evaluate(() => document.querySelector('.comment-msg-text')?.textContent);
    await key('Escape');
    return { ok: a.shown && a.messages === 1 && text === 'Legacy', note: text };
  });
}
