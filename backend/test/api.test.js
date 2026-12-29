/*
 * API tests against an in-memory MongoDB seeded with the sample portfolio.
 *   npm test
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

let mongo, server, base, token

before(async () => {
  mongo = await MongoMemoryServer.create()
  process.env.MONGODB_URI = mongo.getUri('truspace')
  process.env.STORAGE_DRIVER = 'local' // tests never touch AWS; the S3 test injects its own client
  process.env.MAIL_HOST = '' // tests never send mail: it is kept in the mailer's outbox
  process.env.FIREBASE_ADMIN_FILE = '' // tests never send pushes: they are kept in push.js `sent`
  process.env.UPLOAD_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'truspace-uploads-'))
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

after(async () => {
  server?.close()
  await mongoose.disconnect()
  await mongo?.stop()
  await fs.rm(process.env.UPLOAD_DIR, { recursive: true, force: true })
})

const call = async (method, url, body, auth = token) => {
  const headers = { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(auth ? { Authorization: 'Bearer ' + auth } : {}) }
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined })
  return { status: res.status, body: await res.json() }
}
const assertEnvelope = r => {
  assert.equal(typeof r.body.message, 'string')
  assert.ok(r.body.message.length > 3, 'message should be human readable')
  assert.equal(r.body.success, r.status < 400)
}

test('health reports database connected', async () => {
  const r = await call('GET', '/health')
  assert.equal(r.status, 200); assertEnvelope(r)
  assert.equal(r.body.data.db, 'connected')
})

test('every resource lists with pagination and a message', async () => {
  for (const p of ['properties', 'owners', 'leases', 'invoices', 'tickets', 'messages', 'inspections', 'sites', 'reqs', 'partners', 'tds', 'people']) {
    const r = await call('GET', `/${p}`)
    assert.equal(r.status, 200, p); assertEnvelope(r)
    assert.ok(Array.isArray(r.body.data))
    assert.deepEqual(Object.keys(r.body.pagination).sort(), ['hasNext', 'hasPrev', 'limit', 'page', 'total', 'totalPages'])
  }
})

test('pagination: page and limit', async () => {
  const r = await call('GET', '/invoices?page=2&limit=10')
  assert.equal(r.status, 200)
  assert.equal(r.body.data.length, 10)
  assert.equal(r.body.pagination.total, 60)
  assert.equal(r.body.pagination.totalPages, 6)
  assert.equal(r.body.pagination.hasPrev, true)
  assert.match(r.body.message, /60 invoices found · showing 11–20\./)
  const last = await call('GET', '/invoices?page=6&limit=10')
  assert.equal(last.body.data.length, 10)
  assert.equal(last.body.pagination.hasNext, false)
  const past = await call('GET', '/invoices?page=9&limit=10')
  assert.equal(past.body.data.length, 0)
  assert.match(past.body.message, /Page 9 is past the end/)
})

test('search is partial and case-insensitive', async () => {
  const r = await call('GET', '/properties?search=noida')
  assert.equal(r.body.pagination.total, 1)
  assert.equal(r.body.data[0].code, 'NOI-ZRL-01')
  assert.equal(r.body.message, '1 property found for “noida”.')
  const none = await call('GET', '/properties?search=zzz')
  assert.equal(none.body.message, 'No properties match “zzz”.')
})

test('filters, multi-value filters, date range and sort', async () => {
  const paid = await call('GET', '/invoices?status=Paid&limit=100')
  assert.ok(paid.body.data.every(i => i.status === 'Paid'))
  const multi = await call('GET', '/invoices?status=Submitted,Verified&limit=100')
  assert.ok(multi.body.data.every(i => ['Submitted', 'Verified'].includes(i.status)))
  assert.ok(multi.body.data.some(i => i.status === 'Verified') && multi.body.data.some(i => i.status === 'Submitted'))
  const p1 = await call('GET', '/tickets?propertyId=p1&priority=P1')
  assert.equal(p1.body.data.length, 1)
  const bool = await call('GET', '/owners?bankPending=true')
  assert.deepEqual(bool.body.data.map(o => o.id), ['o4'])
  const sorted = await call('GET', '/properties?sort=area&order=desc&limit=3')
  assert.deepEqual(sorted.body.data.map(p => p.id), ['p1', 'p2', 'p3'])
  const all = (await call('GET', '/invoices?limit=100')).body.data.map(i => i.date).sort()
  const from = all[Math.floor(all.length / 2)]
  const ranged = await call('GET', `/invoices?from=${from}&limit=100`)
  assert.ok(ranged.body.data.length > 0 && ranged.body.data.every(i => i.date >= from))
})

test('bad query params get readable errors', async () => {
  const r = await call('GET', '/properties?page=0')
  assert.equal(r.status, 400); assertEnvelope(r)
  assert.equal(r.body.message, '“page” must be a whole number of at least 1.')
  const b = await call('GET', '/owners?bankPending=maybe')
  assert.equal(b.body.message, '“bankPending” must be true or false.')
  const d = await call('GET', '/invoices?from=yesterday')
  assert.equal(d.body.message, '“from” must be a date like 2026-04-01.')
})

test('get one, and not found', async () => {
  const r = await call('GET', '/leases/l1')
  assert.equal(r.status, 200)
  assert.equal(r.body.message, 'Lease “TDPL-FAC-LSE-001” loaded.')
  assert.equal(r.body.data.id, 'l1')
  const nf = await call('GET', '/leases/nope')
  assert.equal(nf.status, 404); assertEnvelope(nf)
  assert.equal(nf.body.message, 'No lease found with id “nope”. It may have been deleted.')
})

test('create validates required fields, links and uniqueness', async () => {
  const empty = await call('POST', '/properties', {})
  assert.equal(empty.status, 400)
  assert.match(empty.body.message, /^Please fix 4 fields: Property name is required; Site code is required;/)
  assert.equal(empty.body.errors.name, 'Property name is required')
  const badRef = await call('POST', '/properties', { name: 'X', code: 'X-1', address: 'A', city: 'Hyd', ownerId: 'o99' })
  assert.equal(badRef.status, 400)
  assert.equal(badRef.body.message, 'Owner “o99” does not exist, so this property can’t be linked to it.')
  const dup = await call('POST', '/properties', { name: 'X', code: 'HYD-BGP-01', address: 'A', city: 'Hyd' })
  assert.equal(dup.status, 409)
  assert.equal(dup.body.message, 'Site code “HYD-BGP-01” is already used by Property “Begumpet HQ & National Reference Lab”.')
  const badEnum = await call('POST', '/tickets', { no: 'TKT-9', propertyId: 'p1', title: 'Leak', priority: 'P9' })
  assert.equal(badEnum.body.message, 'Priority must be one of: P1, P2, P3, P4.')
  const badNum = await call('POST', '/leases', { ref: 'L-X', propertyId: 'p1', start: '2026-01-01', end: '2027-01-01', rent: 'abc' })
  assert.equal(badNum.body.message, 'Monthly rent must be a number.')
  const okc = await call('POST', '/properties', { name: 'Kondapur CC', code: 'HYD-KDP-CC', address: 'Plot 88', city: 'Hyderabad', ownerId: 'o1' })
  assert.equal(okc.status, 201)
  assert.equal(okc.body.message, 'Property “Kondapur CC” created.')
  assert.ok(okc.body.data.id && okc.body.data.createdAt)
})

test('PUT creates or replaces (the app’s save), PATCH updates', async () => {
  const c = await call('PUT', '/partners/pa9', { name: 'Test Partner', status: 'Prospect' })
  assert.equal(c.status, 201); assert.equal(c.body.message, 'Franchise partner “Test Partner” created.')
  const u = await call('PUT', '/partners/pa9', { name: 'Test Partner LLP', status: 'Active' })
  assert.equal(u.status, 200); assert.equal(u.body.message, 'Franchise partner “Test Partner LLP” updated.')
  assert.equal(u.body.data.createdAt, c.body.data.createdAt)
  const p = await call('PATCH', '/partners/pa9', { city: 'Warangal' })
  assert.equal(p.status, 200)
  assert.equal(p.body.data.name, 'Test Partner LLP'); assert.equal(p.body.data.city, 'Warangal')
  const badPatch = await call('PATCH', '/partners/pa9', { status: 'Gone' })
  assert.equal(badPatch.status, 400)
  const emptyPatch = await call('PATCH', '/partners/pa9', {})
  assert.equal(emptyPatch.body.message, 'Nothing to update — send the franchise partner fields to change.')
})

test('deleting moves a record to Trash; it can be restored or deleted permanently', async () => {
  const made = await call('POST', '/tickets', { no: 'TKT-TEST-1', propertyId: 'p1', title: 'Trash test ticket', category: 'Other', priority: 'P4', status: 'Open', raisedBy: 'test' })
  assert.equal(made.status, 201, made.body.message); const id = made.body.data.id
  let r = await call('DELETE', `/tickets/${id}`); assert.equal(r.status, 200); assert.match(r.body.message, /moved to Trash/)
  assert.equal((await call('GET', `/tickets/${id}`)).status, 404, 'hidden from get')
  assert.ok(!(await call('GET', '/tickets?limit=100&search=Trash test')).body.data.some(t => t.id === id), 'hidden from lists')
  r = await call('GET', '/trash'); assert.equal(r.status, 200); assertEnvelope(r)
  const cat = r.body.data.categories.find(c => c.resource === 'tickets'); assert.ok(cat && cat.items.some(i => i.id === id && i.label && i.deletedAt && i.sub))
  r = await call('POST', `/trash/tickets/${id}/restore`); assert.equal(r.status, 200); assert.match(r.body.message, /restored/)
  assert.equal((await call('GET', `/tickets/${id}`)).status, 200, 'back after restore')
  await call('DELETE', `/tickets/${id}`)
  r = await call('DELETE', `/trash/tickets/${id}`); assert.equal(r.status, 200); assert.match(r.body.message, /deleted permanently/)
  assert.equal((await call('GET', `/trash/tickets/${id}/restore`)).status, 404)
  assert.ok(!(await call('GET', '/trash')).body.data.categories.some(c => c.items.some(i => i.id === id)))
  // owners only see their own trashed records; only admins may empty the Trash
  const { accessToken: o1 } = await tokenFor('sr.kondapalli@example.com')
  assert.equal((await call('GET', '/trash', undefined, o1)).status, 200)
  const { accessToken: staff } = await tokenFor('facilities@trustlab.example')
  assert.equal((await call('DELETE', '/trash', undefined, staff)).status, 403)
})

test('delete is blocked while dependents exist, then succeeds', async () => {
  const blocked = await call('DELETE', '/properties/p1')
  assert.equal(blocked.status, 409); assertEnvelope(blocked)
  assert.match(blocked.body.message, /^Property “Begumpet HQ & National Reference Lab” can’t be deleted because it still has 1 lease and 2 tickets and 18 invoices\./)
  const del = await call('DELETE', '/partners/pa9')
  assert.equal(del.status, 200); assert.equal(del.body.message, 'Franchise partner “Test Partner LLP” moved to Trash.')
  const gone = await call('DELETE', '/partners/pa9')
  assert.equal(gone.status, 404)
})

test('invalid JSON and unknown routes get readable messages', async () => {
  const res = await fetch(base + '/owners', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: '{bad' })
  const body = await res.json()
  assert.equal(res.status, 400)
  assert.equal(body.message, 'The request body is not valid JSON. Please check the data and try again.')
  const nr = await call('GET', '/nothing-here')
  assert.equal(nr.status, 404)
  assert.equal(nr.body.message, 'There is no API at GET /api/nothing-here. Check the address and method.')
})

test('asset upload, list, fetch file, delete; type and size checks', async () => {
  const fd = new FormData()
  fd.append('file', new Blob([Buffer.from('%PDF-1.4 test')], { type: 'application/pdf' }), 'lease.pdf')
  let res = await fetch(base + '/assets', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: fd })
  let body = await res.json()
  assert.equal(res.status, 201); assert.equal(body.message, 'PDF “lease.pdf” uploaded.')
  const { id, url } = body.data
  const file = await fetch(base.replace('/api', '') + url, { headers: { Authorization: 'Bearer ' + token } })
  assert.equal(file.status, 200)
  const list = await call('GET', '/assets?search=lease&type=pdf')
  assert.equal(list.body.pagination.total, 1); assert.equal(list.body.message, '1 file found for “lease”.')

  const bad = new FormData()
  bad.append('file', new Blob(['x'], { type: 'application/zip' }), 'a.zip')
  res = await fetch(base + '/assets', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: bad }); body = await res.json()
  assert.equal(res.status, 415); assert.equal(body.code, 'unsupported_type')
  assert.equal(body.message, '“a.zip” can’t be uploaded — only photos, videos and PDF files are allowed.')

  const big = new FormData()
  big.append('file', new Blob([Buffer.alloc(21 * 1024 * 1024)], { type: 'video/mp4' }), 'big.mp4')
  res = await fetch(base + '/assets', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: big }); body = await res.json()
  assert.equal(res.status, 413); assert.equal(body.code, 'too_large')

  const del = await call('DELETE', `/assets/${id}`)
  assert.equal(del.body.message, 'File “lease.pdf” deleted.')
  const gone = await fetch(base.replace('/api', '') + url, { headers: { Authorization: 'Bearer ' + token } })
  assert.equal(gone.status, 404)
})

test('S3 storage: upload to bucket “trust-space”, signed download link, delete, readable errors', async () => {
  const { S3Client } = await import('@aws-sdk/client-s3')
  const { createS3Storage, setStorage, storage } = await import('../src/storage/index.js')
  const sent = []
  let fail = null
  const client = new S3Client({ region: 'ap-south-1', credentials: { accessKeyId: 'AKIATEST', secretAccessKey: 'secret' } })
  client.send = async cmd => { if (fail) throw fail; sent.push({ op: cmd.constructor.name, input: cmd.input }); return {} }
  const local = storage()
  setStorage(createS3Storage({ bucket: 'trust-space', region: 'ap-south-1', client }))
  try {
    const fd = new FormData()
    fd.append('file', new Blob([Buffer.from('jpegdata')], { type: 'image/jpeg' }), 'Front View.JPG')
    let res = await fetch(base + '/assets', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: fd })
    let body = await res.json()
    assert.equal(res.status, 201); assert.equal(body.message, 'Photo “Front View.JPG” uploaded.')
    assert.equal(body.data.storage, 's3'); assert.equal(body.data.bucket, 'trust-space')
    assert.match(body.data.key, /^uploads\/\d{4}\/\d{2}\/[a-z0-9]+\.jpg$/)
    const put = sent.find(s => s.op === 'PutObjectCommand')
    assert.equal(put.input.Bucket, 'trust-space'); assert.equal(put.input.Key, body.data.key); assert.equal(put.input.ContentType, 'image/jpeg')

    const id = body.data.id
    res = await fetch(base + `/assets/${id}/file`, { redirect: 'manual', headers: { Authorization: 'Bearer ' + token } })
    assert.equal(res.status, 302)
    const loc = res.headers.get('location')
    assert.match(loc, /trust-space/); assert.match(loc, /X-Amz-Signature=/); assert.ok(loc.includes(body.data.key.split('/').pop()))

    const one = await call('GET', `/assets/${id}`)
    assert.match(one.body.data.downloadUrl, /X-Amz-Signature=/)

    const del = await call('DELETE', `/assets/${id}`)
    assert.equal(del.body.message, 'File “Front View.JPG” deleted.')
    assert.equal(sent.at(-1).op, 'DeleteObjectCommand'); assert.equal(sent.at(-1).input.Bucket, 'trust-space')

    fail = Object.assign(new Error('Access Denied'), { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } })
    const fd2 = new FormData()
    fd2.append('file', new Blob(['x'], { type: 'application/pdf' }), 'a.pdf')
    res = await fetch(base + '/assets', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: fd2 }); body = await res.json()
    assert.equal(res.status, 502); assert.equal(body.code, 'storage_unavailable')
    assert.equal(body.message, 'TruSpace is not allowed to save files in the S3 bucket “trust-space”. Check the AWS access keys and the bucket permissions.')

    const h = await call('GET', '/health?storage=check')
    assert.equal(h.status, 503); assert.equal(h.body.data.storage.bucket, 'trust-space')
    fail = null
    const h2 = await call('GET', '/health?storage=check')
    assert.equal(h2.status, 200); assert.match(h2.body.message, /files are stored in S3 bucket “trust-space” \(access checked\)/)
  } finally { setStorage(local) }
})

/* ---------------- Authentication ---------------- */
const login = (body, headers = {}) => fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
const cookieOf = res => (res.headers.get('set-cookie') || '').split(';')[0]

test('data APIs require sign-in; health and unknown routes stay readable', async () => {
  const r = await call('GET', '/properties', undefined, null)
  assert.equal(r.status, 401); assert.equal(r.body.message, 'Please sign in to continue.')
  const bad = await call('GET', '/properties', undefined, 'not-a-token')
  assert.equal(bad.status, 401); assert.equal(bad.body.message, 'Your sign-in is not valid. Please sign in again.')
  assert.equal((await call('GET', '/health', undefined, null)).status, 200)
  assert.equal((await call('GET', '/nope', undefined, null)).status, 404)
})

test('login with email or mobile, wrong password messages, me', async () => {
  let res = await login({ login: '', password: '' }); let body = await res.json()
  assert.equal(res.status, 400); assert.equal(body.message, 'Enter your email or mobile number and Enter your password.')
  res = await login({ login: 'nobody@x.com', password: 'whatever1' }); body = await res.json()
  assert.equal(res.status, 401); assert.equal(body.message, 'The email or password is incorrect.')
  res = await login({ login: '9999999999', password: 'whatever1' }); body = await res.json()
  assert.equal(res.status, 401); assert.equal(body.message, 'The mobile number or password is incorrect.')
  res = await login({ login: '98480 11223', password: 'Trust@1234', remember: true }); body = await res.json()
  assert.equal(res.status, 200); assert.equal(body.message, 'Welcome back, Srinivasa.')
  assert.equal(body.data.user.role, 'owner'); assert.equal(body.data.user.ownerId, 'o1'); assert.equal(body.data.tokenType, 'Bearer')
  assert.equal(body.data.user.passwordHash, undefined)
  assert.match(res.headers.get('set-cookie'), /ts_refresh=.+HttpOnly/i)
  const me = await call('GET', '/auth/me', undefined, body.data.accessToken)
  assert.equal(me.body.message, 'Signed in as Srinivasa Rao Kondapalli.')
})

test('account locks after repeated wrong passwords; admin can unlock', async () => {
  let body
  for (let i = 1; i <= 5; i++) body = await (await login({ login: 'ln.pydi@example.com', password: 'wrong-pass1' })).json()
  assert.match(body.message, /^Too many failed attempts\. For your security the account is locked for 15 minutes/)
  const locked = await (await login({ login: 'ln.pydi@example.com', password: 'Trust@1234' })).json()
  assert.match(locked.message, /^Too many failed attempts\. Try again in 15 minutes/)
  const un = await call('POST', '/users/u-o3/unlock')
  assert.equal(un.body.message, 'Account “Lakshmi Narayana Pydi” unlocked. They can sign in again.')
  assert.equal((await login({ login: 'ln.pydi@example.com', password: 'Trust@1234' })).status, 200)
})

test('refresh rotates the cookie; logout ends the session and its access token', async () => {
  const res = await login({ login: 'facilities@trustlab.example', password: 'Trust@1234' })
  const { accessToken } = (await res.json()).data
  const c1 = cookieOf(res)
  const r1 = await fetch(base + '/auth/refresh', { method: 'POST', headers: { Cookie: c1 } })
  const b1 = await r1.json()
  assert.equal(r1.status, 200); assert.equal(b1.message, 'Session refreshed.')
  const c2 = cookieOf(r1); assert.notEqual(c2, c1)
  const reuse = await fetch(base + '/auth/refresh', { method: 'POST', headers: { Cookie: c1 } })
  assert.equal(reuse.status, 401) // the old refresh token no longer works
  const out = await fetch(base + '/auth/logout', { method: 'POST', headers: { Cookie: c2 } })
  assert.equal((await out.json()).message, 'You have been signed out.')
  const after = await call('GET', '/properties', undefined, accessToken)
  assert.equal(after.status, 401); assert.equal(after.body.message, 'Your session has ended. Please sign in again.')
  const noCookie = await (await fetch(base + '/auth/refresh', { method: 'POST' })).json()
  assert.equal(noCookie.message, 'Your session has ended. Please sign in again.')
})

test('forgot and reset password', async () => {
  const f = await call('POST', '/auth/forgot-password', { login: 'padma.g@example.com' }, null)
  assert.equal(f.status, 200)
  assert.equal(f.body.message, 'If an account exists for “padma.g@example.com”, we have sent a link to reset the password. The link works for 30 minutes.')
  const unknown = await call('POST', '/auth/forgot-password', { login: 'ghost@example.com' }, null)
  assert.equal(unknown.body.message, 'If an account exists for “ghost@example.com”, we have sent a link to reset the password. The link works for 30 minutes.')
  assert.equal(unknown.body.data, undefined)
  const weak = await call('POST', '/auth/reset-password', { token: f.body.data.devResetToken, password: 'short' }, null)
  assert.equal(weak.body.message, 'Use at least 8 characters for the password.')
  const r = await call('POST', '/auth/reset-password', { token: f.body.data.devResetToken, password: 'NewPass2026' }, null)
  assert.equal(r.body.message, 'Your password has been changed. Please sign in with the new password.')
  const again = await call('POST', '/auth/reset-password', { token: f.body.data.devResetToken, password: 'NewPass2026' }, null)
  assert.equal(again.body.message, 'This reset link is invalid or has expired. Please request a new one.')
  assert.equal((await login({ login: 'padma.g@example.com', password: 'Trust@1234' })).status, 401)
  assert.equal((await login({ login: 'padma.g@example.com', password: 'NewPass2026' })).status, 200)
})

