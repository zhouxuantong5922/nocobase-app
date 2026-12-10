import { createHmac } from 'node:crypto';

export interface YonYouCredentials {
  readonly baseUrl: string;
  readonly appKey: string;
  readonly appSecret: string;
  readonly tenantId: string;
  readonly configured: boolean;
}

export interface YonYouGatewayResponse {
  readonly httpStatus: number;
  readonly code: string;
  readonly message: string;
  readonly data: unknown;
  readonly raw: Record<string, unknown>;
}

const FORBIDDEN_WRITE_SEGMENTS = new Set([
  'save',
  'singlesave',
  'batchsave',
  'update',
  'delete',
  'remove',
  'audit',
  'batchaudit',
  'unaudit',
  'close',
  'open',
  'insert',
  'submit',
  'abandon',
]);

export function assertReadonlyGatewayPath(apiPath: string): void {
  const normalized = apiPath.trim().toLowerCase().split('?')[0] ?? '';
  if (!normalized.startsWith('/iuap-api-gateway/yonbip/')) {
    throw new Error(
      `安全阻断：仅允许调用 /iuap-api-gateway/yonbip/ 只读网关路径，已拒绝 [${apiPath}]`,
    );
  }
  const segments = normalized.split('/').filter(Boolean);
  for (const seg of segments) {
    if (FORBIDDEN_WRITE_SEGMENTS.has(seg)) {
      throw new Error(
        `安全阻断：网关路径 [${apiPath}] 命中写操作路径段 (/${seg})，只读同步客户端严禁调用！`,
      );
    }
  }
}

export function getYonYouCredentials(): YonYouCredentials {
  const baseUrl = (
    process.env.YONYOU_BASE_URL || 'https://c1.yonyoucloud.com'
  ).replace(/\/+$/u, '');
  const appKey = (process.env.YONYOU_APP_KEY || '').trim();
  const appSecret = (process.env.YONYOU_APP_SECRET || '').trim();
  const tenantId = (process.env.YONYOU_TENANT_ID || '').trim();
  return {
    baseUrl,
    appKey,
    appSecret,
    tenantId,
    configured: Boolean(appKey && appSecret),
  };
}

