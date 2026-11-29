import {
  type GenerateContentParameters,
  type GenerateContentResponse,
  GoogleGenAI,
  ThinkingLevel,
} from '@google/genai';

export const PRIMARY_MODEL = 'gemini-4-hydrogen';
export const FAST_MODEL = 'gemini-3.1-flash-lite';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

export class GeminiUpstreamError extends Error {
  httpStatus: number;
  code: string;
  retryable: boolean;

  constructor(
    message: string,
    options: { httpStatus?: number; code?: string; retryable?: boolean } = {}
  ) {
    super(message);
    this.name = 'GeminiUpstreamError';
    this.httpStatus = options.httpStatus ?? 502;
    this.code = options.code ?? 'UPSTREAM_ERROR';
    this.retryable = options.retryable ?? false;
  }
}

export interface ParsedApiError {
  httpStatus: number;
  code: string;
  friendlyMessage: string;
  retryable: boolean;
}

export function parseGeminiError(err: unknown): ParsedApiError {
  const errObj = err as {
    status?: number;
    code?: number | string;
    message?: string;
  };
  let httpStatus =
    typeof errObj?.status === 'number'
      ? errObj.status
      : typeof errObj?.code === 'number'
      ? errObj.code
      : 500;
  let statusText = typeof errObj?.code === 'string' ? errObj.code : '';
  let rawMessage =
    err instanceof Error ? err.message : String(err ?? 'Unknown error');

  // @google/genai ApiError often embeds a JSON string inside err.message
  const jsonStart = rawMessage.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (parsed?.error) {
        if (typeof parsed.error.code === 'number') {
          httpStatus = parsed.error.code;
        }
        if (typeof parsed.error.status === 'string') {
          statusText = parsed.error.status;
        }
        if (typeof parsed.error.message === 'string') {
          rawMessage = parsed.error.message;
        }
      }
    } catch {
      // Keep original rawMessage if JSON parsing fails
    }
  }

  const lower = rawMessage.toLowerCase();
  const isUnavailable =
    httpStatus === 503 ||
    statusText === 'UNAVAILABLE' ||
    lower.includes('high demand') ||
    lower.includes('unavailable') ||
    lower.includes('overloaded');
  const isRateLimit =
    httpStatus === 429 ||
    statusText === 'RESOURCE_EXHAUSTED' ||
    lower.includes('rate limit') ||
    lower.includes('quota');
  const isTransientServer =
    httpStatus === 500 ||
    httpStatus === 502 ||
    httpStatus === 504 ||
    statusText === 'INTERNAL' ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('fetch failed');
  const isAuthError =
    httpStatus === 401 ||
    httpStatus === 403 ||
    statusText === 'PERMISSION_DENIED' ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key');

  if (isUnavailable) {
    return {
      httpStatus: 503,
      code: 'UNAVAILABLE',
      friendlyMessage:
        'The AI auto loan specialist is temporarily experiencing high demand. Your message was preserved—please try again in a moment.',
      retryable: true,
    };
  }

  if (isRateLimit) {
    return {
      httpStatus: 429,
      code: 'RESOURCE_EXHAUSTED',
      friendlyMessage:
        'The AI service is temporarily busy due to rate limits. Please wait a few seconds and try again.',
      retryable: true,
    };
  }

  if (isAuthError) {
    return {
      httpStatus: httpStatus >= 400 ? httpStatus : 403,
      code: statusText || 'PERMISSION_DENIED',
      friendlyMessage:
        'Unable to authenticate with the Gemini API. Please check the API key configured in Settings > Secrets.',
      retryable: false,
    };
  }

  if (isTransientServer) {
    return {
      httpStatus: httpStatus >= 500 ? httpStatus : 502,
      code: statusText || 'TRANSIENT_ERROR',
      friendlyMessage:
        'A temporary connection issue occurred with the AI specialist. Please try again.',
      retryable: true,
    };
  }

  return {
    httpStatus: httpStatus >= 400 ? httpStatus : 500,
    code: statusText || 'AGENT_ERROR',
    friendlyMessage: rawMessage,
    retryable: false,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeRequestForModel(
  request: Omit<GenerateContentParameters, 'model'>,
  model: string
): Omit<GenerateContentParameters, 'model'> {
  const thinkingLevel = request.config?.thinkingConfig?.thinkingLevel;
  // gemini-4-* models do not support ThinkingLevel.MINIMAL (returns 400); use ThinkingLevel.LOW on fallback.
  if (model.startsWith('gemini-4-') && thinkingLevel === ThinkingLevel.MINIMAL) {
    return {
      ...request,
      config: {
        ...request.config,
        thinkingConfig: {
          ...request.config?.thinkingConfig,
          thinkingLevel: ThinkingLevel.LOW,
        },
      },
    };
  }
  return request;
}

export async function generateContentWithRetry(
  ai: GoogleGenAI,
  request: Omit<GenerateContentParameters, 'model'>,
  options: { model?: string; fallbackModel?: string } = {}
): Promise<GenerateContentResponse> {
  const preferredModel = options.model ?? PRIMARY_MODEL;
  const fallbackModel =
    options.fallbackModel ??
    (preferredModel === FAST_MODEL ? PRIMARY_MODEL : FAST_MODEL);

  const attempts: Array<{ model: string; delayBeforeMs: number }> = [
    { model: preferredModel, delayBeforeMs: 0 },
    { model: fallbackModel, delayBeforeMs: 120 },
    { model: preferredModel, delayBeforeMs: 450 },
  ];

  let lastParsed: ParsedApiError | null = null;

  for (let i = 0; i < attempts.length; i++) {
    const { model, delayBeforeMs } = attempts[i];
    if (delayBeforeMs > 0) {
      const jitter = Math.floor(Math.random() * 100);
      await sleep(delayBeforeMs + jitter);
    }

    try {
      const normalizedRequest = normalizeRequestForModel(request, model);
      return await ai.models.generateContent({
        ...normalizedRequest,
        model,
      });
    } catch (err) {
      const parsed = parseGeminiError(err);
      lastParsed = parsed;
      if (!parsed.retryable || i === attempts.length - 1) {
        throw new GeminiUpstreamError(parsed.friendlyMessage, {
          httpStatus: parsed.httpStatus,
          code: parsed.code,
          retryable: parsed.retryable,
        });
      }
      console.warn(
        `Gemini call failed on ${model} (${parsed.httpStatus} ${parsed.code}); failing over...`
      );
    }
  }

  throw new GeminiUpstreamError(
    lastParsed?.friendlyMessage ??
      'The AI auto loan specialist is temporarily unavailable. Please try again.',
    {
      httpStatus: lastParsed?.httpStatus ?? 503,
      code: lastParsed?.code ?? 'UNAVAILABLE',
      retryable: true,
    }
  );
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiUpstreamError(
      'GEMINI_API_KEY is not configured. Please add your API key in Settings > Secrets.',
      { httpStatus: 500, code: 'MISSING_API_KEY', retryable: false }
    );
  }
  if (cachedClient && cachedApiKey === apiKey) {
    return cachedClient;
  }
  cachedApiKey = apiKey;
  cachedClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedClient;
}
