// Arma el JSON de secretos para «wrangler secret bulk» sin mostrarlos.
// · LICENSE_PRIVATE_KEY / LICENSE_PUBLIC_KEY: se crean SOLO si todavía no existen (una vez en la vida).
// · ADMIN_PASSWORD, WOMPI_APP_ID, WOMPI_API_SECRET: se copian de los secretos de GitHub si están puestos.
import { generateKeyPairSync } from 'node:crypto'
const existing = new Set(JSON.parse(process.argv[2] || '[]').map(s => s.name))
const out = {}
if (!existing.has('LICENSE_PRIVATE_KEY')) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  out.LICENSE_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
  out.LICENSE_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  console.error('Se creó la firma de licencias (primera vez).')
}
for (const k of ['ADMIN_PASSWORD', 'WOMPI_APP_ID', 'WOMPI_API_SECRET']) if (process.env[k]) out[k] = process.env[k]
process.stdout.write(JSON.stringify(out))
