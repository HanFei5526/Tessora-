const errorMessages: Record<string, string> = {
  'not-configured': '本地服务尚未配置 DeepSeek。你仍可以在设计设置中手动优化。',
  'provider-auth': 'DeepSeek 拒绝了服务端凭据，请检查本地配置。',
  'provider-balance': 'DeepSeek 账户余额不足。你可以继续手动设计。',
  'rate-limited': '助手请求较多，请稍后重试。',
  timeout: '模型响应超时，请重试，或切回设计设置。',
  'invalid-response': '模型未返回完整的设计意图，请重试。',
  'invalid-request': '请缩短设计意图，并检查输入是否含密钥。',
};
const unavailable = '暂时无法连接 DeepSeek。你可以重试，或继续使用手动优化。';

export async function copilotConfigured(signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch('/api/copilot/status', { signal });
    return response.ok && (await response.json()).configured === true;
  } catch {
    return false;
  }
}

export async function interpretDesign(text: string, lockedDirection: number | null, signal: AbortSignal): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch('/api/copilot/interpret', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, lockedDirection }),
      signal,
    });
  } catch {
    throw Error(unavailable);
  }
  const payload = await response.json().catch(() => undefined);
  if (!response.ok) throw Error(errorMessages[payload?.code] ?? unavailable);
  return payload?.intent;
}