test('change password keeps this session and ends others', async () => {
  const a = (await (await login({ login: 'vgupta.m@example.com', password: 'Trust@1234' })).json()).data.accessToken
  const b = (await (await login({ login: 'vgupta.m@example.com', password: 'Trust@1234' })).json()).data.accessToken
  const wrong = await call('POST', '/auth/change-password', { currentPassword: 'nope', newPassword: 'Better2026' }, a)
  assert.equal(wrong.body.message, 'Your current password is incorrect.')
  const changed = await call('POST', '/auth/change-password', { currentPassword: 'Trust@1234', newPassword: 'Better2026' }, a)
  assert.equal(changed.body.message, 'Your password has been changed. You were signed out on 1 other device.')
  assert.equal((await call('GET', '/auth/me', undefined, changed.body.data.accessToken)).status, 200)
  assert.equal((await call('GET', '/auth/me', undefined, b)).status, 401)
})

test('user management: search/pagination, roles, temporary passwords, permissions', async () => {
  const list = await call('GET', '/users?search=example&role=owner&page=1&limit=3')
  assert.equal(list.status, 200); assert.equal(list.body.data.length, 3)
  assert.match(list.body.message, /^8 accounts found for “example” · showing 1–3\.$/)
  assert.ok(list.body.data.every(u => u.passwordHash === undefined))

  const c = await call('POST', '/users', { name: 'Ravi Kumar', email: 'ravi@trustlab.example', role: 'staff' })
  assert.equal(c.status, 201)
  assert.equal(c.body.message, 'TrustLab staff account for Ravi Kumar created. Share the temporary password securely and ask them to change it after signing in.')
  assert.equal((await login({ login: 'ravi@trustlab.example', password: c.body.data.temporaryPassword })).status, 200)

  const dup = await call('POST', '/users', { name: 'X', email: 'ravi@trustlab.example', role: 'staff' })
  assert.equal(dup.status, 409); assert.equal(dup.body.message, 'The email ravi@trustlab.example is already used by the account “Ravi Kumar”.')
  const noOwner = await call('POST', '/users', { name: 'Y', email: 'y@example.com', role: 'owner' })
  assert.equal(noOwner.body.message, 'Choose the owner record this account belongs to.')

  const staffTok = (await (await login({ login: 'ravi@trustlab.example', password: c.body.data.temporaryPassword })).json()).data.accessToken
  const denied = await call('POST', '/users', { name: 'Z', email: 'z@trustlab.example', role: 'admin' }, staffTok)
  assert.equal(denied.status, 403); assert.equal(denied.body.message, 'Only administrators can create or change TrustLab staff and administrator accounts.')
  const ownerTok = (await (await login({ login: 'saikrupa@example.com', password: 'Trust@1234' })).json()).data.accessToken
  const ownerTry = await call('GET', '/users', undefined, ownerTok)
  assert.equal(ownerTry.status, 403); assert.equal(ownerTry.body.message, 'Only administrators and TrustLab staff can do this.')

  // editing an account, including a new password (which signs them out everywhere)
  const ed = await call('PATCH', `/users/${c.body.data.id}`, { name: 'Ravi K.', phone: '+91 90000 77777', password: 'Edited2026' })
  assert.equal(ed.status, 200, ed.body.message); assert.equal(ed.body.message, 'Account “Ravi K.” updated. Their password is changed and they have been signed out everywhere; share it securely.')
  assert.equal((await call('GET', '/auth/me', undefined, staffTok)).status, 401, 'old session is gone')
  assert.equal((await login({ login: 'ravi@trustlab.example', password: c.body.data.temporaryPassword })).status, 401, 'old password no longer works')
  assert.equal((await login({ login: '+91 90000 77777', password: 'Edited2026' })).status, 200, 'new password and edited mobile work')
  const weakEd = await call('PATCH', `/users/${c.body.data.id}`, { password: 'short' })
  assert.equal(weakEd.status, 400)
  const dis = await call('PATCH', '/users/u-o6', { status: 'disabled' })
  assert.equal(dis.body.message, 'Account “Sai Krupa Constructions” updated. They have been signed out and can no longer sign in.')
  assert.equal((await call('GET', '/auth/me', undefined, ownerTok)).status, 401)
  const blocked = await (await login({ login: 'saikrupa@example.com', password: 'Trust@1234' })).json()
  assert.equal(blocked.message, 'Your account is disabled. Contact TrustLab Facilities to restore access.')
})

/* ---------------- Role scope, computed filters, media links ---------------- */
const tokenFor = async email => (await (await login({ login: email, password: 'Trust@1234' })).json()).data

test('module access: staff get no access, view only or full per module; admins set it', async () => {
  const c = await call('POST', '/users', { name: 'Module Tester', email: 'modules@trustlab.example', role: 'staff', password: 'Trust@1234', perms: { tickets: 'view', tds: 'none', properties: 'none' } })
  assert.equal(c.status, 201)
  assert.deepEqual(c.body.data.perms, { tickets: 'view', tds: 'none', properties: 'none' })
  const bad = await call('PATCH', `/users/${c.body.data.id}`, { perms: { tickets: 'edit' } })
  assert.equal(bad.status, 400); assert.match(bad.body.message, /No access, View only or Full/)
  const s = (await tokenFor('modules@trustlab.example')).accessToken
  assert.equal((await call('GET', '/tickets', null, s)).status, 200) // view
  const w = await call('POST', '/tickets', { no: 'TKT-9001', propertyId: 'p1', title: 'Blocked', priority: 'P3' }, s)
  assert.equal(w.status, 403); assert.match(w.body.message, /view-only access to Repairs & tickets/)
  const n = await call('GET', '/tds', null, s)
  assert.equal(n.status, 403); assert.match(n.body.message, /don’t have access to TDS/)
  assert.equal((await call('GET', '/tds/report', null, s)).status, 403)
  assert.equal((await call('GET', '/properties', null, s)).status, 200) // names stay readable
  assert.equal((await call('PATCH', '/properties/p1', { notes: 'x' }, s)).status, 403)
  assert.equal((await call('GET', '/invoices', null, s)).status, 200) // untouched module: full
  // a staff member cannot change module access, not even their own
  assert.equal((await call('PATCH', `/users/${c.body.data.id}`, { perms: { tickets: 'full' } }, s)).status, 403)
  // admin opens it up again
  const up = await call('PATCH', `/users/${c.body.data.id}`, { perms: { tickets: 'full' } })
  assert.equal(up.status, 200)
  const s2 = (await tokenFor('modules@trustlab.example')).accessToken
  assert.equal((await call('POST', '/tickets', { no: 'TKT-9001', propertyId: 'p1', title: 'Allowed now', priority: 'P3' }, s2)).status, 201)
  assert.equal((await call('GET', '/tds', null, s2)).status, 200) // perms replaced as a whole: tds back to full
  await call('DELETE', `/users/${c.body.data.id}`)
})

test('owners only see and change their own premises and linked records', async () => {
  const { accessToken: t } = await tokenFor('accounts@meridian.example.com') // owner o2 → property p2
  const props = await call('GET', '/properties?limit=100', undefined, t)
  assert.deepEqual(props.body.data.map(p => p.id), ['p2'])
  assert.equal(props.body.message, '1 property found.')
  const inv = await call('GET', '/invoices?limit=100', undefined, t)
  assert.ok(inv.body.data.length > 0 && inv.body.data.every(i => i.propertyId === 'p2'))
  const owners = await call('GET', '/owners', undefined, t)
  assert.deepEqual(owners.body.data.map(o => o.id), ['o2'])
  assert.equal((await call('GET', '/sites', undefined, t)).body.pagination.total, 0)
  const other = await call('GET', '/leases/l1', undefined, t)
  assert.equal(other.status, 404)
  const sneaky = await call('PUT', '/tickets/tkx', { no: 'TKT-X1', propertyId: 'p1', title: 'Not mine', priority: 'P3' }, t)
  assert.equal(sneaky.status, 403); assert.equal(sneaky.body.message, 'You can only add or change tickets for your own premises.')
  const mine = await call('PUT', '/tickets/tky', { no: 'TKT-Y1', propertyId: 'p2', title: 'Shutter noise', priority: 'P3' }, t)
  assert.equal(mine.status, 201)
})

test('franchise partners see their premises, requirements and sites only', async () => {
  const { accessToken: t } = await tokenFor('medpoint@example.com') // partner pa2 → premises p7, req r9, site s7
  assert.deepEqual((await call('GET', '/properties', undefined, t)).body.data.map(p => p.id), ['p7'])
  assert.deepEqual((await call('GET', '/reqs', undefined, t)).body.data.map(r => r.id), ['r9'])
  assert.deepEqual((await call('GET', '/sites', undefined, t)).body.data.map(s => s.id), ['s7'])
  assert.deepEqual((await call('GET', '/partners', undefined, t)).body.data.map(p => p.id), ['pa2'])
})

test('computed filters: open and overdue invoices, open tickets', async () => {
  const today = new Date().toLocaleDateString('en-CA')
  const od = await call('GET', '/invoices?overdue=true&limit=100')
  assert.ok(od.body.data.length > 0)
  assert.ok(od.body.data.every(i => !['Paid', 'Rejected'].includes(i.status) && i.dueDate < today))
  const open = await call('GET', '/invoices?open=true&limit=100')
  assert.ok(open.body.data.every(i => !['Paid', 'Rejected'].includes(i.status)))
  const t = await call('GET', '/tickets?open=true&limit=100')
  assert.ok(t.body.data.length > 0 && t.body.data.every(x => !['Resolved', 'Closed'].includes(x.status)))
})

test('uploaded files open with a media token in the URL', async () => {
  const { mediaToken } = await tokenFor('admin@trustlab.example')
  assert.ok(mediaToken)
  const fd = new FormData()
  fd.append('file', new Blob([Buffer.from('%PDF-1.4')], { type: 'application/pdf' }), 'm.pdf')
  const up = await (await fetch(base + '/assets', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: fd })).json()
  const fileUrl = base.replace('/api', '') + up.data.url
  assert.equal((await fetch(fileUrl)).status, 401)
  assert.equal((await fetch(fileUrl + '?t=' + mediaToken)).status, 200)
  const bad = await (await fetch(fileUrl + '?t=junk')).json()
  assert.equal(bad.message, 'This file link has expired. Reload the page to open it again.')
})

test('co-owners see the shared premises and lease, but only their own invoices and owner record', async () => {
  const { accessToken: t } = await tokenFor('sravani.pydi@example.com') // o8 co-owns l3 (p3) with o3, 60:40
  assert.deepEqual((await call('GET', '/properties', undefined, t)).body.data.map(p => p.id), ['p3'])
  assert.deepEqual((await call('GET', '/leases', undefined, t)).body.data.map(l => l.id), ['l3'])
  const inv = await call('GET', '/invoices?limit=100', undefined, t)
  assert.ok(inv.body.data.length > 0 && inv.body.data.every(i => i.ownerId === 'o8'))
  assert.deepEqual((await call('GET', '/owners', undefined, t)).body.data.map(o => o.id).sort(), ['o3', 'o8'])
  assert.equal((await call('PATCH', '/owners/o3', { callHours: '9 am – 5 pm' }, t)).status, 403)
  assert.equal((await call('PATCH', '/owners/o8', { callHours: '9 am – 5 pm' }, t)).status, 200)
  const forOther = await call('PUT', '/invoices/iv-x', { number: 'SVP/X/1', propertyId: 'p3', leaseId: 'l3', ownerId: 'o3', type: 'Rent', period: '2026-10', date: '2026-10-16', base: 1000 }, t)
  assert.equal(forOther.status, 403)
})

test('properties: co-owners with shares are validated, and a co-owner on the property sees it before any lease', async () => {
  const bad = await call('PUT', '/properties/p-co', { name: 'Jubilee CC', code: 'HYD-JUB-01', address: '1 Road', city: 'Hyderabad', ownerId: 'o3', owners: [{ ownerId: 'o3', share: 60 }, { ownerId: 'o8', share: 30 }] })
  assert.equal(bad.status, 400); assert.match(bad.body.message, /add up to 90%/)
  const dup = await call('PUT', '/properties/p-co', { name: 'Jubilee CC', code: 'HYD-JUB-01', address: '1 Road', city: 'Hyderabad', ownerId: 'o3', owners: [{ ownerId: 'o3', share: 50 }, { ownerId: 'o3', share: 50 }] })
  assert.equal(dup.status, 400); assert.match(dup.body.message, /listed twice/)
  const wrongMain = await call('PUT', '/properties/p-co', { name: 'Jubilee CC', code: 'HYD-JUB-01', address: '1 Road', city: 'Hyderabad', ownerId: 'o8', owners: [{ ownerId: 'o3', share: 60 }, { ownerId: 'o8', share: 40 }] })
  assert.equal(wrongMain.status, 400); assert.match(wrongMain.body.message, /first co-owner/)
  const ok = await call('PUT', '/properties/p-co', { name: 'Jubilee CC', code: 'HYD-JUB-01', address: '1 Road', city: 'Hyderabad', ownerId: 'o3', owners: [{ ownerId: 'o3', share: 60 }, { ownerId: 'o8', share: 40 }] })
  assert.equal(ok.status, 201)
  const { accessToken: t } = await tokenFor('sravani.pydi@example.com') // o8
  assert.ok((await call('GET', '/properties?limit=100', undefined, t)).body.data.some(p => p.id === 'p-co'), 'co-owner on the property sees it without a lease')
  assert.ok((await call('GET', '/owners', undefined, t)).body.data.some(o => o.id === 'o3'), 'and the co-owner\'s fellow owner')
  await call('DELETE', '/properties/p-co'); await call('DELETE', '/trash/properties/p-co')
})

test('mobile overview: rent roll of the month, tiles and needs-you-today in one call', async () => {
  const r = await call('GET', '/mobile/overview')
  assert.equal(r.status, 200, r.body.message); assertEnvelope(r)
  const d = r.body.data
  assert.match(d.dateLabel, /^[A-Z][a-z]+day, \d{1,2} [A-Z][a-z]+$/)
  assert.ok(d.rentRoll.amount > 0 && d.rentRoll.leases > 0 && d.rentRoll.sqft > 0)
  assert.ok(d.rentRoll.paidPct + d.rentRoll.processPct + d.rentRoll.overduePct <= 100)
  assert.ok(d.tiles.payable.amount >= 0 && d.tiles.repairs.open >= d.tiles.repairs.pastSla && d.tiles.deposits.held > 0 && d.tiles.pipeline.sites >= d.tiles.pipeline.waiting)
  assert.ok(Array.isArray(d.needs) && d.needs.every(n => n.n > 0 && n.title && n.to) && d.needsTotal === d.needs.reduce((a, n) => a + n.n, 0))
  const { accessToken: t } = await tokenFor('accounts@meridian.example.com') // an owner only sees their own premises in it
  const o = await call('GET', '/mobile/overview', undefined, t)
  assert.equal(o.status, 200); assert.ok(o.body.data.rentRoll.leases <= d.rentRoll.leases)
  assert.equal((await call('GET', '/mobile/overview', undefined, 'nope')).status, 401)
})

test('mobile notifications: feed per user with read, delete and clear-all state', async () => {
  const r = await call('GET', '/mobile/notifications')
  assert.equal(r.status, 200, r.body.message); assertEnvelope(r)
  const { items, unread } = r.body.data
  assert.ok(items.length > 0 && items.every(x => x.id && x.title && x.when && x.to) && unread === items.length)
  const first = items[0]
  assert.equal((await call('POST', '/mobile/notifications/read', { ids: [first.id] })).status, 200)
  let again = (await call('GET', '/mobile/notifications')).body.data
  assert.equal(again.items.find(x => x.id === first.id).read, true); assert.equal(again.unread, unread - 1)
  assert.equal((await call('DELETE', '/mobile/notifications/' + encodeURIComponent(first.id))).status, 200)
  again = (await call('GET', '/mobile/notifications')).body.data
  assert.ok(!again.items.some(x => x.id === first.id), 'deleted one is gone')
  assert.equal((await call('DELETE', '/mobile/notifications')).status, 200)
  assert.equal((await call('GET', '/mobile/notifications')).body.data.items.length, 0, 'clear all empties the feed')
  const { accessToken: t } = await tokenFor('accounts@meridian.example.com') // another user keeps their own feed
  assert.ok((await call('GET', '/mobile/notifications', undefined, t)).body.data.items.length >= 0)
})

test('mobile site: record, requirement, catchment index, checklist score and items in one call', async () => {
  const r = await call('GET', '/mobile/sites/s3')
  assert.equal(r.status, 200, r.body.message); assertEnvelope(r)
  const d = r.body.data
  assert.equal(d.site.id, 's3'); assert.ok(d.req && d.req.code)
  assert.ok(d.catch.filled && d.catch.idx > 0 && d.catch.idx <= 100)
  assert.ok(d.score.total > 30 && d.score.done <= d.score.total && typeof d.score.pct === 'number' && d.score.verdict)
  assert.ok(d.items.length === d.score.total && d.items.every(i => i.k && i.label && i.sec) && d.sections.length >= 5)
  assert.equal((await call('GET', '/mobile/sites/nope')).status, 404)
})

test('rent invoices are generated for every owner of every active lease, once per month', async () => {
  const r1 = await call('POST', '/invoices/generate', { period: '2026-11' })
  assert.equal(r1.status, 200, r1.body.message)
  const all = r1.body.data.created, made = all.filter(x => x.type === 'Rent')
  const refL3 = (await call('GET', '/leases/l3')).body.data.ref, refL6 = (await call('GET', '/leases/l6')).body.data.ref
  // maintenance: a separate invoice, only for leases with fixed monthly maintenance, split like rent, never to a draft
  const refOf = async id => (await call('GET', '/leases/' + id)).body.data.ref
  const maint = all.filter(x => x.type === 'Maintenance')
  assert.deepEqual([...new Set(maint.map(x => x.leaseRef))].sort(), [await refOf('l1'), refL3, await refOf('l5')].sort(), 'maintenance only for fixed-monthly leases (not included-in-rent, none or draft)')
  assert.equal(maint.filter(x => x.leaseRef === refL3).length, 2, 'co-owned lease: one maintenance invoice per co-owner')
  assert.match(r1.body.message, /\d+ rent and \d+ maintenance invoices generated/)
  const mi = (await call('GET', '/invoices?period=2026-11&type=Maintenance&limit=100')).body.data
  const m1 = mi.find(i => i.leaseId === 'l1'), m3a = mi.find(i => i.leaseId === 'l3' && i.ownerId === 'o3'), m3b = mi.find(i => i.leaseId === 'l3' && i.ownerId === 'o8')
  assert.ok(m1.base >= 38000, 'the lease amount (escalated with rent)'); assert.equal(m1.gst, Math.round(m1.base * 0.18), 'GST as on rent (forward)'); assert.ok(m1.tds > 0, 'TDS where the lease ticks TDS on maintenance'); assert.match(m1.desc, /^Maintenance for Nov 2026/)
  assert.equal(m3a.base + m3b.base, 6000); assert.equal(m3a.base, 3600, 'split 60:40'); assert.equal(m3a.tds, 0, 'no TDS without the tick'); assert.equal(m3a.gst, 0)
  const mOnly = await call('POST', '/invoices/generate', { periods: ['2026-10'], types: ['Maintenance'], ownerIds: ['o5'] })
  assert.equal(mOnly.status, 200, mOnly.body.message); assert.ok(mOnly.body.data.created.every(x => x.type === 'Maintenance'))
  assert.equal((await call('POST', '/invoices/generate', { periods: ['2026-10'], types: ['Water'] })).status, 400)
  assert.equal(made.filter(x => x.leaseRef === refL3).length, 2, 'co-owned lease: one invoice per co-owner')
  assert.ok(!made.some(x => x.leaseRef === refL6), 'draft lease is skipped')
  assert.match(r1.body.message, /generated for Nov 2026/)
  const inv = (await call('GET', '/invoices?period=2026-11&type=Rent&limit=100')).body.data
  const badInv = inv.filter(i => !(i.source === 'Generated' && i.status === 'Verified' && i.computedBy === 'server' && i.net > 0 && i.dueDate >= i.date))
  assert.deepEqual(badInv.map(i => ({ n: i.number, s: i.source, st: i.status, c: i.computedBy, net: i.net, d: i.date, due: i.dueDate })), [], 'every generated invoice is verified, server-computed and due after its date')
  assert.equal(inv.length, made.length - 1, 'staff list has every generated invoice except the franchise-managed lease’s (that partner sees it)')
  const a = inv.find(i => i.leaseId === 'l3' && i.ownerId === 'o3'), b = inv.find(i => i.leaseId === 'l3' && i.ownerId === 'o8')
  assert.ok(a && b && Math.abs(a.base / (a.base + b.base) - 0.6) < 0.01, 'rent split by the co-owners’ shares (60:40)')
  assert.ok(inv.every(i => /^[A-Z]+\/26-27\/\d{3}$/.test(i.number)), 'numbers continue each owner’s own sequence')
  assert.equal(new Set(inv.map(i => i.ownerId + '|' + i.number)).size, inv.length, 'numbers unique per owner')
  const r2 = await call('POST', '/invoices/generate', { period: '2026-11' })
  assert.equal(r2.body.data.created.length, 0, 'running again creates nothing'); assert.ok(r2.body.data.skipped.every(s => s.reason === 'Already invoiced' || s.reason !== undefined))
  assert.match(r2.body.message, /Nothing to generate/)
  const run = await call('GET', '/invoices/generate?period=2026-11')
  assert.equal(run.body.data.period, '2026-11'); assert.equal(run.body.data.created, all.length)
  assert.equal((await call('POST', '/invoices/generate', { period: 'nov-26' })).status, 400)
  const { accessToken: t } = await tokenFor('accounts@meridian.example.com') // an owner may not generate
  assert.equal((await call('POST', '/invoices/generate', { period: '2026-11' }, t)).status, 403)
  for (const m of made) { await call('DELETE', '/invoices/' + m.id); await call('DELETE', '/trash/invoices/' + m.id) }
})

