const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const pkg = require('./package.json')
const { Wappalyzer } = require('./dist/nodes/Wappalyzer/Wappalyzer.node')
const { WappalyzerTrigger } = require('./dist/nodes/Wappalyzer/WappalyzerTrigger.node')
const { WappalyzerApi } = require('./dist/credentials/WappalyzerApi.credentials')

function mock(parameters, answer) {
  const calls = []
  const state = {}
  const node = { id: 'test-1234', name: 'Wappalyzer', type: pkg.name + '.wappalyzer',
    typeVersion: 1, parameters: {}, credentials: { wappalyzerApi: { id: 'a' } } }
  let manual = false
  const ctx = {
    getInputData: () => parameters.map(() => ({ json: {} })),
    getNode: () => node,
    getExecutionId: () => 'exec1',
    evaluateExpression: (expression) => {
      assert.equal(expression, '{{$runIndex}}')
      return 0
    },
    getNodeParameter: (name, i = 0, fallback) => parameters[i][name] ?? fallback,
    getMode: () => manual ? 'manual' : 'trigger',
    getWorkflowStaticData: scope => { assert.equal(scope, 'node'); return state },
    continueOnFail: () => false,
    helpers: {
      httpRequestWithAuthentication: async (auth, options) => {
        assert.equal(auth, 'wappalyzerApi')
        assert.equal(new URL(options.url).origin, 'https://api.wappalyzer.com')
        assert.equal(options.disableFollowRedirect, true)
        calls.push(options)
        return { statusCode: 200, ...await answer(options) }
      },
    },
  }
  return { ctx, state, node, calls, manual: value => { manual = value },
    run: () => new Wappalyzer().execute.call(ctx), poll: () => new WappalyzerTrigger().poll.call(ctx) }
}

test('packaged manifest, themed marks and free credential test', () => {
  const cred = new WappalyzerApi()
  assert.equal(cred.test.request.url, '/v3/credits/balance')
  assert.equal(cred.properties[0].typeOptions.password, true)
  assert.equal(cred.authenticate.properties.headers.Authorization, '=Bearer {{$credentials.apiKey}}')
  assert.equal(pkg.dependencies, undefined)
  for (const file of [...pkg.n8n.nodes, ...pkg.n8n.credentials]) {
    const [Node] = Object.values(require('./' + file))
    const instance = new Node()
    const icon = (instance.description ?? instance).icon
    for (const name of Object.values(icon)) {
      const path = join(__dirname, file, '..', name.replace('file:', ''))
      assert.match(readFileSync(path, 'utf8'), /<svg /)
    }
  }
})

test('pairs all items, preserves categories and uses deterministic per-item request references', async () => {
  const rows = [
    { operation: 'lookup', website: ' store.example ', options: { sets: ['company'] } },
    { operation: 'lookup', website: 'blog.example', options: { live: true } },
    { operation: 'verify', email: 'sales@store.example', options: { reference: 'crm-event-234' } },
    { operation: 'resolve', company: 'Example Store' },
    { operation: 'resolve', company: 'Unknown' },
  ]
  const f = mock(rows, ({ body }) => {
    if (body.emails) return { body: { items: [{ email: body.emails[0], status: 'valid' }] } }
    if (body.name) return { body: { match: body.name === 'Unknown' ? null : { host: 'store.example' } } }
    return { body: { items: [{ status: 'ok', company: { name: 'Example Store' },
      technologies: [{ name: 'Shopify', categories: [{ name: 'Ecommerce' }] }, { name: 'Vue' }] }] } }
  })
  const [out] = await f.run()
  assert.deepEqual(out.map(x => x.pairedItem.item), [0, 1, 2, 3, 4])
  assert.equal(out[0].json.technologies[0].categories[0].name, 'Ecommerce')
  assert.equal(out[0].json.technologyNames, 'Shopify, Vue')
  assert.equal(out[2].json.status, 'valid')
  assert.equal(out[3].json.host, 'store.example')
  assert.equal(out[4].json.status, 'not_found')
  assert.deepEqual(f.calls[0].body, { targets: ['store.example'], sets: ['company'] })
  assert.deepEqual(f.calls[1].body, { targets: ['blog.example'], sets: [], mode: 'live', recursive: false })
  assert.equal(f.calls[0].headers['Idempotency-Key'], 'n8n:exec1:test-1234:0:lookup:0')
  assert.equal(f.calls[2].headers['Idempotency-Key'], 'crm-event-234')
  assert.equal(new Set(f.calls.map(c => c.headers['Idempotency-Key'])).size, 5)
  await f.run()
  assert.deepEqual(f.calls.slice(0, 5), f.calls.slice(5))
  f.ctx.evaluateExpression = () => 1
  await f.run()
  assert.equal(f.calls[10].headers['Idempotency-Key'], 'n8n:exec1:test-1234:1:lookup:0')
  assert.equal(f.calls[12].headers['Idempotency-Key'], 'crm-event-234')
})

test('does not disclose credentials or raw transport errors, handles continue-on-fail and validates inputs', async () => {
  const f = mock([{ operation: 'verify', email: 'a@store.example' }, { operation: 'verify', email: ' ' }],
    () => { throw Error('Bearer private-secret') })
  await assert.rejects(f.run(), e => !JSON.stringify(e).includes('private-secret') && /Wappalyzer/.test(e.message))
  f.ctx.continueOnFail = () => true
  const [out] = await f.run()
  assert.equal(out.length, 2)
  assert.ok(!JSON.stringify(out).includes('private-secret'))
  assert.equal(f.calls.length, 2)
  const bad = mock([{ operation: 'lookup', website: 'store.example', options: { reference: 'short' } }], () => assert.fail())
  await assert.rejects(bad.run(), /reference/)
  assert.equal(bad.calls.length, 0)
})

for (const type of ['technology.added', 'technology.removed', 'website.matched', 'lead_list.ready']) {
  test(type + ' starts now, isolates manual tests and drains the backlog oldest first', async () => {
    let rows = [{ id: '001', type }]
    const f = mock([{ event: type }], ({ qs, method }) => {
      assert.equal(method, 'GET')
      assert.equal(qs.type, type)
      return { body: { items: (qs.after ? rows.filter(r => r.id > qs.after) : rows.slice(-1)).slice(0, qs.limit) } }
    })
    assert.equal(await f.poll(), null)
    assert.equal(f.state.cursor, '001')
    rows = Array.from({ length: 107 }, (_, i) => ({ id: String(i + 1).padStart(3, '0'), type }))
    f.manual(true)
    assert.equal((await f.poll())[0][0].json.id, '107')
    assert.equal(f.state.cursor, '001')
    f.manual(false)
    assert.equal((await f.poll())[0].length, 100)
    assert.equal(f.state.cursor, '101')
    assert.equal((await f.poll())[0].length, 6)
    assert.equal(await f.poll(), null)
    f.node.credentials.wappalyzerApi.id = 'b'
    rows = []
    assert.equal(await f.poll(), null)
    assert.equal(f.state.cursor, '0')
    rows = [{ type, id: '101' }]
    assert.equal((await f.poll())[0][0].json.id, '101')
  })
}

test('no cursor advance on denied access or a malformed page', async () => {
  const f = mock([{ event: 'website.matched' }], () => ({ statusCode: 403 }))
  await assert.rejects(f.poll(), /Allow workflow events/)
  assert.deepEqual(f.state, {})
  const g = mock([{ event: 'technology.added' }], () => ({ body: { items: [{ id: '1', type: 'technology.removed' }] } }))
  await assert.rejects(g.poll(), /Unexpected/)
  assert.deepEqual(g.state, {})
})
