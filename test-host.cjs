// Optional test of the packed private node with a separate installation of n8n-core.
// The in-memory, inactive fixtures never start an n8n server or save a workflow.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { existsSync, mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: pause } = require('node:timers/promises')
const { name } = require('./package.json')

test('n8n loads the packed connector and executes actions and polls against the sandbox', {
  skip: !process.env.N8N_TEST_HOST && 'Set N8N_TEST_HOST to a disposable installation, as described in README.md',
}, async t => {
  const home = mkdtempSync(join(tmpdir(), 'wappalyzer-n8n-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  process.env.N8N_USER_FOLDER = home
  process.env.N8N_DIAGNOSTICS_ENABLED = 'false'
  const host = resolve(process.env.N8N_TEST_HOST)
  const fromHost = createRequire(join(host, 'package.json'))
  const { PackageDirectoryLoader, PollContext, ExecuteContext } = fromHost('n8n-core')
  const { Workflow, Expression } = fromHost('n8n-workflow')
  Expression.registerLegacyEvaluator(fromHost('@n8n/tournament').Tournament)
  const dir = join(host, 'node_modules', name)
  const loader = new PackageDirectoryLoader(dir)
  await loader.loadAll()
  assert.deepEqual(Object.keys(loader.nodeTypes).sort(), ['wappalyzer', 'wappalyzerTrigger'])
  assert.deepEqual(Object.keys(loader.credentialTypes), ['wappalyzerApi'])
  for (const item of [...loader.types.nodes, ...loader.types.credentials]) {
    for (const variant of ['light', 'dark']) {
      assert.ok(existsSync(join(dir, item.iconUrl[variant].replace('icons/' + name + '/', ''))))
    }
  }
  const nodeTypes = {
    getByName: type => loader.getNode(type.split('.').pop()).type,
    getByNameAndVersion: type => loader.getNode(type.split('.').pop()).type,
    getKnownTypes: () => ({}),
  }
  const ids = []
  // Supply only a synthetic credential. Use the host's HTTP transport and expression engine.
  const sandboxKey = 'sandbox_n8n_example'
  const extra = {
    executionId: 'host-test', timezone: 'UTC',
    credentialsHelper: {
      isCredentialUsableByNode: (type, node) => type === 'wappalyzerApi' &&
        loader.nodesByCredential[type].some(n => name + '.' + n === node),
      getParentTypes: () => [],
      getCredentialsProperties: () => loader.types.credentials[0].properties,
      getDecrypted: async () => ({ apiKey: sandboxKey }),
      async preAuthentication() {},
      async runPreAuthentication() {},
      async authenticate(credentials, type, options) {
        assert.equal(type, 'wappalyzerApi')
        assert.equal(credentials.apiKey, sandboxKey)
        assert.match(options.url, /^https:\/\/api\.wappalyzer\.com\/v3\/(events|lookups|verify|companies\/resolve)$/)
        const template = loader.types.credentials[0].authenticate.properties.headers.Authorization
        assert.equal(template, '=Bearer {{$credentials.apiKey}}')
        options.headers = { ...options.headers, Authorization: 'Bearer ' + sandboxKey }
        if (options.method === 'POST') ids.push(options.headers['Idempotency-Key'])
        return options
      },
    },
  }
  function fixture(type, parameters) {
    const node = {
      id: 'test-1', name: 'Sandbox', type: name + '.' + type, typeVersion: 1, parameters,
      credentials: { wappalyzerApi: { id: 'sample', name: 'Wappalyzer sample' } }, position: [0, 0],
    }
    const workflow = new Workflow({ id: 'sample', active: false, connections: {}, nodes: [node], nodeTypes })
    return { workflow, node, impl: loader.getNode(type).type }
  }

  for (const parameters of [
    { operation: 'lookup', website: 'store.example' },
    { operation: 'resolve', company: 'Example Store' },
    { operation: 'verify', email: 'sales@store.example' },
  ]) {
    const { workflow, node, impl } = fixture('wappalyzer', parameters)
    const input = [{ json: {} }]
    const data = { main: [input] }
    const run = { startData: {}, resultData: { runData: {} }, executionData: {
      contextData: {}, nodeExecutionStack: [], waitingExecution: {}, waitingExecutionSource: {},
    } }
    const ctx = new ExecuteContext(workflow, node, extra, 'manual', run, 0, input, data, { node, data, source: null }, [])
    const [[item]] = await impl.execute.call(ctx)
    assert.equal(item.pairedItem.item, 0)
    assert.equal(ids.at(-1), 'n8n:host-test:test-1:0:' + parameters.operation + ':0')
    if (parameters.operation === 'lookup') assert.match(item.json.technologyNames, /Shopify/)
    if (parameters.operation === 'resolve') assert.equal(item.json.host, 'store.example')
    if (parameters.operation === 'verify') assert.equal(item.json.status, 'valid')
    await pause(600)
  }
  assert.equal(ids.length, 3)
  for (const event of ['technology.added', 'technology.removed', 'website.matched', 'lead_list.ready']) {
    const { node, workflow, impl } = fixture('wappalyzerTrigger', { event })
    assert.equal(workflow.getPollNodes().length, 1)
    const cursor = {}
    async function poll(mode) {
      await pause(600)
      return impl.poll.call(new PollContext(workflow, node, extra, mode, 'activate',
        undefined, undefined, undefined, undefined, () => cursor))
    }
    const [[{ json }]] = await poll('manual')
    assert.equal(json.type, event)
    assert.equal(json.sandbox, true)
    assert.deepEqual(cursor, {})
    assert.equal(await poll('trigger'), null)
    assert.equal(cursor.cursor, json.id)
    assert.equal(await poll('trigger'), null)
    assert.equal(cursor.cursor, json.id)
  }
})