test('leases: co-owner shares, deposit adjustments and opening balances are validated', async () => {
  const L = (await call('GET', '/leases/l3')).body.data
  assert.equal(L.owners.length, 2)
  const put = body => call('PUT', '/leases/l3', { ...L, ...body })
  const shares = await put({ owners: [{ ...L.owners[0] }, { ...L.owners[1], rent: 30 }] })
  assert.equal(shares.status, 400); assert.equal(shares.body.message, 'Rent shares add up to 90% — they must total 100%.')
  const twice = await put({ owners: [L.owners[0], { ...L.owners[1], ownerId: 'o3' }] })
  assert.match(twice.body.message, /The same owner is listed twice/) // also flags o8's opening-balance rows, now orphaned
  const tooMuch = await put({ depAdj: [{ id: 'dx', period: '2026-11', ownerId: 'o8', amount: 300000, status: 'Proposed' }] })
  assert.equal(tooMuch.status, 400); assert.equal(tooMuch.body.message, 'Deposit adjustments for Sravani Pydi total ₹3,00,000, more than the security deposit of ₹2,04,000.')
  const late = await put({ opening: { ...L.opening, items: [{ id: 'x', period: '2026-04', type: 'Rent', ownerId: 'o3', amount: 1000 }] } })
  assert.equal(late.body.message, 'Apr 2026 is on or after 2026-04-01 — record it as an invoice instead.')
  const overpaid = await put({ opening: { ...L.opening, items: [{ id: 'x', period: '2026-03', type: 'Rent', ownerId: 'o3', amount: 1000, paidAmount: 1200, paidOn: '2026-04-10' }] } })
  assert.equal(overpaid.body.message, 'Rent for Mar 2026: paid ₹1,200 including TDS is more than the ₹1,000 due.')
  const ok = await put({ depAdj: [{ id: 'd1', period: '2026-11', ownerId: 'o8', amount: 30000, tds: 0, status: 'Proposed' }] })
  assert.equal(ok.status, 200)
  assert.deepEqual((await call('GET', '/leases?ownerId=o8')).body.data.map(l => l.id), ['l3'])
  const del = await call('DELETE', '/owners/o8')
  assert.equal(del.status, 409); assert.equal(del.body.message, 'Owner “Sravani Pydi” can’t be deleted because it still has 1 lease. Delete or move those first.')
  const notOnLease = await call('PUT', '/invoices/iv-bad', { number: 'SVP/26-27/099', propertyId: 'p1', leaseId: 'l1', ownerId: 'o8', type: 'Rent', period: '2026-10', date: '2026-10-16', base: 1000 })
  assert.equal(notOnLease.status, 400); assert.equal(notOnLease.body.message, 'Owner “o8” is not an owner on lease TDPL-FAC-LSE-001, so this invoice can’t be raised in their name.')
  const cert = await call('PATCH', '/owners/o2', { tdsCert: { type: 'Lower', rate: 15, from: '2026-04-01', to: '2027-03-31' } })
  assert.equal(cert.status, 400); assert.equal(cert.body.message, 'Certificate TDS rate must be between 0% and 10%.')
})


test('rent changes as per the agreement: validated and combined with the escalation rule in the schedule', async () => {
  const L = (await call('GET', '/leases/l1')).body.data
  const put = body => call('PUT', '/leases/l1', { ...L, ...body })
  let r = await put({ rentSteps: [{ id: 'a', from: '2023-04-01', kind: 'pct', value: 10 }] })
  assert.equal(r.status, 400); assert.match(r.body.message, /must be after the lease start/)
  r = await put({ rentSteps: [{ id: 'a', from: '2026-04-01', kind: 'pct', value: 10, every: 12, until: '2025-01-01' }] })
  assert.equal(r.status, 400); assert.match(r.body.message, /“Until” on the rent change of 2026-04-01 must be a date after it/)
  r = await put({ rentSteps: [{ id: 'a', from: '2026-04-01', kind: 'pct', value: 10 }, { id: 'b', from: '2027-04-01', kind: 'amt', value: 5000 }, { id: 'c', from: '2028-04-01', kind: 'rent', value: 400000 }] })
  assert.equal(r.status, 200, r.body.message)
  const sch = (await call('GET', '/leases/l1/schedule')).body.data
  const rent = p => sch.rows.find(x => x.p === p).rent
  assert.equal(rent('2026-03'), 320000); assert.equal(rent('2026-04'), 352000); assert.equal(rent('2027-04'), 357000); assert.equal(rent('2028-04'), 400000); assert.equal(rent('2031-03'), 400000); assert.equal(rent('2031-04'), 460000, 'the 15%/36-month rule continues from the last change')
  await call('PUT', '/leases/l1', L)
})

test('lease extension: validated, changes the schedule from the extension date, and tells the owners', async () => {
  const L = (await call('GET', '/leases/l1')).body.data
  const put = body => call('PUT', '/leases/l1', { ...L, ...body })
  let r = await put({ extensions: [{ id: 'x', fromEnd: L.end, toEnd: '2030-01-01', rent: 380000, rentFrom: '2032-04-01' }] })
  assert.equal(r.status, 400); assert.match(r.body.message, /must end after the old end date/)
  r = await put({ extensions: [{ id: 'x', fromEnd: L.end, toEnd: '2035-03-31', rent: -1, rentFrom: '2032-04-01' }] })
  assert.equal(r.status, 400); assert.match(r.body.message, /revised rent of an extension must be/)
  r = await put({ extensions: [{ id: 'x', fromEnd: L.end, toEnd: '2035-03-31', rent: 380000, rentFrom: '2032-04-01' }] })
  assert.equal(r.status, 400); assert.match(r.body.message, /lease end \(2032-03-31\) is before its latest extension/)
  const { sent } = await import('../src/services/push.js'); sent.length = 0
  r = await put({ end: '2035-03-31', extensions: [{ id: 'x', at: new Date().toISOString(), by: 'Admin', fromEnd: L.end, toEnd: '2035-03-31', rent: 380000, rentFrom: '2032-04-01', ref: 'Addendum 1' }] })
  assert.equal(r.status, 200, r.body.message)
  const sch = (await call('GET', '/leases/l1/schedule')).body.data
  assert.equal(sch.rows.find(x => x.p === '2032-03').rent, 423200, 'the last month of the old term keeps the old escalated rent')
  assert.equal(sch.rows.find(x => x.p === '2032-04').rent, 380000); assert.equal(sch.rows[sch.rows.length - 1].p, '2035-03')
  await new Promise(res => setTimeout(res, 150))
  const n = sent.find(x => x.title === 'Lease extended'); assert.ok(n, 'owners are told'); assert.match(n.body, /now until 31 Mar 2035 · rent ₹3,80,000 from 01 Apr 2032 · Addendum 1/); assert.deepEqual(n.userIds, ['u-o1'])
  await call('PUT', '/leases/l1', L)
})

test('co-shares: paid a rent share with TDS on their PAN, no GST, a payment voucher instead of an invoice, not on the agreement', async () => {
  const cs = await call('POST', '/owners', { id: 'o-cs', name: 'Padma Kondapalli', kind: 'Individual', party: 'Co-share', pan: 'COSPK5555L', gstin: '36COSPK5555L1Z1', phone: '+91 90000 55555', email: 'padma@example.com', bankName: 'SBI', acctNo: '31000000001', ifsc: 'SBIN0000001' })
  assert.equal(cs.status, 201, cs.body.message)
  const L = (await call('GET', '/leases/l1')).body.data
  const put = body => call('PUT', '/leases/l1', { ...L, ...body })
  const only = await put({ owners: [{ ownerId: 'o-cs', rent: 100, maint: 100, dep: 100, adv: 100, gst: '' }] })
  assert.equal(only.status, 400); assert.match(only.body.message, /co-shares cannot be the only payees/)
  const badRole = await put({ owners: [{ ownerId: 'o1', rent: 80, maint: 80, dep: 100, adv: 100, gst: '' }, { ownerId: 'o-cs', rent: 20, maint: 20, dep: 0, adv: 0, gst: 'Forward', role: 'partner' }] })
  assert.equal(badRole.status, 400); assert.match(badRole.body.message, /Role for Padma Kondapalli must be owner or coShare/)
  // the client sent GST and no role: the server sets role coShare and GST None from the owner record
  const ok = await put({ owners: [{ ownerId: 'o1', rent: 80, maint: 80, dep: 100, adv: 100, gst: '' }, { ownerId: 'o-cs', rent: 20, maint: 20, dep: 0, adv: 0, gst: 'Forward' }] })
  assert.equal(ok.status, 200, ok.body.message)
  assert.deepEqual(ok.body.data.owners.map(o => [o.ownerId, o.role, o.gst]), [['o1', undefined, ''], ['o-cs', 'coShare', 'None']])
  const sch = (await call('GET', '/leases/l1/schedule')).body.data
  const row = sch.rows.find(r => r.p === '2026-12'); const x = row.split.find(s => s.ownerId === 'o-cs'); const y = row.split.find(s => s.ownerId === 'o1')
  assert.equal(x.role, 'coShare'); assert.equal(x.gst, 0); assert.ok(x.tds > 0); assert.equal(Math.round(x.rent / (x.rent + y.rent) * 100), 20)
  assert.ok(y.gst > 0, 'the owner on the agreement keeps GST on their share')
  assert.equal(sch.owners.find(o => o.ownerId === 'o-cs').role, 'coShare')
  // monthly generation: a payment voucher for the co-share, an invoice for the owner
  const gen = await call('POST', '/invoices/generate', { period: '2026-12' })
  const made = gen.body.data.created.filter(m => m.leaseRef === L.ref && m.type === 'Rent')
  assert.equal(made.length, 2)
  const inv = (await call('GET', '/invoices?leaseId=l1&period=2026-12&limit=50')).body.data
  const v = inv.find(i => i.ownerId === 'o-cs'), o = inv.find(i => i.ownerId === 'o1')
  assert.equal(v.voucher, true); assert.equal(v.gst, 0); assert.equal(v.rcm, 0); assert.ok(v.tds > 0); assert.equal(v.net, v.base - v.tds); assert.match(v.number, /^PAY\/26-27\/\d{3}$/); assert.match(v.desc, /^Rent share for Dec 2026/)
  assert.ok(!o.voucher && o.gst > 0)
  // a hand-recorded one for the co-share is a voucher too, whatever GST the client sends
  const hand = await call('PUT', '/invoices/iv-cs', { number: 'X/1', propertyId: 'p1', leaseId: 'l1', ownerId: 'o-cs', type: 'Maintenance', period: '2027-01', date: '2027-01-05', base: 7600, gst: 1368 })
  assert.equal(hand.status, 201, hand.body.message); assert.equal(hand.body.data.voucher, true); assert.equal(hand.body.data.gst, 0); assert.equal(hand.body.data.total, 7600)
  for (const id of gen.body.data.created.map(m => m.id).concat([hand.body.data.id])) { await call('DELETE', '/invoices/' + id); await call('DELETE', '/trash/invoices/' + id) }
  await call('PUT', '/leases/l1', L)
  await call('DELETE', '/owners/o-cs'); await call('DELETE', '/trash/owners/o-cs')
})

test('invoice amounts are computed by the server from the lease and owner, whatever the client sends', async () => {
  const inv = { number: 'TEST/26-27/901', propertyId: 'p2', leaseId: 'l2', ownerId: 'o2', type: 'Rent', period: '2026-11', date: '2026-11-01', dueDate: '2026-11-07', base: 231525, gst: 1, rcm: 99, tds: 1, total: 1, net: 1, status: 'Submitted', source: 'Generated' }
  // 10% TDS with a valid PAN; GST 18% because the owner is registered and the form ticked GST
  let r = await call('PUT', '/invoices/t-inv-901', inv)
  assert.equal(r.status, 201, r.body.message)
  assert.deepEqual([r.body.data.gst, r.body.data.rcm, r.body.data.tds, r.body.data.total, r.body.data.net, r.body.data.tdsRate, r.body.data.computedBy], [41675, 0, 23153, 273200, 250047, 10, 'server'])
  // GST unticked → no GST; electricity never attracts TDS
  r = await call('PUT', '/invoices/t-inv-902', { ...inv, number: 'TEST/26-27/902', type: 'Electricity', base: 10000, gst: 0 })
  assert.deepEqual([r.body.data.gst, r.body.data.tds, r.body.data.net], [0, 0, 10000])
  // owner loses their valid PAN → a NEW invoice gets 20%, but a status change on the existing one keeps its 10%
  const o2 = (await call('GET', '/owners/o2')).body.data
  r = await call('PATCH', '/owners/o2', { panStatus: 'Inoperative' }); assert.equal(r.status, 200, r.body.message)
  r = await call('PUT', '/invoices/t-inv-903', { ...inv, number: 'TEST/26-27/903', period: '2027-02' })
  assert.deepEqual([r.body.data.tds, r.body.data.tdsRate, r.body.data.net], [46305, 20, 226895])
  r = await call('PUT', '/invoices/t-inv-901', { ...inv, status: 'Verified' })
  assert.equal(r.status, 200); assert.deepEqual([r.body.data.status, r.body.data.tds, r.body.data.net], ['Verified', 23153, 250047])
  // changing the amount recomputes again, now at 20%
  r = await call('PATCH', '/invoices/t-inv-901', { base: 100000 })
  assert.deepEqual([r.body.data.gst, r.body.data.tds, r.body.data.net], [18000, 20000, 98000])
  await call('PATCH', '/owners/o2', { panStatus: o2.panStatus ?? null })
  // an invoice recorded before this rule existed (no computedBy) keeps its amounts on a status-only save, and is only recomputed when an input changes
  const { models } = await import('../src/models/index.js')
  await models.invoices.create({ _id: 't-inv-904', ...inv, number: 'TEST/26-27/904', gst: 5, rcm: 0, tds: 5, total: 5, net: 5 })
  r = await call('PUT', '/invoices/t-inv-904', { ...inv, number: 'TEST/26-27/904', gst: 5, rcm: 0, tds: 5, total: 5, net: 5, status: 'Paid', paidAmount: 5 })
  assert.deepEqual([r.body.data.status, r.body.data.tds, r.body.data.net, r.body.data.computedBy], ['Paid', 5, 5, undefined])
  r = await call('PATCH', '/invoices/t-inv-904', { period: '2026-12' })
  assert.deepEqual([r.body.data.tds, r.body.data.net, r.body.data.computedBy], [23153, 250047, 'server'])
  for (const id of ['t-inv-901', 't-inv-902', 't-inv-903', 't-inv-904']) await call('DELETE', '/invoices/' + id)
})

test('deposit held, candidates and settlement are computed by the server; TDS on a deposit adjustment is derived on save', async () => {
  let r = await call('GET', '/leases/l5/deposit'); assert.equal(r.status, 200, r.body.message); assertEnvelope(r)
  let d = r.body.data
  assert.equal(d.deposit, 228000); assert.equal(d.held, d.deposit - d.adjusted); assert.equal(d.owners.length, 1)
  assert.equal(d.owners[0].available, d.owners[0].held - d.owners[0].proposed); assert.ok(d.candidates.length)
  assert.equal(d.settlement.refund, d.held - d.settlement.deductions); assert.equal(d.settlement.rows[0].due, d.settlement.refund)
  d = (await call('GET', '/leases/l3/deposit')).body.data
  assert.deepEqual(d.owners.map(o => [o.ownerId, o.share]), [['o3', 306000], ['o8', 204000]]); assert.equal(d.multi, true)
  assert.equal((await call('GET', '/leases/nope/deposit')).status, 404)
  r = await call('GET', '/deposits'); assert.equal(r.status, 200); assert.ok(r.body.data.held > 0); assert.ok(!r.body.data.leases.some(l => l.leaseId === 'l6'))
  // a new adjustment arrives with a made-up TDS: the server replaces it with the schedule's figure (10% of the net rent for that month)
  const L = (await call('GET', '/leases/l1')).body.data
  const adj = { id: 't-adj-1', period: '2026-11', ownerId: 'o1', amount: 100000, tds: 999, status: 'Proposed', note: 'test', createdAt: new Date().toISOString(), createdBy: 'test' }
  r = await call('PUT', '/leases/l1', { ...L, depAdj: (L.depAdj || []).concat(adj) }); assert.equal(r.status, 200, r.body.message)
  const saved = r.body.data.depAdj.find(a => a.id === 't-adj-1'); assert.equal(saved.tds, 7360, '2% — the owner’s lower-deduction certificate applies from Nov 2026'); assert.equal(saved.amount, 100000)
  // a status change alone keeps it; a changed month recomputes it
  r = await call('PUT', '/leases/l1', { ...r.body.data, depAdj: r.body.data.depAdj.map(a => a.id === 't-adj-1' ? { ...a, status: 'Cancelled', tds: 5 } : a) })
  assert.equal(r.body.data.depAdj.find(a => a.id === 't-adj-1').tds, 5)
  await call('PUT', '/leases/l1', L)
})

test('opening balances, schedule pre-fill and payment defaults are computed by the server', async () => {
  let r = await call('GET', '/opening'); assert.equal(r.status, 200, r.body.message); assertEnvelope(r)
  const d = r.body.data
  assert.equal(d.asOf, '2026-04-01'); assert.ok(d.leases.length >= 5); assert.ok(!d.leases.some(l => l.leaseId === 'l6'))
  assert.equal(d.totals.due, d.leases.reduce((a, l) => a + l.total, 0)); assert.equal(d.totals.outstanding, d.leases.reduce((a, l) => a + l.outstanding, 0))
  assert.ok(d.leases.every(l => l.items.every(it => it.out === Math.max(0, (+it.amount || 0) - (+it.paidAmount || 0) - (+it.tds || 0)))))
  const l3 = d.leases.find(l => l.leaseId === 'l3'); assert.ok(l3.items.some(it => it.ownerId === 'o8') && l3.items.some(it => it.ownerId === 'o3'))
  // an owner sees their own items only
  const { accessToken: o8 } = await tokenFor('sravani.pydi@example.com')
  const mine = (await call('GET', '/opening', undefined, o8)).body.data.leases.find(l => l.leaseId === 'l3')
  assert.ok(mine.items.length && mine.items.every(it => it.ownerId === 'o8'))
  // pre-fill from the schedule: Nov 2025 – Mar 2026 for the co-owned lease, two rows a month
  r = await call('GET', '/leases/l3/opening-fill?from=2025-11'); assert.equal(r.status, 200)
  assert.equal(r.body.data.items.length, 10); assert.deepEqual(r.body.data.items[0], { period: '2025-11', type: 'Rent', ownerId: 'o3', amount: 40800, note: 'From rent schedule' }) // 60% of ₹85,000 less the ₹10,200 advance adjustment
  assert.equal((await call('GET', '/leases/l3/opening-fill?from=nov')).status, 400)
  // payment defaults: TDS at the owner's rate on the rent part of the amount
  const it = l3.items.find(x => x.ownerId === 'o3' && x.type === 'Rent')
  r = await call('GET', `/leases/l3/opening-pay/${it.id}`); assert.equal(r.status, 200)
  assert.equal(r.body.data.rate, 10); assert.equal(r.body.data.tds, Math.round(it.amount * 0.1)); assert.equal(r.body.data.paid, it.amount - r.body.data.tds)
  assert.equal((await call('GET', '/leases/l3/opening-pay/nope')).status, 404)
})

test('ledgers, rent roll and rent status are computed by the server', async () => {
  // Rent ledger for TrustLab's whole scope, current FY — the figures the Owner ledgers page shows
  let r = await call('GET', '/ledgers?tab=Rent&fy=26-27')
  assert.equal(r.status, 200, r.body.message); assertEnvelope(r)
  let d = r.body.data
  assert.deepEqual([d.opening, d.totals.dr, d.totals.cr - d.totals.tds, d.totals.tds, d.totals.closing], [693950, 5283760, 4192940, 326380, 1458390])
  assert.ok(d.rows.length && d.rows.every(x => x.d >= '2026-04-01')); assert.ok(d.recon.rows.length); assert.ok(d.fys.includes('26-27'))
  // one property, one co-owner
  d = (await call('GET', '/ledgers?tab=Rent&fy=26-27&propertyId=p3&ownerId=o8')).body.data
  assert.deepEqual([d.opening, d.totals.dr, d.totals.closing, d.ownerId], [71400, 214200, 71400, 'o8'])
  assert.ok((await call('GET', '/ledgers?tab=Other&fy=all')).body.data.deposits.length)
  assert.equal((await call('GET', '/ledgers?tab=Rent&fy=2026')).status, 400)
  assert.equal((await call('GET', '/ledgers?propertyId=nope')).status, 400)
  const csv = await fetch(base + '/ledgers.csv?tab=Rent', { headers: { Authorization: 'Bearer ' + token } })
  assert.equal(csv.status, 200); assert.ok((await csv.text()).startsWith('"Date","Particulars"'))
  // an owner gets their own rows only, whatever ownerId they pass
  const { accessToken: o1 } = await tokenFor('sr.kondapalli@example.com')
  d = (await call('GET', '/ledgers?tab=Rent&fy=26-27&ownerId=o3', undefined, o1)).body.data
  assert.deepEqual([d.ownerId, d.opening, d.totals.dr, d.totals.tds, d.totals.closing], ['o1', 0, 2605440, 184000, 434240])
  // rent roll: 7 months around today, cells per lease, no drafts
  r = await call('GET', '/rent-roll?months=7'); d = r.body.data
  assert.equal(d.periods.length, 7); assert.equal(d.periods[5], d.cur); assert.ok(!d.leases.some(l => l.leaseId === 'l6'), 'draft lease excluded')
  const l1 = d.leases.find(l => l.leaseId === 'l1'); assert.ok(l1); assert.ok(['paid', 'late', 'process', 'missing', 'upcoming', 'free', 'na'].includes(l1.cells[d.cur].k)); assert.equal(l1.rentNow, 368000)
  const l3 = (await call('GET', '/rent-roll', undefined, (await tokenFor('sravani.pydi@example.com')).accessToken)).body.data.leases.find(l => l.leaseId === 'l3')
  assert.equal(l3.rentNow, 35700, 'co-owner sees their share'); assert.equal(l3.cells[d.cur].multi, false)
  // rent status per property
  d = (await call('GET', '/rent-status')).body.data
  assert.equal(d.byProperty.p1.v, 'Overdue'); assert.match(d.byProperty.p1.note, /₹3,97,440 · 1 month unpaid/); assert.equal(d.byProperty.p6.v, '—')
})

