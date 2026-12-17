/*
 * Move everything on one property (leases, invoices, tickets, messages, inspections, …) to another property with the
 * same name, so that property is used from now on — monthly rent, AIMS sends and every list.
 *   npm run move-property -- --name "TRUSTLAB HANUMAKONDA"                 list them, in the order the app shows them
 *   npm run move-property -- --name "TRUSTLAB HANUMAKONDA" --to 2 --apply  move onto the 2nd one (or --to <id or code>)
 * Without --apply nothing is changed. The emptied property is left as it is (delete it from Properties if not needed).
 */
import { parseArgs } from 'node:util'
import mongoose from 'mongoose'
import { env } from '../config/env.js'
import { connectDb } from '../config/db.js'
import { models } from '../models/index.js'
import { RESOURCES } from '../resources/config.js'

const { values: a } = parseArgs({ options: { name: { type: 'string' }, to: { type: 'string', default: '2' }, apply: { type: 'boolean', default: false } } })
const users = RESOURCES.filter(r => r.refs?.propertyId === 'properties').map(r => r.path) // collections that point at a property

try {
  if (!a.name) throw new Error('Give the property name: --name "TRUSTLAB HANUMAKONDA"')
  await connectDb(env.mongoUri)
  const same = await models.properties.find({ name: new RegExp(`^\\s*${a.name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i') }).sort({ name: 1 }).lean() // the app lists properties this way
  if (same.length < 2) throw new Error(`${same.length} propert${same.length === 1 ? 'y is' : 'ies are'} called "${a.name}" — nothing to move.`)
  const counts = async id => Object.fromEntries(await Promise.all(users.map(async c => [c, await models[c].countDocuments({ propertyId: id })])))
  for (const [i, p] of same.entries()) {
    const n = await counts(p._id)
    console.log(`${i + 1}. ${p._id}  ${p.code}  ${p.city || ''}  status ${p.status || '-'}  ` + (Object.entries(n).filter(([, k]) => k).map(([c, k]) => `${k} ${c}`).join(', ') || 'nothing linked'))
  }
  const to = /^\d+$/.test(a.to) ? same[+a.to - 1] : same.find(p => p._id === a.to || p.code === a.to)
  if (!to) throw new Error(`--to ${a.to} is not one of these.`)
  const from = same.filter(p => p._id !== to._id)
  console.log(`\nKeep: ${to.code} (${to._id}). Move from: ${from.map(p => p.code).join(', ')}`)
  let moved = 0
  for (const p of from) for (const c of users) {
    const n = await models[c].countDocuments({ propertyId: p._id })
    if (!n) continue
    console.log(`  ${n} ${c}: ${p.code} → ${to.code}`)
    if (a.apply) moved += (await models[c].updateMany({ propertyId: p._id }, { $set: { propertyId: to._id, updatedAt: new Date().toISOString() } })).modifiedCount
  }
  console.log(a.apply ? `\nMoved ${moved} record(s).` : '\nDry run — nothing changed. Add --apply to move.')
} catch (e) {
  console.error(e.message); process.exitCode = 1
} finally {
  await mongoose.disconnect()
}