export function computeSelfAppSignature(
  appKey: string,
  appSecret: string,
  timestampMs: string,
): string {
  const plain = `appKey${appKey}timestamp${timestampMs}`;
  const digest = createHmac('sha256', Buffer.from(appSecret, 'utf8'))
    .update(plain, 'utf8')
    .digest('base64');
  return encodeURIComponent(digest);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * 全局串行限速器：确保同一进程内对 YonSuite OpenAPI 的请求严格串行且遵守 QPS 上限，
 * 避免并发冲击公司白天业财日常做单。
 */
class SerialRateLimiter {
  private chain: Promise<void> = Promise.resolve();
  private lastDispatchedAt = 0;

  public async schedule<T>(qpsLimit: number, fn: () => Promise<T>): Promise<T> {
    const safeQps = Math.min(5, Math.max(1, Math.floor(qpsLimit) || 2));
    const minIntervalMs = Math.ceil(1000 / safeQps);

    const run = this.chain.then(async () => {
      const elapsed = Date.now() - this.lastDispatchedAt;
      if (elapsed < minIntervalMs) {
        await sleep(minIntervalMs - elapsed);
      }
      this.lastDispatchedAt = Date.now();
    });

    this.chain = run.catch(() => undefined);
    await run;
    return fn();
  }
}

const globalLimiter = new SerialRateLimiter();

let cachedToken: string | null = null;
let tokenExpiresAtMs = 0;

export async function getYonYouAccessToken(
  forceRefresh = false,
): Promise<string> {
  const creds = getYonYouCredentials();
  if (!creds.configured) {
    throw new Error(
      '尚未配置 YONYOU_APP_KEY / YONYOU_APP_SECRET，请先在服务端 .env 中配置用友只读凭证。',
    );
  }

  const now = Date.now();
  if (!forceRefresh && cachedToken && now < tokenExpiresAtMs - 300_000) {
    return cachedToken;
  }

  const timestamp = String(now);
  const signature = computeSelfAppSignature(
    creds.appKey,
    creds.appSecret,
    timestamp,
  );
  const url = `${creds.baseUrl}/iuap-api-auth/open-auth/selfAppAuth/base/v1/getAccessToken?appKey=${encodeURIComponent(creds.appKey)}&timestamp=${timestamp}&signature=${signature}`;

  const resp = await fetch(url, {
    method: 'GET',
    signal: AbortSignal.timeout(15_000),
  });

  if (!resp.ok) {
    throw new Error(`获取用友 access_token 失败 (HTTP ${resp.status})`);
  }

  const json = (await resp.json()) as {
    code?: string;
    status?: number;
    message?: string;
    msg?: string;
    access_token?: string;
    data?: { access_token?: string; expire?: number };
  };

  const token = json.data?.access_token || json.access_token;
  if ((json.code === '00000' || json.status === 1) && token) {
    const expireSec = Number(json.data?.expire ?? 7200) || 7200;
    cachedToken = token;
    tokenExpiresAtMs = now + expireSec * 1000;
    return token;
  }

  throw new Error(
    `用友鉴权中心返回错误 (${json.code ?? 'unknown'}): ${json.message || json.msg || '未能获取 access_token'}`,
  );
}

export function parseJsonPreservingBigIntIds(
  text: string,
): Record<string, unknown> {
  const reviver = (
    _key: string,
    value: unknown,
    context?: { readonly source?: string },
  ): unknown => {
    if (
      typeof value === 'number' &&
      context?.source &&
      /^-?\d{16,}$/u.test(context.source)
    ) {
      return context.source;
    }
    return value;
  };
  return JSON.parse(text, reviver) as Record<string, unknown>;
}

export async function queryYonYouReadonly(options: {
  readonly gatewayPath: string;
  readonly method: 'GET' | 'POST';
  readonly body?: Record<string, unknown> | readonly unknown[];
  readonly query?: Record<string, string>;
  readonly qpsLimit: number;
}): Promise<YonYouGatewayResponse> {
  assertReadonlyGatewayPath(options.gatewayPath);
  const creds = getYonYouCredentials();

  return globalLimiter.schedule(options.qpsLimit, async () => {
    let attempt = 0;
    while (true) {
      attempt += 1;
      const token = await getYonYouAccessToken(attempt > 1);
      const urlObj = new URL(`${creds.baseUrl}${options.gatewayPath}`);
      urlObj.searchParams.set('access_token', token);
      if (options.query) {
        for (const [k, v] of Object.entries(options.query)) {
          urlObj.searchParams.set(k, v);
        }
      }

      const init: RequestInit = {
        method: options.method,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        signal: AbortSignal.timeout(45_000),
      };
      if (options.method === 'POST') {
        init.body = JSON.stringify(options.body ?? {});
      }

      let resp: Response;
      try {
        resp = await fetch(urlObj, init);
      } catch (err) {
        if (attempt < 2) {
          await sleep(1000);
          continue;
        }
        const errMsg = err instanceof Error ? err.message : String(err);
        return {
          httpStatus: 0,
          code: 'NETWORK_ERROR',
          message: `请求用友网关超时或网络异常：${errMsg}`,
          data: null,
          raw: { error: errMsg },
        };
      }
      const text = await resp.text();
      let parsed: Record<string, unknown>;
      try {
        parsed = parseJsonPreservingBigIntIds(text);
      } catch {
        parsed = { code: String(resp.status), message: text.slice(0, 240) };
      }

      const rawCode = parsed.code;
      const code =
        typeof rawCode === 'string'
          ? rawCode
          : typeof rawCode === 'number'
            ? String(rawCode)
            : String(resp.status);
      const rawMsg = parsed.message ?? parsed.msg;
      const message =
        typeof rawMsg === 'string'
          ? rawMsg
          : typeof rawMsg === 'number'
            ? String(rawMsg)
            : '';

      // 遇到网关限流、短暂 429/503 或用友微服务 30 秒超时 (310504) 时自动退避重试，保护远端服务
      if (
        (resp.status === 429 || resp.status === 503 || code === '310504') &&
        attempt < 3
      ) {
        await sleep(attempt * 1800);
        continue;
      }

      return {
        httpStatus: resp.status,
        code,
        message,
        data: parsed.data,
        raw: parsed,
      };
    }
  });
}