test('rent schedule is computed by the server and scoped like the lease', async () => {
  const r = await call('GET', '/leases/l3/schedule')
  assert.equal(r.status, 200, r.body.message); assertEnvelope(r)
  const sc = r.body.data
  assert.equal(sc.leaseId, 'l3'); assert.equal(sc.tot.months, 60)
  assert.deepEqual([sc.tot.rent, sc.tot.maint, sc.tot.rcm, sc.tot.tds, sc.tot.net], [5519516, 360000, 1027713, 320971, 5388545])
  assert.deepEqual(sc.owners.map(o => [o.ownerId, o.rent, o.deposit]), [['o3', 3311710, 306000], ['o8', 2207806, 204000]])
  assert.equal(sc.rows[0].notes[0], 'Rent-free'); assert.equal(sc.upfront.advTds, 10200)
  assert.equal((await call('GET', '/leases/l5/schedule')).body.data.end, '2026-12-01', 'stops at the exit date')
  assert.equal((await call('GET', '/leases/nope/schedule')).status, 404)
  const csv = await fetch(base + '/leases/l1/schedule.csv', { headers: { Authorization: 'Bearer ' + token } })
  assert.equal(csv.status, 200); assert.match(csv.headers.get('content-type'), /text\/csv/); assert.ok((await csv.text()).startsWith('"Month","Lease year"'))
  const { accessToken: o8 } = await tokenFor('sravani.pydi@example.com')
  assert.equal((await call('GET', '/leases/l3/schedule', undefined, o8)).status, 200, 'co-owner sees the shared lease')
  assert.equal((await call('GET', '/leases/l1/schedule', undefined, o8)).status, 404, 'not another owner’s lease')
})

test('TDS report, return CSV and owner Form 16A are computed by the server', async () => {
  const r = await call('GET', '/tds/report?fy=26-27')
  assert.equal(r.status, 200, r.body.message); assertEnvelope(r)
  const R = r.body.data
  assert.equal(R.fy, '26-27'); assert.equal(R.ws, 'tdpl'); assert.equal(R.rows.length, 12); assert.equal(R.quarters.length, 4)
  assert.equal(R.rows.reduce((a, x) => a + x.ded, 0), 352030); assert.equal(R.rows.reduce((a, x) => a + x.dep, 0), 305505)
  const sep = R.rows.find(x => x.m === '2026-09'); assert.equal(sep.st, 'Overdue'); assert.equal(sep.bal, 46525)
  assert.equal(R.quarters[0].st, 'Filed'); assert.equal(R.challans.length, 5); assert.ok(R.fys.includes('26-27'))
  assert.equal((await call('GET', '/tds/report?fy=2026')).status, 400)
  const csv = await fetch(base + '/tds/return.csv?fy=26-27&q=1', { headers: { Authorization: 'Bearer ' + token } })
  assert.equal(csv.status, 200); assert.match(csv.headers.get('content-type'), /text\/csv/); assert.ok((await csv.text()).startsWith('"Deductee PAN"'))
  const f16 = await call('GET', '/tds/owner/o1/f16')
  assert.equal(f16.status, 200); assert.ok(f16.body.data.quarters.length); assert.equal(f16.body.data.pan, 'ABCPK1234F')
  const { accessToken: o1 } = await tokenFor('sr.kondapalli@example.com')
  assert.equal((await call('GET', '/tds/report', undefined, o1)).status, 403)
  assert.equal((await call('GET', '/tds/owner/o1/f16', undefined, o1)).status, 200)
  assert.equal((await call('GET', '/tds/owner/o3/f16', undefined, o1)).status, 403)
  const { accessToken: fr } = await tokenFor('medpoint@example.com')
  const fx = await call('GET', '/tds/report?fy=26-27', undefined, fr)
  assert.equal(fx.status, 200); assert.equal(fx.body.data.ws, 'pa2'); assert.equal(fx.body.data.rows.reduce((a, x) => a + x.dep, 0), 0)
})

test('TDS records: challans and returns per workspace; owners only read their own Form 16A', async () => {
  assert.equal((await call('GET', '/tds?kind=challan')).body.pagination.total, 5)
  const challan = { kind: 'challan', month: '2026-09', amount: 5000, paidOn: '2026-10-06', bsr: '051030', challanNo: '12345', mode: 'Net banking (e-Pay Tax)' }
  const bad = await call('POST', '/tds', challan)
  assert.equal(bad.status, 400); assert.equal(bad.body.message, 'BSR code should be 7 digits.')
  const made = await call('POST', '/tds', { ...challan, bsr: '0510308' })
  assert.equal(made.status, 201); assert.equal(made.body.data.ws, 'tdpl'); assert.equal(made.body.message, 'TDS record “TDS challan 0510308/12345” created.')
  const dup = await call('POST', '/tds', { kind: 'return', fy: '26-27', q: 1 })
  assert.equal(dup.status, 409)

  const { accessToken: o1 } = await tokenFor('sr.kondapalli@example.com')
  const mine = await call('GET', '/tds', undefined, o1)
  assert.ok(mine.body.data.length && mine.body.data.every(r => r.kind === 'return' && Object.keys(r.f16a).join() === 'o1'))
  const ro = await call('POST', '/tds', { ...challan, bsr: '0510308', challanNo: '54321' }, o1)
  assert.equal(ro.status, 403); assert.equal(ro.body.message, 'Property owners can view TDS records but can’t change them.')

  const { accessToken: fr } = await tokenFor('medpoint@example.com')
  assert.equal((await call('GET', '/tds', undefined, fr)).body.pagination.total, 0)
  assert.equal((await call('POST', '/tds', { ...challan, bsr: '0510308', ws: 'tdpl' }, fr)).status, 403)
  assert.equal((await call('POST', '/tds', { ...challan, bsr: '0510308', ws: 'pa2' }, fr)).status, 201)
  assert.equal((await call('GET', '/tds?ws=pa2')).body.pagination.total, 0) // TrustLab does not see a partner's TDS
})

test('mobile inspections: start, record items and photos one call at a time, submit, owner video, sign; scope and locks', async () => {
  const upload = async (type, name) => { const fd = new FormData(); fd.append('file', new Blob([Buffer.from('x'.repeat(100))], { type }), name); const r = await fetch(base + '/assets', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: fd }); return (await r.json()).data.id }
  const photo = await upload('image/jpeg', 'item.jpg'), video = await upload('video/mp4', 'clip.mp4')
  const { accessToken: o1 } = await tokenFor('sr.kondapalli@example.com')

  const lst = await call('GET', '/mobile/inspections')
  assert.equal(lst.status, 200)
  assert.ok(lst.body.data.todo.some(t => t.leaseId === 'l1' && t.kind === 'Move-in'))
  assert.ok(lst.body.data.todo.some(t => t.leaseId === 'l5' && t.kind === 'Move-out')) // notice served, take-over signed
  assert.equal(lst.body.data.records.length, 1)
  assert.equal((await call('GET', '/mobile/inspections', undefined, o1)).body.data.todo.length, 0) // owners never start one

  assert.equal((await call('POST', '/mobile/inspections', { leaseId: 'l1', kind: 'Move-out' })).status, 400) // no notice on l1
  const made = await call('POST', '/mobile/inspections', { leaseId: 'l1', kind: 'Move-in' })
  assert.equal(made.status, 201); const I = made.body.data.inspection; const id = I.id
  assert.equal(I.status, 'Not started'); assert.equal(I.items.length, 36); assert.equal(made.body.data.ownerName, 'Srinivasa Rao Kondapalli')
  assert.equal(made.body.data.sections.filter(s => s.total).length, 8)
  const again = await call('POST', '/mobile/inspections', { leaseId: 'l1', kind: 'Move-in' })
  assert.equal(again.status, 200); assert.equal(again.body.data.inspection.id, id)

  assert.equal((await call('PATCH', `/mobile/inspections/${id}/items/k_main`, { cond: 'Great' })).status, 400)
  assert.equal((await call('PATCH', `/mobile/inspections/${id}/items/k_main`, { val: '2' }, o1)).status, 403) // owner can't record
  let r = await call('PATCH', `/mobile/inspections/${id}/items/k_main`, { val: '2', addPhotos: [photo] })
  assert.equal(r.status, 200); assert.equal(r.body.data.inspection.status, 'In progress')
  const km = r.body.data.inspection.items.find(x => x.k === 'k_main'); assert.equal(km.val, '2'); assert.equal(km.photos[0].id, photo); assert.ok(km.photos[0].url)
  assert.equal(r.body.data.progress.done, 1)
  r = await call('PATCH', `/mobile/inspections/${id}/items/c_walls`, { cond: 'Damaged', remark: 'Seepage', resp: 'TrustLab', deduct: 5000 })
  assert.equal(r.body.data.inspection.items.find(x => x.k === 'c_walls').deduct, 5000)
  r = await call('PATCH', `/mobile/inspections/${id}/items/c_walls`, { cond: 'Good' })
  assert.equal(r.body.data.inspection.items.find(x => x.k === 'c_walls').resp, undefined) // cleared once the item is fine
  r = await call('PATCH', `/mobile/inspections/${id}`, { date: '2026-10-19', inspector: 'R. Kumar, Facilities', addFixture: { label: 'Ceiling fans', qty: 2 } })
  assert.equal(r.status, 200); assert.equal(r.body.data.inspection.items.length, 37)
  assert.equal((await call('GET', `/mobile/inspections/${id}`, undefined, o1)).status, 200) // the owner sees their own property's record
  assert.equal((await call('GET', `/mobile/inspections/${id}`, undefined, (await tokenFor('sravani.pydi@example.com')).accessToken)).status, 404)

  const early = await call('POST', `/mobile/inspections/${id}/submit`)
  assert.equal(early.status, 400); assert.ok(early.body.errors.length > 30)
  // record every item: readings and counts get a value, the rest N/A (no photo needed), required ones a photo
  const cur = (await call('GET', `/mobile/inspections/${id}`)).body.data.inspection
  for (const it of cur.items) await call('PATCH', `/mobile/inspections/${id}/items/${it.k}`, it.type === 'count' || it.type === 'reading' ? { val: '1', addPhotos: it.req ? [photo] : [] } : { cond: 'N/A' })
  await call('PATCH', `/mobile/inspections/${id}`, { addRoomPhotos: [photo, photo, photo, photo], tdplVideo: { id: video, dur: 12 } })
  assert.equal((await call('PATCH', `/mobile/inspections/${id}`, { tdplVideo: { id: video, dur: 3 } })).status, 400)
  assert.equal((await call('POST', `/mobile/inspections/${id}/sign`, { name: 'X', agree: true })).status, 409) // not sent yet
  const before = (await call('GET', '/messages?propertyId=p1')).body.pagination.total
  const sub = await call('POST', `/mobile/inspections/${id}/submit`)
  assert.equal(sub.status, 200); assert.equal(sub.body.data.inspection.status, 'Awaiting owner sign-off'); assert.equal(sub.body.data.inspection.tdplSign.name, 'R. Kumar, Facilities')
  assert.equal((await call('GET', '/messages?propertyId=p1')).body.pagination.total, before + 1)
  assert.equal((await call('PATCH', `/mobile/inspections/${id}/items/k_main`, { val: '3' })).status, 409) // locked while with the owner
  assert.equal((await call('POST', `/mobile/inspections/${id}/sign`, { name: 'Srinivasa Rao Kondapalli', agree: true }, o1)).status, 400) // owner video first
  r = await call('PATCH', `/mobile/inspections/${id}`, { ownerVideo: { id: video, dur: 20 } }, o1)
  assert.equal(r.status, 200); assert.equal(r.body.data.canSign, true)
  assert.equal((await call('POST', `/mobile/inspections/${id}/sign`, { name: 'Srinivasa Rao Kondapalli' }, o1)).status, 400) // must agree
  const signed = await call('POST', `/mobile/inspections/${id}/sign`, { name: 'Srinivasa Rao Kondapalli', agree: true, sig: { d: 'M1 1 L20 20', w: 300, h: 120 } }, o1)
  assert.equal(signed.status, 200); assert.equal(signed.body.data.inspection.status, 'Signed'); assert.equal(signed.body.data.inspection.ownerSign.method, 'Owner app'); assert.equal(signed.body.data.inspection.ownerSign.sig.d, 'M1 1 L20 20')
  assert.equal((await call('POST', `/mobile/inspections/${id}/reopen`)).status, 409)
  assert.equal((await call('GET', '/mobile/inspections')).body.data.counts.done, 2)

  // dispute path on a handover: start, send, owner disputes, staff reopens
  const mo = await call('POST', '/mobile/inspections', { leaseId: 'l5', kind: 'Move-out' })
  assert.equal(mo.status, 201); assert.ok(mo.body.data.inspection.items.some(it => it.prev && it.prev.cond)) // take-over values carried
  const o5 = (await (await login({ login: 'vgupta.m@example.com', password: 'Better2026' })).json()).data.accessToken // changed by an earlier test
  assert.equal((await call('POST', `/mobile/inspections/${mo.body.data.inspection.id}/dispute`, { reason: 'Wrong' }, o5)).status, 409)
  assert.equal((await call('POST', `/mobile/inspections/${mo.body.data.inspection.id}/reopen`)).status, 409)
})

test('co-owner changes: the lease keeps the old split in ownerHistory, the schedule follows it month by month, a former co-owner keeps access', async () => {
  const L = (await call('GET', '/leases/l3')).body.data
  const bad = await call('PATCH', '/leases/l3', { ownerHistory: [{ until: 'June', owners: L.owners }] })
  assert.equal(bad.status, 400); assert.match(bad.body.message, /last month it applied/)
  const r = await call('PATCH', '/leases/l3', { owners: [{ ownerId: 'o3', rent: 100, maint: 100, dep: 100, adv: 100, gst: 'RCM' }], ownerId: 'o3', ownerHistory: [{ until: '2026-06', owners: L.owners }], ownerChanges: [{ at: new Date().toISOString(), by: 'Test', type: 'deactivate', ownerId: 'o8', from: '2026-07', text: 'Sravani Pydi deactivated from Jul 26' }] })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const sc = (await call('GET', '/leases/l3/schedule')).body.data
  assert.deepEqual(sc.rows.find(x => x.p === '2026-06').split.map(x => x.ownerId), ['o3', 'o8'])
  assert.deepEqual(sc.rows.find(x => x.p === '2026-07').split.map(x => x.ownerId), ['o3'])
  assert.equal(sc.owners.find(o => o.ownerId === 'o8').active, false)
  const { accessToken: o8 } = await tokenFor('sravani.pydi@example.com')
  assert.equal((await call('GET', '/leases/l3', undefined, o8)).status, 200) // former co-owner still sees the lease
  assert.equal((await call('GET', '/properties/p3', undefined, o8)).status, 200)
  await call('PATCH', '/leases/l3', { owners: L.owners, ownerId: L.ownerId, ownerHistory: [], ownerChanges: [] }) // restore for later tests
})

test('owner sign-up: email code, pending account, approval on Portal access; delete own account', async () => {
  const { outbox } = await import('../src/services/mailer.js')
  assert.equal((await call('POST', '/auth/register/start', { email: 'sr.kondapalli@example.com' }, null)).status, 409) // existing account
  const st = await call('POST', '/auth/register/start', { email: 'New.Owner@example.com' }, null)
  assert.equal(st.status, 200); assert.match(st.body.message, /emailed a six-digit code/); assert.match(st.body.data.devCode, /^\d{6}$/)
  assert.equal(outbox[outbox.length - 1].to, 'new.owner@example.com'); assert.ok(outbox[outbox.length - 1].text.includes(st.body.data.devCode))
  assert.equal((await call('POST', '/auth/register/verify', { email: 'new.owner@example.com', code: '000000' }, null)).status, st.body.data.devCode === '000000' ? 200 : 400)
  const ve = await call('POST', '/auth/register/verify', { email: 'new.owner@example.com', code: st.body.data.devCode }, null)
  assert.equal(ve.status, 200); const signupToken = ve.body.data.signupToken
  assert.equal((await call('POST', '/auth/register/verify', { email: 'new.owner@example.com', code: st.body.data.devCode }, null)).status, 400) // used once
  const bad = await call('POST', '/auth/register', { signupToken, password: 'Strong2026', owner: { name: 'Ravi Owner', phone: '9000011111', pan: 'BAD' }, property: { code: 'HYD-BGP-01' } }, null)
  assert.equal(bad.status, 400); assert.match(bad.body.message, /PAN should look like/)
  const reg = await call('POST', '/auth/register', { signupToken, password: 'Strong2026', owner: { name: 'Ravi Owner', kind: 'Individual', phone: '9000011111', pan: 'ABCPR1234K', gstin: '', addr: { line: '1 Main Rd', city: 'Hyderabad', state: 'Telangana', pin: '500001' }, bankName: 'HDFC Bank', ifsc: 'HDFC0001234', acctNo: '123456789012', acctHolder: 'Ravi Owner' }, property: { code: 'HYD-BGP-01' } }, null)
  assert.equal(reg.status, 201); assert.equal(reg.body.data.status, 'pending')
  const O = await call('GET', `/owners/${reg.body.data.ownerId}`)
  assert.equal(O.status, 200); assert.equal(O.body.data.panStatus, 'Not verified'); assert.equal(O.body.data.bankPending, true); assert.equal(O.body.data.signup.propertyCode, 'HYD-BGP-01')
  const pendingLogin = await login({ login: 'new.owner@example.com', password: 'Strong2026' })
  assert.equal(pendingLogin.status, 403); assert.equal((await pendingLogin.json()).code, 'pending_approval')
  assert.equal((await login({ login: 'new.owner@example.com', password: 'wrong' })).status, 401)
  const pend = await call('GET', '/users/pending')
  assert.equal(pend.status, 200); assert.equal(pend.body.data.length, 1); assert.equal(pend.body.data[0].owner.name, 'Ravi Owner')
  const uid = pend.body.data[0].id
  const ap = await call('PATCH', `/users/${uid}`, { status: 'active' })
  assert.equal(ap.status, 200); assert.match(ap.body.message, /emailed/); assert.match(outbox[outbox.length - 1].subject, /ready/)
  const li = await login({ login: 'new.owner@example.com', password: 'Strong2026' }); assert.equal(li.status, 200)
  const tok = (await li.json()).data.accessToken
  assert.equal((await call('POST', '/auth/delete-account', { password: 'nope' }, tok)).status, 401)
  const del = await call('POST', '/auth/delete-account', { password: 'Strong2026' }, tok)
  assert.equal(del.status, 200)
  assert.equal((await call('GET', '/auth/me', undefined, tok)).status, 401)
  assert.equal((await login({ login: 'new.owner@example.com', password: 'Strong2026' })).status, 401) // email freed, no account
  assert.equal((await call('POST', '/auth/register/start', { email: 'new.owner@example.com' }, null)).status, 200) // can sign up again
  assert.equal((await call('POST', '/auth/delete-account', { password: 'Trust@1234' })).status, 403) // admins are not self-service
})

test('owner self-service: invoice defaults and deposit requests', async () => {
  const { accessToken: o5 } = { accessToken: (await (await login({ login: 'vgupta.m@example.com', password: 'Better2026' })).json()).data.accessToken }
  const d = await call('GET', '/mobile/invoice-defaults?propertyId=p5&type=Rent', undefined, o5)
  assert.equal(d.status, 200); assert.equal(d.body.data.ownerId, 'o5'); assert.match(d.body.data.number, /^VGM\/\d\d-\d\d\/\d{3}$/); assert.ok(d.body.data.base > 0); assert.ok(d.body.data.months.length)
  assert.equal((await call('GET', '/mobile/invoice-defaults?propertyId=p1&type=Rent', undefined, o5)).status, 404) // not their property
  const r = await call('GET', '/mobile/deposit-requests', undefined, o5)
  assert.equal(r.status, 200); const prop = r.body.data.find(x => x.status === 'Proposed'); assert.ok(prop); assert.equal(prop.propertyName, 'KPHB Collection Centre'); assert.ok(prop.deposit.share > 0)
  assert.equal((await call('POST', `/mobile/deposit-requests/${prop.leaseId}/${prop.id}/agree`, {})).status, 403) // admin can't answer for the owner
  const ag = await call('POST', `/mobile/deposit-requests/${prop.leaseId}/${prop.id}/agree`, {}, o5)
  assert.equal(ag.status, 200); assert.equal(ag.body.data.status, 'Agreed')
  assert.equal((await call('POST', `/mobile/deposit-requests/${prop.leaseId}/${prop.id}/decline`, {}, o5)).status, 409)
  const L = (await call('GET', '/leases/l5')).body.data; assert.equal(L.depAdj.find(a => a.id === prop.id).consent.how, 'Agreed in TruSpace app')
})

test('mobile threads: one per property with unread counts, the thread itself, marking read; owners see only their own', async () => {
  const t = await call('GET', '/mobile/threads')
  assert.equal(t.status, 200); assert.equal(t.body.data.side, 'tdpl')
  const beg = t.body.data.threads.find(x => x.propertyId === 'p1'); assert.ok(beg); assert.ok(beg.people.length >= 1); assert.ok(beg.last)
  const vsp = t.body.data.threads.find(x => x.propertyId === 'p3'); assert.equal(vsp.people.length, 2) // co-owned lease → two people
  const th = await call('GET', '/mobile/threads/p1')
  assert.equal(th.status, 200); assert.ok(th.body.data.messages.length >= 2); assert.ok(th.body.data.messages.every((m, i, a) => !i || a[i - 1].at <= m.at)) // oldest first
  const { accessToken: o2 } = await tokenFor('accounts@meridian.example.com') // owner of p2
  assert.equal((await call('GET', '/mobile/threads/p1', undefined, o2)).status, 404)
  const mine = await call('GET', '/mobile/threads', undefined, o2)
  assert.deepEqual(mine.body.data.threads.map(x => x.propertyId), ['p2']); assert.equal(mine.body.data.side, 'owner')
  // the facilities side writes; the owner sees it unread, opens the thread and it is marked read
  const sent = await call('POST', '/messages', { propertyId: 'p2', ownerId: 'o2', from: 'tdpl', by: 'Facilities Desk', kind: 'Message', text: 'Plumber visits Monday at 10.', at: new Date().toISOString(), files: [], read: { tdpl: true } })
  assert.equal(sent.status, 201)
  assert.equal((await call('GET', '/mobile/threads', undefined, o2)).body.data.threads[0].unread, 1)
  const rd = await call('POST', '/mobile/threads/p2/read', undefined, o2)
  assert.equal(rd.body.data.marked, 1)
  assert.equal((await call('GET', '/mobile/threads', undefined, o2)).body.data.unread, 0)
})

