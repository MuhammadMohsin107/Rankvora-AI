import { env } from '../config/env.js';
import { ENGINE_IDS, ENGINES, engineConfigured, type EngineId } from '../lib/ai/engines/index.js';
import { ApiError } from '../middleware/error.js';
import { readDocument, writeDocument } from './store-document.service.js';

/**
 * ─── Which engines a store asks ──────────────────────────────────────
 * The merchant's choice. Every engine chosen multiplies the calls each run makes, so a store that has
 * never chosen asks ONE: the vendor already configured for the app, which is what it was doing before
 * there were several.
 */
const DOCUMENT = 'ai-engines';

export interface EngineStatus {
  id: EngineId;
  label: string;
  vendor: string;
  configured: boolean;
  /** Chosen by the merchant. An engine can be chosen and no longer configured. */
  selected: boolean;
  /** The model asked. Null when the engine is not set up. */
  model: string | null;
  /** Whether its answers come from a web search on this installation. */
  webSearch: boolean;
  /** The environment variable that turns it on. */
  keyName: string;
}

const isEngineId = (value: unknown): value is EngineId => ENGINE_IDS.includes(value as EngineId);

function defaultSelection(): EngineId[] {
  const preferred: EngineId = env.aiProvider === 'gemini' ? 'gemini' : 'chatgpt';
  if (engineConfigured(preferred)) return [preferred];
  return ENGINE_IDS.filter(engineConfigured).slice(0, 1);
}

export async function getSelectedEngines(storeId: number): Promise<EngineId[]> {
  const saved = await readDocument<{ engines?: unknown }>(storeId, DOCUMENT);
  if (!saved || !Array.isArray(saved.engines)) return defaultSelection();
  const chosen = saved.engines.filter(isEngineId);
  return chosen.length > 0 ? ENGINE_IDS.filter((id) => chosen.includes(id)) : defaultSelection();
}

/** The engines that will really be asked: chosen and configured. */
export async function activeEngines(storeId: number): Promise<EngineId[]> {
  return (await getSelectedEngines(storeId)).filter(engineConfigured);
}

export function describeEngines(selected: EngineId[]): EngineStatus[] {
  return ENGINE_IDS.map((id) => {
    const engine = ENGINES[id];
    const configured = engineConfigured(id);
    return {
      id,
      label: engine.label,
      vendor: engine.vendor,
      configured,
      selected: selected.includes(id),
      model: configured ? engine.model() : null,
      webSearch: engine.webSearch(),
      keyName: engine.keyName,
    };
  });
}

export async function saveSelectedEngines(storeId: number, engines: EngineId[]): Promise<EngineStatus[]> {
  const chosen = ENGINE_IDS.filter((id) => engines.includes(id));
  if (chosen.length === 0) throw new ApiError(400, 'Choose at least one assistant to ask.', 'NO_ENGINE_CHOSEN');
  const missing = chosen.filter((id) => !engineConfigured(id));
  if (missing.length > 0) {
    throw new ApiError(
      400,
      `${missing.map((id) => ENGINES[id].label).join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not set up on this installation.`,
      'ENGINE_NOT_CONFIGURED',
    );
  }
  await writeDocument(storeId, DOCUMENT, { engines: chosen });
  return describeEngines(chosen);
}
