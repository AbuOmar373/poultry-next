import { startupMark } from '../../lib/startup-mark.mjs';

export default function Startup({ label }) {
  return (
    <div className="startup" role="status" aria-label={label} dangerouslySetInnerHTML={{ __html: startupMark }} />
  );
}