test('push notifications: device tokens per account; who is notified for messages, invoices, tickets, inspections, deposits', async () => {
  const { sent } = await import('../src/services/push.js')
  const { DeviceToken } = await import('../src/models/auth.js')
  const { accessToken: o1 } = await tokenFor('sr.kondapalli@example.com')
  const r = await call('POST', '/mobile/push-token', { token: 'fcm-token-o1-phone', platform: 'ios' }, o1)
  assert.equal(r.status, 200); assert.equal((await DeviceToken.findOne({ token: 'fcm-token-o1-phone' }).lean()).userId, 'u-o1')
  await call('POST', '/mobile/push-token', { token: 'fcm-token-o1-phone', platform: 'ios' }, o1) // same token again: one record
  assert.equal(await DeviceToken.countDocuments({ token: 'fcm-token-o1-phone' }), 1)
  const wait = async () => { await new Promise(res => setTimeout(res, 60)) } // notifications run after the reply
  // facilities writes to the Begumpet owner → the owner's account is notified, not staff
  sent.length = 0
  await call('POST', '/messages', { propertyId: 'p1', ownerId: 'o1', from: 'tdpl', by: 'Facilities Desk', kind: 'Message', text: 'Terrace access arranged for 11 am.', at: new Date().toISOString(), files: [], read: { tdpl: true } })
  await wait()
  let n = sent.find(x => x.data.link === 'truspace://thread/p1'); assert.ok(n); assert.deepEqual(n.userIds, ['u-o1']); assert.match(n.body, /Terrace access/)
  // the owner replies → admins and staff are notified, not the owner
  sent.length = 0
  await call('POST', '/messages', { propertyId: 'p1', ownerId: 'o1', from: 'owner', by: 'Srinivasa Rao Kondapalli', kind: 'Message', text: 'Noted, thank you.', at: new Date().toISOString(), files: [], read: { owner: true } }, o1)
  await wait()
  n = sent.find(x => x.data.link === 'truspace://thread/p1'); assert.ok(n); assert.ok(n.userIds.includes('u-admin') && n.userIds.includes('u-staff') && !n.userIds.includes('u-o1'))
  // invoice approved → the owner; a new ticket by staff → the owner; deposit proposed → that owner
  const inv = (await call('GET', '/invoices?propertyId=p1&status=Verified&limit=1')).body.data[0]
  if (inv) { sent.length = 0; await call('PATCH', `/invoices/${inv.id}`, { status: 'Approved' }); await wait(); n = sent.find(x => x.title === 'Invoice approved'); assert.ok(n); assert.deepEqual(n.userIds, ['u-o1']) }
  sent.length = 0
  const tk = await call('POST', '/tickets', { no: 'TKT-9901', propertyId: 'p1', title: 'Lift stuck on 2nd floor', category: 'Other', priority: 'P2', responsibility: 'Owner', status: 'Open', createdAt: new Date().toISOString(), raisedBy: 'Facilities Desk', log: [{ at: new Date().toISOString(), by: 'Facilities Desk', text: 'Stuck since morning' }] })
  assert.equal(tk.status, 201); await wait()
  n = sent.find(x => x.data.link === `truspace://ticket/${tk.body.data.id}`); assert.ok(n); assert.deepEqual(n.userIds, ['u-o1']); assert.match(n.body, /Lift stuck/)
  sent.length = 0
  const L1 = (await call('GET', '/leases/l1')).body.data
  await call('PATCH', '/leases/l1', { depAdj: [...(L1.depAdj || []), { id: 'da-test', period: '2026-12', ownerId: 'o1', amount: 100000, tds: 0, status: 'Proposed', consent: null, note: 'test', createdAt: new Date().toISOString() }] })
  await wait()
  n = sent.find(x => x.data.link === 'truspace://owner/deposit/da-test'); assert.ok(n); assert.deepEqual(n.userIds, ['u-o1'])
  await call('PATCH', '/leases/l1', { depAdj: L1.depAdj || [] })
  assert.equal((await call('DELETE', '/mobile/push-token', { token: 'fcm-token-o1-phone' }, o1)).status, 200)
  assert.equal(await DeviceToken.countDocuments({ token: 'fcm-token-o1-phone' }), 0)
})

test('live updates: a socket joins a conversation it may see and receives new messages and notify events at once', async () => {
  const { attachRealtime } = await import('../src/services/realtime.js')
  attachRealtime(server) // the test server was started without it
  const { io } = await import('socket.io-client')
  const port = server.address().port
  const connect = tok => new Promise((resolve, reject) => { const s = io(`http://127.0.0.1:${port}`, { path: '/socket.io', auth: { token: tok }, transports: ['websocket'], reconnection: false }); s.on('connect', () => resolve(s)); s.on('connect_error', e => reject(e)) })
  await assert.rejects(connect('bad-token'), /unauthorized/)
  const { accessToken: o1 } = await tokenFor('sr.kondapalli@example.com')
  const s = await connect(o1)
  assert.deepEqual(await new Promise(r => s.emit('thread:join', 'p2', r)), { ok: false }) // not their property
  assert.deepEqual(await new Promise(r => s.emit('thread:join', 'p1', r)), { ok: true })
  const gotMessage = new Promise(r => s.on('message:new', r)); const gotNotify = new Promise(r => s.on('notify', r))
  await call('POST', '/messages', { propertyId: 'p1', ownerId: 'o1', from: 'tdpl', by: 'Facilities Desk', kind: 'Message', text: 'Live hello', at: new Date().toISOString(), files: [], read: { tdpl: true } })
  const m = await gotMessage; assert.equal(m.text, 'Live hello')
  const n = await gotNotify; assert.equal(n.link, 'truspace://thread/p1')
  s.disconnect()
})

/* ---------- Excel import: template, preview, commit ---------- */
import ExcelJS from 'exceljs'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
async function sheetFile(fill) {
  const wb = new ExcelJS.Workbook()
  const add = (title, headers, rows) => { const ws = wb.addWorksheet(title); ws.addRow(headers); rows.forEach(r => ws.addRow(r)) }
  fill(add)
  return new Blob([Buffer.from(await wb.xlsx.writeBuffer())], { type: XLSX })
}
const postSheet = async (url, blob, name = 'import.xlsx', auth = token) => { const fd = new FormData(); fd.append('file', blob, name); const res = await fetch(base + url, { method: 'POST', headers: { Authorization: 'Bearer ' + auth }, body: fd }); return { status: res.status, body: await res.json() } }

test('import template: one sheet per type, dropdowns from the system, staff only', async () => {
  let res = await fetch(base + '/import/template', { headers: { Authorization: 'Bearer ' + token } })
  assert.equal(res.status, 200); assert.equal(res.headers.get('content-type'), XLSX)
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await res.arrayBuffer()))
  assert.deepEqual(wb.worksheets.map(w => w.name), ['Read me', 'Lists', 'Owners', 'Properties', 'Leases'])
  assert.equal(wb.getWorksheet('Lists').state, 'hidden')
  const leases = wb.getWorksheet('Leases')
  assert.equal(leases.getRow(1).getCell(1).value, 'Lease reference')
  const lists = wb.getWorksheet('Lists'); const heads = []; lists.getRow(1).eachCell(c => heads.push(c.value))
  const col = heads.indexOf('owners') + 1; const owners = []; for (let r = 2; r <= 30; r++) { const v = lists.getCell(r, col).value; if (v) owners.push(v) }
  assert.ok(owners.includes('Srinivasa Rao Kondapalli · ABCPK1234F'), 'existing owners are offered in the dropdown')
  const dv = Object.entries(leases.dataValidations.model).find(([range]) => range.startsWith('H2')) // Rent paid
  assert.ok(dv && dv[1].type === 'list' && dv[1].formulae[0].startsWith('Lists!'), 'dropdowns point at the Lists sheet')
  const ownerDv = Object.entries(wb.getWorksheet('Properties').dataValidations.model).find(([range]) => range.startsWith('L2'))[1] // Owner column
  assert.match(ownerDv.formulae[0], /^OFFSET\(Lists!\$\w+\$2,0,0,MAX\(1,\d+\+COUNTA\(Owners!\$A\$2:\$A\$1001\)\),1\)$/, 'the owner dropdown grows with the Owners sheet')
  const liveCol = heads.indexOf('ownersLive') + 1; const first = lists.getCell(owners.length + 2, liveCol).value
  assert.ok(first && first.formula && first.formula.startsWith('IF(Owners!A2=""'), 'rows typed into Owners feed the dropdown')
  // one page's own template: just that sheet, owner dropdown = what exists (no live rows to read)
  res = await fetch(base + '/import/template?sheet=properties', { headers: { Authorization: 'Bearer ' + token } })
  assert.equal(res.status, 200); assert.match(res.headers.get('content-disposition'), /truspace-properties-template\.xlsx/)
  const wb2 = new ExcelJS.Workbook(); await wb2.xlsx.load(Buffer.from(await res.arrayBuffer()))
  assert.deepEqual(wb2.worksheets.map(w => w.name), ['Read me', 'Lists', 'Properties'])
  const od = Object.entries(wb2.getWorksheet('Properties').dataValidations.model).find(([range]) => range.startsWith('L2'))[1]
  assert.match(od.formulae[0], /^Lists!\$\w+\$2:\$\w+\$\d+$/)
  assert.match(String(wb2.getWorksheet('Read me').getCell(1, 1).value), /^TruSpace import — properties$/)
  assert.equal((await fetch(base + '/import/template?sheet=x', { headers: { Authorization: 'Bearer ' + token } })).status, 400)
  // owners can't use it
  const o = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'sr.kondapalli@example.com', password: 'Trust@1234' }) })
  const ot = (await o.json()).data?.accessToken
  res = await fetch(base + '/import/template', { headers: { Authorization: 'Bearer ' + ot } })
  assert.equal(res.status, 403)
})

test('import preview: new, existing and bad rows, references across sheets', async () => {
  const file = await sheetFile(add => {
    add('Owners', ['Owner name', 'Owner type', 'PAN', 'GSTIN', 'Mobile', 'Email', 'Address', 'City'], [
      ['Srinivasa Rao Kondapalli', 'Individual', 'ABCPK1234F', '', '+91 98480 11223', 'sr.kondapalli@example.com', 'Plot 31', 'Hyderabad'], // exists → skip
      ['New Owner One', 'HUF', 'NEWPO1111A', '36NEWPO1111A1Z5', '+91 90000 00001', 'one@example.com', '12 MG Road', 'Vizag'],
      ['Bad Owner', 'Individual', 'BADPAN', '', '', 'not-an-email', '', ''],
      ['New Owner One', 'Individual', 'NEWPO1111A', '', '+91 90000 00002', 'dup@example.com', 'x', ''], // duplicate PAN in file
    ])
    add('Properties', ['Site code', 'Property name', 'Use', 'Status', 'Address', 'City', 'Owner'], [
      ['HYD-BGP-01', 'Begumpet HQ', 'Laboratory', 'Active', 'x', 'Hyderabad', ''], // exists → skip
      ['VZG-MG-01', 'MG Road Lab', 'Laboratory', 'Active', '12 MG Road', 'Vizag', 'NEWPO1111A'], // owner from this file
      ['VZG-MG-02', 'Beach Road CC', 'Collection centre', 'Pipeline', '1 Beach Road', 'Vizag', 'Nobody Known'], // bad owner
      ['VZG-MG-03', 'No status', 'Hospital', 'Open', '2 Beach Road', 'Vizag', 'Srinivasa Rao Kondapalli · ABCPK1234F'], // bad status
    ])
    add('Leases', ['Lease reference', 'Property', 'Owner', 'Lease start', 'Lease end', 'Monthly rent (₹)', 'Rent paid', 'Deposit paid'], [
      ['TDPL-FAC-LSE-001', 'HYD-BGP-01', 'ABCPK1234F', '2023-04-01', '2032-03-31', 320000, 'Advance', 'Yes'], // exists → skip
      ['VZG-LSE-001', 'VZG-MG-01', 'NEWPO1111A', new Date(Date.UTC(2026, 3, 1)), '31/03/2031', '45,000', 'Arrears', 'Yes'],
      ['VZG-LSE-002', 'VZG-MG-01', 'NEWPO1111A', '2026-04-01', '2025-04-01', 45000, 'Advance', ''], // end before start
      ['VZG-LSE-003', 'VZG-MG-02', 'NEWPO1111A', '2026-04-01', '2031-03-31', 45000, 'Advance', ''], // property row has errors
      ['VZG-LSE-004', 'VZG-MG-01', 'NEWPO1111A', '2026-04-01', '2031-03-31', 45000, '', ''], // rent paid missing
    ])
  })
  const r = await postSheet('/import/preview', file)
  assert.equal(r.status, 200); assertEnvelope(r)
  const p = r.body.data
  assert.deepEqual(p.owners.rows.map(x => x.action), ['skip', 'create', 'error', 'error'])
  assert.match(p.owners.rows[2].note, /PAN must look like/); assert.match(p.owners.rows[2].note, /Email does not look right/); assert.match(p.owners.rows[2].note, /Mobile is required/)
  assert.equal(p.owners.rows[3].note, 'Same PAN as row 3')
  assert.deepEqual(p.properties.rows.map(x => x.action), ['skip', 'create', 'error', 'error'])
  assert.match(p.properties.rows[2].note, /Owner “Nobody Known” is not in the system or in the Owners sheet/)
  assert.match(p.properties.rows[3].note, /Status must be one of/)
  assert.deepEqual(p.leases.rows.map(x => x.action), ['skip', 'create', 'error', 'error', 'error'])
  assert.match(p.leases.rows[2].note, /Lease end must be after/)
  assert.match(p.leases.rows[3].note, /Property on row 4 of the Properties sheet has errors/)
  assert.match(p.leases.rows[4].note, /Rent paid is required/)
  assert.deepEqual(p.total, { create: 3, skip: 3, error: 7, rows: 13 })
  assert.equal(r.body.message, 'Ready to add 1 owner new, 1 already there, 2 rows with errors · 1 property new, 1 already there, 2 rows with errors · 1 lease new, 1 already there, 3 rows with errors.')
  // nothing was saved
  assert.equal((await call('GET', '/owners?search=New Owner One')).body.data.length, 0)
})

test('import commit: creates in order with cross-sheet links, skips existing, leaves errors out, is repeatable', async () => {
  const file = await sheetFile(add => {
    add('Owners', ['Owner name', 'PAN', 'GSTIN', 'Mobile', 'Email', 'Address', 'Bank', 'IFSC'], [
      ['New Owner One', 'NEWPO1111A', '36NEWPO1111A1Z5', '+91 90000 00001', 'one@example.com', '12 MG Road', 'SBI', 'sbin0001234'],
      ['Bad Owner', 'BADPAN', '', '1', 'bad@example.com', 'x', '', ''],
    ])
    add('Properties', ['Site code', 'Property name', 'Address', 'City', 'Area (sq ft)', 'Owner'], [
      ['vzg-mg-01', 'MG Road Lab', '12 MG Road', 'Vizag', '1,200', 'New Owner One'],
    ])
    add('Leases', ['Lease reference', 'Property', 'Owner', 'Lease start', 'Lease end', 'Monthly rent (₹)', 'Rent paid', 'Escalation %', 'Escalate every (months)', 'TDS'], [
      ['VZG-LSE-001', 'VZG-MG-01', 'NEWPO1111A', '2026-04-01', '2031-03-31', 45000, 'Arrears', 5, 12, 'No'],
      ['VZG-LSE-002', 'VZG-MG-01', 'New Owner One · NEWPO1111A', '2026-04-01', '2031-03-31', 45000, 'Advance', '', '', ''],
    ])
  })
  let r = await postSheet('/import', file)
  assert.equal(r.status, 201); assertEnvelope(r)
  assert.equal(r.body.message, 'Added 1 owner, 1 property, 2 leases. 1 row with errors left out.')
  assert.deepEqual(r.body.data.added, { owners: 1, properties: 1, leases: 2 })
  const O = (await call('GET', '/owners?search=NEWPO1111A')).body.data[0]
  assert.equal(O.name, 'New Owner One'); assert.equal(O.ifsc, 'SBIN0001234'); assert.equal(O.acctHolder, 'New Owner One'); assert.equal(O.kind, 'Individual'); assert.equal(O.address, '12 MG Road')
  const P = (await call('GET', '/properties?search=VZG-MG-01')).body.data[0]
  assert.equal(P.code, 'VZG-MG-01'); assert.equal(P.ownerId, O.id); assert.equal(P.status, 'Active'); assert.equal(P.area, 1200)
  const ls = (await call('GET', '/leases?propertyId=' + P.id)).body.data.sort((a, b) => a.ref.localeCompare(b.ref))
  assert.equal(ls.length, 2)
  assert.equal(ls[0].ownerId, O.id); assert.equal(ls[0].gstMode, 'Forward'); assert.equal(ls[0].tds, false); assert.equal(ls[0].escPct, 5); assert.equal(ls[0].payTiming, 'Arrears'); assert.equal(ls[0].status, 'Active'); assert.equal(ls[0].dueDay, 5)
  assert.equal(ls[1].tds, true); assert.equal(ls[1].escPct, 0); assert.equal(ls[1].payTiming, 'Advance')
  // the schedule works on an imported lease
  const sch = await call('GET', `/leases/${ls[0].id}/schedule`); assert.equal(sch.status, 200)
  // the same file again: everything is already there
  r = await postSheet('/import', file)
  assert.equal(r.status, 400); assert.match(r.body.message, /Nothing can be added/)
  assert.equal((await call('GET', '/owners?search=NEWPO1111A')).body.data.length, 1)
  // a plain-text upload is refused; a broken .xlsx gets a readable message
  r = await postSheet('/import/preview', new Blob(['hello'], { type: 'text/plain' }), 'notes.txt')
  assert.equal(r.status, 415)
  r = await postSheet('/import/preview', new Blob(['hello'], { type: XLSX }))
  assert.equal(r.status, 400); assert.match(r.body.message, /could not be read as an Excel workbook/)
  // co-shares on a lease from the Owners sheet of the same file
  const csFile = await sheetFile(add => {
    add('Owners', ['Owner name', 'Owner or co-share', 'PAN', 'GSTIN', 'Mobile', 'Email', 'Address'], [['Share Holder', 'Co-share', 'SHRPH1111A', '36SHRPH1111A1Z1', '+91 90000 00009', 'share@example.com', 'x']])
    add('Leases', ['Lease reference', 'Property', 'Owner', 'Lease start', 'Lease end', 'Monthly rent (₹)', 'Rent paid', 'Co-shares', 'Rent changes'], [
      ['VZG-LSE-010', 'VZG-MG-01', 'NEWPO1111A', '2026-05-01', '2031-04-30', 50000, 'Advance', 'SHRPH1111A:25', '2029-05-01:10%, 2030-05-01:+2000/12 to 2032-12-31, 2033-01-01:60000'],
      ['VZG-LSE-011', 'VZG-MG-01', 'NEWPO1111A', '2026-05-01', '2031-04-30', 50000, 'Advance', 'SHRPH1111A:100'],
      ['VZG-LSE-012', 'VZG-MG-01', 'NEWPO1111A', '2026-05-01', '2031-04-30', 50000, 'Advance', 'NOBODY9999Z:10'],
    ])
  })
  const pv = await postSheet('/import/preview', csFile)
  assert.deepEqual(pv.body.data.leases.rows.map(x => x.action), ['create', 'error', 'error'])
  assert.match(pv.body.data.leases.rows[1].note, /the owner must keep some of the rent/); assert.match(pv.body.data.leases.rows[2].note, /Co-share “NOBODY9999Z” is not in the system/)
  const rc = await postSheet('/import', csFile); assert.equal(rc.status, 201, rc.body.message)
  const csO = (await call('GET', '/owners?search=SHRPH1111A')).body.data[0]; assert.equal(csO.party, 'Co-share'); assert.equal(csO.gstin, '')
  const csL = (await call('GET', '/leases?search=VZG-LSE-010')).body.data[0]
  assert.deepEqual(csL.owners.map(x => [x.ownerId === csO.id ? 'cs' : 'owner', x.rent, x.dep, x.gst, x.role]), [['owner', 75, 100, '', undefined], ['cs', 25, 0, 'None', 'coShare']])
  assert.deepEqual(csL.rentSteps.map(s => [s.from, s.kind, s.value, s.every, s.until]), [['2029-05-01', 'pct', 10, 0, ''], ['2030-05-01', 'amt', 2000, 12, '2032-12-31'], ['2033-01-01', 'rent', 60000, 0, '']])
})

