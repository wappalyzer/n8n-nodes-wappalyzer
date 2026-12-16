import type {
  IAuthenticateGeneric, ICredentialTestRequest, ICredentialType, INodeProperties, Icon,
} from 'n8n-workflow';

export class WappalyzerApi implements ICredentialType {
  name = 'wappalyzerApi';
  displayName = 'Wappalyzer API';
  documentationUrl = 'https://www.wappalyzer.com/docs/integrations/n8n';
  icon: Icon = { light: 'file:../nodes/Wappalyzer/wappalyzer.svg', dark: 'file:../nodes/Wappalyzer/wappalyzer.dark.svg' };
  properties: INodeProperties[] = [{
    displayName: 'API Key', name: 'apiKey', type: 'string', typeOptions: { password: true },
    default: '', required: true,
    description: 'Create a key in Workspace settings. For triggers, select Allow workflow events.',
  }];
  authenticate: IAuthenticateGeneric = {
    type: 'generic', properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
  };
  test: ICredentialTestRequest = {
    request: { baseURL: 'https://api.wappalyzer.com', url: '/v3/credits/balance', method: 'GET' },
  };
}
