/* Register invoice (service order). The screen is the same two files in every TrustLab application; the invoices are
   kept in AIMS (backend/src/routes/registerInvoice.js). */
import { useEffect, useRef } from 'react'
import { API_URL, renewToken } from '../../app/api'
import { reduxStore } from '../../app/store'
import { canChange } from '../../store/access'
import './register-invoice.css'
import './register-invoice.js'

export default function RegisterInvoicePage() {
  const box = useRef(null)
  const allowed = canChange('register')
  useEffect(() => {
    const screen = window.RegisterInvoice.mount(box.current, {
      base: API_URL + '/register-invoice', app: 'TruSpace', canSubmit: allowed,
      canDelete: reduxStore.getState().auth.user?.role === 'admin',
      ready: () => renewToken(reduxStore), // a long form can outlive the access token
      headers: () => ({ Authorization: 'Bearer ' + reduxStore.getState().auth.accessToken }),
    })
    return () => screen.destroy()
  }, [allowed])
  return <div ref={box} />
}