test('Ledger Trace: rent goes there as it is generated, its status comes back, and it is locked here', async () => {
  const http = await import('node:http')
  const { env } = await import('../src/config/env.js')
  // a fake Ledger Trace: records what it is sent, answers like the real intake (same invoice again = same document)
  const got = []; const made = {}; let down = false
  const lt = http.createServer((req, res) => {
    let raw = ''; req.on('data', c => { raw += c }); req.on('end', () => {
      const body = JSON.parse(raw || '{}'); got.push({ url: req.url, key: req.headers['x-api-key'], body })
      if (down) { res.writeHead(500, { 'Content-Type': 'application/json' }); return res.end('{"ok":false,"error":"Server error"}') }
      const existing = !!made[body.invoiceId]; made[body.invoiceId] ||= `COS-2027-${String(Object.keys(made).length + 1).padStart(3, '0')}`
      res.writeHead(existing ? 200 : 201, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true, ref: made[body.invoiceId], stage: 1, label: 'Registered', ...(existing ? { existing: true } : {}) }))
    })
  })
  await new Promise(r => lt.listen(0, r))
  const saved = { ...env.ledgertrace }
  Object.assign(env.ledgertrace, { url: `http://127.0.0.1:${lt.address().port}`, apiKey: 'lt-intake-key', statusKey: 'lt-status-key', from: '2027-01' })
  try {
    // 1 · generating a month sends every rent invoice once
    const gen = await call('POST', '/invoices/generate', { period: '2027-01' })
    assert.equal(gen.status, 200)
    assert.ok(gen.body.data.created.length > 0)
    assert.equal(got.length, gen.body.data.created.filter(c => c.type === 'Rent').length, 'only rent goes to Ledger Trace — maintenance stays here')
    assert.ok(got.every(g => g.url === '/api/truspace/rent-invoice/' && g.key === 'lt-intake-key' && g.body.type === 'Rent'))
    const first = got[0].body
    assert.equal(first.period, '2027-01'); assert.equal(first.periodLabel, 'Jan 2027')
    assert.ok(first.owner.name && first.property.code && first.lease.ref)
    assert.ok(['194-I', '206AA'].includes(first.tds.section))
    const inv = (await call('GET', `/invoices/${first.invoiceId}`)).body.data
    assert.match(inv.lt.ref, /^COS-2027-/)
    assert.equal(inv.status, 'Submitted') // Registered in Ledger Trace = Submitted here
    const cfg = await call('GET', '/ledgertrace/config')
    assert.deepEqual(cfg.body.data, { on: true, from: '2027-01' })
    assert.ok(inv.log.some(l => /Sent to Ledger Trace as COS-2027-/.test(l.text)))

    // 2 · once there, approval, payment and deletion are refused here
    const locked = await call('PATCH', `/invoices/${inv.id}`, { status: 'Approved' })
    assert.equal(locked.status, 409); assert.match(locked.body.message, /in Ledger Trace as COS-2027-/)
    assert.equal((await call('DELETE', `/invoices/${inv.id}`)).status, 409)
    assert.equal((await call('PATCH', `/invoices/${inv.id}`, { desc: 'note only' })).status, 200) // other fields still editable

    // 3 · the status comes back from Ledger Trace
    const status = (b, key = 'lt-status-key') => fetch(base + '/ledgertrace/status', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': key }, body: JSON.stringify(b) }).then(async r => ({ status: r.status, body: await r.json() }))
    assert.equal((await status({ invoiceId: inv.id, status: 'Verified' }, 'wrong')).status, 401)
    const v = await status({ invoiceId: inv.id, number: inv.number, ltRef: inv.lt.ref, stage: 3, stageLabel: 'CMD Invoice Approval', status: 'Verified', note: '' })
    assert.equal(v.status, 200, JSON.stringify(v.body)); assert.equal(v.body.success, true)
    let now = (await call('GET', `/invoices/${inv.id}`)).body.data
    assert.equal(now.status, 'Verified'); assert.equal(now.lt.stage, 3)
    const p = await status({ invoiceId: inv.id, number: inv.number, ltRef: inv.lt.ref, stage: 9, stageLabel: 'Completed', status: 'Paid', paidOn: '2027-01-06', utr: 'HDFCR5202701060001', paidAmount: inv.net })
    assert.equal(p.status, 200)
    now = (await call('GET', `/invoices/${inv.id}`)).body.data
    assert.equal(now.status, 'Paid'); assert.equal(now.paidDate, '2027-01-06'); assert.equal(now.utr, 'HDFCR5202701060001'); assert.equal(now.paidAmount, inv.net)
    assert.ok(now.log.some(l => l.by === 'Ledger Trace' && /UTR HDFCR5202701060001/.test(l.text)))
    assert.equal((await status({ invoiceId: inv.id, status: 'Approved' })).status, 409) // never back from Paid
    assert.equal((await status({ invoiceId: 'nope', status: 'Paid' })).status, 404)

    // 4 · a failed send stays on the invoice until someone presses "Send again"; sending twice never doubles it
    const other = (await call('GET', '/invoices?period=2027-02&limit=1')).body.data[0]
    assert.equal(other, undefined)
    down = true
    const before2 = got.length
    const gen2 = await call('POST', '/invoices/generate', { period: '2027-02' })
    const rent2 = gen2.body.data.created.filter(c => c.type === 'Rent')
    assert.ok(rent2.length > 1)
    assert.equal(got.length, before2 + 1) // stopped after the first failure: the rest were not each tried
    assert.ok(rent2.slice(1).every(c => /failed earlier in this run/.test(c.ledgerTrace)))
    assert.ok(gen2.body.data.created.filter(c => c.type === 'Maintenance').every(c => !c.ledgerTrace), 'maintenance is never sent')
    const failedId = rent2[0].id
    let failed = (await call('GET', `/invoices/${failedId}`)).body.data
    assert.ok(failed.lt.error && !failed.lt.ref)
    assert.match(gen2.body.data.created[0].ledgerTrace, /^not sent:/)
    down = false
    const again = await call('POST', `/ledgertrace/send/${failedId}`)
    assert.equal(again.status, 200, JSON.stringify(again.body))
    failed = (await call('GET', `/invoices/${failedId}`)).body.data
    assert.match(failed.lt.ref, /^COS-2027-/); assert.equal(failed.lt.error, undefined)
    const twice = await call('POST', `/ledgertrace/send/${failedId}`)
    assert.equal(twice.status, 400); assert.match(twice.body.message, /Already in Ledger Trace/)
    // months before LEDGERTRACE_FROM were entered in Ledger Trace by hand: never sent
    const old = (await call('GET', '/invoices?type=Rent&open=true&limit=100')).body.data.find(x => x.period < '2027-01' && !x.lt)
    assert.ok(old, 'an unpaid rent invoice from before the go-live month')
    const refused = await call('POST', `/ledgertrace/send/${old.id}`)
    assert.equal(refused.status, 400); assert.match(refused.body.message, /handled in Ledger Trace by hand/)
    const owner = await tokenFor('sr.kondapalli@example.com')
    assert.equal((await call('POST', `/ledgertrace/send/${failedId}`, null, owner.accessToken)).status, 403)
  } finally {
    Object.assign(env.ledgertrace, saved)
    lt.close()
  }
})

test('Ledger Trace vendors: owners are mapped to vendor codes, rent is sent with the code, and nothing else can change it', async () => {
  const http = await import('node:http')
  const { env } = await import('../src/config/env.js')
  const VENDORS = [{ code: 'VEN-0042', name: 'K Srinivasa Rao', gstin: '', pan: true }, { code: 'VEN-0007', name: 'Lakshmi N Pydi', gstin: '', pan: true }]
  const got = []
  const lt = http.createServer((req, res) => {
    let raw = ''; req.on('data', c => { raw += c }); req.on('end', () => {
      got.push({ url: req.url, method: req.method, key: req.headers['x-api-key'], body: raw ? JSON.parse(raw) : null })
      res.writeHead(req.method === 'GET' ? 200 : 201, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(req.method === 'GET' ? { ok: true, vendors: VENDORS } : { ok: true, ref: 'COS-2027-900', stage: 1, label: 'Registered' }))
    })
  })
  await new Promise(r => lt.listen(0, r))
  const saved = { ...env.ledgertrace }
  Object.assign(env.ledgertrace, { url: `http://127.0.0.1:${lt.address().port}`, apiKey: 'lt-intake-key', from: '2027-09' })
  try {
    const list = await call('GET', '/ledgertrace/vendors')
    assert.equal(list.status, 200); assert.deepEqual(list.body.data.map(v => v.code), ['VEN-0042', 'VEN-0007'])
    assert.equal(got[0].key, 'lt-intake-key'); assert.equal(got[0].url, '/api/truspace/vendors/')
    const sr = (await call('GET', '/owners?search=Kondapalli')).body.data[0]
    const ln = (await call('GET', '/owners?search=Pydi')).body.data[0]
    // bad code, unknown code, one vendor for two owners: refused
    assert.equal((await call('PUT', '/ledgertrace/vendors', { map: { [sr.id]: 'ABC' } })).status, 400)
    assert.match((await call('PUT', '/ledgertrace/vendors', { map: { [sr.id]: 'VEN-9999' } })).body.message, /not in Ledger Trace/)
    assert.match((await call('PUT', '/ledgertrace/vendors', { map: { [sr.id]: 'VEN-0042', [ln.id]: 'VEN-0042' } })).body.message, /one owner only/)
    const put = await call('PUT', '/ledgertrace/vendors', { map: { [sr.id]: 'ven-0042' } })
    assert.equal(put.status, 200, JSON.stringify(put.body)); assert.equal(put.body.data.set, 1)
    let O = (await call('GET', `/owners/${sr.id}`)).body.data
    assert.equal(O.vendorCode, 'VEN-0042'); assert.equal(O.vendorName, 'K Srinivasa Rao'); assert.ok(O.vendorMapped.at)
    assert.match((await call('PUT', '/ledgertrace/vendors', { map: { [ln.id]: 'VEN-0042' } })).body.message, /one owner only/)
    // the owner form and the owner themself can neither change nor clear it
    const { id, ...body } = O
    await call('PUT', `/owners/${id}`, { ...body, vendorCode: 'VEN-0007' })
    await call('PUT', `/owners/${id}`, (({ vendorCode, vendorName, vendorMapped, ...rest }) => rest)(body)) // eslint-disable-line no-unused-vars
    const ownerTok = (await tokenFor('sr.kondapalli@example.com')).accessToken
    await call('PATCH', `/owners/${id}`, { vendorCode: 'VEN-0007' }, ownerTok)
    assert.equal((await call('GET', `/owners/${id}`)).body.data.vendorCode, 'VEN-0042')
    assert.equal((await call('PUT', '/ledgertrace/vendors', { map: { [sr.id]: 'VEN-0007' } }, ownerTok)).status, 403)
    // rent for the owner goes to Ledger Trace with the code
    const gen = await call('POST', '/invoices/generate', { period: '2027-09' })
    assert.equal(gen.status, 200)
    const sent = got.filter(g => g.method === 'POST').map(g => g.body)
    assert.ok(sent.length)
    assert.ok(sent.filter(b => b.owner.name === sr.name).every(b => b.owner.vendorCode === 'VEN-0042'))
    assert.ok(sent.filter(b => b.owner.name !== sr.name).every(b => b.owner.vendorCode !== 'VEN-0042'))
    // clearing the mapping
    const clr = await call('PUT', '/ledgertrace/vendors', { map: { [sr.id]: '' } })
    assert.equal(clr.body.data.cleared, 1); assert.equal((await call('GET', `/owners/${sr.id}`)).body.data.vendorCode, undefined)
    // new owners get their own code, OWN-0001 onwards, whatever the screen sends
    const n1 = await call('POST', '/owners', { name: 'New Owner One', vendorCode: 'VEN-0042' })
    assert.equal(n1.status, 201, JSON.stringify(n1.body)); assert.match(n1.body.data.vendorCode, /^OWN-\d{4}$/)
    const own = k => `OWN-${String(+n1.body.data.vendorCode.slice(4) + k).padStart(4, '0')}`
    const n2 = await call('PUT', '/owners/own-test-2', { name: 'New Owner Two' })
    assert.equal(n2.body.data.vendorCode, own(1))
    await call('PUT', '/owners/own-test-2', { name: 'New Owner Two (edited)' })
    assert.equal((await call('GET', '/owners/own-test-2')).body.data.vendorCode, own(1)) // kept on edits
    await call('DELETE', `/owners/${n1.body.data.id}`)
    assert.equal((await call('POST', '/owners', { name: 'New Owner Three' })).body.data.vendorCode, own(2)) // never reused
    // a new owner can still be mapped to a vendor already in Ledger Trace
    assert.equal((await call('PUT', '/ledgertrace/vendors', { map: { 'own-test-2': 'VEN-0007' } })).status, 200)
    assert.equal((await call('GET', '/owners/own-test-2')).body.data.vendorCode, 'VEN-0007')
    // Ledger Trace down: a clear message, nothing stored
    lt.close(); await new Promise(r => setTimeout(r, 20))
    const down = await call('PUT', '/ledgertrace/vendors', { map: { [sr.id]: 'VEN-0042' } })
    assert.equal(down.status, 502); assert.match(down.body.message, /could not be reached/)
    assert.equal((await call('GET', `/owners/${sr.id}`)).body.data.vendorCode, undefined)
  } finally {
    Object.assign(env.ledgertrace, saved)
    lt.close()
  }
})

test('Sync from Ledger Trace: an old month raised here takes the paid document there by vendor code and month', async () => {
  const http = await import('node:http')
  const { env } = await import('../src/config/env.js')
  const doc = (ref, net, extra = {}) => ({ ref, stage: 9, stageLabel: 'Paid', status: 'Paid', vendor: 'K Srinivasa Rao', category: 'Rent', period: 'Jun 2025', invDate: '2025-06-01', base: net, gst: 0, total: net, tds: 0, net, paidAmount: net, paidOn: '2025-06-09', utr: `UTR-${ref}`, mode: 'NEFT', payments: [{ date: '2025-06-09', amount: net, mode: 'NEFT', utr: `UTR-${ref}` }], linkedTo: '', ...extra })
  let docs = []; const asked = []
  const lt = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); asked.push(Object.fromEntries(u.searchParams))
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (u.pathname === '/api/truspace/vendors/') return res.end(JSON.stringify({ ok: true, vendors: [{ code: 'VEN-0042', name: 'K Srinivasa Rao' }] }))
    const ref = u.searchParams.get('ref')
    res.end(JSON.stringify({ ok: true, docs: ref ? docs.filter(d => d.ref === ref) : docs }))
  })
  await new Promise(r => lt.listen(0, r))
  const saved = { ...env.ledgertrace }
  Object.assign(env.ledgertrace, { url: `http://127.0.0.1:${lt.address().port}`, apiKey: 'lt-intake-key', from: '2099-01' })
  try {
    const sr = (await call('GET', '/owners?search=Kondapalli')).body.data[0]
    const gen = await call('POST', '/invoices/generate', { periods: ['2025-06'], ownerIds: [sr.id] })
    const inv = gen.body.data.created.find(c => c.type === 'Rent'); assert.ok(inv, JSON.stringify(gen.body))
    // no vendor code yet
    await call('PUT', '/ledgertrace/vendors', { map: { [sr.id]: '' } })
    assert.match((await call('POST', `/ledgertrace/sync/${inv.id}`)).body.message, /no vendor code/)
    assert.equal((await call('PUT', '/ledgertrace/vendors', { map: { [sr.id]: 'VEN-0042' } })).status, 200)
    // nothing there
    assert.match((await call('POST', `/ledgertrace/sync/${inv.id}`)).body.message, /Nothing in Ledger Trace/)
    // two documents, neither matching the amount: choose
    docs = [doc('COS-2025-011', 1), doc('COS-2025-012', 2)]
    const ch = await call('POST', `/ledgertrace/sync/${inv.id}`)
    assert.equal(ch.status, 200); assert.equal(ch.body.data.choose.length, 2)
    assert.equal((await call('GET', `/invoices/${inv.id}`)).body.data.status !== 'Paid', true)
    // a paid payment voucher beside an unpaid invoice: the paid one, even when the unpaid one has our amount
    docs = [doc('INS-2025-001', inv.net, { status: 'Submitted', stage: 1, stageLabel: 'Registered', paidAmount: 0, paidOn: '', utr: '', payments: [] }), doc('EBS-2025-002', inv.net - 500)]
    const pv = await call('POST', `/ledgertrace/sync/${inv.id}`)
    assert.equal(pv.body.data.ref, 'EBS-2025-002', JSON.stringify(pv.body))
    await (await import('../src/models/index.js')).models.invoices.updateOne({ _id: inv.id }, { $unset: { lt: 1 } })
    // the vendor's water bill of the month, paid, is not taken for rent
    docs = [doc('GFP-2025-003', 1892, { category: 'PAYMENT TOWARDS WATER BILL' }), doc('INS-2025-004', inv.net, { category: 'RENT', status: 'Submitted', stage: 1, stageLabel: 'Registered', paidAmount: 0, paidOn: '', utr: '', payments: [] })]
    assert.equal((await call('POST', `/ledgertrace/sync/${inv.id}`)).body.data.ref, 'INS-2025-004')
    await (await import('../src/models/index.js')).models.invoices.updateOne({ _id: inv.id }, { $set: { status: 'Submitted' } }) // paid by the voucher synced above
    // admin takes it back for correction: only linked by a sync, so it is let go even while the document stands (with a warning)
    const rel = await call('POST', `/aims/reopen/${inv.id}`)
    assert.equal(rel.status, 200); assert.match(rel.body.message, /INS-2025-004 is still in Ledger Trace and is no longer linked here/)
    const free = (await call('GET', `/invoices/${inv.id}`)).body.data; assert.deepEqual([free.lt, free.status], [undefined, 'Submitted'])
    await (await import('../src/models/index.js')).models.invoices.updateOne({ _id: inv.id }, { $unset: { lt: 1 }, $set: { status: 'Approved' } })
    // two paid: the one with our net
    docs = [doc('COS-2025-011', 1), doc('COS-2025-013', inv.net)]
    const okr = await call('POST', `/ledgertrace/sync/${inv.id}`)
    assert.equal(okr.status, 200, JSON.stringify(okr.body)); assert.equal(okr.body.data.ref, 'COS-2025-013')
    assert.deepEqual(asked.at(-1), { vendor: 'VEN-0042', period: '2025-06' })
    const I = (await call('GET', `/invoices/${inv.id}`)).body.data
    assert.equal(I.status, 'Paid'); assert.equal(I.utr, 'UTR-COS-2025-013'); assert.equal(I.paidDate, '2025-06-09')
    assert.equal(I.lt.ref, 'COS-2025-013'); assert.equal(I.lt.synced, true); assert.equal(I.lt.doc.net, inv.net)
    assert.ok(I.log.some(l => /Synced from Ledger Trace COS-2025-013/.test(l.text)))
    // again: asks by its own reference
    await call('POST', `/ledgertrace/sync/${inv.id}`)
    assert.equal(asked.at(-1).ref, 'COS-2025-013')
    // locked like any invoice in Ledger Trace
    assert.equal((await call('PATCH', `/invoices/${inv.id}`, { base: 1 })).status, 409)
    // a second invoice can never take the same document; the month sync reports each
    // (a double from before one invoice a month was enforced: it can no longer be raised through the API)
    await (await import('../src/models/index.js')).models.invoices.create({ _id: 'sync-other', number: 'SR/25-26/099', propertyId: I.propertyId, leaseId: I.leaseId, ownerId: sr.id, type: 'Rent', period: '2025-06', date: '2025-06-01', base: 1000, gst: 0, tds: 0, total: 1000, net: 1000, status: 'Submitted' })
    docs = [doc('COS-2025-013', inv.net)]
    assert.match((await call('POST', '/ledgertrace/sync/sync-other')).body.message, /already linked to another invoice/)
    const month = await call('POST', '/ledgertrace/sync', { period: '2025-06' })
    assert.equal(month.status, 200); assert.equal(month.body.data.synced, 1); assert.equal(month.body.data.failed, 1)
    // maintenance: its own invoice takes the vendor's maintenance document of the month, never the rent one — and rent never takes maintenance
    const mi = gen.body.data.created.find(c => c.type === 'Maintenance'); assert.ok(mi, 'maintenance generated for the old month too')
    const maintDoc = doc('GFP-2025-021', 999, { category: 'PAYMENT TOWARDS MAINTANATNCE EXPENCES FOR THE MONTH' })
    docs = [doc('EBS-2025-020', 5000, { category: 'PAYMENT TOWARDS RENT FOR THE MONTH OF JUNE 2025' }), maintDoc]
    const ms = await call('POST', `/ledgertrace/sync/${mi.id}`)
    assert.equal(ms.status, 200, JSON.stringify(ms.body)); assert.equal(ms.body.data.ref, 'GFP-2025-021')
    const M = (await call('GET', `/invoices/${mi.id}`)).body.data
    assert.equal(M.status, 'Paid'); assert.equal(M.utr, 'UTR-GFP-2025-021'); assert.equal(M.lt.synced, true)
    docs = [doc('GFP-2025-022', 999, { category: 'REPAIRS & MAINTENANCE' })]
    assert.match((await call('POST', '/ledgertrace/sync/sync-other')).body.message, /Nothing in Ledger Trace/, 'a rent invoice never takes a maintenance document')
    const mm = await call('POST', '/ledgertrace/sync', { period: '2025-06', type: 'Maintenance' })
    assert.equal(mm.status, 200); assert.deepEqual(mm.body.data.rows.map(r => r.id), [mi.id])
    assert.equal((await call('POST', '/ledgertrace/sync', { period: '2025-06', type: 'Water' })).status, 400)
    // staff only
    const owner = (await tokenFor('sr.kondapalli@example.com')).accessToken
    assert.equal((await call('POST', `/ledgertrace/sync/${inv.id}`, {}, owner)).status, 403)
  } finally {
    Object.assign(env.ledgertrace, saved)
    lt.close()
  }
})

