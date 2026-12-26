'use client';

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { mountFarm } from '../_client/mount-farm.js';
import Startup from './Startup.js';

// Section renderers own the escaped markup inside these boundaries. Editors
// restore focus, dialogs and unsaved fields immediately after each redraw.
function Workspace({ sidebar, controls, content }) {
  return (
    <>
      <div className="shell">
        <aside className="sidebar" dangerouslySetInnerHTML={{ __html: sidebar }} />
        <div className="content">
          <div className="app-controls" dangerouslySetInnerHTML={{ __html: controls }} />
          <main className="workspace" dangerouslySetInnerHTML={{ __html: content }} />
        </div>
      </div>
      <dialog id="dialog" className="dialog" />
    </>
  );
}

export default function FarmClient({ section, view, loading, entry }) {
  const root = useRef(null);
  const [screen, setScreen] = useState(null);
  useEffect(() => {
    let generation = 0;
    return mountFarm(root.current, {
      section, view, entry,
      render(next) {
        flushSync(() => setScreen({ ...next, generation: ++generation }));
      },
    });
  }, [section, view, entry]);

  return (
    <div id="app" ref={root} data-section={screen?.page ?? section}>
      {!screen ? (
        <Startup label={loading} />
      ) : screen.kind === 'workspace' ? (
        <Workspace key={screen.generation} {...screen} />
      ) : (
        <main key={screen.generation} className={screen.kind} dangerouslySetInnerHTML={{ __html: screen.html }} />
      )}
    </div>
  );
}
