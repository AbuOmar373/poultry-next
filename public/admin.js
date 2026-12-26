// The lightweight preview mounts the same console as the App Router.
import { mountAdmin } from '../app/admin/_client/mount-admin.js';

const root = document.getElementById('admin-app');
if (root) mountAdmin(root, location.pathname.split('/')[2] || 'farms');