test('termination: condition from the dates, approvals in order, close only when complete, then rent stops and all is locked', async () => {
  const L0 = (await call('GET', '/leases/l3')).body.data
  const staff = (await tokenFor('facilities@trustlab.example')).accessToken
  const save = (b, t = token) => call('PUT', '/leases/l3/termination', b, t)
  const approve = (step, t = token) => call('POST', '/leases/l3/termination/approve', { step }, t)

  // raise: mutual agreement, effective inside the lock-in → condition 1
  let r = await save({ ground: 'mutual', by: 'TDPL', noticeDate: '2026-12-07', eff: '2026-12-31', hand: '2026-12-31', reason: 'Moving the lab to a larger site', amt: { elec: 38450 } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  let T = r.body.data.termination
  assert.equal(T.summary.type, 1); assert.equal(T.summary.cut, '2026-12-31'); assert.equal(T.status, 'Open')
  assert.equal((await save({ ground: 'nope' })).status, 400)
  assert.equal((await save({ eff: '31-12-2026' })).status, 400)
  // the generic lease save cannot change the termination
  assert.equal((await call('PATCH', '/leases/l3', { termination: { closed: true } })).status, 409)

  // approvals: in order, CMD only by an administrator; changing the figures clears them
  assert.match((await approve('bhOps')).body.message, /Waiting for Premises in-charge/)
  for (const s of ['incharge', 'bhOps']) assert.equal((await approve(s, staff)).status, 200)
  r = await save({ amt: { elec: 40000 } })
  assert.match(r.body.message, /Approvals were cleared/)
  assert.deepEqual(r.body.data.termination.approvals, {})
  for (const s of ['incharge', 'bhOps', 'bhCom', 'corp', 'ap']) assert.equal((await approve(s, staff)).status, 200, s)
  assert.equal((await approve('cmd', staff)).status, 403)
  assert.equal((await approve('cmd')).status, 200)

  // close: refused while anything is open, then done
  let c = await call('POST', '/leases/l3/termination/close')
  assert.equal(c.status, 400); assert.match(c.body.message, /Still open:.*cheque details.*handover.*No Due Certificate/)
  const owners = Object.fromEntries(['o3', 'o8'].map(id => [id, { chq: 'CHQ' + id, chqDate: '2026-12-31', ndc: true }]))
  r = await save({ owners, checklist: Array(10).fill(true), gate: { agree: true, refund: true } })
  assert.equal(r.status, 200)
  assert.equal(Object.keys(r.body.data.termination.approvals).length, 6) // cheques and checklists don't clear approvals
  c = await call('POST', '/leases/l3/termination/close')
  assert.equal(c.status, 200, JSON.stringify(c.body)); assert.match(c.body.message, /terminated with effect from 2026-12-31/)
  T = c.body.data.termination
  assert.equal(T.closed, true); assert.ok(T.log.some(l => /Termination closed/.test(l.text)))

  // after closing: locked, property terminated, no rent from the cut-off month, owners read-only there
  assert.equal((await save({ reason: 'x' })).status, 409)
  assert.equal((await call('DELETE', '/leases/l3/termination')).status, 409)
  assert.equal((await call('PATCH', '/leases/l3', { notes: 'x' })).status, 409)
  assert.equal((await call('GET', `/properties/${L0.propertyId}`)).body.data.status, 'Terminated')
  const gen = await call('POST', '/invoices/generate', { period: '2027-03' })
  assert.ok(gen.body.data.skipped.some(s => s.leaseRef === L0.ref && /Terminated/.test(s.reason)))
  assert.ok(!gen.body.data.created.some(x => x.leaseRef === L0.ref))
  const owner = (await tokenFor('ln.pydi@example.com')).accessToken
  const t = await call('POST', '/tickets', { no: 'TKT-9900', propertyId: L0.propertyId, title: 'After termination', priority: 'P3' }, owner)
  assert.equal(t.status, 403); assert.match(t.body.message, /terminated/)
  assert.equal((await call('GET', '/tickets', null, owner)).status, 200) // still readable

  // a lapse case waits for the cure period's outcome; a withdrawn case is kept in the history
  const l = '/leases/l2/termination'
  r = await call('PUT', l, { ground: 'owner', by: 'TDPL', noticeDate: '2026-12-07', eff: '2027-03-31', lapse: { what: 'Structural or major repairs not carried out', defNotice: '2026-11-16', cure: 30, status: 'await' } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.ok([4, 6].includes(r.body.data.termination.summary.type))
  assert.match((await call('POST', l + '/approve', { step: 'incharge' })).body.message, /cure period is over/)
  r = await call('DELETE', l)
  assert.equal(r.status, 200)
  assert.equal(r.body.data.termination, undefined)
  assert.equal(r.body.data.terminationHistory.at(-1).status, 'Withdrawn')
  assert.equal((await call('PUT', l, { ground: 'mutual' }, owner)).status, 403) // owners never change a termination
})

test('generate rent: one or several months, every lease or chosen ones; a run for some leases does not stop the 1st', async () => {
  const { runIfDue, InvoiceRun } = await import('../src/services/invoiceGenerator.js')
  // chosen lease, two months
  const one = await call('POST', '/invoices/generate', { periods: ['2027-05', '2027-06'], leaseIds: ['l1'] })
  assert.equal(one.status, 200, JSON.stringify(one.body))
  assert.deepEqual(one.body.data.periods, ['2027-05', '2027-06'])
  assert.ok(one.body.data.created.length >= 2)
  assert.ok(one.body.data.created.every(c => c.leaseRef === 'TDPL-FAC-LSE-001'))
  assert.match(one.body.message, /generated for May 2027, Jun 2027/)
  // again: nothing twice
  const again = await call('POST', '/invoices/generate', { periods: ['2027-05'], leaseIds: ['l1'] })
  assert.equal(again.body.data.created.length, 0)
  assert.ok(again.body.data.skipped.some(s => s.reason === 'Already invoiced'))
  // a partial run is marked so, and the rest of the month is still generated when everyone is run
  assert.equal((await InvoiceRun.findById('rent-2027-05').lean()).partial, true)
  const all = await call('POST', '/invoices/generate', { periods: ['2027-05'] })
  assert.ok(all.body.data.created.length > 0)
  assert.ok(!all.body.data.created.some(c => c.leaseRef === 'TDPL-FAC-LSE-001')) // already done
  assert.equal((await InvoiceRun.findById('rent-2027-05').lean()).partial, false)
  // a chosen lease that does not run that month says why
  const early = await call('POST', '/invoices/generate', { periods: ['2020-01'], leaseIds: ['l1'] })
  assert.match(early.body.data.skipped[0].reason, /Lease starts/)
  // validation
  assert.equal((await call('POST', '/invoices/generate', { periods: ['2027-13'] })).status, 400)
  // chosen owners and the invoice date per month (earlier dates allowed)
  const sr = (await call('GET', '/owners?search=Kondapalli')).body.data[0]
  const byOwner = await call('POST', '/invoices/generate', { periods: ['2027-10', '2027-11'], ownerIds: [sr.id], dates: { '2027-10': '2027-09-20' } })
  assert.equal(byOwner.status, 200, JSON.stringify(byOwner.body))
  assert.ok(byOwner.body.data.created.length >= 2)
  assert.ok(byOwner.body.data.created.every(c => c.owner === sr.name))
  assert.ok(byOwner.body.data.created.filter(c => c.period === '2027-10').every(c => c.date === '2027-09-20'))
  assert.ok(byOwner.body.data.created.filter(c => c.period === '2027-11').every(c => c.date === '2027-11-01'))
  assert.equal((await call('POST', '/invoices/generate', { periods: ['2027-10'], dates: { '2027-10': '2027-02-30' } })).status, 400)
  assert.equal((await call('POST', '/invoices/generate', { periods: ['2027-10'], ownerIds: [] })).status, 400)
  assert.equal((await call('POST', '/invoices/generate', { leaseIds: [] })).status, 400)
  // maintenance paid to one payee: the whole amount to them alone (even someone not on the lease), nobody else
  assert.equal((await call('PATCH', '/leases/l5', { maintTo: 'nobody' })).status, 400)
  assert.equal((await call('PATCH', '/leases/l5', { maintTo: 'o2' })).status, 200)
  const mt = await call('POST', '/invoices/generate', { periods: ['2026-07'], types: ['Maintenance'], leaseIds: ['l5'] })
  assert.equal(mt.status, 200, mt.body.message)
  const mts = (await call('GET', '/invoices?leaseId=l5&period=2026-07&type=Maintenance&limit=10')).body.data
  assert.deepEqual(mts.map(i => i.ownerId), ['o2'], 'one invoice, to the payee alone'); assert.ok(mts[0].base >= 2500, 'the full maintenance')
  const onlyPayee = await call('POST', '/invoices/generate', { periods: ['2026-06'], types: ['Maintenance'], ownerIds: ['o2'] })
  const refL5 = (await call('GET', '/leases/l5')).body.data.ref
  assert.ok(onlyPayee.body.data.created.some(c => c.leaseRef === refL5), 'choosing the payee finds the lease they are paid maintenance on')
  // a maintenance person (not an owner): a payment voucher, no GST
  const mp = await call('POST', '/owners', { name: 'K Seshrao', party: 'Maintenance', kind: 'Individual', phone: '+91 90000 00001', pan: 'HUOPK9879Q', acctNo: '123456789012', ifsc: 'ICIC0001234' })
  assert.equal(mp.status, 201, mp.body.message); assert.match(mp.body.data.vendorCode, /^OWN-\d{4}$/)
  assert.equal((await call('PATCH', '/leases/l5', { maintTo: mp.body.data.id })).status, 200)
  await call('POST', '/invoices/generate', { periods: ['2026-05'], types: ['Maintenance'], leaseIds: ['l5'] })
  const mv = (await call('GET', '/invoices?leaseId=l5&period=2026-05&type=Maintenance&limit=10')).body.data
  assert.deepEqual(mv.map(i => [i.ownerId, i.voucher, i.gst]), [[mp.body.data.id, true, 0]], 'the maintenance person alone, by payment voucher, no GST')
  assert.match(mv[0].desc, /^Maintenance for May 2026/)
  assert.equal((await call('PATCH', '/leases/l5', { maintTo: '' })).status, 200)
  assert.equal(typeof runIfDue, 'function')
  // two releases a month: advance leases on the 1st, arrears leases (l2) on the month's last day, dated that day
  const leaseRefs = Object.fromEntries((await call('GET', '/leases?limit=50')).body.data.map(L => [L.id, L.ref]))
  const inv = async (period, leaseId) => (await call('GET', `/invoices?leaseId=${leaseId}&period=${period}&type=Rent&limit=10`)).body.data
  await runIfDue('2028-02-01')
  assert.ok((await inv('2028-02', 'l1')).length, 'advance lease billed on the 1st')
  assert.equal((await inv('2028-02', 'l1'))[0].date, '2028-02-01')
  assert.equal((await inv('2028-02', 'l2')).length, 0, 'arrears lease waits for the last day')
  await runIfDue('2028-02-28'); assert.equal((await inv('2028-02', 'l2')).length, 0, 'Feb 2028 has 29 days: not yet on the 28th')
  await runIfDue('2028-02-29')
  const arr = await inv('2028-02', 'l2'); assert.ok(arr.length, 'arrears lease billed on the last day')
  assert.ok(arr.every(i => i.date === '2028-02-29'), 'dated the last day'); assert.ok(arr.every(i => /for Feb 2028/.test(i.desc)), 'for that same month'); assert.ok(arr.every(i => i.dueDate >= '2028-03-01'), 'due next month')
  assert.ok((await InvoiceRun.findById('rent-2028-02').lean()).parts.arrears)
  assert.equal(await runIfDue('2028-02-29'), null, 'nothing twice')
  // a 30-day month: the 30th, not before
  await runIfDue('2028-04-01'); await runIfDue('2028-04-29'); assert.equal((await inv('2028-04', 'l2')).length, 0)
  await runIfDue('2028-04-30'); assert.ok((await inv('2028-04', 'l2')).every(i => i.date === '2028-04-30') && (await inv('2028-04', 'l2')).length)
  // the last day missed (server down): caught up on the next start, still dated that last day (a 31-day month)
  await runIfDue('2028-05-01'); assert.equal((await inv('2028-05', 'l2')).length, 0)
  await runIfDue('2028-06-02')
  const late = await inv('2028-05', 'l2'); assert.ok(late.length && late.every(i => i.date === '2028-05-31'), 'missed last day caught up')
  assert.ok(leaseRefs.l2)
})

test('AIMS: rent and maintenance go there as service receipts, the status comes back, and Ledger Trace is not sent to directly', async () => {
  const http = await import('node:http')
  const { env } = await import('../src/config/env.js')
  const { refreshFromAims } = await import('../src/services/aims.js')
  const PER = '2028-07', NEXT = '2028-08'
  // a fake AIMS that answers like the real one (backend/core/services/truspace.py)
  const services = []; const got = []; const made = {}; let state = {}, ltError = '', down = false; const ltHits = []
  const aims = http.createServer((req, res) => {
    let raw = ''; req.on('data', c => { raw += c }); req.on('end', () => {
      const say = (code, b) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)) }
      const u = new URL(req.url, 'http://x'); const body = raw ? JSON.parse(raw) : null
      if (down) return say(500, { error: 'boom' })
      if (req.headers['x-api-key'] !== 'aims-key') return say(401, { error: 'bad key' })
      if (u.pathname.endsWith('/masters/')) return say(200, { ok: true, services, vendors: [], heads: [], depts: [], branches: [] })
      if (u.pathname.endsWith('/service/')) { const s = { no: `SVC-${services.length + 1}`, provider: body.provider, head: body.head, branch: body.branch, item: body.item, amount: body.amount, body }; services.push(s); return say(200, { ok: true, service: s }) }
      if (u.pathname.endsWith('/invoice/')) { got.push(body); if (body.base > 9e9) return say(409, { error: 'no' }); const existing = !!made[body.invoiceId]; made[body.invoiceId] ||= `SRN-${Object.keys(made).length + 1}`; return say(200, { ok: true, srn: made[body.invoiceId], so: 'SO-1', service: body.service, provider: 'x', existing }) }
      const ids = u.searchParams.getAll('id')
      return say(200, { ok: true, ltError, status: Object.fromEntries(ids.map(id => [id, state[id] || { found: true, srn: made[id], so: 'SO-1', status: 'Submitted', label: 'SRN posted in AIMS, to be sent to LedgerTrace', lt: null }])) })
    })
  })
  const lt = http.createServer((req, res) => { ltHits.push(req.url); res.writeHead(500); res.end('{}') })
  await new Promise(r => aims.listen(0, r)); await new Promise(r => lt.listen(0, r))
  const saved = { ...env.aims }, savedLt = { ...env.ledgertrace }
  Object.assign(env.aims, { url: `http://127.0.0.1:${aims.address().port}`, apiKey: 'aims-key', from: PER })
  Object.assign(env.ledgertrace, { url: `http://127.0.0.1:${lt.address().port}`, apiKey: 'k', statusKey: 's', from: '2027-01' })
  const get = async id => (await call('GET', `/invoices/${id}`)).body.data
  try {
    assert.deepEqual((await call('GET', '/aims/config')).body.data, { on: true, from: PER })
    const owner = await tokenFor('sr.kondapalli@example.com')
    assert.equal((await call('GET', '/aims/links', null, owner.accessToken)).status, 403)

    // 1 · every lease, owner and type is listed; create a service for all but one
    const links = await call('GET', '/aims/links'); assert.equal(links.status, 200, links.body.message)
    const rows = links.body.data.rows; assert.ok(rows.length > 3 && rows.some(r => r.type === 'Maintenance') && rows.every(r => r.amount > 0 && !r.service))
    const left = rows.find(r => r.type === 'Rent')
    for (const r of rows) if (r !== left) { const x = await call('POST', '/aims/service', { leaseId: r.leaseId, ownerId: r.ownerId, type: r.type, provider: r.owner, head: 'Rent', branch: 'B' }); assert.equal(x.status, 200, x.body.message) }
    assert.ok(services.every(s => s.body.amount > 0 && ['194I', '206AA'].includes(s.body.tdsSection)))
    assert.ok(services.some(s => s.body.tdsRate > 0), 'TDS rate from the lease')
    const key = r => ({ leaseId: r.leaseId, ownerId: r.ownerId, type: r.type })
    assert.match((await call('PUT', '/aims/links', { rows: [{ ...key(left), service: 'SVC-1' }] })).body.message, /chosen for both/)
    assert.match((await call('PUT', '/aims/links', { rows: [{ ...key(left), service: 'SVC-999' }] })).body.message, /not an approved, active service/)
    // the mapping cannot be changed by saving the lease
    await call('PATCH', `/leases/${left.leaseId}`, { aims: { x: { no: 'HACK' } } })
    assert.ok(!(await call('GET', `/leases/${left.leaseId}`)).body.data.aims?.x)

    // 2 · generating sends rent and maintenance once each; the unmapped one says why and does not stop the rest
    const gen = await call('POST', '/invoices/generate', { period: PER }); assert.equal(gen.status, 200)
    const made1 = gen.body.data.created; assert.ok(made1.some(c => c.type === 'Maintenance'))
    const miss = made1.filter(c => !/^SRN-/.test(c.aims)); assert.equal(miss.length, 1, JSON.stringify(miss)); assert.match(miss[0].aims, /No AIMS service is chosen/)
    assert.equal(got.length, made1.length - 1); assert.equal(ltHits.length, 0, 'nothing straight to Ledger Trace')
    const p = got[0]; assert.equal(p.period, PER); assert.ok(p.periodFrom >= `${PER}-01` && p.periodTo <= `${PER}-31`); assert.equal(p.net, p.total - p.tds.amount); assert.match(p.service, /^SVC-/)
    const id = p.invoiceId; const inv = await get(id); assert.match(inv.aims.srn, /^SRN-/)
    // map it, then send again
    services.push({ no: 'SVC-LEFT', provider: left.owner, head: 'Rent', branch: 'B', item: '' })
    assert.equal((await call('PUT', '/aims/links', { rows: [{ ...key(left), service: 'SVC-LEFT' }] })).status, 200)
    assert.match((await call('POST', `/ledgertrace/send/${miss[0].id}`)).body.message, /goes through AIMS/)
    assert.equal((await call('POST', `/aims/send/${miss[0].id}`)).status, 200)
    assert.match((await call('POST', `/aims/send/${miss[0].id}`)).body.message, /Already in AIMS/)
    assert.equal((await get(miss[0].id)).aims.error, undefined)

    // 3 · locked here; the status follows Ledger Trace through AIMS
    const no = await call('PATCH', `/invoices/${id}`, { status: 'Approved' }); assert.equal(no.status, 409); assert.match(no.body.message, /in AIMS as SRN-/)
    assert.equal((await call('DELETE', `/invoices/${id}`)).status, 409)
    const row = x => ({ found: true, srn: inv.aims.srn, so: 'SO-1', ...x })
    state[id] = row({ status: 'Verified', label: 'CMD approval', lt: { ref: 'COS-9', stage: 3 } })
    assert.equal((await call('POST', '/aims/refresh')).body.data.changed, 1)
    assert.equal((await refreshFromAims()).changed, 0, 'nothing new, nothing written')
    assert.equal((await get(id)).status, 'Verified'); assert.equal((await get(id)).aims.ltRef, 'COS-9')
    // Ledger Trace does not answer AIMS: what is known stays
    ltError = 'LedgerTrace is down'; state[id] = row({ status: 'Submitted', label: 'Sent', lt: null })
    assert.equal((await refreshFromAims()).changed, 0); assert.equal((await get(id)).status, 'Verified'); ltError = ''
    state[id] = row({ status: 'Paid', label: 'Paid', lt: { ref: 'COS-9', stage: 9, paidOn: '2028-07-08', utr: 'UTR77', paidAmount: p.net } })
    await refreshFromAims({ ids: [id] })
    const paid = await get(id); assert.deepEqual([paid.status, paid.paidDate, paid.utr, paid.paidAmount], ['Paid', '2028-07-08', 'UTR77', p.net])
    // the receipt was cancelled in AIMS: it can be sent again
    const id2 = got[1].invoiceId; state[id2] = { found: false, label: 'SRN rejected in AIMS' }
    await refreshFromAims(); const lost = await get(id2); assert.equal(lost.aims.srn, undefined); assert.match(lost.aims.error, /rejected in AIMS/)
    delete state[id2]; assert.equal((await call('POST', `/aims/send/${id2}`)).status, 200)

    // 3b · admin takes a sent invoice back: only once its receipt is gone from AIMS, then corrects and sends it again
    const still = await call('POST', `/aims/reopen/${id2}`); assert.equal(still.status, 409); assert.match(still.body.message, /still in AIMS/)
    assert.equal((await call('POST', `/aims/reopen/${id2}`, null, owner.accessToken)).status, 403)
    const staff = await tokenFor('facilities@trustlab.example'); assert.equal((await call('POST', `/aims/reopen/${id2}`, null, staff.accessToken)).status, 403)
    assert.equal((await call('POST', `/aims/reopen/${id}`)).status, 409, 'a paid invoice stays closed')
    down = true; assert.equal((await call('POST', `/aims/reopen/${id2}`)).status, 502); down = false
    assert.match((await get(id2)).aims.srn, /^SRN-/, 'still locked')
    state[id2] = { found: false }; delete made[id2]
    assert.equal((await call('POST', `/aims/reopen/${id2}`)).status, 200)
    const open = await get(id2); assert.deepEqual([open.aims.srn, open.status], [undefined, 'Submitted']); assert.match(open.aims.was, /^SRN-/)
    const fixed = await call('PATCH', `/invoices/${id2}`, { base: open.base - 100, desc: 'Corrected' }); assert.equal(fixed.status, 200, fixed.body.message)
    delete state[id2]; assert.equal((await call('POST', `/aims/send/${id2}`)).status, 200)
    assert.equal(got.at(-1).base, open.base - 100); assert.equal(got.at(-1).invoiceId, id2); assert.match((await get(id2)).aims.srn, /^SRN-/)

    // 4 · AIMS down: one try, the rest marked, all can be sent later
    down = true
    const gen2 = (await call('POST', '/invoices/generate', { period: NEXT })).body.data.created
    assert.ok(gen2.length > 1 && gen2.every(c => /^not sent/.test(c.aims))); assert.ok(gen2.slice(1).every(c => /failed earlier in this run/.test(c.aims)))
    assert.equal((await call('POST', '/aims/refresh')).status, 502)
    down = false; assert.equal((await call('POST', `/aims/send/${gen2[0].id}`)).status, 200)
    // a month before AIMS_FROM is not sent on its own, but can be sent by hand
    const sentBefore = got.length
    const early = (await call('POST', '/invoices/generate', { period: '2028-01', types: ['Rent'] })).body.data.created
    assert.ok(early.length && early.every(c => !c.aims)); assert.equal(got.length, sentBefore)
    const e1 = early.find(c => c.leaseRef === left.leaseRef) || early[0]
    const hand = await call('POST', `/aims/send/${e1.id}`); assert.equal(hand.status, 200, hand.body.message); assert.match((await get(e1.id)).aims.srn, /^SRN-/)
  } finally {
    Object.assign(env.aims, saved); Object.assign(env.ledgertrace, savedLt); aims.close(); lt.close()
  }
})

test('rent and maintenance are invoiced once for a lease, owner and month', async () => {
  const gen = (await call('POST', '/invoices/generate', { period: '2028-11', leaseIds: ['l1'] })).body.data.created; assert.ok(gen.length)
  assert.equal((await call('POST', '/invoices/generate', { period: '2028-11', leaseIds: ['l1'] })).body.data.created.length, 0)
  const one = (await call('GET', `/invoices/${gen.find(c => c.type === 'Rent').id}`)).body.data
  const copy = { number: 'DUP/1', propertyId: one.propertyId, leaseId: one.leaseId, ownerId: one.ownerId, type: 'Rent', period: one.period, date: one.date, base: one.base }
  const no = await call('POST', '/invoices', copy); assert.equal(no.status, 409); assert.match(no.body.message, /already invoiced/)
  assert.equal((await call('PUT', '/invoices/dup-x', copy)).status, 409)
  const next = await call('POST', '/invoices', { ...copy, number: 'DUP/2', period: '2028-12' }); assert.equal(next.status, 201, next.body.message)
  assert.equal((await call('PATCH', `/invoices/${next.body.data.id}`, { period: one.period })).status, 409, 'nor moved onto that month')
  assert.equal((await call('PATCH', `/invoices/${one.id}`, { desc: 'edited' })).status, 200)
  assert.equal((await call('POST', '/invoices', { ...copy, number: 'EL/1', type: 'Electricity' })).status, 201, 'other bills are not limited')
  // rejected or deleted: it can be raised again, and the old one cannot come back beside it
  assert.equal((await call('DELETE', `/invoices/${one.id}`)).status, 200)
  const again = await call('POST', '/invoices', copy); assert.equal(again.status, 201, again.body.message)
  assert.equal((await call('POST', `/trash/invoices/${one.id}/restore`)).status, 409)
  assert.equal((await call('PATCH', `/invoices/${again.body.data.id}`, { status: 'Rejected' })).status, 200)
  assert.equal((await call('POST', `/trash/invoices/${one.id}/restore`)).status, 200)
  assert.equal((await call('PATCH', `/invoices/${again.body.data.id}`, { status: 'Submitted' })).status, 409)
})

test('rent list: an Excel of the rent and maintenance due, advance and arrears, raised or not', async () => {
  const ExcelJS = (await import('exceljs')).default
  const get = async q => { const r = await fetch(`${base}/invoices/rent-list${q}`, { headers: { Authorization: 'Bearer ' + token } }); return { status: r.status, type: r.headers.get('content-type'), buf: Buffer.from(await r.arrayBuffer()) } }
  await call('POST', '/invoices/generate', { period: '2029-03', types: ['Rent'] }) // rent raised, maintenance not yet
  const r = await get('?from=2029-02&to=2029-03'); assert.equal(r.status, 200); assert.match(r.type, /spreadsheetml/)
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(r.buf)
  assert.deepEqual(wb.worksheets.map(w => w.name), ['Summary', 'Advance', 'Arrears', 'Rent & deposit'])
  const dp = wb.getWorksheet('Rent & deposit'); const dh = dp.getRow(3).values
  assert.ok(['Property', 'Vendor name', 'Vendor code', 'Starting rent', 'Current rent', 'Security deposit', 'Advance rent'].every(h => dh.includes(h)))
  assert.ok(dp.rowCount > 4 && String(dp.getRow(dp.rowCount).getCell(1).value).startsWith('Total'))
  let deps = 0; dp.eachRow((x, n) => { if (n > 3 && n < dp.rowCount && x.getCell(dh.indexOf('Status')).value !== 'Ended') deps += +x.getCell(dh.indexOf('Security deposit')).value || 0 })
  assert.equal(dp.getRow(dp.rowCount).getCell(dh.indexOf('Security deposit')).value, deps, 'deposit total is the sum of the running leases')
  const sm = wb.getWorksheet('Summary'); const sh = sm.getRow(3).values
  assert.ok(['Property', 'Vendor name', 'Vendor code', 'Rent', 'Maintenance', 'Net payable'].every(h => sh.includes(h)))
  const last = sm.getRow(sm.rowCount); assert.equal(last.getCell(1).value, 'Total')
  let lines = 0; sm.eachRow((x, n) => { if (n > 3 && n < sm.rowCount) lines += +x.getCell(sh.indexOf('Net payable')).value || 0 })
  assert.equal(last.getCell(sh.indexOf('Net payable')).value, lines, 'the total is the sum of the property lines')
  const rowsOf = name => { const ws = wb.getWorksheet(name); const head = ws.getRow(1).values; const out = []; ws.eachRow((x, n) => { if (n > 1) out.push(Object.fromEntries(head.map((h, i) => [h, x.getCell(i).value]).filter(([h]) => h))) }); return out.filter(x => x.Month !== 'Total') }
  const adv = rowsOf('Advance'), arr = rowsOf('Arrears')
  assert.ok(adv.length && arr.length)
  assert.ok(arr.every(x => x['Rent paid'] === 'Arrears') && adv.every(x => x['Rent paid'] === 'Advance'))
  const mar = [...adv, ...arr].filter(x => x.Month === 'Mar 2029')
  assert.ok(mar.filter(x => x.Type === 'Rent').every(x => x['Invoice no.'] && x.Status !== 'Not raised yet'), 'March rent raised')
  assert.ok(mar.some(x => x.Type === 'Maintenance' && x.Status === 'Not raised yet' && x['Net payable'] > 0), 'maintenance not raised yet, with its figures')
  assert.ok([...adv, ...arr].filter(x => x.Month === 'Feb 2029').every(x => x.Status === 'Not raised yet'))
  assert.ok(arr.filter(x => x.Month === 'Mar 2029').every(x => new Date(x['Raised on']).toISOString().slice(0, 10) === '2029-03-31'), 'arrears raised on the last day')
  // raised and not-raised figures agree
  const raised = mar.find(x => x.Type === 'Rent'); const inv = (await call('GET', `/invoices?search=${encodeURIComponent(raised['Invoice no.'])}`)).body.data[0]
  assert.equal(raised['Net payable'], inv.net)
  // filters and checks
  const onlyArr = new ExcelJS.Workbook(); await onlyArr.xlsx.load((await get('?from=2029-03&timing=Arrears&types=Maintenance')).buf)
  assert.deepEqual(onlyArr.worksheets.map(w => w.name), ['Summary', 'Arrears', 'Rent & deposit'])
  assert.equal((await get('?from=2029-03&to=2029-01')).status, 400)
  assert.equal((await get('?from=2029-3')).status, 400)
  assert.equal((await get('?from=2026-01&to=2029-12')).status, 400)
  const owner = await tokenFor('sr.kondapalli@example.com')
  assert.equal((await fetch(`${base}/invoices/rent-list`, { headers: { Authorization: 'Bearer ' + owner.accessToken } })).status, 403)
})

test('electricity, water and repair bills: amounts from readings, minimum and taxes; checks; returned to the owner and sent again', async () => {
  const U = await import('../../shared/calc/utility.js')
  // the maths: higher of (consumption + fixed + taxes) and the minimum, plus arrears
  assert.equal(U.utilityBill({ open: 100, close: 200, rate: 10, fixed: 500, taxPct: 5, min: 0 }).total, 1575)
  const low = U.utilityBill({ units: 5, rate: 60, fixed: 0, taxPct: 0, min: 600, arrears: 50 }, { basis: 'Shared meter' })
  assert.equal(low.minApplied, true); assert.equal(low.total, 650)
  assert.equal(U.utilityBill({ rate: 450 }, { basis: 'Flat monthly' }).total, 450)
  assert.deepEqual(U.repairBill({ amount: 8400, gstPct: 18 }), { amount: 8400, gst: 1512, claim: 9912, approved: null, total: 9912 })

  const owner = await tokenFor('sr.kondapalli@example.com')
  const L = (await call('GET', '/leases', undefined, owner.accessToken)).body.data[0]
  const pid = L.propertyId, oid = owner.user.ownerId || L.ownerId
  // connections: staff only
  assert.equal((await call('POST', '/connections', { propertyId: pid, kind: 'Electricity', no: 'X-1', basis: 'Board meter', rate: 9.5 }, owner.accessToken)).status, 403)
  const c = await call('POST', '/connections', { propertyId: pid, kind: 'Electricity', provider: 'TGSPDCL', no: 'USC 1023 45871', basis: 'Board meter', rate: 9.5, fixed: 1000, min: 18000, taxPct: 5, openReading: 482100 })
  assert.equal(c.status, 201)
  assert.ok((await call('GET', '/connections', undefined, owner.accessToken)).body.data.some(x => x.id === c.body.data.id), 'the owner sees their connection')
  // the owner lodges a bill: the server works out the amount, whatever was sent, with no GST or TDS
  const reading = { connectionId: c.body.data.id, billNo: 'EB-2611', open: 482100, close: 483100, rate: 9.5, fixed: 1000, taxPct: 5, min: 18000, arrears: 0 }
  const b = await call('POST', '/invoices', { number: 'EB/26-27/901', propertyId: pid, leaseId: L.id, ownerId: oid, type: 'Electricity', period: '2026-11', date: '2026-11-20', dueDate: '2026-12-04', base: 1, status: 'Verified', reading }, owner.accessToken)
  assert.equal(b.status, 201, JSON.stringify(b.body))
  assert.equal(b.body.data.base, 18000, 'the minimum applies: 1,000 kWh × 9.5 + 1,000 + 5% = 11,025 is below 18,000')
  assert.equal(b.body.data.net, 18000); assert.equal(b.body.data.tds, 0); assert.equal(b.body.data.status, 'Submitted', 'an owner cannot lodge it as verified')
  // checks: the opening reading matches the connection; a wrong rate fails
  const ck = U.billChecks({ ...b.body.data, reading: { ...reading, rate: 11 } }, { invoices: [], connection: c.body.data })
  assert.ok(ck.some(([k, t]) => k === 'warn' && /First bill/.test(t)), 'first bill: opening reading equals the connection’s, so only the take-over reminder')
  assert.ok(ck.some(([k, t]) => k === 'bad' && /above the agreed rate/.test(t)))
  // returned to the owner; they correct it and it goes back to awaiting verification
  const id = b.body.data.id
  assert.equal((await call('PATCH', `/invoices/${id}`, { status: 'Returned', reason: 'Attach the bill copy' })).status, 200)
  const again = await call('PATCH', `/invoices/${id}`, { status: 'Approved', reading: { ...reading, close: 484500 } }, owner.accessToken)
  assert.equal(again.status, 200, JSON.stringify(again.body)); assert.equal(again.body.data.status, 'Submitted')
  assert.equal(again.body.data.base, Math.round((2400 * 9.5 + 1000) * 1.05), 'recalculated from the new reading')
  // once verified the owner can no longer change it
  await call('PATCH', `/invoices/${id}`, { status: 'Verified' })
  assert.equal((await call('PATCH', `/invoices/${id}`, { note: 'x' }, owner.accessToken)).status, 403)
  // a repair bill: claimed = amount + GST; the owner cannot set the approved amount; staff can
  const r = await call('POST', '/invoices', { number: 'RB/26-27/901', propertyId: pid, leaseId: L.id, ownerId: oid, type: 'Other', period: '2026-12', date: '2026-12-10', dueDate: '2026-12-25', base: 1, repair: { category: 'Plumbing', work: 'Burst inlet pipe replaced', contractor: 'Sri Sai Plumbing', billNo: 'SSP/318', amount: 8400, gstPct: 18, approved: 99999 } }, owner.accessToken)
  assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.data.base, 9912); assert.equal(r.body.data.repair.approved, null)
  const ap = await call('PATCH', `/invoices/${r.body.data.id}`, { status: 'Verified', repair: { ...r.body.data.repair, approved: 9000, settle: 'Reimburse to owner' } })
  assert.equal(ap.body.data.base, 9000); assert.equal(ap.body.data.net, 9000)
  // a property with connections can't be deleted while they exist (the dependents rule), and connection numbers are unique
  assert.equal((await call('POST', '/connections', { propertyId: pid, kind: 'Electricity', no: 'USC 1023 45871', basis: 'Board meter', rate: 9 })).status, 409)
})

