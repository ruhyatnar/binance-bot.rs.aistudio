import type {
  BacktestRequest,
  BacktestResponse,
  CandlesResponse,
  ConfigResponse,
  ForceEntryRequest,
  HistoryResponse,
  HyperoptRequest,
  HyperoptResponse,
  MarketKind,
  PairLockDto,
  ProtectionsSnapshotDto,
  SanitizedBotConfig,
  SnapshotResponse,
} from './types';

export class ApiError extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  if (!res.ok) {
    let code = 'HTTP_ERROR';
    let message = `Request failed with status ${res.status}`;
    let details: Record<string, unknown> | undefined;
    try {
      const body = (await res.json()) as {
        error?: { code?: string; message?: string; details?: Record<string, unknown> };
      };
      if (body?.error) {
        code = body.error.code ?? code;
        message = body.error.message ?? message;
        details = body.error.details;
      }
    } catch {
      // Non-JSON response body
    }
    throw new ApiError(res.status, code, message, details);
  }

  return (await res.json()) as T;
}

export function fetchSnapshot(): Promise<SnapshotResponse> {
  return requestJson<SnapshotResponse>('/api/snapshot');
}

export function fetchCandles(
  symbol: string,
  market: MarketKind,
  limit = 200,
): Promise<CandlesResponse> {
  const params = new URLSearchParams({
    symbol,
    market,
    limit: String(limit),
  });
  return requestJson<CandlesResponse>(`/api/candles?${params.toString()}`);
}

export function fetchHistory(filters?: {
  symbol?: string;
  market?: MarketKind | '';
  strategy?: string;
  limit?: number;
}): Promise<HistoryResponse> {
  const params = new URLSearchParams();
  if (filters?.symbol) params.set('symbol', filters.symbol);
  if (filters?.market) params.set('market', filters.market);
  if (filters?.strategy) params.set('strategy', filters.strategy);
  if (filters?.limit) params.set('limit', String(filters.limit));
  const qs = params.toString();
  return requestJson<HistoryResponse>(`/api/history${qs ? `?${qs}` : ''}`);
}

export function fetchConfig(): Promise<ConfigResponse> {
  return requestJson<ConfigResponse>('/api/config');
}

export function saveConfig(config: SanitizedBotConfig): Promise<ConfigResponse> {
  return requestJson<ConfigResponse>('/api/config', {
    method: 'PUT',
    body: JSON.stringify(config),
  });
}

export function setTradingState(enabled: boolean): Promise<{ trading_enabled: boolean }> {
  return requestJson<{ trading_enabled: boolean }>('/api/control/trading-state', {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  });
}

export function cancelOrders(payload: {
  scope: 'all' | 'pair' | 'order';
  symbol?: string;
  market?: MarketKind;
  order_id?: string;
}): Promise<{ accepted: boolean; canceled_count?: number }> {
  return requestJson<{ accepted: boolean; canceled_count?: number }>('/api/control/cancel-orders', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function closePosition(payload: {
  scope: 'all' | 'pair';
  symbol?: string;
  market?: MarketKind;
  confirm: true;
}): Promise<{ accepted: boolean; closed_count?: number }> {
  return requestJson<{ accepted: boolean; closed_count?: number }>('/api/control/close-position', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function triggerScan(): Promise<{
  accepted: boolean;
  added?: string[];
  removed?: string[];
  retained?: string[];
}> {
  return requestJson('/api/control/scan', { method: 'POST' });
}

export function forceEntry(payload: ForceEntryRequest): Promise<{
  accepted: boolean;
  symbol: string;
  market: MarketKind;
  side: 'long' | 'short';
  price: string;
  qty: string;
  order_type: 'market' | 'limit';
}> {
  return requestJson('/api/control/force-entry', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function lockPair(payload: {
  symbol: string;
  market: MarketKind | '*';
  side?: 'long' | 'short' | '*';
  duration_mins: number;
  reason?: string;
}): Promise<{ lock: PairLockDto; protections: ProtectionsSnapshotDto }> {
  return requestJson('/api/protections/lock', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function unlockPair(
  lockId: string,
): Promise<{ removed: boolean; protections: ProtectionsSnapshotDto }> {
  return requestJson(`/api/protections/lock/${encodeURIComponent(lockId)}`, {
    method: 'DELETE',
  });
}

export function runBacktestApi(payload: BacktestRequest): Promise<BacktestResponse> {
  return requestJson<BacktestResponse>('/api/backtest', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function runHyperoptApi(payload: HyperoptRequest): Promise<HyperoptResponse> {
  return requestJson<HyperoptResponse>('/api/hyperopt', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
