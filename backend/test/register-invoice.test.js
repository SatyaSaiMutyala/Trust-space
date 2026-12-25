/*
 * Register invoice: what this server adds to a call to AIMS, who may use it, and what it says when AIMS refuses or is
 * away. AIMS is a small stand-in server.   npm test
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

let mongo, server, aims, base, token, env, User, answer = [200, { ok: true }]
const seen = []

before(async () => {
  aims = http.createServer(async (q, s) => {
    const chunks = []; for await (const c of q) chunks.push(c)
    const form = q.method === 'POST' ? await new Response(Buffer.concat(chunks), { headers: { 'Content-Type': q.headers['content-type'] } }).formData() : null
    seen.push({ url: q.url, key: q.headers['x-api-key'], form })
    s.writeHead(answer[0], { 'Content-Type': 'application/json' }); s.end(JSON.stringify(answer[1]))
  })
  await new Promise(r => aims.listen(0, '127.0.0.1', r))
  mongo = await MongoMemoryServer.create()
  Object.assign(process.env, { MONGODB_URI: mongo.getUri('truspace'), STORAGE_DRIVER: 'local', MAIL_HOST: '', FIREBASE_ADMIN_FILE: '' })
  ;({ env } = await import('../src/config/env.js'))
  ;({ User } = await import('../src/models/auth.js'))
  Object.assign(env.registerInvoice, { url: `http://127.0.0.1:${aims.address().port}`, key: 'the-key' })
  const { connectDb } = await import('../src/config/db.js')
  const { seed } = await import('../src/seed/seed.js')
  const { default: app } = await import('../src/app.js')
  await connectDb(process.env.MONGODB_URI)
  await seed()
  await new Promise(r => { server = app.listen(0, r) })
  base = `http://127.0.0.1:${server.address().port}/api`
  const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'admin@trustlab.example', password: 'Trust@1234' }) })
  token = (await r.json()).data.accessToken
})
after(async () => { server?.close(); aims?.close(); await mongoose.disconnect(); await mongo?.stop() })

const auth = () => ({ Authorization: 'Bearer ' + token })
const get = async (p, headers = auth()) => { const r = await fetch(base + '/register-invoice' + p, { headers }); return { status: r.status, body: await r.json() } }
const send = async files => {
  const f = new FormData(); f.append('id', 'abc123abc123'); f.append('data', '{"invNo":"A-1"}'); f.append('source', 'other'); f.append('by', 'Someone Else')
  for (const [name, text] of files) f.append('files[]', new Blob([text], { type: 'application/pdf' }), name)
  const r = await fetch(base + '/register-invoice/submit', { method: 'POST', headers: auth(), body: f }); return { status: r.status, body: await r.json() }
}

test('an invoice goes to AIMS with the key, the source and the signed-in name', async () => {
  answer = [200, { ok: true, no: 'SO/26-27/00001' }]; seen.length = 0
  const r = await send([['bill.pdf', '%PDF-1.4'], ['job card.pdf', '%PDF-1.4 2']])
  assert.deepEqual([r.status, r.body.no], [200, 'SO/26-27/00001'])
  const { url, key, form } = seen[0]
  assert.deepEqual([url, key, form.get('source'), form.get('id'), form.get('data')], ['/api/export/invoices/submit/', 'the-key', 'trustspace', 'abc123abc123', '{"invNo":"A-1"}'])
  assert.ok(form.get('by') && form.get('by') !== 'Someone Else')
  assert.deepEqual(form.getAll('files').map(f => f.name), ['bill.pdf', 'job card.pdf'])
  assert.equal(await form.getAll('files')[1].text(), '%PDF-1.4 2')
})

test('only an administrator can delete an invoice', async () => {
  const del = async h => { const r = await fetch(base + '/register-invoice/delete', { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ no: 'SO/1', source: 'other', by: 'Someone Else' }) }); return { status: r.status, body: await r.json() } }
  answer = [200, { ok: true, no: 'SO/1' }]; seen.length = 0
  assert.equal((await del({})).status, 401)
  await User.updateOne({ email: 'admin@trustlab.example' }, { role: 'staff' })
  try { assert.equal((await del(auth())).status, 403) } finally { await User.updateOne({ email: 'admin@trustlab.example' }, { role: 'admin' }) }
  assert.equal(seen.length, 0)
  assert.equal((await del(auth())).status, 200)
  const { url, key, form } = seen[0]
  assert.deepEqual([url, key, form.get('source'), form.get('no')], ['/api/export/invoices/delete/', 'the-key', 'trustspace', 'SO/1'])
  assert.ok(form.get('by') && form.get('by') !== 'Someone Else')
  answer = [409, { ok: false, error: 'SO/1 cannot be deleted' }]
  assert.deepEqual([(await del(auth())).status, (await del(auth())).body.error], [409, 'SO/1 cannot be deleted'])
})

test('an invoice without a readable file is not sent', async () => {
  seen.length = 0
  assert.equal((await send([])).status, 422)
  assert.equal((await send([['bill.pdf', '']])).status, 422)
  assert.equal(seen.length, 0)
})

test('AIMS reasons reach the user, but a key problem is not a sign-in problem', async () => {
  answer = [400, { error: 'PO/1 has 300 left' }]
  assert.deepEqual(await get('/pos?provider=ABC'), { status: 400, body: { error: 'PO/1 has 300 left' } })
  answer = [401, { error: 'Invalid API key' }]
  assert.equal((await get('/masters')).status, 502)
})

test('the list is only this application’s, and staff access follows the module', async () => {
  answer = [200, { ok: true, rows: [] }]; seen.length = 0
  assert.equal((await get('/list?source=other&limit=9999')).status, 200)
  const q = new URL(seen[0].url, 'http://x').searchParams
  assert.deepEqual([q.get('source'), q.get('limit')], ['trustspace', '200'])
  assert.equal((await get('/list', {})).status, 401)
  const me = await User.findOne({ role: 'admin' }).lean()
  try {
    await User.updateOne({ _id: me._id }, { role: 'staff', perms: { register: 'view' } })
    assert.equal((await get('/list')).status, 200)
    assert.equal((await send([['bill.pdf', 'x']])).status, 403)
    await User.updateOne({ _id: me._id }, { perms: { register: 'none' } })
    assert.equal((await get('/list')).status, 403)
    await User.updateOne({ _id: me._id }, { role: 'owner' })
    assert.equal((await get('/list')).status, 403)
  } finally { await User.updateOne({ _id: me._id }, { role: 'admin', perms: {} }) }
})

test('no answer and no key are said plainly', async () => {
  const { url, key } = env.registerInvoice
  try {
    env.registerInvoice.url = 'http://127.0.0.1:1'
    const r = await send([['bill.pdf', 'x']])
    assert.deepEqual([r.status, r.body.unsure], [504, true])
    env.registerInvoice.key = ''
    assert.equal((await get('/masters')).status, 503)
  } finally { Object.assign(env.registerInvoice, { url, key }) }
})