test('a repair bill set to "Adjust against next rent" is paid with the owner’s next rent; a water ledger of its own', async () => {
  const L = (await call('GET', '/leases?search=VZG')).body.data.find(l => l.status !== 'Draft') || (await call('GET', '/leases')).body.data.find(l => l.status !== 'Draft')
  const oid = L.ownerId
  const r = await call('POST', '/invoices', { number: 'RB/26-27/950', propertyId: L.propertyId, leaseId: L.id, ownerId: oid, type: 'Other', period: '2029-05', date: '2029-05-03', dueDate: '2029-05-20', base: 1, repair: { category: 'Painting', work: 'Damp patch repainted', contractor: 'Deccan Painters', billNo: 'DP/950', amount: 5000, gstPct: 0, approved: 4500, settle: 'Adjust against next rent' } })
  assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.data.net, 4500)
  await call('PATCH', `/invoices/${r.body.data.id}`, { status: 'Approved' })
  const rent = await call('POST', '/invoices', { number: 'ADJ/1', propertyId: L.propertyId, leaseId: L.id, ownerId: oid, type: 'Rent', period: '2029-06', date: '2029-06-01', dueDate: '2029-06-05', base: 20000, status: 'Approved' })
  assert.equal(rent.status, 201, JSON.stringify(rent.body))
  const net = rent.body.data.net
  const paid = await call('PATCH', `/invoices/${rent.body.data.id}`, { status: 'Paid', paidDate: '2029-06-04', utr: 'UTR-ADJ', paidAmount: net + 4500, tdsDeducted: rent.body.data.tds })
  assert.equal(paid.status, 200); assert.equal(paid.body.data.paidAmount, net, 'the rent keeps its own amount')
  assert.deepEqual(paid.body.data.withBills.map(b => [b.number, b.amount]), [['RB/26-27/950', 4500]])
  const bill = (await call('GET', `/invoices/${r.body.data.id}`)).body.data
  assert.equal(bill.status, 'Paid'); assert.equal(bill.withRent, 'ADJ/1'); assert.equal(bill.utr, 'UTR-ADJ'); assert.equal(bill.paidAmount, 4500)
  // water bills have their own ledger tab; Other no longer mixes them in
  const w = await call('GET', `/ledgers?tab=Water&propertyId=${L.propertyId}&fy=all`); assert.equal(w.status, 200); assert.equal(w.body.data.tab, 'Water')
})

test('Match with Ledger Trace in bulk: unpaid rent finds its payment in the Supplier Ledger by owner name, month and amount; only ticked pairs are applied', async () => {
  const http = await import('node:http')
  const { env } = await import('../src/config/env.js')
  const { models } = await import('../src/models/index.js')
  let ledgers = []; const asked = []
  const bill = (ref, m, net, extra = {}) => ({ ref, category: 'RENT', period: m, months: [m], invDate: m + '-01', supplierRef: '', total: net + 1000, tds: 1000, net, paidAmount: net, paidOn: m + '-09', utr: `UTR-${ref}`, payments: [{ date: m + '-09', amount: net, utr: `UTR-${ref}` }], linkedTo: '', ...extra })
  const lt = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); asked.push({ path: u.pathname, from: u.searchParams.get('from'), to: u.searchParams.get('to'), names: u.searchParams.getAll('name') })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (u.pathname !== '/api/truspace/supplier-ledger/') return res.end(JSON.stringify({ ok: true, docs: [], vendors: [] }))
    const names = u.searchParams.getAll('name').map(n => n.toLowerCase())
    if (!names.length) return res.end(JSON.stringify({ ok: true, ledgers: ledgers.map(L => ({ name: L.name, entries: 3 })) }))
    res.end(JSON.stringify({ ok: true, ledgers: ledgers.filter(L => names.includes(L.name.toLowerCase())) }))
  })
  await new Promise(r => lt.listen(0, r))
  const saved = { ...env.ledgertrace }
  Object.assign(env.ledgertrace, { url: `http://127.0.0.1:${lt.address().port}`, apiKey: 'lt-intake-key', from: '2099-01' })
  try {
    const sr = (await call('GET', '/owners?search=Kondapalli')).body.data[0] // Srinivasa Rao Kondapalli, no vendor code needed
    await call('PUT', '/ledgertrace/vendors', { map: { [sr.id]: '' } })
    const gen = await call('POST', '/invoices/generate', { periods: ['2025-08', '2025-09', '2025-10', '2025-11'], ownerIds: [sr.id] })
    const rent = p => gen.body.data.created.find(c => c.type === 'Rent' && c.period === p)
    const [aug, sep, oct, nov] = ['2025-08', '2025-09', '2025-10', '2025-11'].map(rent); assert.ok(aug && sep && oct && nov, JSON.stringify(gen.body))
    const net = async x => (await call('GET', `/invoices/${x.id}`)).body.data.net
    const [A, S2, N] = [await net(aug), await net(sep), await net(nov)]
    // his ledgers there: one under "K Srinivasa Rao" (August's rent filed as September; September's), one under an
    // old spelling with November paid by a journal; a water bill and someone else's ledger are never taken
    ledgers = [
      { name: 'K Srinivasa Rao', bills: [bill('COS-25-801', '2025-09', A), bill('COS-25-901', '2025-09', S2), bill('GFP-25-902', '2025-09', 1892, { category: 'PAYMENT TOWARDS WATER BILL' }), bill('COS-25-401', '2025-04', S2)], other: [] }, // April: same amount, too far
      { name: 'SRINIVASA RAO KONDAPALLI (OLD)', bills: [], other: [{ date: '2025-11-20', type: 'Journal', ref: 'JV-7', narr: 'Rent Nov 2025 paid by hand', dr: N, cr: 0, months: ['2025-11'] }] },
      { name: 'P Srinivasa Rao', bills: [bill('COS-25-999', '2025-10', 12345)], other: [] },
    ]
    const pre = await call('POST', '/ledgertrace/match', { from: '2025-08', upto: '2025-11', types: ['Rent'] })
    assert.equal(pre.status, 200, JSON.stringify(pre.body))
    const row = x => pre.body.data.rows.find(r => r.id === x.id)
    const ra = row(aug), rs = row(sep), ro = row(oct), rn = row(nov)
    assert.deepEqual(rs.ledgers.sort(), ['K Srinivasa Rao', 'SRINIVASA RAO KONDAPALLI (OLD)'])          // P Srinivasa Rao is someone else
    assert.ok(ra.match && rs.match && rn.match, JSON.stringify(pre.body.data.rows))
    assert.notEqual(ra.match.key, rs.match.key)                                                         // one entry per invoice
    assert.equal(rs.match.sure, true); assert.equal(rs.match.gap, 0)
    assert.equal(ra.match.sure, false); assert.equal(ra.match.gap, 1)                                   // filed a month later: check
    assert.equal(rn.match.hand, true); assert.equal(rn.match.sure, false); assert.equal(rn.match.ledger, 'SRINIVASA RAO KONDAPALLI (OLD)') // a journal: check
    assert.equal(ro.match, null); assert.ok(ro.note)
    assert.ok(pre.body.data.rows.every(r => r.options.every(o => o.ref !== 'COS-25-401'))) // five months away: never offered
    assert.ok(pre.body.data.counts.total >= 4 && pre.body.data.counts.unpaid >= 4 && pre.body.data.counts.inRange >= 4, JSON.stringify(pre.body.data.counts))
    assert.ok(asked.some(a => a.names.length) && asked.every(a => a.from <= '2025-07-01'))
    assert.notEqual((await call('GET', `/invoices/${sep.id}`)).body.data.status, 'Paid')              // looking changes nothing
    assert.equal((await call('POST', '/ledgertrace/match/apply', { pairs: [{ id: aug.id, key: rs.match.key }, { id: sep.id, key: rs.match.key }] })).status, 400)
    // apply September and November
    const ap = await call('POST', '/ledgertrace/match/apply', { pairs: [{ id: sep.id, key: rs.match.key }, { id: nov.id, key: rn.match.key }, { id: oct.id, key: 'COS-25-999' }] })
    assert.equal(ap.status, 200, JSON.stringify(ap.body)); assert.equal(ap.body.data.done, 2); assert.equal(ap.body.data.failed, 1) // someone else's bill: refused
    const I = (await call('GET', `/invoices/${sep.id}`)).body.data
    assert.deepEqual([I.status, I.utr, I.paidDate, I.tdsDeducted, I.lt.ref, I.lt.ledger], ['Paid', `UTR-${rs.match.ref}`, '2025-09-09', 1000, rs.match.key, 'K Srinivasa Rao'])
    const Nv = (await call('GET', `/invoices/${nov.id}`)).body.data
    assert.deepEqual([Nv.status, Nv.paidDate, Nv.utr, Nv.paidAmount], ['Paid', '2025-11-20', 'JV-7', N])
    assert.ok(Nv.log.some(l => /Supplier Ledger/.test(l.text)))
    assert.notEqual((await call('GET', `/invoices/${aug.id}`)).body.data.status, 'Paid')
    // again: September and November are gone, August keeps the other bill
    const again = (await call('POST', '/ledgertrace/match', { from: '2025-08', upto: '2025-11', types: ['Rent'] })).body.data
    assert.equal(again.rows.some(r => r.id === sep.id || r.id === nov.id), false)
    assert.equal(again.rows.find(r => r.id === aug.id).match.key, ra.match.key)
    // one property at a time: October can be paid by hand from any paid entry of his ledgers, nearest month first
    const pid = (await call('GET', `/invoices/${oct.id}`)).body.data.propertyId
    const one = (await call('POST', '/ledgertrace/match', { from: '2025-08', upto: '2025-11', types: ['Rent'], propertyId: pid })).body.data
    assert.ok(one.rows.length && one.rows.every(r => r.propertyId === undefined || r.propertyId === pid))
    const ro2 = one.rows.find(r => r.id === oct.id)
    assert.equal(ro2.match, null); const far = ro2.options.find(o => o.ref === 'COS-25-401')
    assert.ok(far && far.far && far.gap === 6, JSON.stringify(ro2.options))
    assert.ok(one.ledger.some(e => e.ref === 'COS-25-401') && one.ledger.some(e => e.ref === rs.match.ref && e.pairedTo === sep.id) && !one.ledger.some(e => e.ref === 'GFP-25-902'))
    assert.equal((await call('POST', '/ledgertrace/match', { from: '2025-08', upto: '2025-11', types: ['Rent'], propertyId: 'nope' })).body.data.rows.length, 0)
    const byHand = await call('POST', '/ledgertrace/match/apply', { pairs: [{ id: oct.id, key: far.key }], from: '2025-08', upto: '2025-11' })
    assert.equal(byHand.body.data.done, 1, JSON.stringify(byHand.body))
    assert.equal((await call('GET', `/invoices/${oct.id}`)).body.data.lt.ref, far.key)
    const ownerTok = (await tokenFor('sr.kondapalli@example.com')).accessToken
    assert.equal((await call('POST', '/ledgertrace/match', { upto: '2025-10' }, ownerTok)).status, 403)
    await models.invoices.deleteMany({ _id: { $in: gen.body.data.created.map(c => c.id) } })
  } finally {
    Object.assign(env.ledgertrace, saved)
    lt.close()
  }
})
