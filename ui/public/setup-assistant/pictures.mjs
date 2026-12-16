// ui/public/setup-assistant/pictures.mjs — Pictures in the setup guide: the image service, its model, price and key, with
// Test picture and Save. It is the one optional job, under Roles' three choices (step-roles.mjs). It is saved at once
// through the shell's savePictures, never by Apply. Pure DOM over the guide's context (guide.mjs GuideCtx).
import { IMAGE_SERVICES, pictureSeconds, originOf } from '../../../src/shared/image-services.mjs';
import { picturesBody, safeHttpUrl, TYPE_MODEL_ID } from './answers.mjs';
import { el as make, button as makeButton, badge } from './ui.mjs';
import { markTile } from '../models/brand-marks.mjs';

const PICTURES_LINE = 'Draws pictures for your designs';
const BROKER_KEY_LINE = 'Keys are kept by the credential broker. Add this one on its key page.';
const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** The service seg's word: the preset's label cut before a bracket ("Other (OpenAI-compatible)" → "Other"). */
const serviceWord = (s) => s.label.replace(/\s*\(.*$/, '');
/** Whether the guide is still on screen (a request answered after a close paints nothing). */
const live = (doc) => !!doc.getElementById('setup-modal');

/** The form's values for service `id`: the saved ones for the saved service, else the preset's. The saved key stays
 *  for the saved service, or for a preset at the saved address's origin (bridge-view.mjs applyImagesPreset). */
function picturesForm(im, id) {
  const storedService = Object.hasOwn(IMAGE_SERVICES, im.service || '') ? im.service : 'openai';
  const p = IMAGE_SERVICES[id];
  const same = id === storedService;
  const v = same ? { baseUrl: String(im.baseUrl || p.baseUrl || ''), model: String(im.model || p.model || ''), price: String(im.price ?? p.price ?? '') }
    : { baseUrl: p.baseUrl, model: p.model, price: p.price == null ? '' : String(p.price) };
  const origin = originOf(p.baseUrl);
  const keep = same || (!!origin && origin === originOf(im.baseUrl));
  const typed = !p.models.length || (v.model !== '' && !p.models.includes(v.model));
  return { service: id, baseUrl: v.baseUrl, model: typed ? TYPE_MODEL_ID : v.model, typedModel: typed ? v.model : '', price: v.price,
    apiKey: keep ? String(im.keyRef || im.keyMasked || '') : '' };
}
/** The PATCH /api/providers/images (and POST /api/images/test) body for the form on screen. */
function picturesFormBody(f, im, broker) {
  const model = f.model === TYPE_MODEL_ID ? (f.typedModel.trim() || TYPE_MODEL_ID) : f.model;
  return picturesBody({ service: f.service, baseUrl: f.baseUrl, model, price: f.price, ...(broker ? {} : { apiKey: f.apiKey }) }, im);
}

/** The Pictures row: what draws pictures now, and its form once open. Roles shows it under its three choices. */
export function picturesRow(ctx) {
  const { doc, S } = ctx;
  const view = { ctx, doc, S, el: (tag, cls, text) => make(doc, tag, cls, text), btn: (text, cls, on) => makeButton(doc, text, cls, on) };
  const { el, btn } = view;
  const pv = S.saved?.providers || {};
  const im = isRecord(pv.images) ? pv.images : {};
  const broker = !!pv.broker?.enabled || im.settable === false;
  const row = el('div', 'sg-pictures sg-extra');
  const head = el('div', 'sg-extra-head');
  head.append(markTile(doc, { kind: 'glyph', key: 'image', size: 'lg' }));
  const text = el('div', 'sg-extra-text');
  const title = el('span', 'sg-extra-title');
  title.append(el('span', 'sg-extra-name', 'Pictures'));
  if (!im.configured) title.append(badge(doc, 'grey', 'Off'));
  const service = IMAGE_SERVICES[im.service] || IMAGE_SERVICES.openai;
  text.append(title, el('span', 'sg-pic-line', im.configured ? `${im.model || service.model || ''} · ${service.label}` : PICTURES_LINE));
  head.append(text);
  if (!S.picOpen) {
    head.append(btn(im.configured ? 'Change' : 'Set up', 'btn btn-sm sg-pic-open',
      () => ctx.set({ picOpen: true, picForm: picturesForm(im, Object.hasOwn(IMAGE_SERVICES, im.service || '') ? im.service : 'openai'), picLine: null, picBusy: '' })));
  }
  row.append(head);
  if (S.picOpen && S.picForm) row.append(picturesFormView(view, im, broker));
  return row;
}

function picturesFormView(view, im, broker) {
  const { ctx, doc, S, el, btn } = view;
  const f = S.picForm;
  const p = IMAGE_SERVICES[f.service];
  const form = el('div', 'sg-pic-form');

  const seg = el('div', 'seg sg-pic-service'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Service');
  for (const s of Object.values(IMAGE_SERVICES)) {
    const b = btn(serviceWord(s), null, () => { if (s.id !== f.service) ctx.set({ picForm: picturesForm(im, s.id), picLine: null }); });
    b.dataset.value = s.id; b.setAttribute('aria-pressed', String(s.id === f.service));
    seg.append(b);
  }
  form.append(seg);

  const field = (label, control, cls) => {
    const box = el('div', `field sg-field ${cls}`);
    control.id = `${cls}-input`;
    const l = el('label', null, label); l.htmlFor = control.id;
    box.append(l, control);
    return box;
  };
  const input = (cls, key, attrs = {}) => {
    const n = el('input', `input ${cls}`); n.type = attrs.type || 'text'; n.value = f[key];
    for (const [k, v] of Object.entries(attrs)) if (k !== 'type') n.setAttribute(k, v);
    n.addEventListener('input', () => { f[key] = n.value; });
    return n;
  };
  const fields = el('div', 'sg-pic-fields');
  const modelBox = el('div', 'field sg-field sg-pic-model-field');
  if (p.models.length) {
    const sel = el('select', 'select sg-pic-model'); sel.id = 'sg-pic-model-input';
    const option = (v, t) => { const o = el('option', null, t); o.value = v; sel.append(o); };
    if (!p.model) option('', 'Pick a model');
    for (const id of p.models) option(id, id);
    option(TYPE_MODEL_ID, 'Type a model id');
    sel.value = f.model;
    sel.addEventListener('change', () => ctx.set({ picForm: { ...f, model: sel.value } }));
    const l = el('label', null, 'Model'); l.htmlFor = sel.id;
    modelBox.append(l, sel);
    if (f.model === TYPE_MODEL_ID) {
      const typed = input('sg-pic-model-id', 'typedModel', { placeholder: 'Model id, as the service names it', 'aria-label': 'Model id', spellcheck: 'false' });
      modelBox.append(typed);
    }
  } else {
    const typed = input('sg-pic-model-id', 'typedModel', { placeholder: 'Model id, as the service names it', spellcheck: 'false' });
    typed.id = 'sg-pic-model-input';
    const l = el('label', null, 'Model'); l.htmlFor = typed.id;
    modelBox.append(l, typed);
  }
  fields.append(modelBox, field('Price per picture ($)', input('sg-pic-price', 'price', { inputmode: 'decimal', placeholder: '0 for a free server' }), 'sg-pic-price-field'));
  if (f.service === 'other') fields.append(field('Base URL', input('sg-pic-url', 'baseUrl', { placeholder: 'https://images.example.com/v1', spellcheck: 'false' }), 'sg-pic-url-field'));
  if (!broker) {
    const key = field('API key', input('sg-pic-key', 'apiKey', { type: 'password', autocomplete: 'off', placeholder: 'API key, or ${VAR}' }), 'sg-pic-key-field');
    if (f.apiKey && f.apiKey === String(im.keyRef || im.keyMasked || '')) key.append(el('small', 'hint', 'A key is saved. Type a new one to replace it.'));
    fields.append(key);
  }
  form.append(fields);
  if (broker) {
    const note = el('p', 'hint sg-broker', BROKER_KEY_LINE);
    const href = safeHttpUrl(S.saved?.providers?.broker?.keyPage);
    if (href) {
      const link = el('a', 'link', 'Open the key page'); link.href = href; link.target = '_blank'; link.rel = 'noopener noreferrer';
      note.append(' ', link);
    }
    form.append(note);
  }

  const body = () => picturesFormBody(S.picForm, im, broker);
  const actions = el('div', 'sg-pic-actions');
  const test = btn(S.picBusy === 'test' ? 'Testing…' : 'Test picture', 'btn btn-sm sg-pic-test', async () => {
    if (S.picBusy) return;
    ctx.set({ picBusy: 'test', picLine: null });
    const r = await ctx.flows.testPictures(body());
    if (!live(doc)) return;
    const d = isRecord(r?.data) ? r.data : {};
    ctx.set({ picBusy: '', picLine: r?.ok && d.ok ? { ok: true, text: `Test picture made · ${d.w}×${d.h} in ${pictureSeconds(d.ms)} s` }
      : { ok: false, text: d.message || d.error || `HTTP ${r?.status}` } });
  });
  const save = btn(S.picBusy === 'save' ? 'Saving…' : 'Save', 'btn btn-sm btn-primary sg-pic-save', async () => {
    if (S.picBusy) return;
    ctx.set({ picBusy: 'save', picLine: null });
    const r = await ctx.flows.savePictures(body());
    if (!live(doc)) return;
    if (r?.ok) ctx.set({ picBusy: '', picOpen: false, picForm: null, picLine: null });
    else ctx.set({ picBusy: '', picLine: { ok: false, text: r?.data?.error || `HTTP ${r?.status}` } });
  });
  const cancel = btn('Cancel', 'btn btn-sm sg-pic-cancel', () => ctx.set({ picOpen: false, picForm: null, picLine: null }));
  test.disabled = save.disabled = !!S.picBusy;
  actions.append(cancel, test, save);   // The house order: the way out first, the primary last.
  form.append(actions);
  if (S.picLine) {
    const line = el('p', `hint sg-pic-result${S.picLine.ok ? '' : ' err'}`, S.picLine.text);
    line.setAttribute('role', 'status');
    form.append(line);
  }
  return form;
}
