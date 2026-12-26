'use client';

import { useEffect, useRef } from 'react';
import { mountAdmin } from '../_client/mount-admin.js';
import Startup from '../../_components/Startup.js';

export default function AdminClient({ section, loading }) {
  const root = useRef(null);
  useEffect(() => mountAdmin(root.current, section), [section]);

  return (
    <div id="admin-app" ref={root}>
      <Startup label={loading} />
    </div>
  );
}
