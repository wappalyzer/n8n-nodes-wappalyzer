import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import type { IDataObject, IExecuteFunctions, INodeExecutionData, INodeType, INodeTypeDescription } from 'n8n-workflow';
import { request } from './request';

export class Wappalyzer implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Wappalyzer',
    name: 'wappalyzer',
    icon: { light: 'file:wappalyzer.svg', dark: 'file:wappalyzer.dark.svg' },
    group: ['transform'], version: 1,
    subtitle: '={{$parameter["operation"]}}',
    description: 'Identify website technologies, find company domains and verify email addresses',
    defaults: { name: 'Wappalyzer' },
    inputs: [NodeConnectionTypes.Main], outputs: [NodeConnectionTypes.Main],
    credentials: [{ name: 'wappalyzerApi', required: true }],
    usableAsTool: true,
    properties: [
      {
        displayName: 'Operation', name: 'operation', type: 'options', noDataExpression: true,
        options: [
          { name: 'Find Company', value: 'resolve', action: 'Find a company', description: 'Match a company name to its website for 1 credit per match' },
          { name: 'Look Up Website', value: 'lookup', action: 'Look up a website', description: 'Get technologies and optional enrichment for a website' },
          { name: 'Verify Email', value: 'verify', action: 'Verify an email', description: 'Check an email address for 1 credit' },
        ], default: 'lookup',
      },
      {
        displayName: 'Website URL or Domain', name: 'website', type: 'string', default: '', required: true,
        placeholder: 'store.example', displayOptions: { show: { operation: ['lookup'] } },
      },
      {
        displayName: 'Company Name', name: 'company', type: 'string', default: '', required: true,
        placeholder: 'Example Store', displayOptions: { show: { operation: ['resolve'] } },
      },
      {
        displayName: 'Email Address', name: 'email', type: 'string', default: '', required: true,
        placeholder: 'sales@store.example', displayOptions: { show: { operation: ['verify'] } },
      },
      {
        displayName: 'Options', name: 'options', type: 'collection', placeholder: 'Add Option', default: {},
        options: [
          {
            displayName: 'Scan Live', name: 'live', type: 'boolean', default: false,
            description: 'Whether to scan one page live for 3 credits instead of using stored data for 1 credit',
            displayOptions: { show: { '/operation': ['lookup'] } },
          },
          {
            displayName: 'Enrichment', name: 'sets', type: 'multiOptions', default: [],
            displayOptions: { show: { '/operation': ['lookup'] } },
            options: [
              { name: 'Company', value: 'company' }, { name: 'Contact', value: 'contact' },
              { name: 'Keywords', value: 'keywords' }, { name: 'Languages and Locations', value: 'locale' },
              { name: 'Page Metadata', value: 'meta' }, { name: 'Popularity and Technology Spend', value: 'signals' },
              { name: 'Security and Certificates', value: 'security' }, { name: 'Social Profiles', value: 'social' },
            ],
          },
          {
            displayName: 'Request Reference', name: 'reference', type: 'string', default: '',
            description: 'Map a unique 8–128 character ID for each request. Reuse it only to replay an identical request within seven days. Otherwise the execution and item identify the request.',
          },
        ],
      },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const input = this.getInputData();
    const output: INodeExecutionData[] = [];
    for (let index = 0; index < input.length; index++) {
      try {
        const operation = String(this.getNodeParameter('operation', index));
        const field = operation === 'lookup' ? 'website' : operation === 'verify' ? 'email' : 'company';
        const value = String(this.getNodeParameter(field, index) ?? '').trim();
        if (!value) throw new NodeOperationError(this.getNode(), 'Enter a nonempty input', { itemIndex: index });
        const options = this.getNodeParameter('options', index, {}) as IDataObject;
        const provided = String(options.reference ?? '').trim();
        // evaluateExpression takes an expression body. A leading "=" turns run zero into "=0".
        const reference = provided || ['n8n', this.getExecutionId(), this.getNode().id, this.evaluateExpression('{{$runIndex}}', index), operation, index].join(':');
        if (!/^[a-zA-Z0-9_.:-]{8,128}$/.test(reference)) {
          throw new NodeOperationError(this.getNode(), 'Use 8–128 letters, digits, dots, underscores, colons or hyphens in the request reference', { itemIndex: index });
        }
        let json: IDataObject;
        if (operation === 'resolve') {
          const data = await request.call(this, 'companies/resolve', { name: value }, reference, index);
          if (!('match' in data)) throw new NodeOperationError(this.getNode(), 'Missing company result', { itemIndex: index });
          json = (data.match as IDataObject | null) ?? { name: value, status: 'not_found' };
        } else if (operation === 'lookup' || operation === 'verify') {
          const data = operation === 'lookup'
            ? await request.call(this, 'lookups', {
                targets: [value], sets: (options.sets ?? []) as string[],
                ...(options.live === true ? { mode: 'live', recursive: false } : {}),
              }, reference, index)
            : await request.call(this, 'verify', { emails: [value] }, reference, index);
          const item = (data.items as IDataObject[] | undefined)?.[0];
          if (!item || item.status === 'failed') throw new NodeOperationError(this.getNode(), 'Could not process this input', { itemIndex: index });
          json = operation === 'verify' ? item : {
            ...item,
            technologyNames: ((item.technologies ?? []) as IDataObject[]).map(t => t.name).join(', '),
          };
        } else {
          throw new NodeOperationError(this.getNode(), 'Choose a Wappalyzer operation', { itemIndex: index });
        }
        output.push({ json, pairedItem: { item: index } });
      } catch (error) {
        if (!this.continueOnFail()) {
          throw new NodeOperationError(this.getNode(), error instanceof Error ? error : 'Wappalyzer request failed', { itemIndex: index });
        }
        output.push({ json: { error: error instanceof Error ? error.message : 'Wappalyzer request failed' }, pairedItem: { item: index } });
      }
    }
    return [output];
  }
}
