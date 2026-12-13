// ui/routes/workflows/agent-icons.mjs — feature "workflows" (docs/workflows.md).
import { addIcon, listIcons, removeIcon, usageOf } from '../../../src/core/agent-icon-store.mjs';
import { listAgents } from '../../../src/core/agent-store.mjs';
import { actorOf } from '../../../src/core/identity.mjs';

// The refusals of the icon store: a person's input is wrong (400), the icon is not removable (409),
// or it is already gone (404). agentErrorStatus is not reused: it answers 500 for a code it does not know.
function iconErrorStatus(code) {
  if (code === 'ICON_BUILTIN') return 409;
  if (code === 'NOT_FOUND') return 404;
  if (code === 'NAME_REQUIRED' || (typeof code === 'string' && code.startsWith('ICON_'))) return 400;
  return 500;
}

function sendIconError(res, err) {
  res.status(iconErrorStatus(err && err.code)).json({ error: err && err.message ? err.message : String(err), code: err && err.code });
}

export function register(app) {

// ---------------------------------------------------------------------------
// /api/agent-icons* -> the installation-wide custom icon gallery, delegated to
// src/core/agent-icon-store.mjs. Meant for people in the Agents form: anyone who
// reaches the server may add or remove an icon; the actor is recorded for display
// only. Removing never edits an agent. An agent on this machine is not a caller:
// under agent isolation the server-wide admitThisBoxCaller guard (ui/server.mjs)
// refuses it here as on every route without the instance token.
// ---------------------------------------------------------------------------

app.get('/api/agent-icons', async (req, res) => {
  try {
    const agents = await listAgents();
    res.json({ icons: listIcons().map((entry) => ({ ...entry, usedBy: usageOf(entry, agents) })) });
  } catch (err) {
    sendIconError(res, err);
  }
});

app.post('/api/agent-icons', async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const file = typeof body.dataBase64 === 'string'
      ? { fileName: body.fileName, mime: body.mime, dataBase64: body.dataBase64 }
      : undefined;
    const { entry, duplicate, source } = await addIcon({ name: body.name, markup: body.markup, file, addedBy: actorOf(req) });
    if (duplicate) return res.status(200).json({ icon: entry, duplicate: true, source });
    res.status(201).json({ icon: entry, duplicate: false });
  } catch (err) {
    sendIconError(res, err);
  }
});

app.delete('/api/agent-icons/:id', async (req, res) => {
  try {
    res.json(await removeIcon(req.params.id));
  } catch (err) {
    sendIconError(res, err);
  }
});

}
