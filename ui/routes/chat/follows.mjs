// ui/routes/chat/follows.mjs — feature "chat" (docs/chat.md): what a chat follows (chat flow plan C10). One entry per
// run: each run the chat holds a link to and each run of a run sequence it started, in the order and cut of `followsOf`
// (src/core/ask/follows.mjs). The column beside the chat paints one group per entry. The owner check is the thread
// middleware's in ui/server.mjs: another person's chat is 404 before this route runs.
import { getThread as askGetThread, listRunLinks } from '../../../src/core/ask/store.mjs';
import { followsOf } from '../../../src/core/ask/follows.mjs';
import { sequencesOfThread } from '../../../src/core/run-sequences.mjs';
import { findPipelineRowById, readStoreMeta } from '../../../src/core/artifacts.mjs';
import { isNoProjectKey } from '../../../src/core/store.mjs';
import { askIdParam, liveProbe, liveAskOf } from '../../server.mjs';

const PIPELINE_ID_RE = /^[0-9a-f]{8}$/;

const metaName = (key) => {
  if (typeof key !== 'string' || !key) return null;
  try {
    const meta = readStoreMeta(key);
    return meta && typeof meta.name === 'string' && meta.name ? meta.name : null;
  } catch { return null; }
};

/** The project's or workspace's name of a stored run; null with no project. */
function projectOfRow(row) {
  if (row.target === 'workspace' || row.workspace_key) {
    let ws = null;
    try { ws = JSON.parse(row.workspace_meta || 'null'); } catch { ws = null; }
    return (ws && typeof ws.workspaceName === 'string' && ws.workspaceName) || metaName(row.workspace_key);
  }
  return isNoProjectKey(row.project_key) ? null : metaName(row.project_key);
}

/** A link's stored run: its title, status and project; `{ gone: true }` once its row is archived or deleted (the chat
 *  stops following it; a restore brings it back); null while it has no row. */
function runOf(link) {
  const id = link && typeof link.pipelineId === 'string' ? link.pipelineId : '';
  if (!PIPELINE_ID_RE.test(id)) return null;
  const row = findPipelineRowById(id);
  if (!row) return null;
  if (row.deleted_at || row.archived_at) return { gone: true };
  return { title: row.title || '', status: row.status || '', project: projectOfRow(row) };
}

const isLive = ({ id, pipelineId }) => liveProbe({ id: id || pipelineId, pipelineId });
const isLiveId = (id) => liveProbe({ id, pipelineId: id });

export function register(app) {
app.get('/api/ask/threads/:id/follows', (req, res) => {
  const threadId = askIdParam(res, req.params.id, 'thread');
  if (!threadId) return;
  if (!askGetThread(threadId)) return res.status(404).json({ error: 'thread not found' });
  const sequences = sequencesOfThread(threadId, { live: liveAskOf, isLive: isLiveId })
    .map((view) => ({ ...view, project: metaName(view.projectKey) }));
  res.json({ follows: followsOf({ links: listRunLinks(threadId), sequences, runOf, isLive }) });
});
}
