/* Termination tab → the API (backend/src/controllers/termination.js). Each call returns the lease, which is put
   straight into the store so the tab shows the saved state; the API's message goes to the snackbar. */
import { callApi } from '../../app/store'
import { toast, takeRecord, APP } from '../../store/store'

async function run(endpoint, arg) {
  APP.pending++
  try {
    const res = await callApi(endpoint, arg)
    takeRecord('leases', res.data)
    toast(res.message, 'success')
    return res.data
  } catch (e) {
    toast(e.message, 'error')
    return null
  } finally { APP.pending-- }
}

export const saveTermination = (id, body) => run('terminationSave', { id, body })
export const approveTermination = (id, step) => run('terminationApprove', { id, step })
export const closeTermination = id => run('terminationClose', id)
export const withdrawTermination = id => run('terminationWithdraw', id)
