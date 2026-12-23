// 入口：先显示进度圈，程序和展厅文件同时下；没下成就说清原因，可以重试。
import { DownloadError, downloadHall } from './hall-files.js';

const $ = (id) => document.getElementById(id);
const say = (text) => { $('loader-text').textContent = text; };
let app = null;
let failures = 0;

async function open() {
  $('loader-ring').classList.remove('hidden');
  $('btn-retry').classList.add('hidden');
  say('正在打开展厅…');
  // 两边都停下来再判断，重试时才不会同一个文件下两遍
  const [script, files] = await Promise.allSettled([
    app ?? import('./app.js'),
    downloadHall((done, total, broken) => {
      const percent = `${Math.floor((done / total) * 100)}%`;
      if (done >= total) say('正在布置展厅…');
      else say(broken ? `网络断了一下，正在接着下载 ${percent}` : `正在下载展厅 ${percent}`);
    }),
  ]);
  try {
    if (files.status === 'rejected') throw files.reason;
    if (script.status === 'rejected') throw script.reason;
    app = script.value;
    say('正在布置展厅…');
    await app.openHall();
    $('loader').classList.add('hidden');
  } catch (err) {
    console.error('展厅加载失败：', err);
    failures = err?.refresh ? 2 : failures + 1;
    $('loader-ring').classList.add('hidden');
    say(err instanceof DownloadError ? err.message : '展厅没有打开。可能是网络断了，或者浏览器没有开启三维显示。');
    // 有的浏览器会记住失败的脚本，第二次失败后改为刷新整页
    $('btn-retry').textContent = failures > 1 ? '刷新页面再试' : '重试';
    $('btn-retry').classList.remove('hidden');
  }
}

$('btn-retry').addEventListener('click', () => (failures > 1 ? location.reload() : open()));
open();
