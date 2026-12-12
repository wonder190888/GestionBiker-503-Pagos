# Gestion Biker +503 · Pagos y licencias

- `docs/` — página pública «Gracias por su pago» (GitHub Pages). Es la dirección de redirección de Wompi:
  https://wonder190888.github.io/GestionBiker-503-Pagos/
- `worker/` — servicio de licencias (Cloudflare Workers + D1): suscripción mensual con Wompi, panel del dueño y licencias firmadas.

Las claves (Wompi, Cloudflare, firma) van SOLO en *Settings → Secrets and variables → Actions*, nunca en el código: este repositorio es público.
