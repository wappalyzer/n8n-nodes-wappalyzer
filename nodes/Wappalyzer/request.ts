import { NodeApiError } from 'n8n-workflow';
import type { IDataObject, IExecuteFunctions, IPollFunctions } from 'n8n-workflow';

type Path = 'lookups' | 'companies/resolve' | 'verify' | 'events';

export async function request(
  this: IExecuteFunctions | IPollFunctions,
  path: Path,
  data: IDataObject,
  reference?: string,
  itemIndex?: number,
): Promise<IDataObject> {
  let status = 0;
  try {
    const result = await this.helpers.httpRequestWithAuthentication.call(this, 'wappalyzerApi', {
      url: 'https://api.wappalyzer.com/v3/' + path,
      ...(path === 'events'
        ? { method: 'GET' as const, qs: data }
        : { method: 'POST' as const, body: data, headers: reference ? { 'Idempotency-Key': reference } : {} }),
      disableFollowRedirect: true, maxRedirects: 0, returnFullResponse: true,
      ignoreHttpStatusErrors: true, json: true, timeout: path === 'events' ? 12000 : 30000,
    });
    status = result.statusCode;
    if (status === 200 && result.body && typeof result.body === 'object') return result.body as IDataObject;
  } catch {
    // The original transport error can contain request headers and customer inputs.
  }
  const messages: Record<number, string> = {
    400: 'Check the Wappalyzer input and request reference',
    401: 'Reconnect with a valid Wappalyzer API key',
    402: 'Check your Wappalyzer credit balance and monthly key limit',
    403: path === 'events' ? 'Create a live API key with Allow workflow events enabled' : 'Check workspace API access',
    409: 'Use a unique reference for each distinct Wappalyzer request',
    429: 'Wappalyzer rate limit reached. Retry later with the same request reference',
  };
  const message = messages[status] ?? 'Wappalyzer did not return a usable response. Retry with the same request reference';
  throw new NodeApiError(this.getNode(), { message }, { message, httpCode: status ? String(status) : undefined, itemIndex });
}
