import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import type { IDataObject, INodeExecutionData, INodeType, INodeTypeDescription, IPollFunctions } from 'n8n-workflow';
import { request } from './request';

export class WappalyzerTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Wappalyzer Trigger',
    name: 'wappalyzerTrigger',
    icon: { light: 'file:wappalyzer.svg', dark: 'file:wappalyzer.dark.svg' },
    group: ['trigger'], version: 1,
    subtitle: '={{$parameter["event"]}}',
    description: 'Start a workflow on Watchlist changes and completed lead list exports',
    defaults: { name: 'Wappalyzer Trigger' },
    inputs: [], outputs: [NodeConnectionTypes.Main], polling: true,
    credentials: [{ name: 'wappalyzerApi', required: true }],
    properties: [
      {
        displayName: 'Trigger On', name: 'event', type: 'options', default: 'technology.added',
        noDataExpression: true, required: true,
        options: [
          { name: 'Lead List Ready', value: 'lead_list.ready', description: 'A full Workspace lead list export finishes' },
          { name: 'New Matching Website', value: 'website.matched', description: 'A new website appears when a saved list is exported again with the Website column' },
          { name: 'Technology Added', value: 'technology.added', description: 'A new technology is confirmed on a watched site' },
          { name: 'Technology Removed', value: 'technology.removed', description: 'A removal is confirmed on a watched site' },
        ],
      },
      {
        displayName: 'Use a key with Allow workflow events enabled. The first poll starts from now. Testing reads the latest event without moving the cursor.',
        name: 'permissionNotice', type: 'notice', default: '',
      },
    ],
  };

  async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
    const type = String(this.getNodeParameter('event'));
    const state = this.getWorkflowStaticData('node');
    const source = type + ':' + (this.getNode().credentials?.wappalyzerApi?.id ?? '');
    const manual = this.getMode() === 'manual';
    const active = !manual && state.source === source && typeof state.cursor === 'string';
    this.declareBoundedPoll?.();
    // One page per tick bounds rate usage. Starting after an ID returns the oldest unseen rows first.
    const result = await request.call(this, 'events',
      active ? { type, limit: 100, after: state.cursor } : { type, limit: 1 });
    const items = result.items as IDataObject[];
    if (!Array.isArray(items) || items.some(item => item.type !== type || !item.id || typeof item.id !== 'string')) {
      throw new NodeOperationError(this.getNode(), 'Unexpected Wappalyzer event page');
    }
    if (manual) return items.length ? [items.map(json => ({ json }))] : null;
    if (!active) {
      state.source = source;
      state.cursor = items[0]?.id ?? '0';
      return null;
    }
    if (!items.length) return null;
    let cursor = String(state.cursor);
    for (const item of items) {
      if (String(item.id) <= cursor) throw new NodeOperationError(this.getNode(), 'Unexpected Wappalyzer event order');
      cursor = String(item.id);
    }
    state.cursor = cursor;
    return [items.map(json => ({ json }))];
  }
}
