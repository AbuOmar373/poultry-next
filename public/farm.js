// Standalone preview only. Next.js renders the same sections through FarmClient.
import { mountFarm } from '../app/_client/mount-farm.js';
import { farmPage } from './farm-routes.js';

const root = document.getElementById('app');
mountFarm(root, {
  section: farmPage(location.pathname) ?? 'login',
  entry: import.meta.url,
  render({ kind, html, sidebar, controls, content }) {
    root.innerHTML = kind === 'workspace'
      ? `<div class="shell"><aside class="sidebar">${sidebar}</aside><div class="content"><div class="app-controls">${controls}</div><main class="workspace">${content}</main></div></div><dialog id="dialog" class="dialog"></dialog>`
      : `<main class="${kind}">${html}</main>`;
  },
});
